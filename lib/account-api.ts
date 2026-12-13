import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from './supabase';

/** A company whose only admin is leaving, with the managers who could take it over. */
export type HandoverCompany = { id: string; name: string; managers: { id: string; name: string }[] };

/** The caller is the only company admin of a team that still has managers: one of them has to be picked first. */
export class SoleAdminError extends Error {
  readonly companies: HandoverCompany[];
  constructor(companies: HandoverCompany[]) {
    super(`Pick the new admin of ${companies.map((c) => c.name).join(', ')} first.`);
    this.name = 'SoleAdminError';
    this.companies = companies;
  }
}

type DeleteResponse = { deleted?: boolean; ok?: boolean; error?: string; message?: string; companies?: unknown[] };

async function readError(error: unknown): Promise<DeleteResponse | null> {
  if (error instanceof FunctionsHttpError) {
    try {
      return (await (error.context as Response).json()) as DeleteResponse;
    } catch {
      return null;
    }
  }
  return null;
}

/** Older servers answered with names only. */
function toCompanies(raw: unknown[] | undefined): HandoverCompany[] {
  return (raw ?? []).map((c) => (typeof c === 'string' ? { id: c, name: c, managers: [] } : (c as HandoverCompany)));
}

/** Company id to the manager who becomes its admin. */
export type Successors = Record<string, string>;

async function callDelete(dryRun: boolean, successors: Successors = {}): Promise<void> {
  const { data, error } = await supabase.functions.invoke('delete-account', {
    body: dryRun ? { dry_run: true, successors } : { successors },
  });
  const body = error ? await readError(error) : (data as DeleteResponse | null);
  if (body?.error === 'sole_admin') throw new SoleAdminError(toCompanies(body.companies));
  if (body?.error) throw new Error(body.message ?? 'Could not delete your account. Try again.');
  if (error) throw new Error('Could not reach Noni. Check your connection and try again.');
}

/** Throws SoleAdminError when a company needs a new admin picked first. */
export async function checkCanDeleteAccount(successors: Successors = {}): Promise<void> {
  await callDelete(true, successors);
}

/**
 * Permanently deletes the signed-in account and erases the person's data.
 * Each company in `successors` is handed to that manager first. Call
 * signOut() after it resolves. Throws SoleAdminError when a pick is missing.
 */
export async function deleteMyAccount(successors: Successors = {}): Promise<void> {
  await callDelete(false, successors);
}

/** Push categories. A missing key means on. */
export type NotificationCategory = 'submissions' | 'reviews' | 'messages' | 'live' | 'streaks' | 'briefs' | 'reminders' | 'earnings';
export type NotificationPrefs = Partial<Record<NotificationCategory, boolean>>;

function parsePrefs(raw: unknown): NotificationPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: NotificationPrefs = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'boolean') out[k as NotificationCategory] = v;
  }
  return out;
}

export function prefOn(prefs: NotificationPrefs, key: NotificationCategory): boolean {
  return prefs[key] !== false;
}

// notification_prefs and set_notification_pref land with migration 126; the
// generated types catch up on the next regen.
type Untyped = {
  from: (t: string) => {
    select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: Error | null }> } };
  };
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>;
};
const db = supabase as unknown as Untyped;

export async function getNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  const { data, error } = await db.from('profiles').select('notification_prefs').eq('id', userId).maybeSingle();
  if (error) throw error;
  return parsePrefs(data?.notification_prefs);
}

export async function setNotificationPref(key: NotificationCategory, on: boolean): Promise<NotificationPrefs> {
  const { data, error } = await db.rpc('set_notification_pref', { p_key: key, p_on: on });
  if (error) throw error;
  return parsePrefs(data);
}
