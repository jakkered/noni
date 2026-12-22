import { useCallback, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Tabs, useFocusEffect, useRouter } from 'expo-router';
import { AppState, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ManagerCompanyChips, useManagerCompanies } from '../../../components/shared';
import { TabBar, type TabBarEntry, type TabFace } from '../../../components/v2';
import { creatorAvatars, reviewTotal, reviewWaiting, useReviewQueue } from '../../../lib/admin-review-queue';
import { useAuth } from '../../../lib/auth';
import { useCompany } from '../../../lib/company-context';
import { unreadDmSummary } from '../../../lib/inbox-api';
import { attachForegroundPush } from '../../../lib/notifications';
import { useSetupGate, useShowManagerSetup } from '../../../lib/setup';
import { ownChannel, supabase } from '../../../lib/supabase';
import { refreshPosts } from '../../../lib/v2-posts';
import { color, screenTransition } from '../../../theme/v2';

// v2 shell: Home (the analytics route), Briefs, the Create button, Review, Messages. Always the
// same five, except Review: it is Setup until the manager's setup list is
// done. Market stays in the folder, hidden from the bar.
const POLL_MS = 45_000;

/** The last Review count seen for a company, so the badge is there on the first frame of the next open. */
const countKey = (companyId: string) => `review-count:${companyId}`;

const ADMIN_ENTRIES: TabBarEntry[] = [
  { kind: 'route', name: 'analytics', icon: 'home', label: 'Home' },
  { kind: 'route', name: 'briefs', icon: 'list_alt', label: 'Briefs' },
  { kind: 'create', label: 'Create Post' },
  { kind: 'route', name: 'index', icon: 'inbox', label: 'Review' },
  { kind: 'route', name: 'messages', icon: 'chat_bubble', label: 'Messages' },
];

const SETUP_ENTRIES: TabBarEntry[] = ADMIN_ENTRIES.map((entry) =>
  entry.kind === 'route' && entry.name === 'index' ? { kind: 'route', name: 'index', icon: 'rocket_launch', label: 'Onboarding' } : entry,
);

export default function AdminTabsLayout() {
  const { profile } = useAuth();
  const { elsewhereTotal } = useCompany();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // Someone who manages more than one company gets the company bar above every tab, as the creator side has.
  const companyBar = useManagerCompanies().length > 1;
  const tabInsets = useMemo(() => (companyBar ? { ...insets, top: 0 } : insets), [companyBar, insets]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dmFrom, setDmFrom] = useState<{ id: string; name: string } | null>(null);
  const [dmPhotos, setDmPhotos] = useState<Record<string, string | null>>({});
  const [last, setLast] = useState<{ companyId: string; count: number } | null>(null);

  const companyId = profile?.active_company_id;
  const meId = profile?.id;

  // The Review store is the one count: posts, songs, accounts and applicants.
  // The tab bar loads it itself, so the badge never waits for the Review tab
  // to be opened. Until the first read lands, the last count seen shows.
  const storeWaiting = useReviewQueue((s) => (s.companyId === companyId && s.status === 'ready' ? reviewTotal(s) : null));
  const waitingCount = storeWaiting ?? (last && last.companyId === companyId ? last.count : 0);

  // The faces on the tabs: who is waiting in Review, and who wrote the newest unread message.
  const reviewId = useReviewQueue((s) => (s.companyId === companyId ? (reviewWaiting(s)?.id ?? null) : null));
  const reviewName = useReviewQueue((s) => (s.companyId === companyId ? (reviewWaiting(s)?.name ?? null) : null));
  const reviewPhoto = useReviewQueue((s) => (reviewId ? (s.avatars[reviewId] ?? null) : null));
  const dmId = dmFrom?.id;
  const dmKnown = useReviewQueue((s) => (dmId ? (s.avatars[dmId] ?? null) : null));
  const faces = useMemo<Record<string, TabFace | null>>(
    () => ({
      index: reviewId && reviewName ? { name: reviewName, photo: reviewPhoto } : null,
      messages: dmFrom ? { name: dmFrom.name, photo: dmKnown ?? dmPhotos[dmFrom.id] ?? null } : null,
    }),
    [reviewId, reviewName, reviewPhoto, dmFrom, dmKnown, dmPhotos],
  );

  useEffect(() => {
    if (!companyId || !dmId || dmId in dmPhotos) return;
    let live = true;
    void creatorAvatars(companyId, [dmId])
      .then((got) => {
        if (live) setDmPhotos((now) => ({ ...now, [dmId]: got[dmId] ?? null }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [companyId, dmId, dmPhotos]);

  useEffect(() => {
    if (!companyId) return;
    let live = true;
    void AsyncStorage.getItem(countKey(companyId))
      .then((raw) => {
        if (live && raw) setLast((now) => (now?.companyId === companyId ? now : { companyId, count: Number(raw) || 0 }));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [companyId]);

  useEffect(() => {
    if (!companyId || storeWaiting === null) return;
    void AsyncStorage.setItem(countKey(companyId), String(storeWaiting))
      .catch(() => undefined)
      .then(() => setLast({ companyId, count: storeWaiting }));
  }, [companyId, storeWaiting]);

  // Read on open, and again the moment anything changes: a row moves on the
  // server (company_activity), a push lands, or the app comes back to the front.
  useEffect(() => {
    if (!companyId) return;
    const reload = () => {
      void useReviewQueue.getState().load(companyId, { quiet: true, again: true });
      refreshPosts();
    };
    reload();
    const channel = ownChannel(`review-badge-${companyId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'company_activity', filter: `company_id=eq.${companyId}` }, reload)
      .subscribe();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    const detachPush = attachForegroundPush(reload);
    return () => {
      void supabase.removeChannel(channel);
      app.remove();
      detachPush();
    };
  }, [companyId]);

  useFocusEffect(
    useCallback(() => {
      if (companyId === undefined || meId === undefined) return;
      const read = () => {
        void unreadDmSummary(companyId, meId)
          .then(({ count, from }) => {
            setUnreadCount(count);
            setDmFrom((now) => (now?.id === from?.id ? now : from));
          })
          .catch(() => undefined);
        void useReviewQueue.getState().load(companyId, { quiet: true });
      };
      read();
      const timer = setInterval(read, POLL_MS);
      return () => clearInterval(timer);
    }, [companyId, meId]),
  );

  // Setup takes Review's place until it is done. Posts already waiting keep Review in reach.
  useEffect(() => {
    useSetupGate.setState({ waiting: waitingCount > 0 });
  }, [waitingCount]);
  const setup = useShowManagerSetup(profile);

  const onCreate = () => router.push({ pathname: '/(admin)/new-brief', params: { slot: 'new' } });

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      {companyBar ? <ManagerCompanyChips style={{ paddingTop: insets.top + 6, paddingHorizontal: 20, paddingBottom: 4 }} /> : null}
      {/* The bar holds the top inset, so the tabs under it start flush. */}
      <SafeAreaInsetsContext.Provider value={tabInsets}>
    <Tabs
      tabBar={(props) => (
        <TabBar
          {...props}
          entries={setup ? SETUP_ENTRIES : ADMIN_ENTRIES}
          onCreate={onCreate}
          counts={{ index: setup ? undefined : waitingCount || undefined, messages: unreadCount || undefined }}
          faces={setup ? { messages: faces.messages } : faces}
          // Red dot: a creator is waiting on you in another company (or on the other side).
          dots={{ index: !setup && elsewhereTotal > 0 }}
        />
      )}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: color.bg },
        animation: screenTransition.tab,
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Review' }} />
      <Tabs.Screen name="briefs" options={{ title: 'Briefs' }} />
      <Tabs.Screen name="market" options={{ title: 'Market', href: null }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages' }} />
      <Tabs.Screen name="analytics" options={{ title: 'Home' }} />
      <Tabs.Screen name="setup" options={{ title: 'Onboarding', href: null }} />
    </Tabs>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}
