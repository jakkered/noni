// Company totals only. Account counts come from the product database.
// Stripe supplies trials and net paid charges. Billing customers can be
// created without an app account and are never counted as one.
//
// The legacy FieldVision product database is used only when
// FIELDVISION_COMPANY_ID names the company outright and it has no Stripe
// account connected. It is never guessed from "the only company".
//
// AGGREGATES ONLY: subscription and charge rows are read, counted in memory and
// discarded. Sales use UTC. Supabase signups use New York days.
//
// A company's numbers start the day its first post goes live: before that
// nothing is pulled, and conversion_daily drops any earlier day.
//
// Cron (x-cron-secret) syncs every company; a campaign manager's call syncs
// their active company.
//
// Accounts: a company that connected its Supabase project (read-only OAuth,
// set up on the web) has them counted from its auth.users, hourly.
//
// Env: STRIPE_SECRET_KEY (or STRIPE_CONNECT_SECRET_KEY, when companies connect
// to a different Stripe account than the one that bills them), NONI_SB_OAUTH_CLIENT_ID, NONI_SB_OAUTH_CLIENT_SECRET (function secrets cannot start with SUPABASE_);
// optional FIELDVISION_URL, FIELDVISION_SERVICE_KEY,
// FIELDVISION_COMPANY_ID.

import {
  adminClient,
  authenticate,
  handleCors,
  jsonResponse,
} from '../_shared/wp8.ts';
import { isManagerOf } from '../_shared/membership.ts';
import { SIGNUPS_QUERY, signupCounts } from './signups.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const PAGE_SIZE = 1000;

type FvProfileRow = {
  created_at: string | null;
  trial_started_at: string | null;
};

type FvSubscriptionRow = {
  amount_cents: number | null;
  paid_at: string | null;
};

type DayTotals = {
  new_accounts: number;
  free_trials: number;
  sales_count: number;
  sales_cents: number;
};

function emptyTotals(): DayTotals {
  return { new_accounts: 0, free_trials: 0, sales_count: 0, sales_cents: 0 };
}

function totalsForDay(totals: Map<string, DayTotals>, day: string): DayTotals {
  let entry = totals.get(day);
  if (!entry) {
    entry = emptyTotals();
    totals.set(day, entry);
  }
  return entry;
}

function dayOf(timestamp: string): string {
  return timestamp.slice(0, 10);
}

function fieldVisionEnv(): { url: string; key: string } {
  const url = Deno.env.get('FIELDVISION_URL');
  const key = Deno.env.get('FIELDVISION_SERVICE_KEY');
  if (!url || !key) {
    throw new Error('FIELDVISION_URL / FIELDVISION_SERVICE_KEY missing');
  }
  return { url: url.replace(/\/$/, ''), key };
}

/** Paginated read from FieldVision PostgREST. `query` includes select+filters. */
async function fvRows<T>(query: string): Promise<T[]> {
  const { url, key } = fieldVisionEnv();
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const res = await fetch(`${url}/rest/v1/${query}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Range: `${from}-${from + PAGE_SIZE - 1}`,
      },
    });
    if (!res.ok) {
      throw new Error(`fieldvision ${query.split('?')[0]}: ${res.status} ${await res.text()}`);
    }
    const batch = (await res.json()) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

// ————— FieldVision source (legacy, one company) —————

async function syncFieldVision(companyId: string, days: number, tracked: boolean): Promise<{ rows: number }> {
  const admin = adminClient();
  const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  windowStart.setUTCHours(0, 0, 0, 0);
  const sinceIso = windowStart.toISOString();

  const [profiles, subscriptions] = await Promise.all([
    fvRows<FvProfileRow>(
      `user_profiles?select=created_at,trial_started_at` +
        `&is_demo=not.is.true` +
        `&or=(created_at.gte.${sinceIso},trial_started_at.gte.${sinceIso})`,
    ),
    fvRows<FvSubscriptionRow>(
      `user_subscriptions?select=amount_cents,paid_at&paid_at=gte.${sinceIso}`,
    ),
  ]);

  const totals = new Map<string, DayTotals>();
  for (const row of profiles) {
    if (row.created_at && row.created_at >= sinceIso) {
      totalsForDay(totals, dayOf(row.created_at)).new_accounts += 1;
    }
    if (row.trial_started_at && row.trial_started_at >= sinceIso) {
      totalsForDay(totals, dayOf(row.trial_started_at)).free_trials += 1;
    }
  }
  for (const row of subscriptions) {
    if (!row.paid_at) continue;
    const cents = typeof row.amount_cents === 'number' ? row.amount_cents : 0;
    const t = totalsForDay(totals, dayOf(row.paid_at));
    t.sales_count += 1;
    t.sales_cents += cents;
  }

  const upserts = [...totals.entries()].map(([day, t]) => {
    return {
      company_id: companyId,
      creator_id: null,
      day,
      ...(tracked ? {} : { new_accounts: t.new_accounts }),
      free_trials: t.free_trials,
      sales_count: t.sales_count,
      sales_cents: t.sales_cents,
      synced_at: new Date().toISOString(),
    };
  });

  if (upserts.length > 0) {
    const { error } = await admin
      .from('conversion_daily')
      .upsert(upserts, { onConflict: 'company_id,day,creator_id' });
    if (error) throw error;
  }
  return { rows: upserts.length };
}

// ————— Stripe source —————

const STRIPE_API = 'https://api.stripe.com/v1';

type StripeList<T> = { data: T[]; has_more: boolean };
type StripeSubscription = { id: string; customer: string | null; trial_start: number | null };
type StripeCharge = {
  id: string;
  created: number;
  paid: boolean;
  status: string;
  amount: number;
  amount_refunded: number;
  customer: string | null;
};

/** The key of the Stripe account companies connect theirs to. */
function connectKey(): string {
  const key = Deno.env.get('STRIPE_CONNECT_SECRET_KEY')?.trim() || Deno.env.get('STRIPE_SECRET_KEY');
  if (!key) throw new Error('STRIPE_SECRET_KEY missing');
  return key;
}

/** Every object of a Stripe list created since `since`, read on the connected account. */
async function stripeList<T extends { id: string }>(
  account: string,
  path: string,
  since: number,
  extra: Record<string, string> = {},
): Promise<T[]> {
  const key = connectKey();
  const rows: T[] = [];
  let after: string | null = null;
  for (;;) {
    const params = new URLSearchParams({ limit: '100', ...extra });
    if (since > 0) params.set('created[gte]', String(since));
    if (after) params.set('starting_after', after);
    const res = await fetch(`${STRIPE_API}/${path}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${key}`, 'Stripe-Account': account },
    });
    if (!res.ok) {
      throw new Error(`stripe ${path} for ${account}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
    const page = (await res.json()) as StripeList<T>;
    rows.push(...page.data);
    if (!page.has_more || page.data.length === 0) return rows;
    after = page.data[page.data.length - 1].id;
  }
}

function dayOfUnix(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

async function syncStripe(
  companyId: string,
  account: string,
  days: number,
  /** Customers to leave out: on Noni's own account, the companies paying Noni. */
  skipCustomers?: Set<string>,
): Promise<{ rows: number }> {
  const admin = adminClient();
  const windowStart = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  windowStart.setUTCHours(0, 0, 0, 0);
  const since = Math.floor(windowStart.getTime() / 1000);

  const [allSubscriptions, allCharges] = await Promise.all([
    stripeList<StripeSubscription>(account, 'subscriptions', since, { status: 'all' }),
    stripeList<StripeCharge>(account, 'charges', since),
  ]);

  const skipped = (customer: string | null) => !!customer && !!skipCustomers?.has(customer);
  const subscriptions = allSubscriptions.filter((s) => !skipped(s.customer));
  const charges = allCharges.filter((c) => !skipped(c.customer));

  // Every day of the window gets a company-wide row, so a day whose sales
  // were refunded (or that an earlier source filled) is corrected to zero.
  const totals = new Map<string, DayTotals>();
  for (let t = windowStart.getTime(); t <= Date.now(); t += 24 * 60 * 60 * 1000) {
    totals.set(new Date(t).toISOString().slice(0, 10), emptyTotals());
  }

  for (const sub of subscriptions) {
    if (!sub.trial_start || sub.trial_start < since) continue;
    totalsForDay(totals, dayOfUnix(sub.trial_start)).free_trials += 1;
  }
  for (const ch of charges) {
    if (!ch.paid || ch.status !== 'succeeded') continue;
    const cents = ch.amount - (ch.amount_refunded ?? 0);
    if (cents <= 0) continue;
    const t = totalsForDay(totals, dayOfUnix(ch.created));
    t.sales_count += 1;
    t.sales_cents += cents;
  }

  const syncedAt = new Date().toISOString();
  const upserts = [...totals.entries()].map(([day, t]) => {
    return {
      company_id: companyId,
      creator_id: null,
      day,
      free_trials: t.free_trials,
      sales_count: t.sales_count,
      sales_cents: t.sales_cents,
      synced_at: syncedAt,
    };
  });
  for (let i = 0; i < upserts.length; i += 500) {
    const { error } = await admin
      .from('conversion_daily')
      .upsert(upserts.slice(i, i + 500), { onConflict: 'company_id,day,creator_id' });
    if (error) throw error;
  }
  return { rows: upserts.length };
}

// ————— Dispatch —————

type SyncResult = { company_id: string; source: 'stripe' | 'fieldvision' | 'none'; rows: number; error?: string };

/** A real connected account, not the dev placeholder the web writes in simulated mode. */
function realAccount(id: string | null | undefined): string | null {
  return id && id.startsWith('acct_') && !id.includes('simulated') ? id : null;
}

/** Whether Noni runs this company itself: the only kind allowed to report on
 *  Noni's own Stripe account (Stripe Connect cannot link a platform to itself). */
async function runsOnPlatformStripe(companyId: string): Promise<boolean> {
  const { data, error } = await adminClient()
    .from('platform_stripe_companies')
    .select('company_id')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/** Stripe customers that are companies paying Noni. They live in Noni's own
 *  account and are Noni's revenue, never an in-house company's sales. */
async function noniCustomerIds(): Promise<Set<string>> {
  const { data, error } = await adminClient()
    .from('company_billing')
    .select('stripe_customer_id')
    .not('stripe_customer_id', 'is', null);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.stripe_customer_id as string));
}

let platformAccount: string | null | undefined;

/** The account companies connect to, read once per invocation. */
async function platformAccountId(): Promise<string | null> {
  if (platformAccount !== undefined) return platformAccount;
  const key = connectKey();
  const res = await fetch(`${STRIPE_API}/account`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`stripe account: ${res.status}`);
  platformAccount = ((await res.json()) as { id?: string }).id ?? null;
  return platformAccount;
}

// ————— Accounts from the company's own Supabase project —————

const SUPABASE_API = 'https://api.supabase.com/v1';

/**
 * Trades the stored refresh token for an access token. Supabase rotates the
 * refresh token on every use, so the new one is saved before anything else.
 */
async function supabaseAccessToken(companyId: string): Promise<string | null> {
  const clientId = Deno.env.get('NONI_SB_OAUTH_CLIENT_ID');
  const clientSecret = Deno.env.get('NONI_SB_OAUTH_CLIENT_SECRET');
  if (!clientId || !clientSecret) throw new Error('NONI_SB_OAUTH_CLIENT_ID / NONI_SB_OAUTH_CLIENT_SECRET missing');
  const admin = adminClient();
  const { data: refresh, error } = await admin.rpc('get_supabase_refresh_token', { p_company: companyId });
  if (error) throw error;
  if (typeof refresh !== 'string' || !refresh) return null;

  const res = await fetch(`${SUPABASE_API}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }),
  });
  if (!res.ok) throw new Error(`supabase token refresh: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { access_token?: string; refresh_token?: string };
  if (json.refresh_token) {
    const { error: saveError } = await admin.rpc('set_supabase_refresh_token', {
      p_company: companyId,
      p_token: json.refresh_token,
    });
    if (saveError) throw saveError;
  }
  return json.access_token ?? null;
}

type SignupSource = { project_ref: string | null; sync_paused: boolean; last_event_at: string | null };

async function applyTrackedSignups(companyId: string, source: SignupSource): Promise<void> {
  const admin = adminClient();
  const ref = source.project_ref;
  if (!ref || source.sync_paused) return;

  try {
    const accessToken = await supabaseAccessToken(companyId);
    if (!accessToken) throw new Error('Supabase connection unavailable');
    const res = await fetch(`${SUPABASE_API}/projects/${ref}/database/query/read-only`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: SIGNUPS_QUERY }),
    });
    if (!res.ok) throw new Error(`supabase query for ${ref}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = signupCounts(await res.json());
    const { error: recordError } = await admin.rpc('replace_signup_snapshot', {
      p_company: companyId,
      p_project_ref: ref,
      p_rows: rows,
    });
    if (recordError) throw new Error(recordError.message);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await admin.from('company_signup_sources').update({ last_error: message.slice(0, 500) }).eq('company_id', companyId);
    throw e;
  }
}

/** The New York day of the company's first live post. */
async function postingStart(companyId: string): Promise<string | null> {
  const { data, error } = await adminClient().rpc('company_posting_start', { p_company: companyId });
  if (error) throw error;
  return typeof data === 'string' ? data : null;
}

async function syncCompany(companyId: string, days: number, only?: string): Promise<SyncResult> {
  // Nothing is read from a company's Stripe or Supabase until it is posting.
  // conversion_daily also refuses any day before the first post (migration 219).
  try {
    if (!(await postingStart(companyId))) return { company_id: companyId, source: 'none', rows: 0 };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`sync-conversions ${companyId}: posting start not read:`, message);
    return { company_id: companyId, source: 'none', rows: 0, error: message };
  }
  // A billing sync must never replace tracked signups, even temporarily.
  const { data: source, error } = await adminClient()
    .from('company_signup_sources')
    .select('project_ref, sync_paused, last_event_at')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) return { company_id: companyId, source: 'none', rows: 0, error: error.message };
  const tracked = !!(source?.project_ref || source?.last_event_at);
  const result: SyncResult =
    only === 'signups' ? { company_id: companyId, source: 'none', rows: 0 } : await syncSources(companyId, days, tracked);
  try {
    if (source && tracked) await applyTrackedSignups(companyId, source);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`sync-conversions ${companyId}: account import failed:`, message);
    result.error ??= 'Account sync failed';
  }
  return result;
}

async function syncSources(companyId: string, days: number, tracked: boolean): Promise<SyncResult> {
  const admin = adminClient();
  try {
    const { data: billing, error } = await admin
      .from('company_billing')
      .select('stripe_account_id')
      .eq('company_id', companyId)
      .maybeSingle();
    if (error) throw error;
    const account = realAccount(billing?.stripe_account_id as string | null | undefined);
    // Noni's own Stripe account must never feed a customer company's numbers
    // (an old web build could attach it). Fail closed if it cannot be told apart.
    const onPlatform = !!account && account === (await platformAccountId());
    if (onPlatform && !(await runsOnPlatformStripe(companyId))) {
      console.warn(`sync-conversions ${companyId}: skipped, linked to the platform Stripe account`);
      return { company_id: companyId, source: 'none', rows: 0 };
    }
    if (account) {
      // A company paying Noni is Noni's revenue, never another company's sale,
      // whichever account it is billed from.
      const { rows } = await syncStripe(companyId, account, days, await noniCustomerIds());
      return { company_id: companyId, source: 'stripe', rows };
    }
    if (
      Deno.env.get('FIELDVISION_COMPANY_ID') === companyId &&
      Deno.env.get('FIELDVISION_URL') &&
      Deno.env.get('FIELDVISION_SERVICE_KEY')
    ) {
      const { rows } = await syncFieldVision(companyId, days, tracked);
      return { company_id: companyId, source: 'fieldvision', rows };
    }
    return { company_id: companyId, source: 'none', rows: 0 };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`sync-conversions failed for ${companyId}:`, message);
    return { company_id: companyId, source: 'none', rows: 0, error: message };
  }
}

async function runAll(days: number, only?: string): Promise<void> {
  const admin = adminClient();
  const { data, error } = await admin.from('companies').select('id');
  if (error) {
    console.error('sync-conversions: could not list companies:', error.message);
    return;
  }
  for (const row of data ?? []) {
    const result = await syncCompany(row.id as string, days, only);
    console.log(`sync-conversions ${result.company_id}: source=${result.source} rows=${result.rows}`);
  }
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  try {
    const admin = adminClient();
    const caller = await authenticate(req, admin);
    if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);

    const body = (await req.json().catch(() => null)) as { days?: number; only?: string } | null;
    const only = body?.only === 'signups' ? 'signups' : undefined;
    const days = Math.min(Math.max(Math.floor(body?.days ?? 90), 1), 365);

    if (caller.kind === 'cron') {
      // The cron call has a short HTTP timeout; the sync finishes in the background.
      EdgeRuntime.waitUntil(runAll(days, only));
      return jsonResponse({ started: true }, 202);
    }

    if (
      caller.role !== 'campaign_manager' ||
      !caller.companyId ||
      !(await isManagerOf(admin, caller.userId, caller.companyId, caller.platformAdmin))
    ) {
      return jsonResponse({ error: 'forbidden' }, 403);
    }
    const result = await syncCompany(caller.companyId, days, only);
    if (result.error) return jsonResponse({ error: result.error }, 502);
    return jsonResponse({ ...result, days });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('sync-conversions failed:', message);
    return jsonResponse({ error: message }, 500);
  }
});
