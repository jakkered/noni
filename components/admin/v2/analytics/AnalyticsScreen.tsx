// Home tab shell (ANALYTICS.md 1): no page title. The company pill and a
// settings disc, the Dashboard | Creators | Analytics underline tabs, then the
// tab's pane. Dashboard is what waits in Review, the last 30 days at a glance
// and the top posts; Creators is every creator's week of posts, with all posts
// and the calendar on its toggle; Analytics is every number. 450ms skeleton on
// first load.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';

import { useAuth } from '../../../../lib/auth';
import { REFERENCE_VIDEOS, isFormatLink } from '../../../../lib/inspiration';
import { loadMyListings, pickListing } from '../../../../lib/marketplace-api';
import { useReferencePosts } from '../../../../lib/reference-auto';
import { useV2Data } from '../../../../lib/v2-posts';
import { color, shadow } from '../../../../theme/v2';
import { ContextRow } from '../../../shared/ContextRow';
import { Icon, Press, Skeleton, SwipeTabs, TabPane, UnderlineTabs, useTabBarInset } from '../../../v2';
import { LoadError } from '../posts/LoadError';
import { useV2Failed } from '../posts/useV2Refresh';
import { useSalesView } from '../useSalesView';
import { AnalyticsPane } from './AnalyticsPane';
import { isSent } from '../../../../lib/post-progress';
import { scopedPosts } from './periods';
import { PostsPane } from './PostsPane';
import { ReviewCard, type ReviewLane } from './ReviewCard';

type Tab = 'home' | 'posts' | 'analytics';
const TABS: readonly { key: Tab; label: string }[] = [
  { key: 'home', label: 'Dashboard' },
  { key: 'posts', label: 'Creators' },
  { key: 'analytics', label: 'Analytics' },
];
const TAB_KEYS = TABS.map((t) => t.key);
/** A link or push names a tab; Creators and Posts are one tab now. */
const tabFor = (name?: string): Tab | undefined => (name === 'creators' ? 'posts' : TAB_KEYS.find((k) => k === name));
const SKELETON_MS = 450;

export interface AnalyticsScreenProps {
  onSettings?: () => void;
  onCreator: (id: string) => void;
  onPost: (id: string) => void;
  /** Opens Review, on a lane when one was tapped. Without it the Dashboard has no Review card. */
  onReview?: (lane?: ReviewLane) => void;
  /** The company whose Review queue the Dashboard shows. */
  companyId?: string | null;
  /** Opens the manager's messages with a creator. */
  onMessage?: (id: string) => void;
  /** Sends one line to a creator from Posts > Progress. */
  onNudge?: (id: string, body: string) => Promise<void>;
  /** A tab to open on, and to move to when it changes (a push that lands on Posts). */
  openTab?: string;
  /** Pull to refresh on every pane. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Try again after a failed load. */
  onRetry?: () => void;
}

export function AnalyticsScreen({ onSettings, onCreator, onPost, onReview, companyId, onMessage, onNudge, openTab, refreshing = false, onRefresh, onRetry }: AnalyticsScreenProps) {
  const insets = useSafeAreaInsets();
  const bottomInset = useTabBarInset();
  const [tab, setTab] = useState<Tab>(() => tabFor(openTab) ?? 'home');
  // See all on the top posts opens the Creators tab on every post; the tab itself opens on Progress.
  const [postsMode, setPostsMode] = useState<'progress' | 'list'>('progress');
  const pickTab = (t: Tab) => {
    setPostsMode('progress');
    setTab(t);
  };
  const seeAll = () => {
    setPostsMode('list');
    setTab('posts');
  };
  // A push that names a tab moves an already open screen to it.
  const [asked, setAsked] = useState(openTab);
  if (openTab !== asked) {
    setAsked(openTab);
    const to = tabFor(openTab);
    if (to) pickTab(to);
  }
  const [ready, setReady] = useState(false);
  const posts = useV2Data((s) => s.posts);
  const creators = useV2Data((s) => s.creators);
  const days = useV2Data((s) => s.days);
  const perDay = useV2Data((s) => s.perDay);
  const postDays = useV2Data((s) => s.postDays);
  const view = useSalesView();
  const loaded = useV2Data((s) => s.loaded);
  // A retry after a failure has nothing to show yet: skeleton, never zeros.
  const empty = useV2Data((s) => s.loading && s.posts.length === 0 && s.creators.length === 0);
  const live = useMemo(() => scopedPosts(posts), [posts]);
  // Progress counts a post the creator sent, in review, approved or live: an approved post waiting for its time is not "Not sent".
  const sent = useMemo(() => {
    const seen = new Set<string>();
    return posts.filter((p) => isSent(p) && !seen.has(p.id) && !!seen.add(p.id));
  }, [posts]);
  const failed = useV2Failed();
  // Before the first live post: the Dashboard and Analytics show the real numbers (owner 2026-12-08: no mock earnings or posts), with Top posts saying there are none yet. No tab shows sample posts.
  const fresh = live.length === 0;
  // Before the first post, Top posts holds the company's five reference videos.
  const router = useRouter();
  const [references, setReferences] = useState<string[] | null>(null);
  const { session } = useAuth();
  useReferencePosts(companyId, session?.user.id ?? null);
  useFocusEffect(
    useCallback(() => {
      if (!fresh || !companyId) return;
      let on = true;
      void loadMyListings(companyId)
        .then((rows) => {
          if (on) setReferences((pickListing(rows)?.post_formats ?? []).filter(isFormatLink).slice(0, REFERENCE_VIDEOS));
        })
        .catch(() => undefined);
      return () => {
        on = false;
      };
    }, [fresh, companyId]),
  );
  const refresh = onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.grey4} colors={[color.blue]} /> : undefined;

  const review = onReview ? <ReviewCard companyId={companyId} onOpen={onReview} /> : undefined;

  useEffect(() => {
    const t = setTimeout(() => setReady(true), SKELETON_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <View style={{ paddingHorizontal: 20 }}>
        <ContextRow
          style={{ paddingTop: 8, paddingBottom: 8 }}
          right={
            onSettings ? (
              <Press
                accessibilityRole="button"
                accessibilityLabel="Settings"
                onPress={onSettings}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 999,
                  backgroundColor: color.card,
                  alignItems: 'center',
                  justifyContent: 'center',
                  ...shadow.card,
                }}
              >
                <Icon name="settings" size={20} color={color.ink} />
              </Press>
            ) : undefined
          }
        />
        <UnderlineTabs items={TABS} value={tab} onChange={pickTab} size={17} fill style={{ marginBottom: 14 }} />
      </View>
      <SwipeTabs keys={TAB_KEYS} value={tab} onChange={pickTab} style={{ flex: 1 }}>
      {failed ? (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingBottom: bottomInset + 24,
          }}
          refreshControl={refresh}
        >
          <LoadError onRetry={onRetry ?? onRefresh ?? (() => undefined)} what="analytics" />
        </ScrollView>
      ) : !ready || !loaded || empty ? (
        <View style={{ paddingHorizontal: 20, gap: 12 }}>
          <Skeleton h={44} />
          <Skeleton h={290} />
          <Skeleton h={190} />
        </View>
      ) : tab === 'home' ? (
        <TabPane k="h">
          <AnalyticsPane posts={live} creators={creators} days={days} onPost={onPost} onSeeAll={seeAll} view={view} bottomInset={bottomInset} refreshControl={refresh} snapshot onOpen={() => pickTab('analytics')} header={review} first={fresh} references={fresh && companyId ? references ?? [] : undefined} onReferences={() => router.push('/(admin)/reference-videos')} />
        </TabPane>
      ) : tab === 'analytics' ? (
        <TabPane k="a">
          <AnalyticsPane posts={live} creators={creators} days={days} onPost={onPost} onSeeAll={seeAll} view={view} bottomInset={bottomInset} refreshControl={refresh} first={fresh} />
        </TabPane>
      ) : (
        <TabPane k="p">
          <PostsPane posts={live} all={sent} creators={creators} perDay={perDay} postDays={postDays} onPost={onPost} onCreator={onCreator} onMessage={onMessage} onNudge={onNudge} initialMode={postsMode} bottomInset={bottomInset} refreshControl={refresh} companyId={companyId} />
        </TabPane>
      )}
      </SwipeTabs>
    </View>
  );
}
