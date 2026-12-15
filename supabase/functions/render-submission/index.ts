// Kicks the edit pass (stitch + overlays) for a submission right after the
// creator submits, so the admin reviews the finished video and Approve only
// posts it. Invoked by the creator on submit and by admins to retry a stuck
// or failed job. Responds as soon as the job is claimed; the heavy work
// continues in the background and lands in submissions.render_status.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleCors, jsonResponse } from '../_shared/wp8.ts';
import { assembleSubmission, type SubmissionRow } from '../_shared/assemble.ts';
import { assembleDocumentSubmission } from '../_shared/documentAssembly.ts';
import { parseEditDocument } from '../_shared/editDocument.ts';
import { MANAGER_MEMBER_ROLES, memberRole } from '../_shared/membership.ts';

declare const EdgeRuntime:
  | { waitUntil(promise: Promise<unknown>): void }
  | undefined;

type Body = {
  submission_id?: string;
  resume?: boolean;
  hop?: number;
  /**
   * Manager re-render after editing text or media placement: redo only the
   * overlay pass on the stored cut (or re-bake slides), never the stitch.
   */
  rerender?: boolean;
};

const MAX_HOPS = 5;

function serviceClient() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );
}

/** publish-due's attempt cap: a row at it stays claimed until released here. */
const MAX_PUBLISH_ATTEMPTS = 3;

/**
 * A post whose publish attempts ran out on the render gate stays claimed with
 * publish_error. A restarted or finished render releases it so publish-due
 * picks it up again. Only exhausted rows are touched: nothing is mid post on
 * them, and post-approved re-checks render_status under the next claim, so
 * nothing can post twice.
 */
async function releaseStuckPublish(
  admin: ReturnType<typeof serviceClient>,
  assignmentId: string | null,
): Promise<void> {
  if (!assignmentId) return;
  const { error } = await admin
    .from('assignments')
    .update({ publish_claimed_at: null, publish_attempts: 0, publish_error: null })
    .eq('id', assignmentId)
    .eq('status', 'approved')
    .not('publish_claimed_at', 'is', null)
    .gte('publish_attempts', MAX_PUBLISH_ATTEMPTS);
  if (error) console.error('render-submission publish release error:', assignmentId, error.message);
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  try {
    const body = (await req.json().catch(() => null)) as Body | null;
    if (!body?.submission_id) {
      return jsonResponse({ error: 'expected { submission_id }' }, 400);
    }

    const admin = serviceClient();

    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace('Bearer ', '');
    // The overlay pass is handed to a fresh invocation by this function
    // itself, authenticated with the service role key.
    const internal = token === serviceKey;
    const userId = internal
      ? null
      : (await admin.auth.getUser(token)).data?.user?.id ?? null;
    if (!internal && !userId) return jsonResponse({ error: 'unauthorized' }, 401);

    let platformAdmin = false;
    let isManager = internal;
    if (userId) {
      const { data: caller } = await admin
        .from('profiles')
        .select('role')
        .eq('id', userId)
        .maybeSingle();
      if (!caller) return jsonResponse({ error: 'forbidden' }, 403);
      platformAdmin = caller.role === 'admin';
      isManager = platformAdmin;
    }

    const { data: submission } = await admin
      .from('submissions')
      .select(
        'id, video_path, segment_paths, instagram_segment_paths, version, creator_id, assignment_id, task_id, render_status, overlay_render_id, audio_gain, slide_aspect, render_timeline, transcript, cues, edit_document',
      )
      .eq('id', body.submission_id)
      .maybeSingle();
    if (!submission) return jsonResponse({ error: 'submission not found' }, 404);

    // Resolve company and brief through the assignment or legacy task.
    let companyId: string | null = null;
    let briefId: string | null = null;
    let targetId: string | null = null;
    if (submission.assignment_id) {
      const { data: assignment } = await admin
        .from('assignments')
        .select('id, company_id, brief_id')
        .eq('id', submission.assignment_id)
        .maybeSingle();
      if (assignment) {
        companyId = assignment.company_id as string;
        briefId = (assignment.brief_id ?? null) as string | null;
        targetId = assignment.id as string;
      }
    } else if (submission.task_id) {
      const { data: task } = await admin
        .from('content_tasks')
        .select('id, company_id')
        .eq('id', submission.task_id)
        .maybeSingle();
      if (task) {
        companyId = task.company_id as string;
        targetId = task.id as string;
      }
    }
    if (!companyId || !targetId) {
      return jsonResponse({ error: 'submission not found' }, 404);
    }
    if (userId && !platformAdmin) {
      const role = await memberRole(admin, userId, companyId);
      if (!role) return jsonResponse({ error: 'submission not found' }, 404);
      isManager = MANAGER_MEMBER_ROLES.includes(role);
    }
    const isOwner = userId !== null && submission.creator_id === userId;
    if (!isOwner && !isManager) {
      return jsonResponse({ error: 'forbidden' }, 403);
    }

    const rerender = body.rerender === true && isManager;
    if (submission.render_status === 'ready' && !rerender) {
      return jsonResponse({ status: 'ready' });
    }
    // Photo submissions go through assembleSubmission too: it bakes the
    // admin's text boxes and inset pictures onto each slide.

    // Claim the job. The status filter is the lock: a second invoke while the
    // first is mid-flight ('rendering') becomes a no-op unless the caller is
    // an admin explicitly restarting a stuck job.
    const claimable = isOwner && !isManager
      ? ['queued', 'failed']
      : rerender
        ? ['queued', 'failed', 'rendering', 'ready']
        : ['queued', 'failed', 'rendering'];
    const claimedAt = new Date().toISOString();
    const { data: claimed } = await admin
      .from('submissions')
      .update({
        render_status: 'rendering',
        render_error: null,
        render_claimed_at: claimedAt,
      })
      .eq('id', submission.id)
      .in('render_status', claimable)
      .select('id')
      .maybeSingle();
    if (!claimed) {
      return jsonResponse({ status: submission.render_status as string });
    }
    const assignmentId = (submission.assignment_id ?? null) as string | null;
    // A restart (Retry render, or publish-due restarting a failed job) frees
    // a post that gave up waiting on this render.
    if (!rerender && !body.resume) await releaseStuckPublish(admin, assignmentId);

    if (submission.edit_document != null) {
      // The edit document says which stored cut still fits it (documentAssembly), so nothing is pointed at here. An
      // overlay job left by an earlier edit must not be picked up: only a resumed run carries its own on.
      if (!body.resume && submission.overlay_render_id) {
        submission.overlay_render_id = null;
        await admin.from('submissions').update({ overlay_render_id: null }).eq('id', submission.id);
      }
    } else if (rerender && typeof submission.video_path === 'string' && /\.mp4$/i.test(submission.video_path)) {
      // A manager re-render starts from the stored stitched cut so only the
      // overlay pass runs again; slides go back to the originals inside the
      // slideshow assembly on their own.
      const version = (submission.version as number | null) ?? 1;
      const folder = `${companyId}/${targetId}`;
      const editedPath = `${folder}/${version}-edited.mp4`;
      const { data: existing } = await admin.storage
        .from('videos')
        .list(folder, { search: `${version}-edited.mp4` });
      if (existing?.some((f) => f.name === `${version}-edited.mp4`)) {
        submission.video_path = editedPath;
        await admin
          .from('submissions')
          .update({ video_path: editedPath, overlay_render_id: null })
          .eq('id', submission.id);
      }
    }

    // Stitch and overlays each get their own invocation (and wall clock):
    // once the cut is stored this calls itself with resume and the next run
    // picks up from the cut, or from the overlay render still in flight.
    // hop caps the chain so a render that never finishes cannot loop.
    const hop = typeof body.hop === 'number' ? body.hop : 0;
    const handoff = hop >= MAX_HOPS
      ? undefined
      : async () => {
          const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/render-submission`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${serviceKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              submission_id: body.submission_id,
              resume: true,
              hop: hop + 1,
            }),
          });
          return res.ok;
        };

    // Studio submissions carry the creator's edit document; it drives the
    // whole render. Legacy submissions (null) keep the brief_segments path.
    const row = submission as unknown as SubmissionRow;
    // The job is claimed: any throw from here on must land as 'failed' so the
    // manager sees Retry, never a row stuck in 'rendering'. A submission with
    // an edit document never falls back to the brief_segments path, which
    // would render the untrimmed source files with no text.
    const markFailed = async (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('render-submission failed', submission.id, message);
      await admin
        .from('submissions')
        .update({ render_status: 'failed', render_error: message })
        .eq('id', submission.id)
        .eq('render_status', 'rendering')
        // Only this invocation's claim: a newer job a manager restarted (or
        // a resume hop) re-stamps render_claimed_at and must not be failed.
        .eq('render_claimed_at', claimedAt);
    };
    let start: () => ReturnType<typeof assembleSubmission>;
    try {
      const editDocument = row.edit_document != null ? parseEditDocument(row.edit_document) : null;
      if (row.edit_document != null && !editDocument) {
        throw new Error('edit document could not be read');
      }
      start = editDocument
        ? () => assembleDocumentSubmission({ admin, targetId, companyId, handoff, claimedAt }, row, editDocument)
        : () =>
            assembleSubmission({
              admin,
              submission: row,
              targetId,
              companyId,
              briefId,
              handoff,
            });
    } catch (error) {
      await markFailed(error);
      const message = error instanceof Error ? error.message : String(error);
      return jsonResponse({ status: 'failed', error: message }, 422);
    }
    const job = Promise.resolve()
      .then(start)
      .then(async (result) => {
        if (result.overlayWarning) console.warn(`render-submission: ${result.overlayWarning}`);
        if (result.deferred) return;
        const { data: fresh } = await admin
          .from('submissions')
          .select('render_status')
          .eq('id', submission.id)
          .maybeSingle();
        if (fresh?.render_status === 'ready') await releaseStuckPublish(admin, assignmentId);
      })
      // The assemblers record their own failures; this catches anything that
      // escaped them before the status was written.
      .catch(markFailed);

    if (typeof EdgeRuntime !== 'undefined') {
      EdgeRuntime.waitUntil(job);
      return jsonResponse({ status: 'rendering' }, 202);
    }
    await job;
    return jsonResponse({ status: 'done' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return jsonResponse({ error: message }, 500);
  }
});
