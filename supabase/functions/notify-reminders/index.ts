// Creator reminders, all in America/New_York hours, cron at :00 and :15.
//
// Creators on a campaign start their own posts, so nothing is scheduled for
// them ahead of time. They are reminded against the campaign's posts a day.
// The morning post reminder (11) fires at the creator's own hour, from the
// zone their phone saved (Eastern until it has); the rest are Eastern, since
// the posting window is: posts go out 10am to 9pm New York, and a post sent
// after 9pm is the next day's (migration 274).
//   11  daily_posts          nothing sent yet today
//   12  sign_agreement       accepted or invited, agreement still unsigned
//   13  fix_post             a post was sent back and is still waiting
//   16  daily_posts_evening  still short of today's posts: how many, and the pay
//   19  daily_posts_last     two hours before the window closes
//   17  setup_nudge          a setup step that has not moved in 1, 3 and 7 days (setupNudges.ts)
//   20  stay_active          every other day, accounts approved: scroll, like, comment
//
// Managers hear about it in the company's own time. At 19, while there is
// still time to ask: one push naming the creator when one is short of today's
// posts (it opens their messages), one with the count when several are (it
// opens Posts). At 10: a creator who has sent nothing for 2, 4 or 7 days.
//
// Posts a manager scheduled ahead (assignments with a campaign_id) keep the
// older reminders: due-today at 8–9, one per slot, a 4pm nudge. Account warm-up pushes fire in hour 14
// every 3 days starting 2026-09-28, only to creators whose warm-up is still
// open (no creator_accounts row yet, or sent back), with each company's own
// niche and search phrases in the body. Claims via creator_reminders insert
// so concurrent runs cannot double-send. One push per creator per kind per day.

import { adminClient, authenticate, handleCors, jsonResponse } from '../_shared/wp8.ts';
import {
  adminRecipients,
  checkPushReceipts,
  creatorRecipients,
  recipientsForProfiles,
  sendPushWithPrefs as sendPush,
} from '../_shared/push.ts';
import { creatorLink, managerLink } from '../_shared/deep-link.ts';
import { loadNiches, warmupPushBody } from '../_shared/brandVoice.ts';
import { sendSetupNudges } from './setupNudges.ts';

const INCOMPLETE = ['assigned', 'recorded', 'changes_requested'] as const;
type ReminderKind = 'due_today' | 'overdue';

const SLOT_HOURS: Record<number, readonly number[]> = {
  1: [12],
  2: [12, 18],
  3: [10, 14, 19],
};
const WARMUP_START = '2026-09-28';
const WARMUP_TITLE = 'Warm up account time!';

function isWarmupDay(today: string): boolean {
  const [sy, sm, sd] = WARMUP_START.split('-').map(Number);
  const [y, m, d] = today.split('-').map(Number);
  const diff = Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(sy, sm - 1, sd)) / 86_400_000,
  );
  return diff >= 0 && diff % 3 === 0;
}

type WarmupResult = {
  warmup_skipped?: boolean;
  warmup_reason?: string;
  warmup_claimed: number;
  warmup_pushes: number;
  warmup_day: string;
};

async function sendAccountWarmup(
  admin: ReturnType<typeof adminClient>,
  forceCadence: boolean,
): Promise<WarmupResult> {
  const today = todayInTz('America/New_York');
  if (!forceCadence && !isWarmupDay(today)) {
    return {
      warmup_skipped: true,
      warmup_reason: 'not a warmup day',
      warmup_claimed: 0,
      warmup_pushes: 0,
      warmup_day: today,
    };
  }

  const creators: { id: string; company_id: string; expo_push_token: string | null }[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await admin
      .from('company_roster')
      .select('id, company_id, expo_push_token')
      .eq('member_role', 'creator')
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    creators.push(...((data ?? []) as typeof creators));
    if (!data || data.length < pageSize) break;
  }

  // Warm-up is done once the proof is in review or approved; only creators
  // with no account row yet, or one sent back, still need the nudge.
  const doneWarmup = new Set<string>();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await admin
      .from('creator_accounts')
      .select('company_id, creator_id')
      .in('status', ['pending', 'approved'])
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as { company_id: string; creator_id: string }[]) {
      doneWarmup.add(`${row.company_id}:${row.creator_id}`);
    }
    if (!data || data.length < pageSize) break;
  }

  // Creators inside their 48 hour warm up get its own pushes (sendWarmupPings), not this one too.
  const { data: running } = await admin
    .from('creator_warmups')
    .select('company_id, creator_id')
    .gt('ends_at', new Date().toISOString());
  for (const r of (running ?? []) as { company_id: string; creator_id: string }[]) {
    doneWarmup.add(`${r.company_id}:${r.creator_id}`);
  }

  const claimed = new Map<string, { profileId: string; token: string | null }[]>();
  let warmupClaimed = 0;
  for (const creator of creators) {
    if (doneWarmup.has(`${creator.company_id}:${creator.id}`)) continue;
    const { error: claimError } = await admin.from('creator_reminders').insert({
      company_id: creator.company_id,
      creator_id: creator.id,
      kind: 'account_warmup',
      sent_on: today,
    });
    if (claimError) {
      if (claimError.code === '23505') continue;
      throw new Error(claimError.message);
    }
    warmupClaimed += 1;
    const list = claimed.get(creator.company_id) ?? [];
    list.push({ profileId: creator.id, token: creator.expo_push_token });
    claimed.set(creator.company_id, list);
  }

  let warmupPushes = 0;
  const niches = await loadNiches(admin, [...claimed.keys()]);
  for (const [companyId, recipients] of claimed) {
    const niche = niches.get(companyId);
    if (!niche) continue;
    warmupPushes += await sendPush(admin, recipients, {
      title: WARMUP_TITLE,
      body: warmupPushBody(niche),
      data: {
        event: 'account_warmup',
        company_id: companyId,
        deep_link: creatorLink(companyId, 'home'),
      },
    });
  }

  return {
    warmup_claimed: warmupClaimed,
    warmup_pushes: warmupPushes,
    warmup_day: today,
  };
}

function behindBody(count: number): string {
  if (count === 1) return '1 post overdue. Check in with them.';
  return `${count} posts overdue. Check in with them.`;
}

type AssignmentRow = {
  id: string;
  company_id: string;
  creator_id: string;
  scheduled_date: string;
  briefs: { title: string } | { title: string }[] | null;
};

function getNyHour(d = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  return Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
}

function todayInTz(tz: string, d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function briefTitle(row: AssignmentRow): string {
  const b = row.briefs;
  if (Array.isArray(b)) return b[0]?.title?.trim() || 'Untitled';
  return b?.title?.trim() || 'Untitled';
}

function dueTitle(streak: number): string {
  if (streak > 0) return `Keep your ${streak} day streak going`;
  return 'Today\'s post is ready';
}

function dueBody(count: number, firstTitle: string, streak: number): string {
  if (count === 1) {
    return streak > 0
      ? `Post ${firstTitle} today to keep your streak.`
      : `${firstTitle} is waiting for you.`;
  }
  return streak > 0
    ? `${count} posts today. Post them to keep your streak.`
    : `${count} posts are waiting for you today.`;
}

function overdueTitle(streak: number): string {
  if (streak > 0) return `Keep your ${streak} day streak going`;
  return 'You have a post to catch up on';
}

type DayAssignment = {
  id: string;
  company_id: string;
  creator_id: string;
  slot_index: number;
  status: string;
  briefs: { format: string } | { format: string }[] | null;
};

function briefFormat(row: DayAssignment): string {
  const b = row.briefs;
  if (Array.isArray(b)) return b[0]?.format ?? 'video';
  return b?.format ?? 'video';
}

function postLabel(format: string, videoRank: number): string {
  if (format === 'photo_carousel') return 'slideshow';
  if (videoRank <= 1) return 'first post';
  if (videoRank === 2) return 'second post';
  return 'third post';
}

function firstName(full: string | null): string {
  const name = full?.trim().split(/\s+/)[0];
  return name || 'Hey';
}

async function claimReminder(
  admin: ReturnType<typeof adminClient>,
  companyId: string,
  creatorId: string,
  kind: string,
  sentOn: string,
): Promise<boolean> {
  const { error } = await admin.from('creator_reminders').insert({
    company_id: companyId,
    creator_id: creatorId,
    kind,
    sent_on: sentOn,
  });
  if (error) {
    if (error.code === '23505') return false;
    throw new Error(error.message);
  }
  return true;
}

async function loadTodayAssignments(
  admin: ReturnType<typeof adminClient>,
): Promise<{ today: string; rows: DayAssignment[] }> {
  const today = todayInTz('America/New_York');
  const { data, error } = await admin
    .from('assignments')
    .select('id, company_id, creator_id, slot_index, status, briefs(format)')
    .eq('scheduled_date', today)
    .not('campaign_id', 'is', null);
  if (error) throw new Error(error.message);
  return { today, rows: (data ?? []) as DayAssignment[] };
}

function groupByCreator(rows: DayAssignment[]): Map<string, DayAssignment[]> {
  const grouped = new Map<string, DayAssignment[]>();
  for (const row of rows) {
    const key = `${row.company_id}:${row.creator_id}`;
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);
  }
  return grouped;
}

async function sendSlotReminders(
  admin: ReturnType<typeof adminClient>,
  hour: number,
): Promise<{ slot_claimed: number; slot_pushes: number }> {
  const { today, rows } = await loadTodayAssignments(admin);
  let slotClaimed = 0;
  let slotPushes = 0;
  for (const [, list] of groupByCreator(rows)) {
    const sorted = [...list].sort((a, b) => a.slot_index - b.slot_index);
    const total = Math.min(Math.max(sorted.length, 1), 3);
    const hours = SLOT_HOURS[total] ?? SLOT_HOURS[3];
    let videoRank = 0;
    for (let i = 0; i < sorted.length; i++) {
      const row = sorted[i];
      const format = briefFormat(row);
      if (format !== 'photo_carousel') videoRank += 1;
      const slotHour = hours[Math.min(i, hours.length - 1)];
      if (slotHour !== hour) continue;
      if (!INCOMPLETE.includes(row.status as (typeof INCOMPLETE)[number])) continue;
      if (row.slot_index > 2) continue;
      const claimed = await claimReminder(
        admin,
        row.company_id,
        row.creator_id,
        `slot_${row.slot_index}`,
        today,
      );
      if (!claimed) continue;
      slotClaimed += 1;
      const label = postLabel(format, videoRank);
      const recipients = await creatorRecipients(admin, row.creator_id, row.company_id);
      slotPushes += await sendPush(admin, recipients, {
        title: `It's time for your ${label}`,
        body: `It's time for your ${label}`,
        data: {
          event: 'slot_due',
          company_id: row.company_id,
          assignment_id: row.id,
          deep_link: creatorLink(row.company_id, 'assignment', row.id),
        },
      });
    }
  }
  return { slot_claimed: slotClaimed, slot_pushes: slotPushes };
}

async function sendAfternoonNudge(
  admin: ReturnType<typeof adminClient>,
): Promise<{ afternoon_claimed: number; afternoon_pushes: number }> {
  const { today, rows } = await loadTodayAssignments(admin);
  const open = rows.filter((row) =>
    INCOMPLETE.includes(row.status as (typeof INCOMPLETE)[number]),
  );
  const grouped = groupByCreator(open);
  const creatorIds = [...new Set(open.map((row) => row.creator_id))];
  const names = new Map<string, string>();
  if (creatorIds.length > 0) {
    const { data, error } = await admin
      .from('profiles')
      .select('id, full_name')
      .in('id', creatorIds);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      names.set(row.id as string, firstName(row.full_name as string | null));
    }
  }
  let afternoonClaimed = 0;
  let afternoonPushes = 0;
  for (const [, list] of grouped) {
    const first = list[0];
    const claimed = await claimReminder(
      admin,
      first.company_id,
      first.creator_id,
      'afternoon_nudge',
      today,
    );
    if (!claimed) continue;
    afternoonClaimed += 1;
    const name = names.get(first.creator_id) ?? 'Hey';
    const line = `${name}, don't forget about today's posts!`;
    const recipients = await creatorRecipients(admin, first.creator_id, first.company_id);
    afternoonPushes += await sendPush(admin, recipients, {
      title: line,
      body: line,
      data: {
        event: 'afternoon_nudge',
        company_id: first.company_id,
        assignment_id: first.id,
        deep_link: creatorLink(first.company_id, 'assignment', first.id),
      },
    });
  }
  return { afternoon_claimed: afternoonClaimed, afternoon_pushes: afternoonPushes };
}

async function sendPostsReady(
  admin: ReturnType<typeof adminClient>,
): Promise<{ ready_claimed: number; ready_pushes: number }> {
  const { today, rows } = await loadTodayAssignments(admin);
  const open = rows.filter((row) =>
    INCOMPLETE.includes(row.status as (typeof INCOMPLETE)[number]),
  );
  let readyClaimed = 0;
  let readyPushes = 0;
  for (const [, list] of groupByCreator(open)) {
    const first = [...list].sort((a, b) => a.slot_index - b.slot_index)[0];
    const claimed = await claimReminder(
      admin,
      first.company_id,
      first.creator_id,
      'posts_ready',
      today,
    );
    if (!claimed) continue;
    readyClaimed += 1;
    const recipients = await creatorRecipients(admin, first.creator_id, first.company_id);
    readyPushes += await sendPush(admin, recipients, {
      title: "Today's posts are ready",
      body: "Today's posts are ready",
      data: {
        event: 'posts_ready',
        company_id: first.company_id,
        assignment_id: first.id,
        deep_link: creatorLink(first.company_id, 'assignment', first.id),
      },
    });
  }
  return { ready_claimed: readyClaimed, ready_pushes: readyPushes };
}

// --- Campaign creators: posts they start themselves --------------------------

const DAILY_HOUR = 11;
const SIGN_HOUR = 12;
const FIX_HOUR = 13;
const SETUP_HOUR = 17;
const EVENING_HOUR = 16;
/** Managers, in the company's own time. */
const QUIET_HOUR = 10;
const MANAGER_HOUR = 19;
/** Two hours before the posting window closes (9pm New York). */
const LAST_HOUR = 19;
/** A company with no campaign card yet still expects the default 2 a day. */
const DEFAULT_POSTS_PER_DAY = 2;
const HOUR_MS = 3_600_000;

type Admin = ReturnType<typeof adminClient>;

async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < pageSize) break;
  }
  return out;
}

async function companyNames(admin: Admin, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const { data, error } = await admin.from('companies').select('id, name').in('id', ids);
  if (error) throw new Error(error.message);
  for (const c of data ?? []) names.set(c.id as string, ((c.name as string | null) ?? '').trim());
  return names;
}

type DailyCreator = { id: string; company_id: string; expo_push_token: string | null; full_name: string | null };
type DailyStatus = {
  creator: DailyCreator;
  /** The creator's own day and hour (their phone's zone, Eastern until the app has saved one). */
  today: string;
  hour: number;
  goal: number;
  /** Posts sent for review that are today's: sent today, or made or rolled forward for today. */
  sent: number;
  /** What a video post pays, in cents; null for a creator who is not paid. */
  payCents: number | null;
  /** Days in a row before today, of the days they were due to post, with nothing sent (up to 7); null when nobody knows when they started. */
  quietDays: number | null;
};

const FALLBACK_TZ = 'America/New_York';
const QUIET_LOOKBACK = 7;

function validTz(tz: string | null | undefined): string {
  const zone = tz?.trim();
  if (!zone) return FALLBACK_TZ;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return FALLBACK_TZ;
  }
}

function hourInTz(tz: string, d = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  return Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
}

/** A calendar day moved by whole days: '2026-12-05', -1 -> '2026-12-04'. */
function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + by)).toISOString().slice(0, 10);
}

/** 0 Sunday to 6 Saturday for a calendar day. */
function weekday(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Posts a day and the weekdays they are due on (null: every day). */
type Terms = { goal: number; days: Set<number> | null };

function postDaysOf(raw: unknown): Set<number> | null {
  if (!Array.isArray(raw)) return null;
  const days = new Set(raw.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6));
  return days.size === 0 || days.size === 7 ? null : days;
}

/**
 * Every creator with posts due today and how many they have sent: accounts
 * approved, start date reached, and nothing scheduled ahead for them today
 * (those get the slot reminders). A post counts once it is sent for review.
 * Each creator's day is their own: the zone their phone saved.
 */
async function loadDailyStatus(admin: Admin): Promise<DailyStatus[]> {
  const creators = await fetchAll<DailyCreator>(
    (from, to) =>
      admin
        .from('company_roster')
        .select('id, company_id, expo_push_token, full_name')
        // A manager who also creates here (can_create) is due the same posts.
        .or('member_role.eq.creator,can_create.eq.true')
        .range(from, to),
  );
  if (creators.length === 0) return [];

  // Posting is gated on account setup; the warm-up reminder covers the rest.
  const ready = new Map<string, string | null>();
  for (const r of await fetchAll<{ company_id: string; creator_id: string; decided_at: string | null }>((from, to) =>
    admin.from('creator_accounts').select('company_id, creator_id, decided_at').eq('status', 'approved').range(from, to),
  )) {
    ready.set(`${r.company_id}:${r.creator_id}`, r.decided_at);
  }

  const zones = new Map<string, string>();
  const ids = [...new Set(creators.map((c) => c.id))];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin.from('profiles').select('id, timezone').in('id', ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) zones.set(row.id as string, validTz(row.timezone as string | null));
  }

  // Posts a day and the weekdays they are due, from the company's campaign (the open one first).
  const listings = await fetchAll<{ company_id: string; posts_per_day_min: number | null; post_days: number[] | null; video_post_cents: number | null; status: string; updated_at: string }>(
    (from, to) =>
      admin.from('marketplace_listings').select('company_id, posts_per_day_min, post_days, video_post_cents, status, updated_at').range(from, to),
  );
  listings.sort(
    (a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.updated_at.localeCompare(a.updated_at),
  );
  const target = new Map<string, Terms>();
  const pay = new Map<string, number>();
  for (const l of listings) {
    if (target.has(l.company_id)) continue;
    target.set(l.company_id, { goal: l.posts_per_day_min ?? DEFAULT_POSTS_PER_DAY, days: postDaysOf(l.post_days) });
    if (typeof l.video_post_cents === 'number') pay.set(l.company_id, l.video_post_cents);
  }
  // Creators a company does not pay hear nothing about pay.
  const unpaid = new Set<string>();
  for (const r of await fetchAll<{ company_id: string; creator_id: string | null; full_name: string | null }>((from, to) =>
    admin.from('company_unpaid_creators').select('company_id, creator_id, full_name').range(from, to),
  )) {
    if (r.creator_id) unpaid.add(`${r.company_id}:${r.creator_id}`);
    if (r.full_name) unpaid.add(`${r.company_id}:${r.full_name.trim().toLowerCase()}`);
  }

  // What each creator signed comes first (agreements since migration 224 carry
  // posts a day and the days); the newest open agreement wins.
  const signed = new Map<string, Terms>();
  const signedPay = new Map<string, number>();
  for (const r of await fetchAll<{ company_id: string; creator_id: string; pay_terms: Record<string, unknown> | null }>((from, to) =>
    admin
      .from('signed_agreements')
      .select('company_id, creator_id, pay_terms, signed_at')
      .is('ended_at', null)
      .order('signed_at', { ascending: true })
      .range(from, to),
  )) {
    const t = r.pay_terms ?? {};
    if (typeof t.video_post_cents === 'number') signedPay.set(`${r.company_id}:${r.creator_id}`, t.video_post_cents);
    if (typeof t.posts_per_day_min !== 'number') continue;
    signed.set(`${r.company_id}:${r.creator_id}`, { goal: Math.max(1, t.posts_per_day_min), days: postDaysOf(t.post_days) });
  }

  // A signed creator who has not reached their start date is not due yet.
  const starts = new Map<string, string>();
  for (const r of await fetchAll<{ company_id: string; creator_id: string; start_date: string | null }>((from, to) =>
    admin
      .from('marketplace_applications')
      .select('company_id, creator_id, start_date')
      .eq('status', 'accepted')
      .not('start_date', 'is', null)
      .range(from, to),
  )) {
    if (r.start_date) starts.set(`${r.company_id}:${r.creator_id}`, r.start_date);
  }

  // Creators with posts scheduled ahead for today get the slot reminders.
  const eastern = todayInTz(FALLBACK_TZ);
  const scheduled = new Set(
    (
      await fetchAll<{ company_id: string; creator_id: string; scheduled_date: string }>((from, to) =>
        admin
          .from('assignments')
          .select('company_id, creator_id, scheduled_date')
          .gte('scheduled_date', shiftDay(eastern, -1))
          .lte('scheduled_date', shiftDay(eastern, 1))
          .not('campaign_id', 'is', null)
          .range(from, to),
      )
    ).map((r) => `${r.company_id}:${r.creator_id}:${r.scheduled_date}`),
  );

  // Posts sent, by the creator's own day, back far enough to see who has gone quiet.
  type SentPost = { company_id: string; creator_id: string; post_day: string | null };
  type Sent = { assignment_id: string | null; created_at: string; assignments: SentPost | SentPost[] | null };
  const recent = await fetchAll<Sent>((from, to) =>
    admin
      .from('submissions')
      // assignments also points back at submissions, so the embed names its key.
      .select('assignment_id, created_at, assignments!submissions_assignment_id_fkey!inner(company_id, creator_id, post_day)')
      .gte('created_at', new Date(Date.now() - (QUIET_LOOKBACK + 2) * 24 * HOUR_MS).toISOString())
      .range(from, to),
  );
  recent.sort((x, y) => x.created_at.localeCompare(y.created_at));
  const sentOn = new Map<string, Map<string, Set<string>>>();
  for (const row of recent) {
    if (!row.assignment_id) continue;
    const a = Array.isArray(row.assignments) ? row.assignments[0] : row.assignments;
    if (!a) continue;
    const key = `${a.company_id}:${a.creator_id}`;
    const sentDay = todayInTz(zones.get(a.creator_id) ?? FALLBACK_TZ, new Date(row.created_at));
    // A post made for a later day, or sent after the window closed, is that day's post (the app counts the same way).
    const day = a.post_day && a.post_day > sentDay ? a.post_day : sentDay;
    const days = sentOn.get(key) ?? new Map<string, Set<string>>();
    // A post sent again after changes is one post, on the day it now counts for.
    for (const set of days.values()) set.delete(row.assignment_id);
    days.set(day, (days.get(day) ?? new Set<string>()).add(row.assignment_id));
    sentOn.set(key, days);
  }

  const out: DailyStatus[] = [];
  for (const creator of creators) {
    const key = `${creator.company_id}:${creator.id}`;
    if (!ready.has(key)) continue;
    const tz = zones.get(creator.id) ?? FALLBACK_TZ;
    const today = todayInTz(tz);
    const start = starts.get(key) ?? null;
    if ((start && start > today) || scheduled.has(`${key}:${today}`)) continue;
    const campaign = target.get(creator.company_id);
    const own = signed.get(key);
    // The days signed for, less any day the campaign no longer posts on: nobody is reminded on a day off.
    const ownDays = own?.days && campaign?.days ? new Set([...own.days].filter((d) => campaign.days!.has(d))) : (own?.days ?? null);
    const terms = own ? { goal: own.goal, days: ownDays && ownDays.size ? ownDays : (campaign?.days ?? own.days) } : (campaign ?? { goal: DEFAULT_POSTS_PER_DAY, days: null });
    // Not a day this creator posts on (a Monday to Friday campaign at the weekend): nothing is due.
    if (terms.days && !terms.days.has(weekday(today))) continue;
    const days = sentOn.get(key);
    // Days in a row with nothing sent. Only days they were due to post count, and never
    // further back than they have been able to post.
    const decided = ready.get(key);
    const since = [start, decided ? todayInTz(tz, new Date(decided)) : null].filter((d): d is string => !!d).sort().pop() ?? null;
    let quiet = 0;
    for (let back = 1; back <= QUIET_LOOKBACK + 2 && quiet < QUIET_LOOKBACK; back++) {
      const day = shiftDay(today, -back);
      if (since && day < since) break;
      if (terms.days && !terms.days.has(weekday(day))) continue;
      if (days?.get(day)?.size) break;
      quiet += 1;
    }
    out.push({
      creator,
      today,
      hour: hourInTz(tz),
      goal: terms.goal,
      sent: days?.get(today)?.size ?? 0,
      payCents: unpaid.has(key) || unpaid.has(`${creator.company_id}:${(creator.full_name ?? '').trim().toLowerCase()}`) ? null : (signedPay.get(key) ?? pay.get(creator.company_id) ?? null),
      quietDays: since ? quiet : null,
    });
  }
  return out;
}

/**
 * Creators short of their campaign's posts for today. Morning (11, their own
 * hour) goes to those who have sent nothing. The afternoon one (16 Eastern)
 * says how many are left and, on the last one, what it pays. The last call
 * (19 Eastern) is two hours before the posting window closes.
 */
async function sendDailyPosts(
  admin: Admin,
  status: DailyStatus[],
  when: 'morning' | 'evening' | 'last',
  force: boolean,
): Promise<{ claimed: number; pushes: number }> {
  const kind = when === 'evening' ? 'daily_posts_evening' : when === 'last' ? 'daily_posts_last' : 'daily_posts';
  const at = when === 'evening' ? EVENING_HOUR : when === 'last' ? LAST_HOUR : DAILY_HOUR;
  // The window is New York's, so the two that count down to it are too.
  const hour = when === 'morning' ? null : getNyHour();
  const due = status.filter((s) => (force || (hour ?? s.hour) === at) && s.sent < s.goal && !(when === 'morning' && s.sent > 0));
  if (due.length === 0) return { claimed: 0, pushes: 0 };

  const names = await companyNames(admin, [...new Set(due.map((s) => s.creator.company_id))]);
  let claimed = 0;
  let pushes = 0;
  for (const { creator, goal, sent, today, payCents } of due) {
    if (!(await claimReminder(admin, creator.company_id, creator.id, kind, today))) continue;
    claimed += 1;
    // Same voice as the older reminders: first name, one line, title and body alike.
    const name = firstName(creator.full_name);
    const company = names.get(creator.company_id);
    const left = goal - sent;
    const line = when === 'last'
      ? `You have 2 more hours to submit your ${left === 1 ? 'last post' : 'posts'} for the day!`
      : when === 'evening'
        ? left === 1
          ? "Don't forget your last post for the day!"
          : `Don't forget your ${left} posts for the day!`
        : company
          ? `${name}, it's time for today's ${company} posts!`
          : `${name}, it's time for today's posts!`;
    // The last post of the day, with what it pays (the owner's line, 2026-12-11).
    const dollars = payCents && payCents > 0 ? `$${payCents % 100 === 0 ? payCents / 100 : (payCents / 100).toFixed(2)}` : null;
    const more = when === 'evening' && left === 1 && dollars ? `${dollars} minimum for 2 minutes of your time!` : line;
    pushes += await sendPush(admin, [{ profileId: creator.id, token: creator.expo_push_token }], {
      title: line,
      body: more,
      data: {
        event: kind,
        company_id: creator.company_id,
        deep_link: creatorLink(creator.company_id, 'home'),
      },
    });
  }
  return { claimed, pushes };
}

/** him, her or them, from the creator's profile. */
async function pronounFor(admin: Admin, creatorId: string): Promise<string> {
  const { data } = await admin.from('creator_profiles').select('gender').eq('user_id', creatorId).maybeSingle();
  const gender = ((data?.gender as string | null) ?? '').toLowerCase();
  return gender === 'male' ? 'him' : gender === 'female' ? 'her' : 'them';
}

/** Each company's hour right now: its own zone when it set one, Eastern otherwise. */
async function companyHours(admin: Admin, ids: string[]): Promise<Map<string, number>> {
  const hours = new Map<string, number>();
  if (ids.length === 0) return hours;
  const { data, error } = await admin.from('companies').select('id, settings').in('id', ids);
  if (error) throw new Error(error.message);
  for (const c of data ?? []) {
    const settings = (c.settings ?? {}) as { timezone?: string };
    hours.set(c.id as string, hourInTz(validTz(settings.timezone)));
  }
  return hours;
}

/**
 * Tells a company's managers about creators, once each a day: one creator is
 * named and the tap opens their messages; several are counted and the tap
 * opens Posts, where each one's week is laid out. Each creator is claimed, so
 * a second run the same day only speaks up about someone new.
 */
async function tellManagers(
  admin: Admin,
  list: DailyStatus[],
  kind: 'creator_behind' | 'creator_quiet',
  one: (s: DailyStatus, name: string) => string,
  many: (count: number) => string,
): Promise<{ creators: number; pushes: number }> {
  const byCompany = new Map<string, DailyStatus[]>();
  for (const s of list) {
    if (!(await claimReminder(admin, s.creator.company_id, s.creator.id, kind, s.today))) continue;
    byCompany.set(s.creator.company_id, [...(byCompany.get(s.creator.company_id) ?? []), s]);
  }
  let creators = 0;
  let pushes = 0;
  for (const [companyId, rows] of byCompany) {
    creators += rows.length;
    // A manager who also creates here is not told about themselves.
    const recipients = await adminRecipients(admin, companyId, rows.length === 1 ? new Set([rows[0].creator.id]) : undefined);
    if (recipients.length === 0) continue;
    if (rows.length === 1) {
      const creator = rows[0].creator;
      pushes += await sendPush(admin, recipients, {
        title: one(rows[0], creator.full_name?.trim() || 'A creator'),
        body: `Click here to message ${await pronounFor(admin, creator.id)}`,
        data: {
          event: 'creator_behind',
          company_id: companyId,
          creator_id: creator.id,
          deep_link: managerLink(companyId, 'chat', creator.id),
        },
      });
      continue;
    }
    pushes += await sendPush(admin, recipients, {
      title: many(rows.length),
      body: 'Click here to see who',
      data: {
        event: 'creators_behind',
        company_id: companyId,
        deep_link: managerLink(companyId, 'posts'),
      },
    });
  }
  return { creators, pushes };
}

/** Managers at 19, the company's time: who is short of today's posts, while there is still an evening to ask. */
async function sendManagersBehind(admin: Admin, status: DailyStatus[], force: boolean): Promise<{ behind_creators: number; behind_pushes: number }> {
  const short = status.filter((s) => s.sent < s.goal);
  const hours = await companyHours(admin, [...new Set(short.map((s) => s.creator.company_id))]);
  const r = await tellManagers(
    admin,
    short.filter((s) => force || hours.get(s.creator.company_id) === MANAGER_HOUR),
    'creator_behind',
    (s, name) => {
      const left = s.goal - s.sent;
      return s.sent === 0 ? `${name} hasn't posted today!` : `${name} has ${left} more ${left === 1 ? 'post' : 'posts'} to send today!`;
    },
    (n) => `${n} creators are behind on today's posts!`,
  );
  return { behind_creators: r.creators, behind_pushes: r.pushes };
}

/** Days of silence a manager hears about: the second, the fourth and a week. */
const QUIET_DAYS = [2, 4, 7];

/** Managers at 10, the company's time: a creator who has sent nothing for days, today included so far. */
async function sendManagersQuiet(admin: Admin, status: DailyStatus[], force: boolean): Promise<{ quiet_creators: number; quiet_pushes: number }> {
  const quiet = status.filter((s) => s.sent === 0 && s.quietDays !== null && QUIET_DAYS.includes(s.quietDays));
  const hours = await companyHours(admin, [...new Set(quiet.map((s) => s.creator.company_id))]);
  const r = await tellManagers(
    admin,
    quiet.filter((s) => force || hours.get(s.creator.company_id) === QUIET_HOUR),
    'creator_quiet',
    (s, name) => `${name} hasn't posted in ${s.quietDays} days!`,
    (n) => `${n} creators have gone quiet!`,
  );
  return { quiet_creators: r.creators, quiet_pushes: r.pushes };
}

/**
 * Stay active: creators already posting (accounts approved) get a friendly
 * nudge at 8pm Eastern every other day to scroll, like, comment, save and
 * search on their accounts, because active accounts get their videos shown
 * to more people. Lines rotate per creator so two sends in a row differ.
 */
const ACTIVE_HOUR = 20;
const ACTIVE_START = '2026-12-02';

type ActiveLine = { title: (name: string) => string; body: (search: string | null) => string };

const ACTIVE_LINES: ActiveLine[] = [
  {
    title: (n) => `${n}, your For You page misses you!`,
    body: () => 'Scroll, like and comment for 10 minutes so your next video gets more views!',
  },
  {
    title: (n) => `Quick scroll time, ${n}!`,
    body: (q) =>
      q
        ? `Search ${q} and like a few posts. Active accounts get shown to more people!`
        : 'Like a few posts and leave a comment. Active accounts get shown to more people!',
  },
  {
    title: (n) => `${n}, keep your accounts warm!`,
    body: () => '10 minutes of scrolling, liking and saving means more views and more money!',
  },
  {
    title: (n) => `Your accounts want some love, ${n}!`,
    body: () => 'Like, comment and save a few posts. The more active you are, the more your videos get seen!',
  },
  {
    title: (n) => `${n}, time for a 10 minute scroll!`,
    body: (q) =>
      q
        ? `Search ${q}, save a couple posts and leave a comment. More views, more pay!`
        : 'Save a couple posts and leave a comment. More views, more pay!',
  },
  {
    title: (n) => `Don't let your accounts go quiet, ${n}!`,
    body: () => 'A quick scroll on TikTok and Instagram today helps your videos get pushed out!',
  },
];

function dayIndex(day: string, start: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(sy, sm - 1, sd)) / 86_400_000);
}

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

export function activeLine(creatorId: string, day: string): ActiveLine {
  const send = Math.floor(dayIndex(day, ACTIVE_START) / 2);
  return ACTIVE_LINES[(hashId(creatorId) + send) % ACTIVE_LINES.length];
}

async function sendStayActive(
  admin: Admin,
  force: boolean,
): Promise<{ active_skipped?: boolean; active_claimed: number; active_pushes: number }> {
  const today = todayInTz('America/New_York');
  const index = dayIndex(today, ACTIVE_START);
  if (!force && (index < 0 || index % 2 !== 0)) {
    return { active_skipped: true, active_claimed: 0, active_pushes: 0 };
  }

  const ready = new Set(
    (
      await fetchAll<{ company_id: string; creator_id: string }>((from, to) =>
        admin.from('creator_accounts').select('company_id, creator_id').eq('status', 'approved').range(from, to),
      )
    ).map((r) => `${r.company_id}:${r.creator_id}`),
  );
  if (ready.size === 0) return { active_claimed: 0, active_pushes: 0 };

  const creators = await fetchAll<{ id: string; company_id: string; expo_push_token: string | null; full_name: string | null }>(
    (from, to) =>
      admin
        .from('company_roster')
        .select('id, company_id, expo_push_token, full_name')
        // A manager who also creates here (can_create) is due the same posts.
        .or('member_role.eq.creator,can_create.eq.true')
        .range(from, to),
  );

  // One push per person, even when they create for several companies.
  const picked = new Map<string, (typeof creators)[number]>();
  for (const c of creators) {
    if (!ready.has(`${c.company_id}:${c.id}`) || picked.has(c.id)) continue;
    picked.set(c.id, c);
  }

  const niches = await loadNiches(admin, [...new Set([...picked.values()].map((c) => c.company_id))]);
  let claimed = 0;
  let pushes = 0;
  for (const creator of picked.values()) {
    if (!(await claimReminder(admin, creator.company_id, creator.id, 'stay_active', today))) continue;
    claimed += 1;
    const phrase = niches.get(creator.company_id)?.searchPhrases[0];
    const line = activeLine(creator.id, today);
    pushes += await sendPush(admin, [{ profileId: creator.id, token: creator.expo_push_token }], {
      title: line.title(firstName(creator.full_name)),
      body: line.body(phrase ? `"${phrase}"` : null),
      data: {
        event: 'stay_active',
        company_id: creator.company_id,
        deep_link: creatorLink(creator.company_id, 'home'),
      },
    });
  }
  return { active_claimed: claimed, active_pushes: pushes };
}

/** The 48 hour warm up's pushes, in turn: short, the owner's voice, first name and a "!". */
const WARMUP_PINGS: { title: (n: string) => string; body: string }[] = [
  { title: (n) => `${n}, warm up time!`, body: 'Spend 15 to 20 minutes on TikTok. Watch videos all the way through, like, comment and save.' },
  { title: (n) => `Quick warm up, ${n}!`, body: 'Open Instagram for 15 to 20 minutes. Watch reels all the way through, like, comment and save.' },
  { title: (n) => `${n}, follow a few accounts!`, body: 'Follow a few more accounts in your niche on TikTok and Instagram. You need 20 before you post.' },
  { title: (n) => `Warm up break, ${n}!`, body: 'Scroll your For You page for 15 to 20 minutes. More views, more pay!' },
];

/**
 * Creators in their 48 hour warm up (migration 214): each run sends one push
 * when the next of their random daytime moments has passed, and one when the
 * 48 hours are up. Each is claimed on the row first, so two runs never both send.
 */
async function sendWarmupPings(admin: Admin): Promise<{ warmup_pings: number; warmup_done: number }> {
  const now = new Date();
  const { data, error } = await admin
    .from('creator_warmups')
    .select('company_id, creator_id, ends_at, ping_times, pings_sent, done_sent')
    .eq('done_sent', false);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { company_id: string; creator_id: string; ends_at: string; ping_times: string[]; pings_sent: number; done_sent: boolean }[];
  if (rows.length === 0) return { warmup_pings: 0, warmup_done: 0 };

  const roster = await fetchAll<{ id: string; company_id: string; expo_push_token: string | null; full_name: string | null }>((from, to) =>
    admin
      .from('company_roster')
      .select('id, company_id, expo_push_token, full_name')
      .in('id', [...new Set(rows.map((r) => r.creator_id))])
      .range(from, to),
  );
  const who = new Map(roster.map((r) => [`${r.company_id}:${r.id}`, r] as const));

  let pings = 0;
  let done = 0;
  for (const row of rows) {
    const person = who.get(`${row.company_id}:${row.creator_id}`);
    const name = firstName(person?.full_name ?? null);
    const to = [{ profileId: row.creator_id, token: person?.expo_push_token ?? null }];
    const link = creatorLink(row.company_id, 'home');

    if (Date.parse(row.ends_at) <= now.getTime()) {
      const { data: claimed } = await admin
        .from('creator_warmups')
        .update({ done_sent: true })
        .eq('company_id', row.company_id)
        .eq('creator_id', row.creator_id)
        .eq('done_sent', false)
        .select('creator_id');
      if (!claimed || claimed.length === 0) continue;
      done += await sendPush(admin, to, {
        title: `You're warmed up, ${name}!`,
        // The 48 hours are up: the next step on their list is the feeds.
        body: 'Time to upload your feeds!',
        data: { event: 'warmup_done', company_id: row.company_id, deep_link: link },
      });
      continue;
    }

    const due = (row.ping_times ?? []).filter((t) => Date.parse(t) <= now.getTime()).length;
    if (due <= row.pings_sent) continue;
    const { data: claimed } = await admin
      .from('creator_warmups')
      .update({ pings_sent: due })
      .eq('company_id', row.company_id)
      .eq('creator_id', row.creator_id)
      .eq('pings_sent', row.pings_sent)
      .select('creator_id');
    if (!claimed || claimed.length === 0) continue;
    const line = WARMUP_PINGS[row.pings_sent % WARMUP_PINGS.length];
    pings += await sendPush(admin, to, {
      title: line.title(name),
      body: line.body,
      data: { event: 'account_warmup', company_id: row.company_id, deep_link: link },
    });
  }
  return { warmup_pings: pings, warmup_done: done };
}

/** A post sent back at least 12 hours ago and still not redone. Stops after 5 days. */
async function sendFixPost(admin: Admin): Promise<{ fix_claimed: number; fix_pushes: number }> {
  const today = todayInTz('America/New_York');
  const { data: open, error } = await admin
    .from('assignments')
    .select('id, company_id, creator_id, submission_id')
    .eq('status', 'changes_requested')
    .not('submission_id', 'is', null);
  if (error) throw new Error(error.message);
  const rows = (open ?? []) as { id: string; company_id: string; creator_id: string; submission_id: string }[];
  if (rows.length === 0) return { fix_claimed: 0, fix_pushes: 0 };

  const { data: events, error: eventsError } = await admin
    .from('review_events')
    .select('submission_id, created_at')
    .eq('action', 'changes_requested')
    .in('submission_id', rows.map((r) => r.submission_id));
  if (eventsError) throw new Error(eventsError.message);
  const askedAt = new Map<string, number>();
  for (const e of events ?? []) {
    const at = new Date(e.created_at as string).getTime();
    const id = e.submission_id as string;
    if (at > (askedAt.get(id) ?? 0)) askedAt.set(id, at);
  }

  const now = Date.now();
  const byCreator = new Map<string, typeof rows>();
  for (const row of rows) {
    const at = askedAt.get(row.submission_id);
    if (!at || now - at < 12 * HOUR_MS || now - at > 5 * 24 * HOUR_MS) continue;
    const key = `${row.company_id}:${row.creator_id}`;
    byCreator.set(key, [...(byCreator.get(key) ?? []), row]);
  }

  let claimed = 0;
  let pushes = 0;
  for (const list of byCreator.values()) {
    const first = list[0];
    if (!(await claimReminder(admin, first.company_id, first.creator_id, 'fix_post', today))) continue;
    claimed += 1;
    const recipients = await creatorRecipients(admin, first.creator_id, first.company_id);
    pushes += await sendPush(admin, recipients, {
      title: "Don't forget your changes!",
      body: list.length === 1
        ? 'Your post needs another take. Open it to see the notes.'
        : `${list.length} posts need another take. Open them to see the notes.`,
      data: {
        event: 'fix_post',
        company_id: first.company_id,
        assignment_id: first.id,
        deep_link: creatorLink(first.company_id, 'assignment', first.id),
      },
    });
  }
  return { fix_claimed: claimed, fix_pushes: pushes };
}

/** Accepted or invited at least 20 hours ago and the agreement is still unsigned. Stops after 4 days. */
async function sendSignAgreement(admin: Admin): Promise<{ sign_claimed: number; sign_pushes: number }> {
  const today = todayInTz('America/New_York');
  const { data, error } = await admin
    .from('marketplace_applications')
    .select('id, listing_id, company_id, creator_id, status, updated_at')
    .in('status', ['offered', 'invited'])
    .is('signed_at', null)
    .lte('updated_at', new Date(Date.now() - 20 * HOUR_MS).toISOString())
    .gte('updated_at', new Date(Date.now() - 4 * 24 * HOUR_MS).toISOString());
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { id: string; listing_id: string; company_id: string; creator_id: string; status: string }[];
  if (rows.length === 0) return { sign_claimed: 0, sign_pushes: 0 };

  const names = await companyNames(admin, [...new Set(rows.map((r) => r.company_id))]);
  let claimed = 0;
  let pushes = 0;
  for (const row of rows) {
    if (!(await claimReminder(admin, row.company_id, row.creator_id, 'sign_agreement', today))) continue;
    claimed += 1;
    const company = names.get(row.company_id) || 'A company';
    // Not a member of the company until they sign, so no roster lookup.
    const recipients = await recipientsForProfiles(admin, [row.creator_id]);
    pushes += await sendPush(admin, recipients, {
      title: row.status === 'invited' ? `${company} invited you!` : `${company} accepted you!`,
      body: 'Sign your agreement, time to start earning!',
      data: {
        event: 'sign_agreement',
        company_id: row.company_id,
        listing_id: row.listing_id,
        application_id: row.id,
        deep_link: `noni://creator/${row.company_id}/market/${row.listing_id}`,
      },
    });
  }
  return { sign_claimed: claimed, sign_pushes: pushes };
}

function overdueBody(count: number, streak: number): string {
  if (count === 1) {
    return streak > 0
      ? 'One post is overdue. Post it to keep your streak.'
      : 'One post is overdue. Open it to catch up.';
  }
  return streak > 0
    ? `${count} posts are overdue. Post them to keep your streak.`
    : `${count} posts are overdue. Open them to catch up.`;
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

  let force = false;
  let warmupForce = false;
  let ready = false;
  // Manual run of one campaign reminder, whatever the hour: daily | evening | last | managers | quiet | sign | fix | active.
  let run: string | null = null;
  try {
    const body = (await req.json()) as { force?: boolean; warmup?: boolean; ready?: boolean; run?: string };
    run = typeof body.run === 'string' ? body.run : null;
    force = body.force === true;
    warmupForce = body.warmup === true;
    ready = body.ready === true;
  } catch {
    // empty body from cron is fine
  }

  const nyHour = getNyHour();
  const inWindow = nyHour === 8 || nyHour === 9;

  try {
    // Every run: did the pushes sent earlier reach the phones (push_tickets, migration 277).
    const receipts = await checkPushReceipts(admin);
    if (receipts.failed) console.error('pushes not delivered', receipts.failed);

    if (ready) {
      const readyResult = await sendPostsReady(admin);
      return jsonResponse({ ...readyResult, ny_hour: nyHour });
    }

    const slotResult = await sendSlotReminders(admin, nyHour);
    const afternoonResult = nyHour === 16 ? await sendAfternoonNudge(admin) : null;
    // Who has posts due today and what they have sent: read once, each reminder picks its own hour from it.
    const daily = await loadDailyStatus(admin);
    const campaignResult = {
      daily_morning: await sendDailyPosts(admin, daily, 'morning', run === 'daily'),
      daily_evening: await sendDailyPosts(admin, daily, 'evening', run === 'evening'),
      daily_last: await sendDailyPosts(admin, daily, 'last', run === 'last'),
      ...(await sendManagersBehind(admin, daily, run === 'managers')),
      ...(await sendManagersQuiet(admin, daily, run === 'quiet')),
      ...(nyHour === SIGN_HOUR || run === 'sign' ? await sendSignAgreement(admin) : {}),
      ...(nyHour === FIX_HOUR || run === 'fix' ? await sendFixPost(admin) : {}),
      // A setup step that has not moved in a day, three days, a week (setupNudges.ts).
      ...(nyHour === SETUP_HOUR || run === 'setup' ? await sendSetupNudges(admin) : {}),
      ...(nyHour === ACTIVE_HOUR || run === 'active' ? await sendStayActive(admin, run === 'active') : {}),
      // Every run: the 48 hour warm ups carry their own random times.
      ...(await sendWarmupPings(admin)),
    };

    const warmupResult =
      nyHour === 14 || warmupForce ? await sendAccountWarmup(admin, warmupForce) : null;

    if (!inWindow && !force) {
      return jsonResponse({
        skipped: true,
        reason: warmupResult ? 'warmup window' : 'outside 8–9 America/New_York',
        ny_hour: nyHour,
        ...slotResult,
        ...(afternoonResult ?? {}),
        ...campaignResult,
        ...(warmupResult ?? {}),
      });
    }
    const { data: companies, error: companiesError } = await admin
      .from('companies')
      .select('id, settings');
    if (companiesError) throw new Error(companiesError.message);

    const tzByCompany = new Map<string, string>();
    for (const c of companies ?? []) {
      const settings = (c.settings ?? {}) as { timezone?: string };
      tzByCompany.set(
        c.id as string,
        settings.timezone?.trim() || 'America/Chicago',
      );
    }

    const { data: rows, error } = await admin
      .from('assignments')
      .select('id, company_id, creator_id, scheduled_date, briefs(title)')
      .not('campaign_id', 'is', null)
      .in('status', [...INCOMPLETE]);
    if (error) throw new Error(error.message);

    const grouped = new Map<string, AssignmentRow[]>();
    for (const raw of (rows ?? []) as AssignmentRow[]) {
      const tz = tzByCompany.get(raw.company_id) ?? 'America/Chicago';
      const today = todayInTz(tz);
      let kind: ReminderKind | null = null;
      // Past-day posts are shown as missed in the app; no push for them.
      if (raw.scheduled_date === today) kind = 'due_today';
      if (!kind) continue;
      const key = `${raw.company_id}:${raw.creator_id}:${kind}:${today}`;
      const list = grouped.get(key) ?? [];
      list.push(raw);
      grouped.set(key, list);
    }

    const companyIds = new Set<string>();
    const creatorIds = new Set<string>();
    for (const key of grouped.keys()) {
      const parts = key.split(':');
      companyIds.add(parts[0]);
      creatorIds.add(parts[1]);
    }

    const streakByPair = new Map<string, number>();
    if (companyIds.size > 0 && creatorIds.size > 0) {
      const { data: streakRows, error: streakError } = await admin
        .from('creator_streaks')
        .select('company_id, creator_id, current_streak')
        .in('company_id', [...companyIds])
        .in('creator_id', [...creatorIds]);
      if (streakError) throw new Error(streakError.message);
      for (const row of streakRows ?? []) {
        const streak = row.current_streak as number;
        if (streak > 0) {
          streakByPair.set(`${row.company_id}:${row.creator_id}`, streak);
        }
      }
    }

    let claimed = 0;
    let pushes = 0;
    for (const [key, list] of grouped) {
      list.sort((a, b) =>
        a.scheduled_date === b.scheduled_date
          ? a.id.localeCompare(b.id)
          : a.scheduled_date.localeCompare(b.scheduled_date),
      );
      const first = list[0];
      const parts = key.split(':');
      const companyId = parts[0];
      const creatorId = parts[1];
      const kind = parts[2] as ReminderKind;
      const sentOn = parts[3];

      const { data: inserted, error: claimError } = await admin
        .from('creator_reminders')
        .insert({
          company_id: companyId,
          creator_id: creatorId,
          kind,
          sent_on: sentOn,
        })
        .select('id')
        .maybeSingle();
      if (claimError) {
        if (claimError.code === '23505') continue;
        throw new Error(claimError.message);
      }
      if (!inserted) continue;
      claimed += 1;

      const streak = streakByPair.get(`${companyId}:${creatorId}`) ?? 0;
      const recipients = await creatorRecipients(admin, creatorId, companyId);
      const title =
        kind === 'due_today' ? dueTitle(streak) : overdueTitle(streak);
      const body =
        kind === 'due_today'
          ? dueBody(list.length, briefTitle(first), streak)
          : overdueBody(list.length, streak);
      pushes += await sendPush(admin, recipients, {
        title,
        body,
        data: {
          event: kind,
          company_id: companyId,
          assignment_id: first.id,
          deep_link: creatorLink(companyId, 'assignment', first.id),
        },
      });

      if (kind !== 'overdue') continue;
      const { data: behindClaim, error: behindError } = await admin
        .from('creator_reminders')
        .insert({
          company_id: companyId,
          creator_id: creatorId,
          kind: 'creator_behind',
          sent_on: sentOn,
        })
        .select('id')
        .maybeSingle();
      if (behindError) {
        if (behindError.code === '23505') continue;
        throw new Error(behindError.message);
      }
      if (!behindClaim) continue;
      const { data: creator } = await admin
        .from('profiles')
        .select('full_name')
        .eq('id', creatorId)
        .maybeSingle();
      const name = (creator?.full_name as string | null)?.trim() || 'A creator';
      pushes += await sendPush(admin, await adminRecipients(admin, companyId), {
        title: `${name} is behind`,
        body: behindBody(list.length),
        data: {
          event: 'creator_behind',
          company_id: companyId,
          creator_id: creatorId,
          deep_link: managerLink(companyId, 'chat', creatorId),
        },
      });
    }

    return jsonResponse({
      creators: grouped.size,
      claimed,
      pushes,
      ny_hour: nyHour,
    });
  } catch (e) {
    console.error('notify-reminders error:', e);
    return jsonResponse(
      { error: e instanceof Error ? e.message : 'notify-reminders failed' },
      500,
    );
  }
});
