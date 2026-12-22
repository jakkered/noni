/**
 * Marketplace reads and writes. Every write is a database function (migration
 * 155) so the rules live in one place: who may sign, who may accept, what an
 * invite does.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import type {
  CreatorCampaign,
  CreatorFilters,
  CreatorResume,
  CreatorSort,
  FeedListing,
  Listing,
  MarketCreator,
  ThreadMessage,
  ListingBrief,
  TopPost,
} from './marketplace';
import { messageBody, unreadByApplication } from './marketplace';
import { supabase } from './supabase';

// lib/types.ts is generated and does not know migration 155 yet; these calls
// are typed by the shapes in lib/marketplace.ts instead.
const db = supabase as unknown as SupabaseClient;

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

// ------------------------------------------------------------------ creator

export async function loadFeed(): Promise<FeedListing[]> {
  const { data, error } = await db.rpc('marketplace_feed');
  fail(error);
  const rows = (data ?? []) as FeedListing[];
  if (rows.length === 0) return rows;
  // The days a campaign posts on (migration 224) ride beside the feed; a read that fails leaves every day.
  const { data: days } = await db.from('marketplace_listings').select('id, post_days').in('id', rows.map((r) => r.id));
  const byId = new Map(((days ?? []) as { id: string; post_days: number[] | null }[]).map((d) => [d.id, d.post_days]));
  return rows.map((r) => ({ ...r, post_days: byId.get(r.id) ?? null }));
}

export async function loadMyResume(userId: string): Promise<CreatorResume | null> {
  const { data, error } = await db.from('creator_profiles').select('*').eq('user_id', userId).maybeSingle();
  fail(error);
  return (data as CreatorResume | null) ?? null;
}

export async function saveMyResume(patch: Partial<Omit<CreatorResume, 'user_id'>>): Promise<CreatorResume> {
  const { data, error } = await db.rpc('save_creator_profile', { p_patch: patch });
  fail(error);
  return data as CreatorResume;
}

/** Apply to a campaign, signed. The signature waits on the company: their yes makes it the agreement (migration 242). */
export async function applyToListing(listingId: string, signedName: string, signature: string): Promise<{ status: string; start_date: string | null }> {
  const { data, error } = await db.rpc('apply_to_listing', {
    p_listing_id: listingId,
    p_signed_name: signedName,
    p_note: null,
    p_signature: signature || null,
  });
  fail(error);
  return data as { status: string; start_date: string | null };
}

/** Sign the agreement written for this creator, after an accept or an invite, and join the company. */
export async function signAgreement(applicationId: string, signedName: string, signature: string): Promise<{ status: string; start_date: string | null }> {
  const { data, error } = await db.rpc('sign_creator_agreement', {
    p_application_id: applicationId,
    p_signed_name: signedName,
    p_signature: signature || null,
  });
  fail(error);
  return data as { status: string; start_date: string | null };
}

/** The newest agreement waiting on this creator's signature (a company accepted them), if any. */
export async function loadPendingAgreement(creatorId: string): Promise<{ id: string; listing_id: string } | null> {
  const { data, error } = await db
    .from('marketplace_applications')
    .select('id, listing_id')
    .eq('creator_id', creatorId)
    .eq('status', 'offered')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data as { id: string; listing_id: string } | null;
}

/** Every campaign the creator is in, applied to or has left. */
export async function loadMyCampaigns(): Promise<CreatorCampaign[]> {
  const { data, error } = await db.rpc('creator_campaigns');
  fail(error);
  return ((data ?? []) as CreatorCampaign[]).map((c) => ({
    ...c,
    earned_month_cents: Number(c.earned_month_cents) || 0,
    earned_total_cents: Number(c.earned_total_cents) || 0,
  }));
}

/** Leaves one campaign at once. The server allows it only where no notice is owed: no signed agreement, or a new one the creator will not sign (migration 234). */
export async function leaveCampaign(companyId: string): Promise<void> {
  const { error } = await db.rpc('leave_campaign', { p_company_id: companyId });
  fail(error);
}

/** A creator's open request to leave a campaign (migration 234): the agreement ends on `ends_on`, 7 days after asking. */
export type LeaveRequest = { id: string; company_id: string; creator_id: string; reason: string; ends_on: string };

/** Asks to leave; returns the day the creator is out (YYYY-MM-DD). The managers get a push. */
export async function requestLeave(companyId: string, reason: string): Promise<string> {
  const { data, error } = await db.rpc('request_leave', { p_company_id: companyId, p_reason: reason });
  fail(error);
  return String(data ?? '');
}

/** Takes the request back: the creator stays. */
export async function cancelLeaveRequest(companyId: string): Promise<void> {
  const { error } = await db.rpc('cancel_leave_request', { p_company_id: companyId });
  fail(error);
}

/** The day each campaign ends for this creator, by company, for the ones they asked to leave. Empty when it cannot be read. */
export async function loadMyLeaving(creatorId: string): Promise<Record<string, string>> {
  const { data, error } = await db.from('leave_requests').select('company_id, ends_on').eq('creator_id', creatorId).eq('status', 'pending');
  if (error) return {};
  return Object.fromEntries(((data ?? []) as Pick<LeaveRequest, 'company_id' | 'ends_on'>[]).map((r) => [r.company_id, r.ends_on]));
}

/** Company side: this creator's open request to leave, if there is one. */
export async function loadLeaveRequest(companyId: string, creatorId: string): Promise<LeaveRequest | null> {
  const { data, error } = await db.from('leave_requests').select('id, company_id, creator_id, reason, ends_on').eq('company_id', companyId).eq('creator_id', creatorId).eq('status', 'pending').maybeSingle();
  if (error) return null;
  return (data as LeaveRequest | null) ?? null;
}

/** A manager lets the creator go today instead of on the 7th day. */
export async function releaseCreator(requestId: string): Promise<void> {
  const { error } = await db.rpc('release_creator', { p_request_id: requestId });
  fail(error);
}

/** A manager takes a creator off the active campaign today (migration 271). Their posts and earnings stay. */
export async function removeCreator(creatorId: string): Promise<void> {
  const { error } = await db.rpc('remove_creator', { p_creator_id: creatorId });
  fail(error);
}

export async function withdrawApplication(applicationId: string): Promise<void> {
  const { error } = await db.rpc('withdraw_marketplace_application', { p_id: applicationId });
  fail(error);
}

// ------------------------------------------------------------------ company

export async function loadMyListings(companyId: string): Promise<Listing[]> {
  const { data, error } = await db
    .from('marketplace_listings')
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: true });
  fail(error);
  return (data ?? []) as Listing[];
}

/** The listing a company's Market works for: the open one, else the newest. */
export function pickListing(rows: Listing[]): Listing | null {
  return rows.find((l) => l.status === 'open') ?? rows[rows.length - 1] ?? null;
}

/** The company's campaign; the server writes a draft from company data when there is none (managers only). */
export async function ensureListing(): Promise<Listing> {
  const { data, error } = await db.rpc('ensure_marketplace_listing');
  fail(error);
  return data as Listing;
}

/** The company's campaign, made on the spot when it has none. */
export async function loadOrMakeListing(companyId: string): Promise<Listing> {
  return pickListing(await loadMyListings(companyId)) ?? (await ensureListing());
}

/** posts_per_week is derived on the server from posts a day; it is never sent. */
export type ListingPatch = Partial<Omit<Listing, 'id' | 'company_id' | 'contract_body' | 'contract_version' | 'opened_at' | 'posts_per_week'>> & {
  /** YYYY-MM-DD: the day changed terms start for creators already signed (migration 226). The server holds it to its notice rules. */
  terms_start?: string;
};

/** The winning post to copy for each post of the day, by assignment id ('' is any). Not part of the terms, so nobody signs again. */
export async function saveListingFormats(id: string, formats: string[], reference?: { url: string; note: string }): Promise<string[]> {
  const params = { p_id: id, p_formats: formats };
  const { data, error } = reference
    ? await db.rpc('add_listing_reference', { ...params, p_url: reference.url, p_note: reference.note.trim() })
    : await db.rpc('set_listing_post_formats', params);
  fail(error);
  return (data ?? []) as string[];
}

/** Creates the listing when id is null; the server writes the starting agreement. */
export async function saveListing(id: string | null, patch: ListingPatch): Promise<Listing> {
  const { data, error } = await db.rpc('save_marketplace_listing', { p_id: id, p_patch: patch });
  fail(error);
  return data as Listing;
}

export type CreatorQuery = {
  listingId: string | null;
  /** 'all' is everyone NOT on the team yet (browsing); 'team' is the people on it (migration 260). */
  scope: 'all' | 'applicants' | 'invited' | 'team';
  search?: string;
  filters?: CreatorFilters;
  sort?: CreatorSort;
  limit?: number;
  offset?: number;
};

export async function loadCreators(q: CreatorQuery): Promise<{ total: number; rows: MarketCreator[] }> {
  const f = q.filters;
  const { data, error } = await db.rpc('marketplace_creators', {
    p_listing_id: q.listingId,
    p_scope: q.scope,
    p_search: q.search?.trim() || null,
    p_niches: f && f.niches.length > 0 ? f.niches : null,
    p_gender: f?.gender ?? null,
    p_min_age: f?.minAge ?? null,
    p_max_age: f?.maxAge ?? null,
    p_min_views: f?.minViews ?? null,
    p_min_earned_cents: f?.minEarnedCents ?? null,
    p_min_followers: f?.minFollowers ?? null,
    p_experience: f?.experience ?? null,
    p_sort: q.sort ?? 'match',
    p_limit: q.limit ?? 100,
    p_offset: q.offset ?? 0,
  });
  fail(error);
  const out = (data ?? { total: 0, rows: [] }) as { total: number; rows: MarketCreator[] };
  return { total: out.total, rows: out.rows.map((r) => ({ ...r, niches: r.niches ?? [], styles: r.styles ?? [], portfolio: Array.isArray(r.portfolio) ? r.portfolio : [] })) };
}

/** The Review lane: creators who signed and applied and still wait on an answer, newest first, with the campaign's colour. */
export async function loadApplicantLane(companyId: string): Promise<{ applicants: MarketCreator[]; brandColor: string | null }> {
  const listing = pickListing(await loadMyListings(companyId));
  if (!listing) return { applicants: [], brandColor: null };
  const { rows } = await loadCreators({ listingId: listing.id, scope: 'applicants', sort: 'newest' });
  return { applicants: rows.filter((r) => r.application_status === 'applied' && r.application_id), brandColor: listing.brand_color };
}

/** What an applicant's profile shows beyond their creators row (migration 206). */
export type CreatorExtras = {
  linkedin: string | null;
  x: string | null;
  /** Every campaign they are in now or were in (migration 230): the ones they are in now first, then most posts. */
  experience: { id: string; name: string; logo_path: string | null; posts: number; views: number; active: boolean }[];
};

/** Resolves null when the server cannot say: the profile shows without those parts. */
export async function loadCreatorExtras(creatorId: string): Promise<CreatorExtras | null> {
  try {
    const { data, error } = await db.rpc('creator_profile_extras', { p_creator_id: creatorId });
    if (error || !data) return null;
    const d = data as Partial<CreatorExtras>;
    return { linkedin: d.linkedin ?? null, x: d.x ?? null, experience: Array.isArray(d.experience) ? d.experience : [] };
  } catch {
    return null;
  }
}

/** Creators who signed and applied to the company's campaign and still wait on an answer, newest first. */
export async function loadApplicants(companyId: string): Promise<MarketCreator[]> {
  return (await loadApplicantLane(companyId)).applicants;
}

export async function inviteCreator(listingId: string, creatorId: string, message: string): Promise<void> {
  const { error } = await db.rpc('invite_creator_to_listing', {
    p_listing_id: listingId,
    p_creator_id: creatorId,
    p_message: message.trim() || null,
  });
  fail(error);
}

export async function decideApplication(applicationId: string, accept: boolean, startDate?: string | null): Promise<{ status: string; start_date: string | null }> {
  const { data, error } = await db.rpc('decide_marketplace_application', {
    p_id: applicationId,
    p_accept: accept,
    p_note: null,
    p_start_date: startDate ?? null,
  });
  fail(error);
  return data as { status: string; start_date: string | null };
}

/** The agreement exactly as this creator signed it. */
export async function loadSignedContract(applicationId: string): Promise<{ contract_title: string | null; contract_body: string | null; signed_name: string | null; signed_at: string | null } | null> {
  const { data, error } = await db
    .from('marketplace_applications')
    .select('contract_title, contract_body, signed_name, signed_at')
    .eq('id', applicationId)
    .maybeSingle();
  fail(error);
  return data as { contract_title: string | null; contract_body: string | null; signed_name: string | null; signed_at: string | null } | null;
}

// ----------------------------------------------------------------- messages
// One thread per application (migration 164). The company's managers and the
// creator both call these; the server works out which side is asking.

/** The thread, oldest first. Reading it marks the other side's messages read. */
export async function loadThread(applicationId: string): Promise<ThreadMessage[]> {
  const { data, error } = await db.rpc('application_messages', { p_application: applicationId });
  fail(error);
  return (data ?? []) as ThreadMessage[];
}

export async function sendThreadMessage(applicationId: string, draft: string): Promise<ThreadMessage> {
  const body = messageBody(draft);
  if (!body) throw new Error('Write a message first');
  const { data, error } = await db.rpc('send_application_message', { p_application: applicationId, p_body: body });
  fail(error);
  const row = data as { id: string; from_company: boolean; body: string; created_at: string; read_at: string | null };
  return { id: row.id, from_company: row.from_company, mine: true, body: row.body, created_at: row.created_at, read_at: row.read_at };
}

/** Unread messages from the other side, by application id. */
export async function loadThreadUnread(applicationIds: (string | null | undefined)[]): Promise<Record<string, number>> {
  const ids = [...new Set(applicationIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return {};
  const { data, error } = await db.rpc('application_unread', { p_applications: ids });
  fail(error);
  return unreadByApplication((data ?? []) as { application_id: string; unread: number }[]);
}

/**
 * Asks the AI to score every listed creator against this listing and saves
 * the scores. Resolves with how many were ranked; the caller reloads.
 */
export async function rankWithAi(listingId: string): Promise<number> {
  const { data, error } = await supabase.functions.invoke<{ ranked?: number; error?: string }>('marketplace-match', {
    body: { listing_id: listingId },
    timeout: 120_000,
  });
  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return data?.ranked ?? 0;
}

/** Signed photo URLs for a page of creators; missing or unreadable photos fall back to initials. */
export async function signAvatars(paths: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter((p): p is string => !!p))];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const { data } = await supabase.storage.from('avatars').createSignedUrls(unique, 3600);
  for (const entry of data ?? []) {
    if (entry.path && entry.signedUrl) out.set(entry.path, entry.signedUrl);
  }
  return out;
}

/** One creator as this company's campaign sees them, with the campaign's posts a day. Null resume when they have none. */
export async function loadCreatorForCompany(companyId: string, creatorId: string, name: string | null): Promise<{ resume: MarketCreator | null; postsPerDay: number | null }> {
  const listing = pickListing(await loadMyListings(companyId));
  if (!listing) return { resume: null, postsPerDay: null };
  // Someone on the team first: 'all' leaves the team out, which used to show a creator's page with nothing they had filled in.
  const team = await loadCreators({ listingId: listing.id, scope: 'team', limit: 300 }).catch(() => ({ rows: [] as MarketCreator[] }));
  let resume = team.rows.find((r) => r.creator_id === creatorId) ?? null;
  if (!resume) {
    const { rows } = await loadCreators({ listingId: listing.id, scope: 'all', search: name ?? undefined, limit: 50 });
    resume = rows.find((r) => r.creator_id === creatorId) ?? null;
  }
  return { resume, postsPerDay: listing.posts_per_day_min ?? null };
}

/**
 * The company's three most viewed live posts (migration 185). Resolves empty
 * when the function is not there yet or fails: the strip is simply not shown.
 */
/** Up to three of the company's outlines, newest first (migration 203). Empty when there are none or the server cannot say. */
export async function loadListingBriefs(listingId: string): Promise<ListingBrief[]> {
  try {
    const { data, error } = await db.rpc('listing_briefs', { p_listing_id: listingId });
    if (error) return [];
    return ((data ?? []) as Partial<ListingBrief>[])
      .filter((b) => !!b.title?.trim())
      .map((b) => ({ title: (b.title ?? '').trim(), type: b.type ?? 'Talking Head', notes: b.notes ?? null }));
  } catch {
    return [];
  }
}

export async function loadTopPosts(listingId: string): Promise<TopPost[]> {
  try {
    const { data, error } = await db.rpc('listing_top_posts', { p_listing_id: listingId });
    if (error) return [];
    return ((data ?? []) as TopPost[])
      .map((p) => ({ views: Number(p.views) || 0, tiktok_url: p.tiktok_url ?? null, instagram_url: p.instagram_url ?? null, posted_at: p.posted_at ?? null }))
      .filter((p) => p.views > 0 && (p.tiktok_url || p.instagram_url));
  } catch {
    return [];
  }
}
