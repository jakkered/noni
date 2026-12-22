// Scheduled publish sweep. Approving an assignment stamps publish_at via the
// schedule_assignment_publish RPC; pg_cron hits this every 5 minutes and it
// posts whatever is due through post-approved. Claims via publish_claimed_at
// (update ... where publish_claimed_at is null) so concurrent runs cannot
// double-post. Each tick posts at most one row per company; the rest keep
// their place and go on the next ticks, so a post never leaves its day because
// another one was ahead of it. Deferrals and retries go through
// schedule_assignment_publish_system, so nothing lands outside the 10am to 9pm
// ET window or on top of another post. A post that failed waits behind the ones
// that have not been tried. After three attempts it stays claimed with
// publish_error set, its managers are pushed, and Review offers Try again
// (schedule_assignment_publish, migration 282).

import { adminClient, authenticate, handleCors, jsonResponse } from '../_shared/wp8.ts';
import { payOnLive } from '../_shared/pay-on-live.ts';
import { etParts } from '../_shared/et-window.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

type Admin = ReturnType<typeof adminClient>;

type DueRow = {
  id: string;
  company_id: string;
  brief_id: string | null;
  creator_id: string;
  publish_at: string;
  publish_attempts: number;
  submissions?: { render_status: string | null } | null;
};

/** Minimum gap between two creators posting the same brief. Identical text
 *  slideshows landing on several accounts within minutes reads as
 *  mass-produced content to TikTok and every copy gets pulled. */
const SAME_BRIEF_GAP_MS = 24 * 60 * 60 * 1000;

/** Minimum gap between two posts from the same creator account. A backlog
 *  approved in one sitting used to fire every post inside one tick. */
const SAME_CREATOR_GAP_MS = 90 * 60 * 1000;

const MAX_PUBLISH_ATTEMPTS = 3;

/** How long past its slot a post waits for its own render before it is given another slot. */
const RENDER_GRACE_MS = 30 * 60 * 1000;

/** A claim older than this with nothing posted belongs to a run that died: post-approved cannot take this long. */
const DEAD_CLAIM_MS = 25 * 60 * 1000;

/** Posts go out from 10am to 9pm New York, with a few minutes for the ones due just before close. */
function inPostWindow(now = new Date()): boolean {
  const { hour } = etParts(now);
  return (hour >= 10 && hour < 21) || (hour === 21 && now.getUTCMinutes() < 15);
}

/** Re-slots the assignment on a later day and releases any claim. */
async function defer(admin: Admin, row: DueRow): Promise<void> {
  const { error } = await admin.rpc('schedule_assignment_publish_system', {
    p_assignment_id: row.id,
  });
  if (error) console.error('publish-due defer error:', row.id, error.message);
  await admin
    .from('assignments')
    .update({ publish_claimed_at: null })
    .eq('id', row.id)
    .eq('company_id', row.company_id);
}

/**
 * When this creator posted anything inside the gap, re-slot this assignment
 * and report true so the sweep skips it this tick.
 */
async function deferIfCreatorRecentlyPosted(admin: Admin, row: DueRow): Promise<boolean> {
  const since = new Date(Date.now() - SAME_CREATOR_GAP_MS).toISOString();
  const { data } = await admin
    .from('posts')
    .select('posted_at, assignments!inner(id, creator_id, company_id)')
    .eq('assignments.creator_id', row.creator_id)
    .eq('assignments.company_id', row.company_id)
    .neq('assignments.id', row.id)
    .gte('posted_at', since)
    .order('posted_at', { ascending: false })
    .limit(1);
  const latest = (data ?? [])[0] as { posted_at: string | null } | undefined;
  if (!latest?.posted_at) return false;
  await defer(admin, row);
  return true;
}

/**
 * When another creator posted this brief inside the gap, re-slot this
 * assignment and report true so the sweep skips it this tick.
 */
async function deferIfBriefRecentlyPosted(admin: Admin, row: DueRow): Promise<boolean> {
  if (!row.brief_id) return false;
  const since = new Date(Date.now() - SAME_BRIEF_GAP_MS).toISOString();
  const { data } = await admin
    .from('posts')
    .select('posted_at, assignments!inner(id, brief_id, company_id)')
    .eq('assignments.brief_id', row.brief_id)
    .eq('assignments.company_id', row.company_id)
    .neq('assignments.id', row.id)
    .gte('posted_at', since)
    .order('posted_at', { ascending: false })
    .limit(1);
  const latest = (data ?? [])[0] as { posted_at: string | null } | undefined;
  if (!latest?.posted_at) return false;
  await defer(admin, row);
  return true;
}

type PublishOutcome =
  | { ok: true }
  | {
      ok: false;
      status: number;
      message: string;
      /** post-approved's reason code; render_* means the render gate refused it. */
      code: string | null;
      submissionId: string | null;
      renderStale: boolean;
    };

async function publish(assignmentId: string): Promise<PublishOutcome> {
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/post-approved`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-cron-secret': Deno.env.get('CRON_SECRET') ?? '',
    },
    body: JSON.stringify({ assignment_id: assignmentId }),
  });
  const json = (await res.json().catch(() => null)) as {
    error?: string;
    code?: string;
    submission_id?: string;
    render_stale?: boolean;
  } | null;
  if (!res.ok || json?.error) {
    return {
      ok: false,
      status: res.status,
      message: json?.error ?? `post-approved returned ${res.status}`,
      code: typeof json?.code === 'string' ? json.code : null,
      submissionId: typeof json?.submission_id === 'string' ? json.submission_id : null,
      renderStale: json?.render_stale === true,
    };
  }
  return { ok: true };
}

/**
 * Records a failed attempt. Under the cap a 5xx releases the claim for the
 * next tick and anything else is re-slotted on a later day; at the cap the
 * row stays claimed with the error so a manager can step in.
 */
async function recordFailure(admin: Admin, row: DueRow, outcome: PublishOutcome): Promise<void> {
  if (outcome.ok) return;
  const attempts = row.publish_attempts + 1;
  const exhausted = attempts >= MAX_PUBLISH_ATTEMPTS;
  if (!exhausted && outcome.status < 500) await defer(admin, row);
  const { error } = await admin
    .from('assignments')
    .update({
      publish_error: outcome.message,
      ...(exhausted ? {} : { publish_claimed_at: null }),
    })
    .eq('id', row.id)
    .eq('company_id', row.company_id);
  if (error) console.error('publish-due mark error:', row.id, error.message);
  if (exhausted) await notify(row.id, 'post_failed');
}

/**
 * A run that died between claiming a post and recording how it went left the
 * row claimed for good, with no error and nobody told. It may have reached the
 * platform, so it is never sent again on its own: a manager is asked.
 */
async function flagDeadClaims(admin: Admin): Promise<void> {
  const { data } = await admin
    .from('assignments')
    .select('id, company_id, posts(id)')
    .eq('status', 'approved')
    .lt('publish_attempts', MAX_PUBLISH_ATTEMPTS)
    .lt('publish_claimed_at', new Date(Date.now() - DEAD_CLAIM_MS).toISOString())
    .limit(20);
  for (const row of (data ?? []) as Array<{ id: string; company_id: string; posts: Array<{ id: string }> }>) {
    if (row.posts.length > 0) continue;
    const { data: marked } = await admin
      .from('assignments')
      .update({ publish_attempts: MAX_PUBLISH_ATTEMPTS, publish_error: 'Posting was cut off. Check the account first.' })
      .eq('id', row.id)
      .eq('company_id', row.company_id)
      .eq('status', 'approved')
      .lt('publish_attempts', MAX_PUBLISH_ATTEMPTS)
      .select('id');
    if (marked?.length) await notify(row.id, 'post_failed');
  }
}

/** Restarts a submission's render job (service role counts as a manager). */
async function kickRender(submissionId: string): Promise<void> {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try {
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/render-submission`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ submission_id: submissionId }),
    });
    await res.body?.cancel();
  } catch (e) {
    console.error('publish-due render kick error:', submissionId, e);
  }
}

/**
 * post-approved refused because the render is not ready. Nothing was
 * posted, so the claim is released by re-slotting the row; post-approved
 * re-checks the render under a fresh claim, so nothing can post twice.
 * - render_not_ready: the render is still coming. No attempt is spent; a
 *   stale job (lost kick, dead claim) is restarted. A post approved while its
 *   video is still being made keeps its slot and goes out on a tick a few
 *   minutes later; only one that has waited past RENDER_GRACE_MS is re-slotted.
 * - render_failed: the render is restarted and the attempt counts, so a
 *   render that keeps failing stops re-rendering at the cap and stays
 *   claimed with the error. render-submission releases that claim once a
 *   render (a manager's Retry render included) lands as ready.
 */
async function handleRenderGate(
  admin: Admin,
  row: DueRow,
  outcome: Extract<PublishOutcome, { ok: false }>,
): Promise<void> {
  if (outcome.code === 'render_failed') {
    const atCap = row.publish_attempts + 1 >= MAX_PUBLISH_ATTEMPTS;
    if (!atCap && outcome.submissionId) await kickRender(outcome.submissionId);
    await recordFailure(admin, row, outcome);
    return;
  }
  if (outcome.renderStale && outcome.submissionId) await kickRender(outcome.submissionId);
  const waited = Date.now() - new Date(row.publish_at).getTime();
  if (waited > RENDER_GRACE_MS) await defer(admin, row);
  const { error } = await admin
    .from('assignments')
    .update({
      publish_error: 'Waiting for the render to finish',
      publish_claimed_at: null,
      // Undo the claim's increment: waiting on a render is not a failed post.
      publish_attempts: row.publish_attempts,
    })
    .eq('id', row.id)
    .eq('company_id', row.company_id)
    .eq('status', 'approved');
  if (error) console.error('publish-due render wait mark error:', row.id, error.message);
}

type PendingPost = {
  id: string;
  assignment_id: string | null;
  platform: string;
  provider_post_id: string | null;
  assignments: { company_id: string } | null;
};

type StatusRow = {
  platform?: string;
  success?: boolean;
  post_url?: string | null;
  error_message?: string | null;
  status?: string;
};

/**
 * Every platform took the post and then refused it: it is live nowhere, and
 * the row still says posted. It goes back to approved, out of tries, so it
 * shows as Not posted with Try again and its managers are told.
 */
async function takeBackIfNowhere(admin: Admin, assignmentId: string): Promise<void> {
  const { data, error } = await admin.from('posts').select('status').eq('assignment_id', assignmentId);
  if (error || !data?.length || data.some((p) => p.status !== 'failed')) return;
  const { data: back } = await admin
    .from('assignments')
    .update({ status: 'approved', publish_attempts: MAX_PUBLISH_ATTEMPTS, publish_claimed_at: new Date().toISOString() })
    .eq('id', assignmentId)
    .eq('status', 'posted')
    .is('post_url', null)
    .select('id');
  if (back?.length) await notify(assignmentId, 'post_failed');
}

async function reconcilePending(admin: Admin): Promise<void> {
  const apiKey = Deno.env.get('UPLOAD_POST_API_KEY');
  if (!apiKey) return;
  const { data } = await admin
    .from('posts')
    .select('id, assignment_id, platform, provider_post_id, assignments(company_id)')
    .eq('status', 'pending')
    .not('provider_post_id', 'is', null)
    .limit(40);
  const pending = (data ?? []) as unknown as PendingPost[];
  const byRequest = new Map<string, PendingPost[]>();
  for (const p of pending) {
    if (!p.provider_post_id) continue;
    byRequest.set(p.provider_post_id, [...(byRequest.get(p.provider_post_id) ?? []), p]);
  }
  for (const [requestId, posts] of byRequest) {
    try {
      const res = await fetch(
        `https://api.upload-post.com/api/uploadposts/status?request_id=${encodeURIComponent(requestId)}`,
        { headers: { Authorization: `Apikey ${apiKey}` } },
      );
      if (!res.ok) continue;
      const json = (await res.json()) as { status?: string; results?: StatusRow[] | Record<string, StatusRow> };
      const rows: StatusRow[] = Array.isArray(json.results)
        ? json.results
        : Object.entries(json.results ?? {}).map(([platform, r]) => ({ platform, ...r }));
      for (const post of posts) {
        const r = rows.find((x) => x.platform === post.platform);
        if (!r) continue;
        const state = (r.status ?? '').toLowerCase();
        const inFlight = ['processing', 'pending', 'queued', 'running', 'retrying'].includes(state);
        if (inFlight) continue;
        const posted = r.success === true || Boolean(r.post_url);
        const failed = !posted && (r.success === false || Boolean(r.error_message));
        if (!posted && !failed) continue;
        await admin
          .from('posts')
          .update({
            status: posted ? 'posted' : 'failed',
            post_url: r.post_url ?? null,
            // The go-live time: creator view pay counts 30 days from here.
            ...(posted ? { posted_at: new Date().toISOString() } : {}),
          })
          .eq('id', post.id);
        if (posted && post.assignment_id) await payOnLive(admin, post.assignment_id, post.id);
        // A platform that refused the post after the first minute: the reason is kept on the
        // post's assignment, so it is not only a silent 'failed' row.
        if (failed && post.assignment_id) {
          await admin
            .from('assignments')
            .update({ publish_error: `${post.platform}: ${(r.error_message ?? 'not posted').slice(0, 300)}` })
            .eq('id', post.assignment_id);
          await takeBackIfNowhere(admin, post.assignment_id);
        }
        if (posted && post.assignment_id && post.assignments && r.post_url) {
          await admin
            .from('assignments')
            .update({ post_url: r.post_url })
            .eq('id', post.assignment_id)
            .eq('company_id', post.assignments.company_id)
            .is('post_url', null);
        }
      }
    } catch (e) {
      console.error('publish-due reconcile error:', requestId, e);
    }
  }
}

/** Files a finished post no longer needs: raw takes, cuts and scratch. */
const DISPOSABLE = /(^draft-.*\.mp4$|-edited\.mp4$|-composited\.(mp4|png)$|-gs-\d+\.mp4$|-norm-\d+\.mp4$|\.graph$|\.text\d+$|-overlay\.ass$|^\d+-slide-\d+\.(jpe?g|png|heic|webp)$)/i;

/**
 * Deletes the raw takes and intermediate renders of assignments whose every
 * platform is posted, keeping the finished video and slides for playback.
 */
async function cleanPostedStorage(admin: Admin): Promise<void> {
  const { data } = await admin
    .from('assignments')
    .select('id, company_id, posts(status)')
    .eq('status', 'posted')
    .is('storage_cleaned_at', null)
    .limit(20);
  type Row = { id: string; company_id: string; posts: Array<{ status: string }> };
  for (const row of (data ?? []) as Row[]) {
    if (row.posts.length === 0 || row.posts.some((p) => p.status !== 'posted')) continue;
    const folder = `${row.company_id}/${row.id}`;
    try {
      const { data: files } = await admin.storage.from('videos').list(folder, { limit: 500 });
      const doomed = (files ?? [])
        .map((f) => f.name)
        .filter((name) => DISPOSABLE.test(name))
        .map((name) => `${folder}/${name}`);
      if (doomed.length > 0) await admin.storage.from('videos').remove(doomed);
      await admin
        .from('assignments')
        .update({ storage_cleaned_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('company_id', row.company_id);
    } catch (e) {
      console.error('publish-due cleanup error:', row.id, e);
    }
  }
}

/**
 * Removes what storage_sweep_list (migration 220) says is no longer needed:
 * the feed recordings of approved accounts, uploads nothing points at, brief
 * documents already written from, and Scout pictures (migration 222). An approved account then forgets the
 * paths, so nothing tries to play a file that is gone.
 */
async function sweepStorage(admin: Admin): Promise<void> {
  try {
    const { data, error } = await admin.rpc('storage_sweep_list', { p_limit: 500 });
    if (error) throw error;
    const byBucket = new Map<string, string[]>();
    for (const row of (data ?? []) as Array<{ bucket: string; name: string }>) {
      byBucket.set(row.bucket, [...(byBucket.get(row.bucket) ?? []), row.name]);
    }
    for (const [bucket, names] of byBucket) {
      for (let i = 0; i < names.length; i += 100) {
        const { error: removeError } = await admin.storage.from(bucket).remove(names.slice(i, i + 100));
        if (removeError) throw removeError;
      }
    }
    // Only after the files are gone; a failed removal leaves the paths for the next pass.
    const { error: clearError } = await admin
      .from('creator_accounts')
      .update({ instagram_recording_path: null, tiktok_recording_path: null, instagram_screenshot_path: null, tiktok_screenshot_path: null })
      .eq('status', 'approved')
      .or('instagram_recording_path.not.is.null,tiktok_recording_path.not.is.null,instagram_screenshot_path.not.is.null,tiktok_screenshot_path.not.is.null');
    if (clearError) throw clearError;
  } catch (e) {
    console.error('publish-due storage sweep error:', e instanceof Error ? e.message : e);
  }
}

async function notify(assignmentId: string, event: 'post_live' | 'post_failed'): Promise<void> {
  try {
    await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cron-secret': Deno.env.get('CRON_SECRET') ?? '',
      },
      body: JSON.stringify({ assignment_id: assignmentId, event }),
    });
  } catch (e) {
    console.error('publish-due notify error:', assignmentId, e);
  }
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  const admin = adminClient();
  const caller = await authenticate(req, admin);
  if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
  if (caller.kind === 'user' && caller.role !== 'campaign_manager') {
    return jsonResponse({ error: 'forbidden' }, 403);
  }

  try {
    const dueQuery = admin
      .from('assignments')
      .select('id, company_id, brief_id, creator_id, publish_at, publish_attempts, submissions:submission_id(render_status)')
      .eq('status', 'approved')
      .lte('publish_at', new Date().toISOString())
      .is('publish_claimed_at', null)
      // Out of tries is out of the line, whoever let go of the claim.
      .lt('publish_attempts', MAX_PUBLISH_ATTEMPTS);
    const scoped = caller.kind === 'user' ? dueQuery.eq('company_id', caller.companyId) : dueQuery;
    const { data: due, error } = await scoped
      .order('publish_attempts', { ascending: true })
      .order('publish_at', { ascending: true })
      .limit(10);
    if (error) throw new Error(error.message);
    const rows = (due ?? []) as unknown as DueRow[];

    const claimed: DueRow[] = [];
    // One post per company, one creator per brief and one post per creator
    // per sweep: the earliest claimant posts and the rest go on the next ticks.
    const open = inPostWindow();
    const companiesClaimedThisTick = new Set<string>();
    const briefsClaimedThisTick = new Set<string>();
    const creatorsClaimedThisTick = new Set<string>();
    for (const row of rows) {
      // Still due after close (a run of failures, an outage): the next posting day, never the middle of the night.
      if (!open) {
        await defer(admin, row);
        continue;
      }
      const blocked =
        companiesClaimedThisTick.has(row.company_id) ||
        (row.brief_id !== null && briefsClaimedThisTick.has(row.brief_id)) ||
        creatorsClaimedThisTick.has(row.creator_id);
      if (blocked) continue;
      if (await deferIfBriefRecentlyPosted(admin, row)) continue;
      if (await deferIfCreatorRecentlyPosted(admin, row)) continue;
      const { data: claimedRows } = await admin
        .from('assignments')
        .update({
          publish_claimed_at: new Date().toISOString(),
          publish_attempts: row.publish_attempts + 1,
        })
        .eq('id', row.id)
        .eq('company_id', row.company_id)
        .is('publish_claimed_at', null)
        .select('id');
      if (claimedRows && claimedRows.length > 0) {
        claimed.push(row);
        // Its video is not made yet: nothing goes out this tick, so it does not use up the turn of a post that is ready.
        if (['queued', 'rendering', 'failed'].includes(row.submissions?.render_status ?? '')) continue;
        companiesClaimedThisTick.add(row.company_id);
        if (row.brief_id) briefsClaimedThisTick.add(row.brief_id);
        creatorsClaimedThisTick.add(row.creator_id);
      }
    }

    // Upload-Post polling can take a minute per post; the cron client times
    // out at 10s, so the work runs after the response.
    EdgeRuntime.waitUntil(
      Promise.allSettled(
        claimed.map(async (row) => {
          const outcome = await publish(row.id);
          if (outcome.ok) {
            await notify(row.id, 'post_live');
            return;
          }
          console.error('publish-due post-approved error:', row.id, outcome.status, outcome.message);
          if (!outcome.ok && outcome.code?.startsWith('render_')) {
            await handleRenderGate(admin, row, outcome);
            return;
          }
          await recordFailure(admin, row, outcome);
        }),
      ),
    );

    // Posts left 'pending' when the approve-time poll ran out: ask Upload-Post
    // how each request ended and record the live URL or the failure. Then
    // free the storage of posts that are live everywhere.
    EdgeRuntime.waitUntil(flagDeadClaims(admin).catch((e) => console.error('publish-due dead claims error:', e)));
    EdgeRuntime.waitUntil(reconcilePending(admin).then(() => cleanPostedStorage(admin)).then(() => sweepStorage(admin)));

    return jsonResponse({ due: rows.length, claimed: claimed.length });
  } catch (e) {
    console.error('publish-due error:', e);
    return jsonResponse(
      { error: e instanceof Error ? e.message : 'publish-due failed' },
      500,
    );
  }
});
