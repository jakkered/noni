import { router, useSegments } from 'expo-router';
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

import { modesForProfile, type AppMode } from './active-mode';
import { useAuth } from './auth';
import {
  fetchCompanyStatusSummary,
  fetchNotificationsFeed,
  markAllNotificationsRead,
  markNotificationRead,
  sideForRole,
  statusKey,
  type CompanyMembership,
  type CompanyNotification,
  type CompanySide,
  type CompanyStatus,
} from './companies-api';
import { modeForDeepLink, parseDeepLink, routeForDeepLink } from './deep-link';
import { attachForegroundPushRefresh, attachNotificationRouting } from './notifications';
import { supabase } from './supabase';
import { useV2Data } from './v2-posts';

export type SwitchToastState = {
  companyId: string;
  name: string;
  logoPath: string | null;
  /** A company the person was just added to, not the one they are now in. */
  added?: boolean;
};

type CompanyState = {
  companies: CompanyMembership[];
  /** Companies the person creates for. */
  creatorCompanies: CompanyMembership[];
  /** No company they create for yet: the creator side is the new creator setup list. */
  noCampaign: boolean;
  /** The one company the creator side shows. 'all' only when there is none to pick. */
  creatorFilter: string;
  /** Picks the company the creator side shows and points the app at it. */
  setCreatorFilter: (companyId: string) => void;
  /** Points the app at a company before opening one of its items. Silent on the creator side. */
  enterCompany: (companyId: string) => Promise<void>;
  active: CompanyMembership | null;
  /** The side of the app the user is on right now. */
  activeSide: CompanySide;
  /** Manager row when the membership has one, else the creator row, keyed by company_id. */
  summary: Record<string, CompanyStatus>;
  /** Every (company, side) row. Render `line` verbatim. */
  summaryRows: CompanyStatus[];
  /** Row for one company and side, or undefined before the first load. */
  statusFor: (companyId: string, side: CompanySide) => CompanyStatus | undefined;
  /** Rows other than the current (company, side) with something waiting, most waiting first. */
  elsewhere: CompanyStatus[];
  /** Sum of waiting across those rows (the pill badge). */
  elsewhereTotal: number;
  anyWaiting: boolean;
  notifications: CompanyNotification[];
  unreadNotifications: number;
  switching: boolean;
  toast: SwitchToastState | null;
  switcherOpen: boolean;
  notificationsOpen: boolean;
  /** Resolves with the mode after the switch, or null when already active. */
  switchTo: (companyId: string, side?: CompanySide) => Promise<AppMode | null>;
  /** Lands on a (company, side) pair: switches company, flips side, or both. */
  switchToSide: (companyId: string, side: CompanySide) => Promise<void>;
  refreshSummary: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  /** Marks read, switches company when needed, then routes to the deep link. */
  openNotification: (n: CompanyNotification) => Promise<void>;
  markAllRead: () => Promise<void>;
  openSwitcher: () => void;
  closeSwitcher: () => void;
  openNotifications: () => void;
  closeNotifications: () => void;
};

const CompanyContext = createContext<CompanyState | null>(null);

const TOAST_MS = 2200;
const REALTIME_DEBOUNCE_MS = 400;

export function CompanyProvider({ children }: { children: ReactNode }) {
  const {
    profile,
    session,
    loading,
    activeMode,
    setActiveMode,
    enableCreatorMode,
    companies,
    activeCompany,
    switchCompany,
    refreshCompanies,
  } = useAuth();
  const segments = useSegments();
  const inModeGroup = segments[0] === '(admin)' || segments[0] === '(creator)';
  const [summaryRows, setSummaryRows] = useState<CompanyStatus[]>([]);
  const [notifications, setNotifications] = useState<CompanyNotification[]>([]);
  const [switching, setSwitching] = useState(false);
  const [toast, setToast] = useState<SwitchToastState | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const picking = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userId = profile?.id ?? null;
  const activeCompanyId = profile?.active_company_id ?? null;
  const activeSide: CompanySide = activeMode === 'creator' ? 'creator' : 'admin';

  const refreshSummary = useCallback(async () => {
    if (!userId) {
      setSummaryRows([]);
      return;
    }
    try {
      setSummaryRows(await fetchCompanyStatusSummary());
    } catch (e) {
      console.error('company summary failed', e);
    }
  }, [userId]);

  const refreshNotifications = useCallback(async () => {
    if (!userId) {
      setNotifications([]);
      return;
    }
    try {
      setNotifications(await fetchNotificationsFeed());
    } catch (e) {
      console.error('notifications feed failed', e);
    }
  }, [userId]);

  useEffect(() => {
    void refreshSummary();
    void refreshNotifications();
  }, [refreshSummary, refreshNotifications, activeCompanyId]);

  // Foreground: the badge must not be stale after time away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshSummary();
        void refreshNotifications();
      }
    });
    return () => sub.remove();
  }, [refreshSummary, refreshNotifications]);

  // company_activity is bumped by triggers for every company the user belongs
  // to, so this is the one channel that reaches across the active company.
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`company-activity-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'company_activity' },
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            void refreshSummary();
            void refreshNotifications();
          }, REALTIME_DEBOUNCE_MS);
        },
      )
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [userId, refreshSummary, refreshNotifications]);

  const showToast = useCallback((next: SwitchToastState) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  // The active company can also move from the server (a switch on the web or
  // another device, picked up when the app returns to the foreground), and an
  // invite can add a company while the app is open. Both get the same toast a
  // local switch does, so the change is never silent.
  const localSwitch = useRef(false);
  const seen = useRef<{
    userId: string | null;
    activeId: string | null;
    known: Set<string> | null;
  }>({ userId: null, activeId: null, known: null });
  useEffect(() => {
    const prev = seen.current;
    if (prev.userId !== userId) {
      seen.current = {
        userId,
        activeId: activeCompanyId,
        known: companies.length > 0 ? new Set(companies.map((c) => c.companyId)) : null,
      };
      return;
    }
    if (companies.length === 0) return;
    let announced = false;
    if (prev.activeId !== activeCompanyId) {
      const target = companies.find((c) => c.companyId === activeCompanyId);
      if (prev.activeId !== null && !localSwitch.current && target) {
        showToast({ companyId: target.companyId, name: target.name, logoPath: target.logoPath });
        announced = true;
      }
      // Not in the list yet: wait for the companies refresh that follows.
      if (target || activeCompanyId === null) prev.activeId = activeCompanyId;
    }
    if (prev.known !== null) {
      const known = prev.known;
      const added = companies.find((c) => !known.has(c.companyId));
      if (added) {
        void refreshSummary();
        if (!announced && added.companyId !== activeCompanyId) {
          showToast({
            companyId: added.companyId,
            name: added.name,
            logoPath: added.logoPath,
            added: true,
          });
        }
      }
    }
    prev.known = new Set(companies.map((c) => c.companyId));
  }, [userId, activeCompanyId, companies, showToast, refreshSummary]);

  const switchTo = useCallback(
    async (companyId: string, side?: CompanySide) => {
      if (companyId === activeCompanyId) return null;
      setSwitching(true);
      localSwitch.current = true;
      try {
        const mode = await switchCompany(companyId, side);
        await Promise.all([refreshCompanies(), refreshSummary(), refreshNotifications()]);
        const target =
          companies.find((c) => c.companyId === companyId) ??
          summaryRows.find((s) => s.companyId === companyId);
        // The creator side shows every company at once, so moving between them is not a switch.
        const silent = activeSide === 'creator' && side !== 'admin';
        if (target && !silent) {
          showToast({ companyId, name: target.name, logoPath: target.logoPath });
        }
        return mode;
      } finally {
        localSwitch.current = false;
        setSwitching(false);
      }
    },
    [
      activeCompanyId,
      switchCompany,
      refreshCompanies,
      refreshSummary,
      refreshNotifications,
      companies,
      summaryRows,
      showToast,
      activeSide,
    ],
  );

  const enterCompany = useCallback(
    async (companyId: string) => {
      if (companyId === activeCompanyId) return;
      await switchTo(companyId, activeSide);
    },
    [activeCompanyId, activeSide, switchTo],
  );

  const creatorCompanies = useMemo(
    () => companies.filter((c) => c.role === 'creator' || c.canCreate),
    [companies],
  );

  // The shared post store merges every creator company on the creator side and holds one company on the manager side.
  useEffect(() => {
    useV2Data
      .getState()
      .setScope(
        activeSide === 'creator' && creatorCompanies.length > 0
          ? creatorCompanies.map((c) => ({ id: c.companyId, name: c.name, logoPath: c.logoPath }))
          : null,
      );
  }, [activeSide, creatorCompanies]);

  // The creator side is one company at a time: the one picked in the bar, else the one the app is on.
  const isMine = (id: string | null) => id !== null && creatorCompanies.some((c) => c.companyId === id);
  const shownFilter = isMine(picked)
    ? (picked as string)
    : isMine(activeCompanyId)
      ? (activeCompanyId as string)
      : (creatorCompanies[0]?.companyId ?? 'all');

  // The bar answers at once; the server follows. A pick that fails stays on screen, and opening an item points the app again.
  const setCreatorFilter = useCallback(
    (companyId: string) => {
      setPicked(companyId);
      picking.current += 1;
      void enterCompany(companyId)
        .catch((e) => console.error('creator company pick failed', e))
        .finally(() => {
          picking.current -= 1;
        });
    },
    [enterCompany],
  );

  // No company at all, or companies they only manage: a new creator, whatever they run on the manager side.
  const noCampaign = !activeCompanyId || (companies.length > 0 && creatorCompanies.length === 0);

  // On the creator side the app is always on a company they create for. The first one they get
  // (an application accepted while they sat on a company they only manage) is entered for them.
  const onCreatorCompany = creatorCompanies.some((c) => c.companyId === activeCompanyId);
  const firstCreatorCompany = creatorCompanies[0]?.companyId ?? null;
  useEffect(() => {
    if (activeSide !== 'creator' || !inModeGroup || onCreatorCompany || firstCreatorCompany === null || picking.current > 0) return;
    setCreatorFilter(firstCreatorCompany);
  }, [activeSide, inModeGroup, onCreatorCompany, firstCreatorCompany, setCreatorFilter]);

  // The app moved to another company some other way (a push, an item opened, Create): the bar follows.
  useEffect(() => {
    if (picking.current === 0) setPicked(activeCompanyId);
  }, [activeCompanyId]);

  const switchToSide = useCallback(
    async (companyId: string, side: CompanySide) => {
      if (companyId !== activeCompanyId) {
        await switchTo(companyId, side);
        return;
      }
      if (side === activeSide) return;
      if (
        side === 'creator' &&
        (!profile || !modesForProfile(profile).includes('creator'))
      ) {
        await enableCreatorMode();
        return;
      }
      await setActiveMode(side);
    },
    [
      activeCompanyId,
      activeSide,
      switchTo,
      setActiveMode,
      enableCreatorMode,
      profile,
    ],
  );

  // Push taps, warm and cold start. Waits for companies so a cold start tap
  // can switch before routing. attachNotificationRouting handles the cold
  // start response once per app process.
  const companiesLoaded = companies.length > 0;
  useEffect(() => {
    if (loading || !session?.user || !inModeGroup || !companiesLoaded) return;
    return attachNotificationRouting(
      () => activeMode,
      async (data) => {
        const companyId = data.company_id;
        if (typeof companyId !== 'string' || companyId.length === 0) return null;
        return switchTo(companyId);
      },
      setActiveMode,
    );
  }, [loading, session?.user, inModeGroup, companiesLoaded, activeMode, switchTo, setActiveMode]);

  // Foreground push from another company: banner shows, counts move, no switch.
  useEffect(() => {
    if (!userId) return;
    return attachForegroundPushRefresh(
      () => activeCompanyId,
      () => {
        void refreshSummary();
        void refreshNotifications();
      },
    );
  }, [userId, activeCompanyId, refreshSummary, refreshNotifications]);

  const markRead = useCallback(async (id: string) => {
    setNotifications((rows) =>
      rows.map((n) => (n.id === id && !n.readAt ? { ...n, readAt: new Date().toISOString() } : n)),
    );
    try {
      await markNotificationRead(id);
    } catch (e) {
      console.error('mark notification read failed', e);
    }
  }, []);

  const markAllRead = useCallback(async () => {
    const now = new Date().toISOString();
    setNotifications((rows) => rows.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    try {
      await markAllNotificationsRead();
    } catch (e) {
      console.error('mark all notifications read failed', e);
    }
  }, []);

  const openNotification = useCallback(
    async (n: CompanyNotification) => {
      void markRead(n.id);
      const link = parseDeepLink(n.deepLink);
      let mode: AppMode | null = null;
      if (n.companyId !== activeCompanyId) {
        try {
          mode = await switchTo(n.companyId);
        } catch (e) {
          console.error('notification company switch failed', e);
          return;
        }
      }
      if (!link) return;
      const wanted = modeForDeepLink(link);
      if (wanted !== (mode ?? activeMode)) await setActiveMode(wanted);
      // A tab is gone to, never stacked on itself: Home pushed over Home drew a blank screen (Sebastian, 2026-12-14).
      const href = routeForDeepLink(link);
      if (href.includes('/(tabs)')) router.navigate(href as never);
      else router.push(href as never);
    },
    [activeCompanyId, activeMode, markRead, switchTo, setActiveMode],
  );

  const summary = useMemo(() => {
    const byId: Record<string, CompanyStatus> = {};
    for (const row of summaryRows) {
      const existing = byId[row.companyId];
      if (!existing || sideForRole(existing.role) === 'creator') byId[row.companyId] = row;
    }
    return byId;
  }, [summaryRows]);

  const byKey = useMemo(() => {
    const map: Record<string, CompanyStatus> = {};
    for (const row of summaryRows) map[statusKey(row.companyId, sideForRole(row.role))] = row;
    return map;
  }, [summaryRows]);

  const statusFor = useCallback(
    (companyId: string, side: CompanySide) => byKey[statusKey(companyId, side)],
    [byKey],
  );

  const elsewhere = useMemo(
    () =>
      summaryRows
        .filter(
          (s) =>
            s.waiting > 0 &&
            !(s.companyId === activeCompanyId && sideForRole(s.role) === activeSide),
        )
        .sort((a, b) => b.waiting - a.waiting),
    [summaryRows, activeCompanyId, activeSide],
  );

  const elsewhereTotal = useMemo(
    () => elsewhere.reduce((n, s) => n + s.waiting, 0),
    [elsewhere],
  );

  const anyWaiting = useMemo(() => summaryRows.some((s) => s.waiting > 0), [summaryRows]);

  // The bell shows only the side the app is on: a creator never sees "applied to your campaign", a manager never sees "due today".
  const sideNotifications = useMemo(() => {
    const mine = activeSide === 'creator' ? 'noni://creator/' : 'noni://manager/';
    const other = activeSide === 'creator' ? 'noni://manager/' : 'noni://creator/';
    return notifications.filter((n) => n.deepLink.startsWith(mine) || !n.deepLink.startsWith(other));
  }, [notifications, activeSide]);

  const unreadNotifications = useMemo(
    () => sideNotifications.filter((n) => n.readAt === null).length,
    [sideNotifications],
  );

  const openSwitcher = useCallback(() => setSwitcherOpen(true), []);
  const closeSwitcher = useCallback(() => setSwitcherOpen(false), []);
  const openNotifications = useCallback(() => {
    void refreshNotifications();
    setNotificationsOpen(true);
  }, [refreshNotifications]);
  const closeNotifications = useCallback(() => setNotificationsOpen(false), []);

  const value = useMemo<CompanyState>(
    () => ({
      companies,
      creatorCompanies,
      noCampaign,
      creatorFilter: shownFilter,
      setCreatorFilter,
      enterCompany,
      active: activeCompany,
      activeSide,
      summary,
      summaryRows,
      statusFor,
      elsewhere,
      elsewhereTotal,
      anyWaiting,
      notifications: sideNotifications,
      unreadNotifications,
      switching,
      toast,
      switcherOpen,
      notificationsOpen,
      switchTo,
      switchToSide,
      refreshSummary,
      refreshNotifications,
      markRead,
      openNotification,
      markAllRead,
      openSwitcher,
      closeSwitcher,
      openNotifications,
      closeNotifications,
    }),
    [
      companies,
      creatorCompanies,
      noCampaign,
      shownFilter,
      setCreatorFilter,
      enterCompany,
      activeCompany,
      activeSide,
      summary,
      summaryRows,
      statusFor,
      elsewhere,
      elsewhereTotal,
      anyWaiting,
      sideNotifications,
      unreadNotifications,
      switching,
      toast,
      switcherOpen,
      notificationsOpen,
      switchTo,
      switchToSide,
      refreshSummary,
      refreshNotifications,
      markRead,
      openNotification,
      markAllRead,
      openSwitcher,
      closeSwitcher,
      openNotifications,
      closeNotifications,
    ],
  );

  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function useCompany(): CompanyState {
  const ctx = useContext(CompanyContext);
  if (!ctx) throw new Error('useCompany must be used within CompanyProvider');
  return ctx;
}
