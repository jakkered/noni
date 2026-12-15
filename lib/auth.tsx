import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { router } from 'expo-router';

import {
  getStoredAccount,
  listStoredAccounts,
  removeStoredAccount,
  upsertStoredAccount,
  type StoredAccount,
} from './accounts';
import {
  defaultMode,
  modesForProfile,
  resolveMode,
  setStoredMode,
  type AppMode,
} from './active-mode';
import {
  fetchMyCompanies,
  setActiveCompany,
  type CompanyMembership,
} from './companies-api';
import { claimSavedJoinLink } from './join-link';
import { registerPushToken } from './notifications';
import { destinationForProfile, type Profile } from './profile';
import { supabase } from './supabase';

export type CompanyPermissions = {
  invite_members: boolean;
  edit_account_template: boolean;
  manage_brand: boolean;
  manage_features: boolean;
  manage_billing: boolean;
  manage_publish_time: boolean;
};

export const NO_PERMISSIONS: CompanyPermissions = {
  invite_members: false,
  edit_account_template: false,
  manage_brand: false,
  manage_features: false,
  manage_billing: false,
  manage_publish_time: false,
};

const ALL_PERMISSIONS: CompanyPermissions = {
  invite_members: true,
  edit_account_template: true,
  manage_brand: true,
  manage_features: true,
  manage_billing: true,
  manage_publish_time: true,
};

/** Company-wide campaign manager access. Every campaign manager sees
    financials and invites creators (owner 2026-12-07: the company toggles are
    gone); only view_signups is still read from
    companies.settings.manager_access. */
export type ManagerAccess = {
  viewFinancials: boolean;
  viewSignups: boolean;
  inviteCreators: boolean;
};

export const DEFAULT_MANAGER_ACCESS: ManagerAccess = {
  viewFinancials: true,
  viewSignups: true,
  inviteCreators: true,
};

const FULL_MANAGER_ACCESS: ManagerAccess = {
  viewFinancials: true,
  viewSignups: true,
  inviteCreators: true,
};

export function parseManagerAccess(settings: unknown): ManagerAccess {
  const root =
    settings && typeof settings === 'object' && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};
  const raw =
    root.manager_access &&
    typeof root.manager_access === 'object' &&
    !Array.isArray(root.manager_access)
      ? (root.manager_access as Record<string, unknown>)
      : {};
  return {
    viewFinancials: true,
    viewSignups: raw.view_signups !== false,
    inviteCreators: true,
  };
}

type AuthState = {
  session: Session | null;
  profile: Profile | null;
  permissions: CompanyPermissions;
  managerAccess: ManagerAccess;
  loading: boolean;
  accounts: StoredAccount[];
  companies: CompanyMembership[];
  activeCompany: CompanyMembership | null;
  activeMode: AppMode;
  refreshProfile: () => Promise<void>;
  refreshManagerAccess: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  refreshCompanies: () => Promise<void>;
  /** Switches company; lands on `preferredMode` when that membership allows it. */
  switchCompany: (companyId: string, preferredMode?: AppMode) => Promise<AppMode | null>;
  setActiveMode: (mode: AppMode) => Promise<void>;
  enableCreatorMode: () => Promise<void>;
  signOut: () => Promise<void>;
  switchAccount: (userId: string) => Promise<void>;
  addAccount: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

/** Throws when the row could not be read, so a bad moment on the network is never taken for a person with no profile. */
async function readProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw new Error(error.message);

  // company_id is null only for pre-join creators; see the Profile type note.
  return data as Profile | null;
}

async function selectProfile(userId: string): Promise<Profile | null> {
  return readProfile(userId).catch((e: unknown) => {
    console.error('profile lookup failed', e);
    return null;
  });
}

/** Launch and foreground re-sync with the server runs at most this often. */
const SERVER_SYNC_MIN_MS = 15_000;

/**
 * True when the server moved the person's company context: a switch on the
 * web or another device, or a removal that reassigned the active company.
 */
export function companyContextChanged(
  current: Pick<Profile, 'active_company_id' | 'role' | 'can_create'>,
  next: Pick<Profile, 'active_company_id' | 'role' | 'can_create'>,
): boolean {
  return (
    current.active_company_id !== next.active_company_id ||
    current.role !== next.role ||
    (current.can_create === true) !== (next.can_create === true)
  );
}

async function fetchProfile(userId: string): Promise<Profile | null> {
  // A group link invite opened before signing in becomes this account's first.
  await claimSavedJoinLink();
  const existing = await selectProfile(userId);
  if (existing) return existing;
  const { error } = await supabase.rpc('claim_pending_invite');
  if (error) return null;
  return selectProfile(userId);
}

/** True when the profile cannot be read right now, as opposed to there being none. */
async function profileUnread(userId: string): Promise<boolean> {
  return readProfile(userId).then(
    (p) => p !== null,
    () => true,
  );
}

// The platform admin and the company admin implicitly hold every permission;
// campaign managers carry theirs on their company_members row.
async function fetchPermissions(
  profile: Profile | null,
): Promise<CompanyPermissions> {
  if (!profile) return NO_PERMISSIONS;
  if (profile.role === 'admin' || profile.role === 'company_admin') {
    return ALL_PERMISSIONS;
  }
  if (profile.role !== 'campaign_manager' || !profile.active_company_id) {
    return NO_PERMISSIONS;
  }
  const { data, error } = await supabase
    .from('company_members')
    .select('permissions')
    .eq('company_id', profile.active_company_id)
    .eq('profile_id', profile.id)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error('permissions lookup failed', error.message);
    return NO_PERMISSIONS;
  }
  const raw = data.permissions as Record<string, unknown>;
  return {
    invite_members: raw.invite_members === true,
    edit_account_template: raw.edit_account_template === true,
    manage_brand: raw.manage_brand === true,
    manage_features: raw.manage_features === true,
    manage_billing: raw.manage_billing === true,
    manage_publish_time: raw.manage_publish_time === true,
  };
}

export async function fetchManagerAccess(
  profile: Profile | null,
): Promise<ManagerAccess> {
  if (!profile) return DEFAULT_MANAGER_ACCESS;
  if (profile.role === 'admin' || profile.role === 'company_admin') {
    return FULL_MANAGER_ACCESS;
  }
  if (!profile.active_company_id) return DEFAULT_MANAGER_ACCESS;
  const { data, error } = await supabase
    .from('companies')
    .select('settings')
    .eq('id', profile.active_company_id)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error('manager access lookup failed', error.message);
    return DEFAULT_MANAGER_ACCESS;
  }
  return parseManagerAccess(data.settings);
}

async function activateStoredAccount(userId: string): Promise<Profile | null> {
  const target = await getStoredAccount(userId);
  if (!target) {
    throw new Error('That account is no longer saved on this device.');
  }
  if (!target.refreshToken.trim()) {
    await removeStoredAccount(userId);
    throw new Error('Session expired. Sign in again for that account.');
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: target.accessToken,
    refresh_token: target.refreshToken,
  });
  if (error || !data.session) {
    await removeStoredAccount(userId);
    const msg = error?.message ?? '';
    if (/refresh token/i.test(msg)) {
      throw new Error('Session expired. Sign in again for that account.');
    }
    throw new Error(msg || 'Could not switch accounts. Sign in again.');
  }

  const nextProfile = await fetchProfile(data.session.user.id);
  await upsertStoredAccount(data.session, nextProfile);
  return nextProfile;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [permissions, setPermissions] = useState<CompanyPermissions>(NO_PERMISSIONS);
  const [managerAccess, setManagerAccess] = useState<ManagerAccess>(
    DEFAULT_MANAGER_ACCESS,
  );
  const [accounts, setAccounts] = useState<StoredAccount[]>([]);
  const [companies, setCompanies] = useState<CompanyMembership[]>([]);
  const [activeMode, setActiveModeState] = useState<AppMode>('admin');
  const [loading, setLoading] = useState(true);
  // Bumped by anything that moves the company context from this device, so a
  // server re-sync that was reading meanwhile does not apply an older answer.
  const contextEpoch = useRef(0);
  const sessionUserId = session?.user?.id ?? null;
  useEffect(() => {
    contextEpoch.current += 1;
  }, [sessionUserId]);

  const refreshAccounts = useCallback(async () => {
    setAccounts(await listStoredAccounts());
  }, []);

  const refreshCompanies = useCallback(async () => {
    try {
      setCompanies(await fetchMyCompanies());
    } catch (e) {
      console.error('companies lookup failed', e);
    }
  }, []);

  const activeCompany = useMemo(
    () =>
      companies.find((c) => c.companyId === profile?.active_company_id) ??
      companies.find((c) => c.isActive) ??
      null,
    [companies, profile?.active_company_id],
  );

  const applyProfileMode = useCallback(async (next: Profile | null) => {
    if (!next) {
      setActiveModeState('admin');
      return;
    }
    try {
      const mode = await resolveMode(next);
      setActiveModeState(mode);
      await setStoredMode(next.id, mode);
    } catch (e) {
      console.error('active mode resolve failed', e);
      setActiveModeState(defaultMode(next));
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const userId = session?.user?.id;
    if (!userId) {
      setProfile(null);
      setPermissions(NO_PERMISSIONS);
      setManagerAccess(DEFAULT_MANAGER_ACCESS);
      return;
    }
    const next = await fetchProfile(userId);
    // Could not be read: the person stays where they are instead of being sent to sign up.
    if (!next && (await profileUnread(userId))) return;
    setProfile(next);
    const [perms, access] = await Promise.all([
      fetchPermissions(next),
      fetchManagerAccess(next),
    ]);
    setPermissions(perms);
    setManagerAccess(access);
    await applyProfileMode(next);
    if (session) {
      await upsertStoredAccount(session, next);
      await refreshAccounts();
    }
  }, [session, refreshAccounts, applyProfileMode]);

  const refreshManagerAccess = useCallback(async () => {
    setManagerAccess(await fetchManagerAccess(profile));
  }, [profile]);

  useEffect(() => {
    let mounted = true;

    void refreshAccounts();

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        if (data.session?.user) {
          const next = await fetchProfile(data.session.user.id);
          if (!mounted) return;
          setProfile(next);
          const [perms, access] = await Promise.all([
            fetchPermissions(next),
            fetchManagerAccess(next),
          ]);
          if (!mounted) return;
          setPermissions(perms);
          setManagerAccess(access);
          await applyProfileMode(next);
          await upsertStoredAccount(data.session, next);
          if (mounted) await refreshAccounts();
        }
        setLoading(false);
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        const next = await fetchProfile(nextSession.user.id);
        if (!next && (await profileUnread(nextSession.user.id))) {
          setProfile((now) => (now?.id === nextSession.user.id ? now : null));
          setLoading(false);
          return;
        }
        setProfile(next);
        const [perms, access] = await Promise.all([
          fetchPermissions(next),
          fetchManagerAccess(next),
        ]);
        setPermissions(perms);
        setManagerAccess(access);
        await applyProfileMode(next);
        await upsertStoredAccount(nextSession, next);
        await refreshAccounts();
      } else {
        setProfile(null);
        setPermissions(NO_PERMISSIONS);
        setManagerAccess(DEFAULT_MANAGER_ACCESS);
        setActiveModeState('admin');
      }
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [refreshAccounts, applyProfileMode]);

  const profileId = profile?.id;
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || !profileId) return;
    // Never asks here: Home asks, with its own sheet first (components/shared/PushAsk). This saves the token of a phone that already said yes.
    void registerPushToken(userId, { ask: false });
  }, [session?.user?.id, profileId]);

  const setActiveMode = useCallback(
    async (mode: AppMode) => {
      if (!profile) return;
      if (!modesForProfile(profile).includes(mode)) return;
      setActiveModeState(mode);
      try {
        await setStoredMode(profile.id, mode);
      } catch (e) {
        console.error('active mode persist failed', e);
      }
      router.replace(destinationForProfile(profile, true, mode));
    },
    [profile],
  );

  const enableCreatorMode = useCallback(async () => {
    if (!profile || !session) return;
    contextEpoch.current += 1;
    if (profile.can_create !== true) {
      const { error } = await supabase.rpc('enable_creator_for_active_company');
      if (error) throw error;
    }
    const next = await fetchProfile(profile.id);
    if (!next) throw new Error('Could not refresh profile.');
    setProfile(next);
    const [perms, access] = await Promise.all([
      fetchPermissions(next),
      fetchManagerAccess(next),
    ]);
    setPermissions(perms);
    setManagerAccess(access);
    await upsertStoredAccount(session, next);
    await refreshAccounts();
    try {
      await setStoredMode(next.id, 'creator');
    } catch (e) {
      console.error('active mode persist failed', e);
    }
    setActiveModeState('creator');
    router.replace(destinationForProfile(next, true, 'creator'));
  }, [profile, session, refreshAccounts]);

  useEffect(() => {
    if (!profile) {
      setCompanies([]);
      return;
    }
    void refreshCompanies();
  }, [profile?.id, profile?.active_company_id, refreshCompanies]);

  const switchCompany = useCallback(
    async (companyId: string, preferredMode?: AppMode) => {
      if (!profile || profile.active_company_id === companyId) return null;
      contextEpoch.current += 1;
      await setActiveCompany(companyId);
      const next = await fetchProfile(profile.id);
      if (!next) throw new Error('profile missing after company switch');
      setProfile(next);
      const [perms, access] = await Promise.all([
        fetchPermissions(next),
        fetchManagerAccess(next),
      ]);
      setPermissions(perms);
      setManagerAccess(access);
      if (session) await upsertStoredAccount(session, next);
      const mode =
        preferredMode && modesForProfile(next).includes(preferredMode)
          ? preferredMode
          : await resolveMode(next);
      try {
        await setStoredMode(next.id, mode);
      } catch (e) {
        console.error('active mode persist failed', e);
      }
      setActiveModeState(mode);
      // Same side of the app: screens keyed on active_company_id refetch in place.
      if (mode !== activeMode) router.replace(destinationForProfile(next, true, mode));
      return mode;
    },
    [profile, session, activeMode],
  );

  // The active company is one server value shared with the web and every
  // other device, and an invite can attach a new company while the app is
  // already signed in. On launch and on return to the foreground: claim any
  // pending invite, re-read the profile, and when the server's context moved
  // follow it the way a local switch does (never switch back). Throttled,
  // and never awaited by the UI.
  const serverSync = useRef({ userId: '', at: 0, running: false });
  const syncWithServer = useCallback(async () => {
    if (!session || !profile) return;
    const userId = profile.id;
    const sync = serverSync.current;
    const now = Date.now();
    if (sync.running) return;
    if (sync.userId === userId && now - sync.at < SERVER_SYNC_MIN_MS) return;
    serverSync.current = { userId, at: now, running: true };
    const epoch = contextEpoch.current;
    try {
      // Attaches invites sent to this email since the last check; a no-op
      // (one indexed lookup) when there are none.
      await supabase.rpc('claim_pending_invite').then(
        () => undefined,
        () => undefined,
      );
      const next = await selectProfile(userId);
      // A local switch or an account change started meanwhile: it wins.
      if (!next || contextEpoch.current !== epoch) return;
      if (companyContextChanged(profile, next)) {
        contextEpoch.current += 1;
        setProfile(next);
        const [perms, access] = await Promise.all([
          fetchPermissions(next),
          fetchManagerAccess(next),
        ]);
        setPermissions(perms);
        setManagerAccess(access);
        await upsertStoredAccount(session, next);
        const mode = modesForProfile(next).includes(activeMode)
          ? activeMode
          : await resolveMode(next);
        try {
          await setStoredMode(next.id, mode);
        } catch (e) {
          console.error('active mode persist failed', e);
        }
        setActiveModeState(mode);
        if (mode !== activeMode) {
          router.replace(destinationForProfile(next, true, mode));
        }
      }
      // A claimed invite shows up in the switcher; a server switch re-sorts it.
      await refreshCompanies();
    } catch (e) {
      console.error('server sync failed', e);
    } finally {
      serverSync.current.running = false;
    }
  }, [session, profile, activeMode, refreshCompanies]);

  const syncWithServerRef = useRef(syncWithServer);
  syncWithServerRef.current = syncWithServer;

  const syncUserId = profile?.id ?? null;
  useEffect(() => {
    if (!syncUserId) return;
    void syncWithServerRef.current();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncWithServerRef.current();
    });
    return () => sub.remove();
  }, [syncUserId]);

  const switchAccount = useCallback(
    async (userId: string) => {
      if (session?.user?.id === userId) return;

      const { data: fresh } = await supabase.auth.getSession();
      if (fresh.session) {
        await upsertStoredAccount(fresh.session, profile);
      }

      try {
        const nextProfile = await activateStoredAccount(userId);
        await refreshAccounts();
        const mode = nextProfile ? await resolveMode(nextProfile) : 'creator';
        setActiveModeState(mode);
        router.replace(destinationForProfile(nextProfile, true, mode));
      } catch (e) {
        await refreshAccounts();
        throw e;
      }
    },
    [session?.user?.id, profile, refreshAccounts],
  );

  const addAccount = useCallback(async () => {
    if (session) {
      await upsertStoredAccount(session, profile);
      await refreshAccounts();
    }
    await supabase.auth.signOut({ scope: 'local' });
    setProfile(null);
    setPermissions(NO_PERMISSIONS);
    setManagerAccess(DEFAULT_MANAGER_ACCESS);
    router.replace('/(auth)/login');
  }, [session, profile, refreshAccounts]);

  const signOut = useCallback(async () => {
    const userId = session?.user?.id;
    await supabase.auth.signOut({ scope: 'local' });
    if (userId) {
      await removeStoredAccount(userId);
    }
    const remaining = await listStoredAccounts();
    setAccounts(remaining);
    if (remaining[0]) {
      try {
        const nextProfile = await activateStoredAccount(remaining[0].userId);
        await refreshAccounts();
        const mode = nextProfile ? await resolveMode(nextProfile) : 'creator';
        setActiveModeState(mode);
        router.replace(destinationForProfile(nextProfile, true, mode));
      } catch {
        setProfile(null);
        setPermissions(NO_PERMISSIONS);
        setManagerAccess(DEFAULT_MANAGER_ACCESS);
        await refreshAccounts();
        router.replace('/(auth)/login');
      }
      return;
    }
    setProfile(null);
    setPermissions(NO_PERMISSIONS);
    setManagerAccess(DEFAULT_MANAGER_ACCESS);
  }, [session?.user?.id, refreshAccounts]);

  const value = useMemo(
    () => ({
      session,
      profile,
      permissions,
      managerAccess,
      loading,
      accounts,
      companies,
      activeCompany,
      activeMode,
      refreshProfile,
      refreshManagerAccess,
      refreshAccounts,
      refreshCompanies,
      switchCompany,
      setActiveMode,
      enableCreatorMode,
      signOut,
      switchAccount,
      addAccount,
    }),
    [
      session,
      profile,
      permissions,
      managerAccess,
      loading,
      accounts,
      companies,
      activeCompany,
      activeMode,
      refreshProfile,
      refreshManagerAccess,
      refreshAccounts,
      refreshCompanies,
      switchCompany,
      setActiveMode,
      enableCreatorMode,
      signOut,
      switchAccount,
      addAccount,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
