/**
 * One post model for the v2 admin screens: live posts from the analytics
 * feed (views and per-platform engagement) joined with every assignment
 * (state, creator, scheduled day) and the creator roster (names, handles,
 * photos, earnings). Posts match library briefs by `libraryBriefId`.
 */
import { create } from 'zustand';

import { fetchAllRows, fetchCompanyAnalytics, type AnalyticsDay, type AnalyticsPost, type PlatformStats, type PostDay } from './analytics-api';
import { BRIEF_TYPES, type Brief, type BriefType } from './brief-library';
import { DEFAULT_PER_DAY } from './post-progress';
import { didNotPost } from './post-window';
import { loadWarmingCreators } from './setup';
import { supabase } from './supabase';
import { dayInZone, parseDayKey, today } from './v2-format';
import type { Tone } from '../theme/v2';

export type PostState = 'Posted' | 'Waiting' | 'Approved' | 'Changes requested' | 'Recording' | 'Open';
export type PostFormat = 'Reel' | 'Slideshow';

export type V2Post = {
  id: string;
  /** Company the post belongs to. */
  companyId?: string;
  assignmentId: string | null;
  /** Weekly brief id. */
  briefId: string | null;
  /** Library brief this post was made from, when known. */
  libraryBriefId: string | null;
  title: string;
  creatorId: string | null;
  creatorName: string;
  state: PostState;
  /** Day it went live (Posted) or the scheduled day; local midnight. */
  date: Date;
  /** When the post was started, in ms; newest draft first. */
  madeAt?: number;
  /** Local day the creator sent it for review; null before it is sent or when unknown. */
  sentDay?: Date | null;
  /** The day the creator made it for, when they picked one ahead (migration 266); null for a post made for the day it is sent. */
  forDay?: Date | null;
  /** When it goes out, once it has a time: set when it is sent, final once approved. Null for a draft and once live. */
  publishAt?: Date | null;
  /** Approved, but every try to post it failed: it waits for a manager's Try again. */
  notPosted?: boolean;
  format: PostFormat;
  /** Post type of the brief it was made from; null when no brief is known. */
  type: BriefType | null;
  views: number;
  tiktok: PlatformStats;
  instagram: PlatformStats;
  /** Numbers from the other platforms, where one is read. */
  facebook?: PlatformStats;
  youtube?: PlatformStats;
  postUrl: string | null;
  /** The post's own link on each platform it went out on, when known. */
  postUrls?: { tiktok?: string | null; instagram?: string | null; facebook?: string | null; youtube?: string | null };
  /** Sign-ups and sales credited to the post from its creator's code. */
  signups: number;
  salesCents: number;
  earnedCents: number;
  /** Views gained and sales credited day by day, keyed YYYY-MM-DD. Absent before the post is live. */
  daily?: Record<string, PostDay>;
  /** Media to thumbnail from: the latest submission's video or first slide. */
  mediaPath: string | null;
  mediaFormat: 'video' | 'photo_carousel';
};

export type V2Creator = {
  id: string;
  name: string;
  handle: string | null;
  /** The accounts they post on for this company, without the @. */
  tiktok?: string | null;
  instagram?: string | null;
  photo: string | null;
  tone: Tone;
  posts: number;
  views: number;
  earnedCents: number;
  /** The promo code this creator hands out; sales on it are theirs. */
  code: string | null;
  /** Sign-ups and sales on the creator's code. */
  signups: number;
  salesCents: number;
  /** Inside the 48 hour warm up: when it ends. Null otherwise. */
  warmupEndsAt?: string | null;
  /** Accounts approved: posts are due. False while still setting up; absent when unknown. */
  posting?: boolean;
  /** First day posts are due (the signed start date); null when none is set. */
  startDate?: Date | null;
  /** The creator's own time zone (their phone's); their day runs on it. Null when not saved yet. */
  timezone?: string | null;
  /** From the agreement this creator signed: posts a day and the weekdays they are due (0 Sunday to 6 Saturday). Absent on older agreements. */
  perDay?: number | null;
  perDayMax?: number | null;
  postDays?: number[] | null;
};

const TONES: Tone[] = ['blue', 'purple', 'green', 'amber', 'pink'];

const STATE_BY_STATUS: Record<string, PostState> = {
  assigned: 'Recording',
  recorded: 'Recording',
  submitted: 'Waiting',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  posted: 'Posted',
};

const EMPTY_STATS = (): PlatformStats => ({ views: 0, likes: 0, saves: 0, comments: 0, shares: 0 });

type AssignmentRow = {
  id: string;
  brief_id: string;
  library_brief_id: string | null;
  creator_id: string;
  scheduled_date: string;
  created_at?: string | null;
  publish_at?: string | null;
  publish_claimed_at?: string | null;
  publish_attempts?: number | null;
  status: string;
  submission_id: string | null;
  post_url: string | null;
  briefs: { title: string | null; format: string | null } | null;
  profiles: { full_name: string | null } | null;
  submissions: { render_status: string | null; video_path: string | null; segment_paths: string[] | null; created_at: string | null } | null;
};

type RosterRow = { id: string | null; full_name: string | null; avatar_path: string | null };
type AccountRow = { creator_id: string; tiktok_handle: string | null; instagram_handle: string | null; status: string | null };

/** A company in the creator's merged view. */
export type ScopeCompany = { id: string; name: string; logoPath: string | null };

type DataState = {
  /** The company loaded, or `all:<ids>` while the creator side merges every company in `scope`. */
  companyId: string | null;
  /** Creator side: every company the person creates for. Null on the manager side (one company). */
  scope: ScopeCompany[] | null;
  setScope(scope: ScopeCompany[] | null): void;
  posts: V2Post[];
  creators: V2Creator[];
  /** Views per local day, ascending from the first activity to today (analytics feed). */
  days: AnalyticsDay[];
  /** Posts a day the company's campaign asks of each creator, and the most it pays for. */
  perDay: number;
  perDayMax: number;
  /** Weekdays the campaign posts on, 0 Sunday to 6 Saturday. */
  postDays: number[];
  /** The company linked Stripe on the web: sign-ups and sales exist. */
  stripeConnected: boolean;
  /** Stripe itself is linked: sales in dollars exist. */
  salesConnected: boolean;
  /** Dev preview only: stands in for the signed in manager's access. */
  previewAccess: { viewSignups: boolean; viewFinancials: boolean } | null;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  load(companyId: string, force?: boolean): Promise<void>;
  seed(data: { posts: V2Post[]; creators: V2Creator[]; days: AnalyticsDay[]; perDay?: number; perDayMax?: number; postDays?: number[]; stripeConnected?: boolean; salesConnected?: boolean }): void;
  /** Sets or clears a creator's promo code. Returns an error message, or null when saved. */
  setCreatorCode(creatorId: string, code: string): Promise<string | null>;
};

function formatOf(format: string | null | undefined): PostFormat {
  return format === 'photo_carousel' ? 'Slideshow' : 'Reel';
}

type BriefTypes = { byId: Map<string, BriefType>; byTitle: Map<string, BriefType> };

/** The post's type: its brief's, else a brief with the same title, else Slideshow for a carousel. */
function typeOf(types: BriefTypes, libraryBriefId: string | null, title: string, format: string | null | undefined): BriefType | null {
  return (libraryBriefId ? types.byId.get(libraryBriefId) : undefined) ?? types.byTitle.get(title.trim().toLowerCase()) ?? (format === 'photo_carousel' ? 'Slideshow' : null);
}

function mediaOf(sub: AssignmentRow['submissions']): string | null {
  if (!sub) return null;
  if (sub.render_status === 'ready') return sub.video_path;
  return sub.segment_paths?.[0] ?? sub.video_path;
}

type CompanyData = { posts: V2Post[]; creators: V2Creator[]; days: AnalyticsDay[]; perDay: number; perDayMax: number; postDays: number[]; stripeConnected: boolean; salesConnected: boolean };

/** The day a post was sent, on the creator's own calendar when their zone is known, else this phone's. */
function sentDayOf(iso: string | null | undefined, zone: string | undefined): Date | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return dayInZone(at, zone) ?? localDay(iso);
}

/** Local midnight of the day a timestamp falls on. */
function localDay(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Posts, roster and daily views for one company. */
async function fetchCompanyData(companyId: string): Promise<CompanyData> {
  const [analytics, assignmentRows, rosterRes, accountsRes, ledgerRes, codesRes, briefsRes, warming, listingsRes, startsRes, zonesRes, signedRes, aheadRes] = await Promise.all([
      fetchCompanyAnalytics(companyId),
    fetchAllRows<AssignmentRow>((from, to) =>
      supabase
        .from('assignments')
        .select('id, brief_id, library_brief_id, creator_id, scheduled_date, created_at, publish_at, publish_claimed_at, publish_attempts, status, submission_id, post_url, briefs:brief_id ( title, format ), profiles:creator_id ( full_name ), submissions:submission_id ( render_status, video_path, segment_paths, created_at )')
        .eq('company_id', companyId)
        .order('scheduled_date', { ascending: false })
        .order('id')
        .range(from, to),
    ),
    supabase.from('company_roster').select('id, full_name, avatar_path').eq('company_id', companyId).or('member_role.eq.creator,can_create.eq.true').order('full_name'),
    supabase.from('creator_accounts').select('creator_id, tiktok_handle, instagram_handle, status').eq('company_id', companyId),
    supabase.from('wallet_ledger').select('creator_id, amount_cents').eq('company_id', companyId).gt('amount_cents', 0),
    supabase.from('attribution_links').select('creator_id, code').eq('company_id', companyId).not('creator_id', 'is', null).is('task_id', null).is('assignment_id', null),
    supabase.from('library_briefs').select('id, type, title').eq('company_id', companyId),
    loadWarmingCreators(companyId),
    // Posts a day comes from the company's campaign, the open one first. A read that fails leaves the default.
    supabase.from('marketplace_listings').select('posts_per_day_min, posts_per_day_max, post_days, status, updated_at').eq('company_id', companyId),
    supabase.from('marketplace_applications').select('creator_id, start_date').eq('company_id', companyId).eq('status', 'accepted').not('start_date', 'is', null),
    // Each creator's own time zone (migration 223). A read that fails leaves this phone's.
    (supabase.rpc as unknown as (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>)('company_creator_timezones', { p_company_id: companyId }),
    supabase.from('signed_agreements').select('creator_id, pay_terms, signed_at').eq('company_id', companyId).is('ended_at', null).order('signed_at', { ascending: true }),
    (supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { not: (k: string, op: string, v: null) => PromiseLike<{ data: unknown; error: unknown }> } } } }).from('assignments').select('id, post_day').eq('company_id', companyId).not('post_day', 'is', null),
  ]);
  // What each creator signed (migration 224 puts posts a day and the days in it); the newest open agreement wins.
  const signedTerms = new Map<string, { perDay: number | null; perDayMax: number | null; postDays: number[] | null }>();
  for (const row of ((signedRes.data ?? []) as { creator_id: string; pay_terms: unknown }[])) {
    const t = (row.pay_terms ?? {}) as { posts_per_day_min?: unknown; posts_per_day_max?: unknown; post_days?: unknown };
    signedTerms.set(row.creator_id, {
      perDay: typeof t.posts_per_day_min === 'number' ? t.posts_per_day_min : null,
      perDayMax: typeof t.posts_per_day_max === 'number' ? t.posts_per_day_max : null,
      postDays: Array.isArray(t.post_days) && t.post_days.length ? (t.post_days as number[]) : null,
    });
  }
  const zones = new Map<string, string>();
  for (const row of (Array.isArray(zonesRes.data) ? zonesRes.data : []) as { creator_id: string; timezone: string | null }[]) if (row.timezone) zones.set(row.creator_id, row.timezone);
  if (rosterRes.error) throw rosterRes.error;

  const types: BriefTypes = { byId: new Map(), byTitle: new Map() };
  for (const b of briefsRes.data ?? []) {
    if (!(BRIEF_TYPES as readonly string[]).includes(b.type)) continue;
    types.byId.set(b.id, b.type as BriefType);
    types.byTitle.set(b.title.trim().toLowerCase(), b.type as BriefType);
  }

  const liveByAssignment = new Map<string, AnalyticsPost>();
  for (const p of analytics.posts) if (p.assignmentId) liveByAssignment.set(p.assignmentId, p);

  const posts: V2Post[] = [];
  const seen = new Set<string>();
  // Posts made for a day ahead. A database from before migration 266 has no such column: the read fails and nothing is ahead.
  const ahead = new Map<string, Date>();
  for (const r of ((aheadRes as { data?: unknown }).data ?? []) as { id: string; post_day: string | null }[]) if (r.post_day) ahead.set(r.id, parseDayKey(r.post_day));
  const limit = today();
  for (const a of assignmentRows) {
    const live = liveByAssignment.get(a.id);
    const state = live ? 'Posted' : (STATE_BY_STATUS[a.status] ?? 'Recording');
    const date = live ? parseDayKey(live.day) : parseDayKey(a.scheduled_date);
    // Never show posts after today.
    if (state === 'Posted' && date > limit) continue;
    seen.add(a.id);
    posts.push({
      id: a.id,
      assignmentId: a.id,
      briefId: a.brief_id,
      libraryBriefId: a.library_brief_id ?? live?.libraryBriefId ?? null,
      title: a.briefs?.title ?? live?.title ?? 'Post',
      madeAt: a.created_at ? Date.parse(a.created_at) : undefined,
      creatorId: a.creator_id,
      creatorName: a.profiles?.full_name?.trim() || live?.creatorName || 'Creator',
      state,
      date,
      sentDay: state === 'Posted' || state === 'Approved' || state === 'Waiting' ? sentDayOf(a.submissions?.created_at, zones.get(a.creator_id)) : null,
      forDay: ahead.get(a.id) ?? null,
      publishAt: !live && a.publish_at && (state === 'Approved' || state === 'Waiting') ? new Date(a.publish_at) : null,
      notPosted: !live && didNotPost(a),
      format: formatOf(a.briefs?.format),
      type: typeOf(types, a.library_brief_id ?? live?.libraryBriefId ?? null, a.briefs?.title ?? live?.title ?? '', a.briefs?.format),
      views: live?.views ?? 0,
      tiktok: live?.tiktok ?? EMPTY_STATS(),
      instagram: live?.instagram ?? EMPTY_STATS(),
      postUrl: live?.postUrl ?? a.post_url,
      postUrls: live?.postUrls,
      signups: live?.signups ?? 0,
      salesCents: live?.salesCents ?? 0,
      earnedCents: live?.earnedCents ?? 0,
      daily: live?.daily,
      mediaPath: mediaOf(a.submissions),
      mediaFormat: a.briefs?.format === 'photo_carousel' ? 'photo_carousel' : 'video',
    });
  }
  // Live posts from legacy tasks (no assignment).
  for (const p of analytics.posts) {
    if (p.assignmentId && seen.has(p.assignmentId)) continue;
    const date = parseDayKey(p.day);
    if (date > limit) continue;
    posts.push({
      id: p.id,
      assignmentId: p.assignmentId,
      briefId: p.briefId,
      libraryBriefId: p.libraryBriefId,
      title: p.title,
      creatorId: p.creatorId,
      creatorName: p.creatorName,
      state: 'Posted',
      date,
      format: p.format === 'photo_carousel' ? 'Slideshow' : 'Reel',
      type: typeOf(types, p.libraryBriefId, p.title, p.format),
      views: p.views,
      tiktok: p.tiktok,
      instagram: p.instagram,
      postUrl: p.postUrl,
      postUrls: p.postUrls,
      signups: p.signups,
      salesCents: p.salesCents,
      earnedCents: p.earnedCents,
      daily: p.daily,
      mediaPath: null,
      mediaFormat: p.format === 'photo_carousel' ? 'photo_carousel' : 'video',
    });
  }

  const roster = (rosterRes.data ?? []) as RosterRow[];
  const paths = roster.map((r) => r.avatar_path).filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from('avatars').createSignedUrls(paths, 3600);
    for (const e of data ?? []) if (e.path && e.signedUrl) signed.set(e.path, e.signedUrl);
  }
  const handles = new Map<string, string>();
  const bare = (h: string | null | undefined) => (h ? h.trim().replace(/^@+/, '') || null : null);
  const accountsOf = new Map<string, { tiktok: string | null; instagram: string | null }>();
  const approved = new Set<string>();
  for (const acc of (accountsRes.data ?? []) as AccountRow[]) {
    if (acc.status === 'approved') approved.add(acc.creator_id);
    const h = acc.tiktok_handle ?? acc.instagram_handle;
    if (h) handles.set(acc.creator_id, h.startsWith('@') ? h : `@${h}`);
    const had = accountsOf.get(acc.creator_id);
    accountsOf.set(acc.creator_id, { tiktok: had?.tiktok ?? bare(acc.tiktok_handle), instagram: had?.instagram ?? bare(acc.instagram_handle) });
  }
  const earned = new Map<string, number>();
  for (const e of ledgerRes.data ?? []) earned.set(e.creator_id, (earned.get(e.creator_id) ?? 0) + e.amount_cents);

  const listings = ((listingsRes.data ?? []) as unknown as { posts_per_day_min: number | null; posts_per_day_max: number | null; post_days?: number[] | null; status: string; updated_at: string }[])
    .slice()
    .sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.updated_at.localeCompare(a.updated_at));
  const perDay = Math.max(1, listings[0]?.posts_per_day_min ?? DEFAULT_PER_DAY);
  const perDayMax = Math.max(perDay, listings[0]?.posts_per_day_max ?? perDay);
  const postDays = listings[0]?.post_days?.length ? listings[0].post_days : [0, 1, 2, 3, 4, 5, 6];
  const starts = new Map<string, Date>();
  for (const row of (startsRes.data ?? []) as { creator_id: string; start_date: string }[]) starts.set(row.creator_id, parseDayKey(row.start_date));

  const codes = new Map<string, string>();
  for (const row of codesRes.data ?? []) if (row.creator_id) codes.set(row.creator_id, row.code);

  const creators: V2Creator[] = roster
    .filter((r): r is RosterRow & { id: string } => !!r.id)
    .map((r, i) => {
      const mine = posts.filter((p) => p.creatorId === r.id && p.state === 'Posted');
      return {
        id: r.id,
        name: r.full_name?.trim() || 'Creator',
        handle: handles.get(r.id) ?? null,
        tiktok: accountsOf.get(r.id)?.tiktok ?? null,
        instagram: accountsOf.get(r.id)?.instagram ?? null,
        photo: r.avatar_path ? (signed.get(r.avatar_path) ?? null) : null,
        tone: TONES[i % TONES.length],
        posts: mine.length,
        views: mine.reduce((n, p) => n + p.views, 0),
        earnedCents: earned.get(r.id) ?? 0,
        code: codes.get(r.id) ?? null,
        signups: analytics.creatorSales.get(r.id)?.signups ?? 0,
        salesCents: analytics.creatorSales.get(r.id)?.salesCents ?? 0,
        warmupEndsAt: warming.get(r.id) ?? null,
        posting: approved.has(r.id),
        startDate: starts.get(r.id) ?? null,
        timezone: zones.get(r.id) ?? null,
        perDay: signedTerms.get(r.id)?.perDay ?? null,
        perDayMax: signedTerms.get(r.id)?.perDayMax ?? null,
        // The days signed for, less any day the campaign no longer posts on (see the creator's Home).
        postDays: ((signedDays) => (signedDays ? (signedDays.filter((d) => postDays.includes(d)).length ? signedDays.filter((d) => postDays.includes(d)) : postDays) : null))(signedTerms.get(r.id)?.postDays ?? null),
      };
    });

  for (const p of posts) p.companyId = companyId;
  return { posts, creators, days: analytics.days, perDay, perDayMax, postDays, stripeConnected: analytics.stripeConnected, salesConnected: analytics.salesConnected };
}

function mergeDay(a: AnalyticsDay, b: AnalyticsDay): AnalyticsDay {
  return {
    day: a.day,
    views: a.views + b.views,
    signups: a.signups + b.signups,
    salesCents: a.salesCents + b.salesCents,
    instagramViews: a.instagramViews === undefined && b.instagramViews === undefined ? undefined : (a.instagramViews ?? 0) + (b.instagramViews ?? 0),
    codedSignups: a.codedSignups + b.codedSignups,
    codedSalesCents: a.codedSalesCents + b.codedSalesCents,
    postIds: [...a.postIds, ...b.postIds],
  };
}

/** One view over several companies: posts side by side, a person's figures summed, views per day added up. */
function mergeCompanyData(parts: CompanyData[]): CompanyData {
  const posts = parts.flatMap((p) => p.posts);
  const byId = new Map<string, V2Creator>();
  for (const c of parts.flatMap((p) => p.creators)) {
    const had = byId.get(c.id);
    byId.set(
      c.id,
      had
        ? { ...had, posting: had.posting || c.posting, photo: had.photo ?? c.photo, handle: had.handle ?? c.handle, tiktok: had.tiktok ?? c.tiktok, instagram: had.instagram ?? c.instagram, posts: had.posts + c.posts, views: had.views + c.views, earnedCents: had.earnedCents + c.earnedCents, signups: had.signups + c.signups, salesCents: had.salesCents + c.salesCents }
        : c,
    );
  }
  const dayViews = new Map<string, AnalyticsDay>();
  for (const d of parts.flatMap((p) => p.days)) {
    const had = dayViews.get(d.day);
    dayViews.set(d.day, had ? mergeDay(had, d) : { ...d });
  }
  return {
    posts,
    creators: [...byId.values()],
    days: [...dayViews.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)),
    perDay: parts[0]?.perDay ?? DEFAULT_PER_DAY,
    perDayMax: parts[0]?.perDayMax ?? DEFAULT_PER_DAY,
    postDays: parts[0]?.postDays ?? [0, 1, 2, 3, 4, 5, 6],
    stripeConnected: parts.some((p) => p.stripeConnected),
    salesConnected: parts.some((p) => p.salesConnected),
  };
}

/** A forced refresh requested while a load was in flight. */
let queuedRefresh: string | null = null;
// A plain load asked for mid-flight: it runs once the current one lands, so a
// switch of side or company during a load is never left with nothing.
let queuedLoad: string | null = null;

export const useV2Data = create<DataState>((set, get) => ({
  companyId: null,
  scope: null,
  posts: [],
  creators: [],
  days: [],
  perDay: DEFAULT_PER_DAY,
  perDayMax: DEFAULT_PER_DAY,
  postDays: [0, 1, 2, 3, 4, 5, 6],
  stripeConnected: false,
  salesConnected: false,
  previewAccess: null,
  loaded: false,
  loading: false,
  error: null,

  setScope(scope) {
    const key = (x: ScopeCompany[] | null) => (x ? x.map((c) => c.id).sort().join(',') : '');
    if (key(scope) === key(get().scope)) {
      set({ scope });
      return;
    }
    set({ scope, companyId: null, posts: [], creators: [], days: [], loaded: false, error: null });
    // The store was just emptied, and the screens that asked for it have already asked: without a load here they sit
    // on their skeletons until something else happens to reload. A load in flight for the old scope is dropped when it
    // lands, and this one runs straight after it.
    if (scope && scope.length > 0) void get().load(scope[0].id);
  },

  async load(companyId, force = false) {
    const scope = get().scope;
    // The creator side always loads every company it creates for, whichever one a screen asks for.
    const key = scope ? `all:${scope.map((c) => c.id).sort().join(',')}` : companyId;
    if (get().loading) {
      // A forced refresh asked for mid-flight runs once the current load lands.
      if (force) queuedRefresh = companyId;
      else queuedLoad = companyId;
      return;
    }
    if (get().companyId === key && get().loaded && !force) return;
    set({ loading: true, error: null, companyId: key });
    try {
      let data: CompanyData;
      if (scope) {
        const parts = await Promise.all(scope.map((c) => fetchCompanyData(c.id)));
        data = mergeCompanyData(parts);
      } else {
        data = await fetchCompanyData(companyId);
      }
      // The side or company changed while this was loading: the answer is dropped,
      // and loading is cleared so the load asked for since can run.
      if (get().companyId !== key) {
        set({ loading: false });
      } else {
        set({ ...data, loaded: true, loading: false });
      }
    } catch (e) {
      set({ loading: false, loaded: true, error: e instanceof Error ? e.message : 'Could not load' });
    } finally {
      // Whatever path the load took, it is over: the flag can never be left on.
      if (get().loading) set({ loading: false });
    }
    const next = queuedRefresh;
    const again = queuedLoad;
    queuedRefresh = null;
    queuedLoad = null;
    if (next !== null) await get().load(next, true);
    else if (again !== null) await get().load(again);
  },

  seed(data) {
    set({ ...data, perDay: data.perDay ?? DEFAULT_PER_DAY, perDayMax: data.perDayMax ?? data.perDay ?? DEFAULT_PER_DAY, postDays: data.postDays ?? [0, 1, 2, 3, 4, 5, 6], stripeConnected: data.stripeConnected ?? false, salesConnected: data.salesConnected ?? data.stripeConnected ?? false, loaded: true, loading: false, companyId: get().companyId ?? 'preview' });
  },

  async setCreatorCode(creatorId, raw) {
    const companyId = get().companyId;
    if (!companyId) return 'Not signed in.';
    const code = raw.trim().toUpperCase();
    if (code && !/^[A-Z0-9_-]{3,32}$/.test(code)) return 'Use 3 to 32 letters and numbers, no spaces.';
    const mine = () => supabase.from('attribution_links').delete().eq('company_id', companyId).eq('creator_id', creatorId).is('task_id', null).is('assignment_id', null);
    if (!code) {
      const { error } = await mine();
      if (error) return 'Could not remove the code. Try again.';
    } else {
      const taken = get().creators.find((c) => c.id !== creatorId && c.code?.toUpperCase() === code);
      if (taken) return `${taken.name} already has that code.`;
      const { error: clearError } = await mine();
      if (clearError) return 'Could not save the code. Try again.';
      const { error } = await supabase.from('attribution_links').insert({ company_id: companyId, creator_id: creatorId, code });
      if (error) return error.code === '23505' ? 'That code is already in use.' : 'Could not save the code. Try again.';
    }
    set({ creators: get().creators.map((c) => (c.id === creatorId ? { ...c, code: code || null } : c)) });
    return null;
  },
}));

/** Live posts only, newest first, one per title. */
export function livePosts(posts: V2Post[]): V2Post[] {
  return posts.filter((p) => p.state === 'Posted').sort((a, b) => b.date.getTime() - a.date.getTime());
}

/**
 * Posts made from a library brief, matched on the assignment's
 * library_brief_id only. Titles are not unique (two briefs can share one,
 * weekly briefs reuse them), so a title match would count other briefs' posts.
 * Live, waiting and approved only.
 */
export function postsForBrief(posts: V2Post[], brief: Pick<Brief, 'id'>): V2Post[] {
  return posts.filter((p) => p.libraryBriefId === brief.id && (p.state === 'Posted' || p.state === 'Waiting' || p.state === 'Approved'));
}

export function creatorById(creators: V2Creator[], id: string | null): V2Creator | undefined {
  return id ? creators.find((c) => c.id === id) : undefined;
}

/** Fallback creator card for a post whose creator left the roster. */
export function creatorFor(creators: V2Creator[], p: Pick<V2Post, 'creatorId' | 'creatorName'>): V2Creator {
  return creatorById(creators, p.creatorId) ?? { id: p.creatorId ?? 'unknown', name: p.creatorName, handle: null, photo: null, tone: 'grey', posts: 0, views: 0, earnedCents: 0, code: null, signups: 0, salesCents: 0 };
}

/** Sample share split while per-platform metrics are missing. */
export function platformStats(p: V2Post, platform: 'all' | 'tt' | 'ig'): PlatformStats {
  if (platform === 'tt') return p.tiktok;
  if (platform === 'ig') return p.instagram;
  return {
    views: p.views,
    likes: p.tiktok.likes + p.instagram.likes,
    saves: p.tiktok.saves + p.instagram.saves,
    comments: p.tiktok.comments + p.instagram.comments,
    shares: p.tiktok.shares + p.instagram.shares,
  };
}

let refreshSoon: ReturnType<typeof setTimeout> | null = null;

/** Reads the posts again when something moved on the server or the app came back to the front. Several calls at once are one read. */
export function refreshPosts(): void {
  if (refreshSoon) return;
  refreshSoon = setTimeout(() => {
    refreshSoon = null;
    const st = useV2Data.getState();
    if (st.loaded && st.companyId && st.companyId !== 'preview') void st.load(st.companyId, true);
  }, 800);
}
