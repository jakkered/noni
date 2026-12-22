// Post engagement comes from post_metrics. conversion_daily carries tracked
// signups and Stripe sales from the first live post onward. Creator payouts
// come from the ledger and completed payouts.

import type { ContentFormat } from './admin-review-types';
import { supabase } from './supabase';
import { reportingDayKey, reportingToday } from './v2-format';

export type ViewSnapshot = { t: number; views: number };

/** What one post did on one New York day: views gained (all platforms, and the Instagram part). */
export type PostDay = { views: number; instagramViews: number };

export type ViewStatus = 'current' | 'stale' | 'unavailable';
export type PlatformStats = { views: number; likes: number; saves: number; comments: number; shares: number };

/**
 * One piece of content. Platform rows (TikTok + Instagram) that share an
 * assignment or task are folded into a single post.
 */
export type AnalyticsPost = {
  id: string;
  /** The assignment this post came from, when it did. */
  assignmentId: string | null;
  /** Weekly brief id (assignments.brief_id). */
  briefId: string | null;
  /** Library brief it was made from; null until the creator flows write it. Posts match library briefs by title until then. */
  libraryBriefId: string | null;
  title: string;
  creatorId: string | null;
  creatorName: string;
  creatorFirst: string;
  format: ContentFormat;
  /** New York calendar day the post went live, YYYY-MM-DD. */
  day: string;
  /** Total views across platforms, latest snapshots. */
  views: number;
  earnedCents: number;
  tiktok: PlatformStats;
  instagram: PlatformStats;
  postUrl: string | null;
  viewStatus?: Partial<Record<'tiktok' | 'instagram', ViewStatus>>;
  /** The post's own link on each platform it went out on. */
  postUrls?: { tiktok?: string | null; instagram?: string | null };
  /** Cumulative view snapshots per platform row, for range bucketing. */
  series: ViewSnapshot[][];
  /** Day by day, keyed YYYY-MM-DD: a post from last month that takes off today shows up today. */
  daily?: Record<string, PostDay>;
};

export type AnalyticsDay = {
  /** New York calendar day, YYYY-MM-DD. */
  day: string;
  views: number;
  /** Tracked signups and Stripe sales for this day. */
  signups: number;
  salesCents: number;
  /** The part of `views` gained on Instagram; the rest is TikTok. Absent on feeds built before the split. */
  instagramViews?: number;
  postIds: string[];
};

export type AnalyticsTotals = {
  views: number;
  posts: number;
  signups: number;
  /** Last 30 days vs the 30 before; null until there is a base to compare. */
  viewsDeltaPct: number | null;
  signupsDeltaPct: number | null;
  postsThisWeek: number;
};

export type PayoutDay = { day: string; amountCents: number };

export type CompanyAnalytics = {
  posts: AnalyticsPost[];
  /** Every day from the first activity (at least the last 84) to today, ascending. */
  days: AnalyticsDay[];
  totals: AnalyticsTotals;
  /** Completed creator payouts, ascending by day. */
  payouts: PayoutDay[];
  accountsConnected: boolean;
  salesConnected: boolean;
};

// ————— Money gate —————

export type MoneyGate = {
  /** First day money data exists, YYYY-MM-DD. Null means Stripe is not connected. */
  connectedDay: string | null;
  /** Short label for copy, e.g. "Aug 11". */
  sinceLabel: string | null;
};

export function buildMoneyGate(
  connectedAtIso: string | null,
  fallbackDay?: string,
): MoneyGate {
  const day =
    connectedAtIso !== null
      ? localDayKey(new Date(connectedAtIso))
      : (fallbackDay ?? null);
  if (day === null) return { connectedDay: null, sinceLabel: null };
  return { connectedDay: day, sinceLabel: shortDayLabel(day) };
}

/** True when money data exists for this local day (on or after the connect date). */
export function moneyOn(gate: MoneyGate, day: string): boolean {
  return gate.connectedDay !== null && day >= gate.connectedDay;
}

// ————— Formatting —————

/** "2026-08-11" to "Aug 11" in the device locale's calendar. */
export function shortDayLabel(day: string): string {
  const [y, m, d] = day.split('-').map((n) => parseInt(n, 10));
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/** Whole dollars: 41050 cents to "$410". */
export function formatMoney(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString('en-US')}`;
}

// ————— Chart ranges —————

export const ANALYTICS_RANGES = [
  'Last 24 hours',
  'Last 7 days',
  'Last 2 weeks',
  'Last month',
  'Last 12 weeks',
] as const;

export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export type ChartSeries = { points: number[]; labels: string[] };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const RANGE_BUCKETS: Record<
  AnalyticsRange,
  { count: number; ms: number; label: 'hour' | 'weekday' | 'date' }
> = {
  'Last 24 hours': { count: 12, ms: 2 * HOUR_MS, label: 'hour' },
  'Last 7 days': { count: 7, ms: DAY_MS, label: 'weekday' },
  'Last 2 weeks': { count: 14, ms: DAY_MS, label: 'date' },
  'Last month': { count: 5, ms: 7 * DAY_MS, label: 'date' },
  'Last 12 weeks': { count: 12, ms: 7 * DAY_MS, label: 'date' },
};

function bucketLabel(t: number, kind: 'hour' | 'weekday' | 'date'): string {
  const date = new Date(t);
  if (kind === 'hour') {
    const h = date.getHours();
    return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
  }
  if (kind === 'weekday') {
    return date.toLocaleDateString('en-US', { weekday: 'short' });
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function viewsAt(series: ViewSnapshot[][], t: number): number {
  let total = 0;
  for (const row of series) {
    let latest = 0;
    for (const snap of row) {
      if (snap.t > t) break;
      latest = snap.views;
    }
    total += latest;
  }
  return total;
}

/** View deltas bucketed over the range, from the given (pre-filtered) posts. */
export function buildViewsSeries(
  posts: AnalyticsPost[],
  range: AnalyticsRange,
): ChartSeries {
  const spec = RANGE_BUCKETS[range];
  const now = Date.now();
  const points: number[] = [];
  const starts: number[] = [];
  for (let i = 0; i < spec.count; i++) {
    const end = now - (spec.count - 1 - i) * spec.ms;
    const start = end - spec.ms;
    starts.push(start);
    let v = 0;
    for (const post of posts) {
      v += Math.max(0, viewsAt(post.series, end) - viewsAt(post.series, start));
    }
    points.push(v);
  }
  const labels = [
    bucketLabel(starts[0], spec.label),
    bucketLabel(starts[Math.floor(spec.count / 2)], spec.label),
    bucketLabel(starts[spec.count - 1], spec.label),
  ];
  return { points, labels };
}

// ————— Fetch —————

type MetricSnapshot = {
  views: number | null;
  likes: number | null;
  saves: number | null;
  comments: number | null;
  shares: number | null;
  fetched_at: string | null;
};

export type PostRow = {
  id: string;
  platform: string | null;
  post_url: string | null;
  posted_at: string | null;
  status: string | null;
  assignment_id: string | null;
  task_id: string | null;
  assignments: {
    company_id: string | null;
    creator_id: string | null;
    brief_id: string | null;
    library_brief_id: string | null;
    briefs: { title: string | null; format: string | null } | null;
    profiles: { full_name: string | null } | null;
  } | null;
  content_tasks: {
    company_id: string | null;
    title: string | null;
    format: string | null;
    assigned_to: string | null;
    profiles: { full_name: string | null } | null;
  } | null;
  metrics_checked_at?: string | null;
  metrics_failed_at?: string | null;
  post_metrics: MetricSnapshot[];
};

export type ConversionRow = {
  creator_id: string | null;
  day: string;
  new_accounts: number;
  sales_cents: number;
};

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function asFormat(raw: string | null | undefined): ContentFormat {
  return raw === 'photo_carousel' ? 'photo_carousel' : 'video';
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/** The day feed never starts later than this many days back. */
const WINDOW_DAYS = 84;
const PAGE = 500;

/** Every row of a query, read a page at a time: PostgREST stops at 1000 rows per request. */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  size = PAGE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < size) return rows;
  }
}

/**
 * Views gained per New York day, from cumulative snapshots. Each platform row
 * keeps its own running high, so a snapshot that dips (a platform under-
 * reporting for a poll) neither hides growth nor counts it twice when the
 * number recovers. Gains land on the day of the snapshot that first saw them.
 */
export function viewsGainedByDay(posts: Pick<AnalyticsPost, 'series'>[]): Map<string, number> {
  const byDay = new Map<string, number>();
  for (const post of posts) {
    for (const row of post.series) {
      let high = 0;
      for (const snap of row) {
        if (snap.views <= high) continue;
        const key = reportingDayKey(new Date(snap.t));
        byDay.set(key, (byDay.get(key) ?? 0) + snap.views - high);
        high = snap.views;
      }
    }
  }
  return byDay;
}

/** The New York day the company's first post went live (YYYY-MM-DD). */
export function firstPostDayOf(
  rows: { posted_at: string | null; status: string | null }[],
): string | null {
  let first: string | null = null;
  for (const row of rows) {
    if (row.posted_at === null || row.status !== 'posted') continue;
    const day = reportingDayKey(new Date(row.posted_at));
    if (first === null || day < first) first = day;
  }
  return first;
}

export async function fetchCompanyAnalytics(
  companyId: string,
): Promise<CompanyAnalytics> {
  // Posts carry no date filter: old posts still accrue views. posts has no
  // company column; RLS scopes it to the active company through the
  // assignment or task, and rows are checked against companyId again below in
  // case the active company changed mid-flight. Paged, because a busy company
  // passes PostgREST's 1000-row cap.
  const [postRows, conversionRows, ledgerRows, payoutsRes, connectedRes, trackingRes] =
    await Promise.all([
    fetchAllRows<PostRow>((from, to) =>
      supabase
        .from('posts')
        .select(
          `id, platform, post_url, posted_at, status, assignment_id, task_id, metrics_checked_at, metrics_failed_at,
           assignments:assignment_id ( company_id, creator_id, brief_id, library_brief_id, briefs:brief_id ( title, format ), profiles:creator_id ( full_name ) ),
           content_tasks:task_id ( company_id, title, format, assigned_to, profiles!content_tasks_assigned_to_fkey ( full_name ) ),
           post_metrics ( views, likes, saves, comments, shares, fetched_at )`,
        )
        .eq('status', 'posted')
        .order('id')
        .range(from, to),
    ),
    fetchAllRows<ConversionRow>((from, to) =>
      supabase
        .from('conversion_daily')
        .select('id, creator_id, day, new_accounts, sales_cents')
        .is('creator_id', null)
        .eq('company_id', companyId)
        .order('day')
        .order('id')
        .range(from, to),
    ),
    fetchAllRows<{ post_id: string | null; amount_cents: number }>((from, to) =>
      supabase
        .from('wallet_ledger')
        .select('id, post_id, amount_cents')
        .eq('company_id', companyId)
        .eq('kind', 'bounty_credit')
        .order('id')
        .range(from, to),
    ),
    supabase
      .from('payouts')
      .select('amount_cents, created_at, completed_at')
      .eq('company_id', companyId)
      .eq('status', 'paid'),
    supabase.rpc('stripe_connected_at'),
    supabase.rpc('signup_tracking_on'),
  ]);
  if (payoutsRes.error) throw payoutsRes.error;

  // The connect date is a courtesy read: a failure hides sales, never the views.
  return buildCompanyAnalytics(companyId, {
    postRows,
    conversionRows,
    ledgerRows,
    payouts: payoutsRes.data ?? [],
    salesConnected: !connectedRes.error && !!connectedRes.data,
    signupTracking: !trackingRes.error && trackingRes.data === true,
  });
}

/** What fetchCompanyAnalytics reads, before any of it is added up. */
export type AnalyticsRows = {
  postRows: PostRow[];
  conversionRows: ConversionRow[];
  ledgerRows: { post_id: string | null; amount_cents: number }[];
  payouts: { amount_cents: number; created_at: string | null; completed_at: string | null }[];
  salesConnected: boolean;
  signupTracking: boolean;
};

/**
 * Every figure on the Analytics tab, from the raw rows. Pure, so the numbers
 * can be checked against a known set of readings: a post's views are the
 * most each platform has shown, and the views of every day add up to the
 * views of every post.
 */
export function buildCompanyAnalytics(companyId: string, raw: AnalyticsRows, now = new Date()): CompanyAnalytics {
  const { postRows, conversionRows, ledgerRows } = raw;
  const rows = postRows.filter(
    (r) => (r.assignments?.company_id ?? r.content_tasks?.company_id) === companyId
      && r.status === 'posted' && r.posted_at !== null && Date.parse(r.posted_at) <= now.getTime()
      && (r.platform === 'instagram' || r.platform === 'tiktok'),
  );

  // Accounts and sales only count from the day the first post went live.
  const firstPostDay = firstPostDayOf(rows);
  const todayKey = reportingDayKey(now);
  const conversions = conversionRows.filter((r) =>
    r.creator_id === null && firstPostDay !== null && r.day >= firstPostDay && r.day <= todayKey,
  );

  const earnedByPostId = new Map<string, number>();
  for (const entry of ledgerRows) {
    if (entry.post_id === null) continue;
    earnedByPostId.set(
      entry.post_id,
      (earnedByPostId.get(entry.post_id) ?? 0) + entry.amount_cents,
    );
  }

  // Fold platform rows into posts keyed on the shared assignment or task.
  const groups = new Map<string, { key: string; rows: PostRow[] }>();
  for (const row of rows) {
    if (row.posted_at === null) continue;
    const key = row.assignment_id ?? row.task_id ?? row.id;
    const group = groups.get(key) ?? { key, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }

  const posts: AnalyticsPost[] = [];
  /** Every Instagram row's snapshots, for the per platform day feed. */
  const instagramSeries: ViewSnapshot[][] = [];
  for (const group of groups.values()) {
    const first = group.rows[0];
    const title =
      first.assignments?.briefs?.title ?? first.content_tasks?.title ?? 'Post';
    const creatorName =
      first.assignments?.profiles?.full_name ??
      first.content_tasks?.profiles?.full_name ??
      'Creator';
    const creatorId =
      first.assignments?.creator_id ?? first.content_tasks?.assigned_to ?? null;
    const format = asFormat(
      first.assignments?.briefs?.format ?? first.content_tasks?.format,
    );

    let day = '9999-12-31';
    let postUrl: string | null = null;
    const postUrls: { tiktok?: string | null; instagram?: string | null } = {};
    const viewStatus: NonNullable<AnalyticsPost['viewStatus']> = {};
    const series: ViewSnapshot[][] = [];
    const empty = (): PlatformStats => ({ views: 0, likes: 0, saves: 0, comments: 0, shares: 0 });
    const tiktok = empty();
    const instagram = empty();
    let earned = 0;
    const daily: Record<string, PostDay> = {};

    for (const row of group.rows) {
      const rowDay = reportingDayKey(new Date(row.posted_at ?? ''));
      if (rowDay < day) day = rowDay;
      if (postUrl === null && row.post_url !== null) postUrl = row.post_url;
      if (row.post_url) postUrls[row.platform === 'instagram' ? 'instagram' : 'tiktok'] ??= row.post_url;
      earned += earnedByPostId.get(row.id) ?? 0;

      const snaps = row.post_metrics
        .filter((s): s is MetricSnapshot & { fetched_at: string } => s.fetched_at !== null && Date.parse(s.fetched_at) <= now.getTime() && s.views !== null)
        .sort(
          (a, b) => new Date(a.fetched_at).getTime() - new Date(b.fetched_at).getTime(),
        );
      const snapshots = snaps.map((s) => ({
        t: new Date(s.fetched_at ?? '').getTime(),
        views: s.views ?? 0,
      }));
      series.push(snapshots);
      if (row.platform === 'instagram') instagramSeries.push(snapshots);
      for (const [key, gained] of viewsGainedByDay([{ series: [snapshots] }])) {
        const on = (daily[key] ??= { views: 0, instagramViews: 0 });
        on.views += gained;
        if (row.platform === 'instagram') on.instagramViews += gained;
      }

      const last = snaps[snaps.length - 1];
      const platform = row.platform === 'instagram' ? 'instagram' : 'tiktok';
      const target = platform === 'instagram' ? instagram : tiktok;
      const checked = Date.parse(row.metrics_checked_at ?? last?.fetched_at ?? '');
      const failed = Date.parse(row.metrics_failed_at ?? '');
      const stale = failed > checked || now.getTime() - checked > 2 * 60 * 60 * 1000;
      const status = !last ? 'unavailable' : stale ? 'stale' : 'current';
      // An assignment can have multiple posts on one platform. A partial
      // total remains a last known count regardless of the database order.
      const previous = viewStatus[platform];
      viewStatus[platform] = previous && previous !== status ? 'stale' : status;
      // The most the platform has shown, the same running high the day feed
      // adds up, so a post's views always equal the sum of its days.
      target.views += snapshots.reduce((high, s) => Math.max(high, s.views), 0);
      target.likes += last?.likes ?? 0;
      target.saves += last?.saves ?? 0;
      target.comments += last?.comments ?? 0;
      target.shares += last?.shares ?? 0;
    }

    posts.push({
      id: group.key,
      assignmentId: first.assignment_id,
      briefId: first.assignments?.brief_id ?? null,
      libraryBriefId: first.assignments?.library_brief_id ?? null,
      title,
      creatorId,
      creatorName,
      creatorFirst: creatorName.split(' ')[0],
      format,
      day,
      views: tiktok.views + instagram.views,
      earnedCents: earned,
      tiktok,
      instagram,
      postUrl,
      postUrls,
      viewStatus,
      series,
      daily,
    });
  }

  const conversionByDay = new Map<string, ConversionRow>();
  for (const row of conversions) conversionByDay.set(row.day, row);

  const postIdsByDay = new Map<string, string[]>();
  for (const post of posts) {
    const list = postIdsByDay.get(post.day) ?? [];
    list.push(post.id);
    postIdsByDay.set(post.day, list);
  }

  // The feed runs from the first day anything happened (never fewer than
  // WINDOW_DAYS back) to today, so Month and All time add up over the whole
  // history rather than a fixed window.
  const gained = viewsGainedByDay(posts);
  const gainedInstagram = viewsGainedByDay([{ series: instagramSeries }]);
  const todayStart = reportingToday(now);
  const windowStart = new Date(todayStart);
  windowStart.setDate(windowStart.getDate() - (WINDOW_DAYS - 1));
  let firstKey = localDayKey(windowStart);
  for (const key of gained.keys()) if (key < firstKey) firstKey = key;
  for (const post of posts) if (post.day < firstKey) firstKey = post.day;
  for (const row of conversions) if (row.day < firstKey) firstKey = row.day;
  const [fy, fm, fd] = firstKey.split('-').map((n) => parseInt(n, 10));

  const days: AnalyticsDay[] = [];
  for (let date = new Date(fy, fm - 1, fd); date <= todayStart; date = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)) {
    const key = localDayKey(date);
    const conversion = conversionByDay.get(key);
    days.push({
      day: key,
      views: gained.get(key) ?? 0,
      instagramViews: gainedInstagram.get(key) ?? 0,
      signups: raw.signupTracking ? conversion?.new_accounts ?? 0 : 0,
      salesCents: conversion?.sales_cents ?? 0,
      postIds: postIdsByDay.get(key) ?? [],
    });
  }

  const sum = (list: AnalyticsDay[], pick: (d: AnalyticsDay) => number) =>
    list.reduce((n, d) => n + pick(d), 0);
  const last30 = days.slice(-30);
  const prev30 = days.slice(-60, -30);
  const weekAgo = days[days.length - 7].day;

  const totals: AnalyticsTotals = {
    views: posts.reduce((n, p) => n + p.views, 0),
    posts: posts.length,
    signups: sum(days, (d) => d.signups),
    viewsDeltaPct: pctDelta(
      sum(last30, (d) => d.views),
      sum(prev30, (d) => d.views),
    ),
    signupsDeltaPct: pctDelta(
      sum(last30, (d) => d.signups),
      sum(prev30, (d) => d.signups),
    ),
    postsThisWeek: posts.filter((p) => p.day >= weekAgo).length,
  };

  const payouts: PayoutDay[] = raw.payouts
    .map((p) => ({
      day: localDayKey(new Date(p.completed_at ?? p.created_at ?? '')),
      amountCents: p.amount_cents,
    }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));

  return { posts, days, totals, payouts, accountsConnected: raw.signupTracking, salesConnected: raw.salesConnected };
}
