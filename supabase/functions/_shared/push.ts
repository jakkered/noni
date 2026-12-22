import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { MANAGER_MEMBER_ROLES } from './membership.ts';

/**
 * Every push carries company_id and deep_link (see deep-link.ts) so the app
 * can switch company before routing, and every push is also stored in
 * public.notifications for the cross-company feed.
 */
export type PushMessage = {
  title: string;
  body: string;
  data: Record<string, unknown> & {
    event: string;
    company_id: string;
    deep_link: string;
  };
};

export type Recipient = {
  profileId: string;
  token: string | null;
};

/** Stores one notification per recipient, then pushes to those with a token. */
export async function sendPush(
  admin: SupabaseClient,
  recipients: Recipient[],
  message: PushMessage,
): Promise<number> {
  const unique = new Map<string, Recipient>();
  for (const r of recipients) unique.set(r.profileId, r);
  const list = [...unique.values()];
  if (list.length === 0) return 0;

  const { error } = await admin.from('notifications').insert(
    list.map((r) => ({
      company_id: message.data.company_id,
      profile_id: r.profileId,
      event: message.data.event,
      title: message.title,
      body: message.body,
      deep_link: message.data.deep_link,
      data: message.data,
    })),
  );
  if (error) console.error('notification insert failed', error.message);

  // Every phone app the person uses (push_tokens, migration 276), not only the one that opened last.
  const tokens = await deviceTokens(admin, list.filter((r) => r.token).map((r) => ({ id: r.profileId, token: r.token })));
  if (tokens.length === 0) return 0;

  await expoSend(admin, tokens.map((to) => ({ to, title: message.title, body: message.body, sound: 'default', data: message.data })));
  return tokens.length;
}

/**
 * Every push token of these people: the one on the profile and any other phone
 * app of theirs (Noni from TestFlight and Noni in Expo Go hold different
 * tokens). A person with no token on the profile gets none. A read that fails
 * leaves the profile's own token.
 */
export async function deviceTokens(
  admin: SupabaseClient,
  people: { id: string; token: string | null }[],
): Promise<string[]> {
  const have = people.filter((p) => p.token);
  const out = new Set<string>(have.map((p) => p.token as string));
  if (have.length === 0) return [];
  const ids = [...new Set(have.map((p) => p.id))];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin.from('push_tokens').select('token').in('profile_id', ids.slice(i, i + 200));
    if (error) {
      console.error('push_tokens read failed', error.message);
      continue;
    }
    for (const row of data ?? []) if (row.token) out.add(row.token as string);
  }
  return [...out];
}

type ExpoMessage = { to: string; title: string; body: string; sound: 'default'; data: Record<string, unknown> };

/**
 * Sends to Expo, at most 100 messages a request. Without `sound` iOS delivers
 * silently. A token Expo says is gone is forgotten, and a push Expo refused is
 * logged with its reason. Throws when Expo refuses the whole request.
 */
export async function expoSend(admin: SupabaseClient, messages: ExpoMessage[]): Promise<void> {
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
    });
    if (!res.ok) {
      throw new Error(`expo push failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
    try {
      const json = (await res.json()) as { data?: { status?: string; id?: string; message?: string; details?: { error?: string } }[] };
      const gone: string[] = [];
      const tickets: { ticket_id: string | null; token: string; error: string | null; message: string | null; checked_at: string | null }[] = [];
      (json.data ?? []).forEach((ticket, n) => {
        const to = batch[n]?.to;
        if (!to) return;
        if (ticket?.status !== 'error') {
          // Taken by Expo. Whether the phone's own service took it is in the receipt (checkPushReceipts).
          if (ticket?.id) tickets.push({ ticket_id: ticket.id, token: to, error: null, message: null, checked_at: null });
          return;
        }
        console.error('expo push refused', ticket.details?.error ?? '', ticket.message ?? '');
        tickets.push({ ticket_id: null, token: to, error: ticket.details?.error ?? 'refused', message: (ticket.message ?? '').slice(0, 300), checked_at: new Date().toISOString() });
        if (ticket.details?.error === 'DeviceNotRegistered') gone.push(to);
      });
      if (tickets.length) {
        const { error } = await admin.from('push_tickets').insert(tickets);
        if (error) console.error('push_tickets insert failed', error.message);
      }
      if (gone.length) await forgetTokens(admin, gone);
    } catch (e) {
      console.error('expo ticket read failed', e);
    }
  }
}

async function forgetTokens(admin: SupabaseClient, gone: string[]): Promise<void> {
  await admin.from('push_tokens').delete().in('token', gone);
  await admin.from('profiles').update({ expo_push_token: null }).in('expo_push_token', gone);
}

/**
 * Reads the receipts of pushes sent a few minutes ago (migration 277). A push
 * that reached Apple or Google is forgotten. One that did not keeps its reason
 * in push_tickets and is logged, and a phone that no longer has the app loses
 * its token. Never throws: a reminder run goes on without it.
 */
export async function checkPushReceipts(admin: SupabaseClient): Promise<{ delivered: number; failed: number }> {
  let delivered = 0;
  let failed = 0;
  try {
    const now = Date.now();
    const { data, error } = await admin
      .from('push_tickets')
      .select('id, ticket_id, token')
      .is('checked_at', null)
      .not('ticket_id', 'is', null)
      .lte('created_at', new Date(now - 2 * 60_000).toISOString())
      .order('created_at', { ascending: true })
      .limit(900);
    if (error) throw new Error(error.message);
    const open = (data ?? []) as { id: string; ticket_id: string; token: string }[];
    for (let i = 0; i < open.length; i += 300) {
      const part = open.slice(i, i + 300);
      const res = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: part.map((t) => t.ticket_id) }),
      });
      if (!res.ok) throw new Error(`expo receipts failed: ${res.status}`);
      const json = (await res.json()) as { data?: Record<string, { status?: string; message?: string; details?: { error?: string } }> };
      const ok: string[] = [];
      const gone: string[] = [];
      for (const t of part) {
        const r = json.data?.[t.ticket_id];
        if (!r) continue;
        if (r.status === 'ok') {
          ok.push(t.id);
          continue;
        }
        failed += 1;
        const reason = r.details?.error ?? 'failed';
        console.error('expo push not delivered', reason, r.message ?? '');
        await admin.from('push_tickets').update({ error: reason, message: (r.message ?? '').slice(0, 300), checked_at: new Date().toISOString() }).eq('id', t.id);
        if (reason === 'DeviceNotRegistered') gone.push(t.token);
      }
      if (ok.length) await admin.from('push_tickets').delete().in('id', ok);
      delivered += ok.length;
      if (gone.length) await forgetTokens(admin, gone);
    }
    // Expo keeps a receipt a day: a ticket with none by then is dropped. A failure is kept two weeks.
    await admin.from('push_tickets').delete().is('checked_at', null).lt('created_at', new Date(now - 26 * 3_600_000).toISOString());
    await admin.from('push_tickets').delete().not('checked_at', 'is', null).lt('created_at', new Date(now - 14 * 24 * 3_600_000).toISOString());
  } catch (e) {
    console.error('push receipt check failed', e instanceof Error ? e.message : e);
  }
  return { delivered, failed };
}

/**
 * profiles.notification_prefs category per event. An event with no category
 * (billing, marketplace decisions) always pushes.
 */
export const PREF_CATEGORY: Partial<Record<string, string>> = {
  submitted: 'submissions',
  music_pending: 'submissions',
  account_submitted: 'submissions',
  approved: 'reviews',
  changes_requested: 'reviews',
  comment: 'reviews',
  music_approved: 'reviews',
  music_changes: 'reviews',
  account_decided: 'reviews',
  message: 'messages',
  manager_message: 'messages',
  post_live: 'live',
  published: 'live',
  streak_bonus: 'streaks',
  streak_progress: 'streaks',
  bounty_earned: 'earnings',
  views_earned: 'earnings',
  milestone: 'earnings',
  payout_sent: 'earnings',
  daily_posts: 'reminders',
  daily_posts_evening: 'reminders',
  daily_posts_last: 'reminders',
  fix_post: 'reminders',
  sign_agreement: 'reminders',
  due_today: 'reminders',
  slot_due: 'reminders',
  afternoon_nudge: 'reminders',
  posts_ready: 'reminders',
  account_warmup: 'reminders',
  warmup_done: 'reminders',
  stay_active: 'reminders',
};

/**
 * sendPush that respects each recipient's notification_prefs: everyone still
 * gets the row in the in-app feed, but a recipient who turned the event's
 * category off gets no push.
 */
export async function sendPushWithPrefs(
  admin: SupabaseClient,
  recipients: Recipient[],
  message: PushMessage,
): Promise<number> {
  const category = PREF_CATEGORY[message.data.event];
  if (!category || recipients.length === 0) return await sendPush(admin, recipients, message);
  const ids = [...new Set(recipients.map((r) => r.profileId))];
  const { data, error } = await admin.from('profiles').select('id, notification_prefs').in('id', ids);
  if (error) {
    console.error('notification prefs lookup failed', error.message);
    return await sendPush(admin, recipients, message);
  }
  const off = new Set(
    (data ?? [])
      .filter((p) => {
        const prefs = p.notification_prefs as Record<string, unknown> | null;
        return prefs !== null && typeof prefs === 'object' && prefs[category] === false;
      })
      .map((p) => p.id as string),
  );
  return await sendPush(
    admin,
    recipients.map((r) => (off.has(r.profileId) ? { ...r, token: null } : r)),
    message,
  );
}

/** Manager-side roles, matching the is_campaign_manager() SQL helper. */
export const MANAGER_ROLES = ['campaign_manager', 'company_admin', 'admin'];

type RosterRow = { id: string; expo_push_token: string | null };

function toRecipients(rows: RosterRow[] | null): Recipient[] {
  return (rows ?? []).map((r) => ({ profileId: r.id, token: r.expo_push_token ?? null }));
}

/** Managers of a company (membership based), minus excluded profile ids. */
export async function adminRecipients(
  admin: SupabaseClient,
  companyId: string,
  exclude?: Set<string>,
): Promise<Recipient[]> {
  const { data } = await admin
    .from('company_roster')
    .select('id, expo_push_token')
    .eq('company_id', companyId)
    .in('member_role', MANAGER_MEMBER_ROLES);
  return toRecipients(data as RosterRow[] | null).filter((r) => !exclude?.has(r.profileId));
}

/** Explicit profile id set. */
export async function recipientsForProfiles(
  admin: SupabaseClient,
  profileIds: string[],
): Promise<Recipient[]> {
  if (profileIds.length === 0) return [];
  const { data } = await admin
    .from('profiles')
    .select('id, expo_push_token')
    .in('id', profileIds);
  return toRecipients(data as RosterRow[] | null);
}

/** Profiles that muted a manager chat or a creator thread. */
export async function mutedProfileIds(
  admin: SupabaseClient,
  filter: { chatId?: string; creatorId?: string },
): Promise<Set<string>> {
  let query = admin.from('chat_mutes').select('profile_id');
  if (filter.chatId) query = query.eq('chat_id', filter.chatId);
  else if (filter.creatorId) query = query.eq('creator_id', filter.creatorId);
  else return new Set();
  const { data } = await query;
  return new Set((data ?? []).map((m) => m.profile_id as string));
}

/** One creator, only if they are a member of the company. */
export async function creatorRecipients(
  admin: SupabaseClient,
  creatorId: string,
  companyId: string,
): Promise<Recipient[]> {
  const { data } = await admin
    .from('company_roster')
    .select('id, expo_push_token')
    .eq('id', creatorId)
    .eq('company_id', companyId)
    .maybeSingle();
  return data ? toRecipients([data as RosterRow]) : [];
}
