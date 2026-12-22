// Setup nudges (migration 225). A creator who has not moved off a setup step
// is reminded: a day after it became the step in hand, again at three days and
// a last time at seven. The app says which step that is (report_setup_step),
// so the server never guesses, and a step that is waiting on someone else is
// left alone. The push names them, says the step with "!", and the tap opens
// Home, where that step is the one open with its button.
import type { adminClient } from '../_shared/wp8.ts';
import { type PushMessage, recipientsForProfiles, sendPushWithPrefs as sendPush } from '../_shared/push.ts';
import { creatorLink } from '../_shared/deep-link.ts';

type Admin = ReturnType<typeof adminClient>;

const HOUR_MS = 60 * 60 * 1000;
/** Hours on the same step before the first, second and third nudge. After the third, nothing more. */
export const NUDGE_AFTER_HOURS = [24, 72, 168] as const;

type Row = { creator_id: string; company_id: string | null; step: string; since: string; nudges: number };

/** The push for a step. `company` is the campaign's name, when the step belongs to one. */
export function nudgeFor(step: string, first: string, company: string | null): { title: string; body: string } | null {
  const who = first ? `${first}, ` : '';
  const cap = (s: string) => (who ? s : s.charAt(0).toUpperCase() + s.slice(1));
  switch (step) {
    case 'profile':
      return { title: `${who}${cap('finish your profile!')}`, body: 'Brands see it before they pick you. Click here to finish it' };
    // The ID check and the bank are not setup steps since 2026-12-08: they wait for the first cash out.
    // The call is not a step either. Nobody is reminded of them (an older build can still report them).
    case 'legal':
    case 'bank':
    case 'call':
      return null;
    case 'campaign':
      return { title: `${who}${cap('apply for your first campaign!')}`, body: 'Brands are looking for creators. Click here to see them' };
    case 'agreement':
      return { title: `${who}${cap('sign your agreement!')}`, body: `${company ?? 'Your campaign'} is waiting on you. Click here to sign` };
    case 'made':
      return { title: `${who}${cap('make your accounts!')}`, body: `A new TikTok and Instagram for ${company ?? 'your campaign'}. Click here to start` };
    case 'connect':
      return { title: `${who}${cap('connect your accounts!')}`, body: 'Your TikTok and Instagram. Click here to connect them' };
    case 'warmed':
      return { title: `${who}${cap('time to warm up your accounts!')}`, body: 'Two days of warming up and you can post. Click here to start' };
    case 'submit':
      return { title: `${who}${cap('upload your feeds!')}`, body: 'The last step before you start earning. Click here to upload' };
    default:
      return null;
  }
}

/** Which nudge is due for a row, 0 based, or null when none is. */
export function nudgeDue(row: Pick<Row, 'since' | 'nudges'>, now: number): number | null {
  const n = row.nudges;
  if (n < 0 || n >= NUDGE_AFTER_HOURS.length) return null;
  return now - Date.parse(row.since) >= NUDGE_AFTER_HOURS[n] * HOUR_MS ? n : null;
}

export async function sendSetupNudges(admin: Admin): Promise<{ setup_nudged: number; setup_pushes: number }> {
  const now = Date.now();
  // A creator who has not opened the app since joining has no step on file: the first one is filed for them (migration 277).
  const { error: seedError } = await admin.rpc('seed_setup_progress');
  if (seedError) console.error('seed_setup_progress failed', seedError.message);
  const { data, error } = await admin
    .from('creator_setup_progress')
    .select('creator_id, company_id, step, since, nudges')
    .eq('waiting', false)
    .lt('nudges', NUDGE_AFTER_HOURS.length)
    .lte('since', new Date(now - NUDGE_AFTER_HOURS[0] * HOUR_MS).toISOString())
    .limit(1000);
  if (error) throw new Error(error.message);
  const due = ((data ?? []) as Row[]).filter((r) => nudgeDue(r, now) !== null);
  if (due.length === 0) return { setup_nudged: 0, setup_pushes: 0 };

  const [{ data: people }, { data: companies }, { data: members }] = await Promise.all([
    admin.from('profiles').select('id, full_name').in('id', [...new Set(due.map((r) => r.creator_id))]),
    admin.from('companies').select('id, name').in('id', [...new Set(due.map((r) => r.company_id).filter((c): c is string => !!c))]),
    admin.from('company_members').select('profile_id, company_id').is('removed_at', null).in('profile_id', [...new Set(due.map((r) => r.creator_id))]),
  ]);
  const firstName = new Map((people ?? []).map((p) => [p.id as string, ((p.full_name as string | null) ?? '').trim().split(/\s+/)[0] ?? '']));
  const companyName = new Map((companies ?? []).map((c) => [c.id as string, (c.name as string | null) ?? '']));
  const member = new Set((members ?? []).map((m) => `${m.company_id}:${m.profile_id}`));
  const inCampaign = new Set((members ?? []).map((m) => m.profile_id as string));

  let nudged = 0;
  let pushes = 0;
  for (const row of due) {
    // No longer in that campaign: nothing to finish there.
    if (row.company_id && !member.has(`${row.company_id}:${row.creator_id}`)) continue;
    // Already in a campaign: "apply for your first campaign" is stale (the app has not opened to say so). The row goes.
    if (!row.company_id && row.step === 'campaign' && inCampaign.has(row.creator_id)) {
      await admin.from('creator_setup_progress').delete().eq('creator_id', row.creator_id).is('company_id', null).eq('step', 'campaign');
      continue;
    }
    const message = nudgeFor(row.step, firstName.get(row.creator_id) ?? '', row.company_id ? companyName.get(row.company_id) || null : null);
    if (!message) continue;
    // Claimed by the count, so two runs at once cannot both send.
    let claim = admin
      .from('creator_setup_progress')
      .update({ nudges: row.nudges + 1, nudged_at: new Date().toISOString() })
      .eq('creator_id', row.creator_id)
      .eq('step', row.step)
      .eq('nudges', row.nudges);
    claim = row.company_id ? claim.eq('company_id', row.company_id) : claim.is('company_id', null);
    const { data: claimed, error: claimError } = await claim.select('creator_id');
    if (claimError) throw new Error(claimError.message);
    if (!claimed?.length) continue;
    nudged += 1;
    const recipients = await recipientsForProfiles(admin, [row.creator_id]);
    pushes += await sendPush(admin, recipients, {
      title: message.title,
      body: message.body,
      // Before any campaign there is no company to file it under: the push still goes, and the tap opens Home.
      data: {
        event: 'setup_nudge',
        step: row.step,
        ...(row.company_id ? { company_id: row.company_id, deep_link: creatorLink(row.company_id, 'home') } : {}),
      } as PushMessage['data'],
    });
  }
  return { setup_nudged: nudged, setup_pushes: pushes };
}
