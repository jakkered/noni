/**
 * Is a creator keeping up with the posts a day their campaign asks for. One
 * week at a time, a cell per day: what they sent against what was due. The
 * manager's Posts progress, the creator page and the creator's own Home all
 * read this, so the three always show the same numbers.
 *
 * A post counts on the day the creator sent it, live or still in review: the
 * creator did their part that day. One sent back for changes does not count
 * until it is sent again.
 */
import { clockTime } from './post-window';
import { addDays, dayInZone, dayKey, sameDay, sunday, today } from './v2-format';
import type { V2Creator, V2Post } from './v2-posts';

/** A company with no campaign card yet still expects 2 a day (the server reminders use the same). */
export const DEFAULT_PER_DAY = 2;

const SENT = new Set<V2Post['state']>(['Posted', 'Approved', 'Waiting']);

export function isSent(p: Pick<V2Post, 'state'>): boolean {
  return SENT.has(p.state);
}

/** The day a post counts toward: the day it was made for when that is ahead, else the day it was sent, else the day it went live. */
export function progressDay(p: Pick<V2Post, 'date' | 'sentDay' | 'forDay'>): Date {
  // A post made ahead counts toward the day it was made for, not the day it was sent.
  if (p.forDay && (!p.sentDay || p.forDay > p.sentDay)) return p.forDay;
  return p.sentDay ?? p.date;
}

/**
 * Where a sent post stands, in a word or a time: "3:34 PM" today, "Fri 3:34 PM" on another day, then Posting, then
 * Live. An approved post never goes back to In review, and one that failed says so.
 */
export function postLabel(p: Pick<V2Post, 'state' | 'publishAt' | 'notPosted'>, now = new Date()): string {
  if (p.state === 'Posted') return 'Live';
  if (p.state === 'Waiting') return 'In review';
  if (p.state !== 'Approved') return p.state;
  if (p.notPosted) return 'Not posted';
  if (!p.publishAt) return 'Approved';
  if (p.publishAt.getTime() <= now.getTime()) return 'Posting';
  if (sameDay(p.publishAt, now)) return clockTime(p.publishAt);
  return `${p.publishAt.toLocaleDateString('en-US', { weekday: 'short' })} ${clockTime(p.publishAt)}`;
}

/**
 * Everything approved that belongs to today, in the order it goes out: live today, due today, or still on its way
 * from an earlier time. The ones that did not post come first.
 */
export function todaysPosts(posts: V2Post[], now = new Date()): V2Post[] {
  const seen = new Set<string>();
  const on = (p: V2Post): boolean => {
    if (seen.has(p.id)) return false;
    if (p.state === 'Posted') return sameDay(p.date, now);
    if (p.state !== 'Approved') return false;
    return p.notPosted === true || (!!p.publishAt && (p.publishAt.getTime() <= now.getTime() || sameDay(p.publishAt, now)));
  };
  const rank = (p: V2Post): number => (p.notPosted ? 0 : p.state === 'Posted' ? 1 : 2);
  return posts
    .filter((p) => on(p) && !!seen.add(p.id))
    .sort((a, b) => rank(a) - rank(b) || (a.publishAt?.getTime() ?? 0) - (b.publishAt?.getTime() ?? 0));
}

/**
 * done    met the day's posts
 * part    a past day that fell short, with something sent
 * missed  a past day with nothing sent
 * open    today, still short (there is time)
 * ahead   a day still to come
 * off     nothing was due: before the creator started, or a day the campaign does not post
 */
export type DayStatus = 'done' | 'part' | 'missed' | 'open' | 'ahead' | 'off';

export type DayCell = {
  day: Date;
  status: DayStatus;
  count: number;
  /** Posts due that day; 0 on an off day. */
  target: number;
  posts: V2Post[];
};

export type WeekProgress = {
  days: DayCell[];
  /** Posts sent this week that count toward what was owed (bonus posts fill no other day). */
  done: number;
  /** Posts the whole week asks for, days before the start left out. */
  target: number;
  /** Posts missing from days already over. Today is never behind. */
  behind: number;
  /** Today's cell when this is the current week. */
  today: DayCell | null;
  /** The first day posts are due: a day before it is not a day off, the creator has not started. */
  from: Date;
};

export type ProgressOptions = {
  perDay: number;
  /** Weekdays posts are due on, 0 Sunday to 6 Saturday. Every day when absent. */
  days?: readonly number[] | null;
  /** First day posts were due. Without one, the day of the first post sent; with neither, today. */
  start?: Date | null;
  /** Weeks from the current one: 0 this week, -1 last week. */
  week?: number;
  now?: Date;
};

/** The first day posts count against the creator. */
export function startDay(posts: V2Post[], start: Date | null | undefined, now = today()): Date {
  let first: Date | null = null;
  for (const p of posts) {
    if (!isSent(p)) continue;
    const d = progressDay(p);
    if (!first || d < first) first = d;
  }
  // A creator who sent a post before their start date has started: the date is the latest posts become due, never a wait.
  if (start) return first && first < start ? first : start;
  return first && first < now ? first : now;
}

/** One creator's week. `posts` is every post of theirs; only sent ones count. */
export function weekProgress(posts: V2Post[], { perDay, days: postDays, start, week = 0, now = today() }: ProgressOptions): WeekProgress {
  const on = postDays && postDays.length ? new Set(postDays) : null;
  const goal = Math.max(1, Math.round(perDay));
  const from = startDay(posts, start, now);
  const byDay = new Map<string, V2Post[]>();
  for (const p of posts) {
    if (!isSent(p)) continue;
    const k = dayKey(progressDay(p));
    const list = byDay.get(k);
    if (list) list.push(p);
    else byDay.set(k, [p]);
  }
  const first = addDays(sunday(now), week * 7);
  const days: DayCell[] = [];
  let done = 0;
  let target = 0;
  let behind = 0;
  let todayCell: DayCell | null = null;
  for (let i = 0; i < 7; i++) {
    const day = addDays(first, i);
    const list = byDay.get(dayKey(day)) ?? [];
    const count = list.length;
    const isToday = day.getTime() === now.getTime();
    // Nothing is due before the start, or on a day the campaign does not post.
    const due = day >= from && (!on || on.has(day.getDay())) ? goal : 0;
    let status: DayStatus;
    if (count >= goal) status = 'done';
    else if (day > now) status = due ? 'ahead' : 'off';
    // A post on a day off is a bonus, never a shortfall.
    else if (!due) status = count ? 'done' : 'off';
    else if (isToday) status = 'open';
    else status = count ? 'part' : 'missed';
    const cell: DayCell = { day, status, count, target: due, posts: list };
    days.push(cell);
    // Toward what was owed: a third post in a day, or one on a day off, is a bonus and fills no other day.
    done += Math.min(count, due);
    target += due;
    if (due && day < now) behind += Math.max(0, goal - count);
    if (isToday) todayCell = cell;
  }
  return { days, done, target, behind, today: todayCell, from };
}

export type CreatorProgress = WeekProgress & {
  creator: V2Creator;
  /** warming: inside the 48 hour warm up. setup: accounts not approved yet. posting: posts are due. */
  phase: 'posting' | 'warming' | 'setup';
};

/**
 * Every creator's week, the ones who need a look first: most posts behind,
 * then least sent today, then name. Creators still setting up go last.
 */
export function teamProgress(creators: V2Creator[], posts: V2Post[], opts: { perDay: number; days?: readonly number[] | null; week?: number; now?: Date }): CreatorProgress[] {
  const byCreator = new Map<string, V2Post[]>();
  for (const p of posts) {
    if (!p.creatorId) continue;
    const list = byCreator.get(p.creatorId);
    if (list) list.push(p);
    else byCreator.set(p.creatorId, [p]);
  }
  const rows = creators.map((creator): CreatorProgress => {
    const mine = byCreator.get(creator.id) ?? [];
    const sentAny = mine.some(isSent);
    const phase = creator.warmupEndsAt ? 'warming' : creator.posting === false && !sentAny ? 'setup' : 'posting';
    // Their week runs on their own calendar: late at night, a creator two zones away is still on yesterday.
    const now = opts.now ?? dayInZone(new Date(), creator.timezone) ?? today();
    // What they signed comes first; the campaign's own numbers stand in until an agreement carries them.
    return { creator, phase, ...weekProgress(mine, { perDay: creator.perDay ?? opts.perDay, days: creator.postDays ?? opts.days, start: creator.startDate, week: opts.week, now }) };
  });
  const order = { posting: 0, warming: 1, setup: 2 } as const;
  return rows.sort(
    (a, b) =>
      order[a.phase] - order[b.phase] ||
      b.behind - a.behind ||
      (a.today?.count ?? 0) - (b.today?.count ?? 0) ||
      a.creator.name.localeCompare(b.creator.name),
  );
}

/** The team's posts sent and due on one day of the shown week (creators with posts due only). */
export function teamDay(rows: CreatorProgress[], index: number): { count: number; target: number } {
  let count = 0;
  let target = 0;
  for (const r of rows) {
    if (r.phase !== 'posting') continue;
    const cell = r.days[index];
    if (!cell || !cell.target) continue;
    count += Math.min(cell.count, cell.target);
    target += cell.target;
  }
  return { count, target };
}

/** The team's week: posts sent and due, across creators with posts due. */
export function teamWeek(rows: CreatorProgress[]): { done: number; target: number } {
  let done = 0;
  let target = 0;
  for (const r of rows) {
    if (r.phase !== 'posting') continue;
    done += r.done;
    target += r.target;
  }
  return { done, target };
}
