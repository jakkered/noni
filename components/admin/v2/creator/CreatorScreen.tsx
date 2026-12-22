// One creator, as a manager opens them. It opens on Profile: the profile the
// creator made, as they see it themselves. The other tabs are their work for
// this company under a small header (avatar beside the three figures, name and
// handle under it). Posts is a grid of everything they made, views on each
// tile. Analytics is the company Analytics pane narrowed to this creator.
// Activity is week by week, a ring a day against the posts a day the campaign
// asks for.
import { useMemo, useState, type ReactElement } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, Text, View, type RefreshControlProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dayLabel } from '../../../../lib/agreement-updates';
import type { AnalyticsDay } from '../../../../lib/analytics-api';
import { DEFAULT_TERMS, type MarketCreator } from '../../../../lib/marketplace';
import type { CreatorExtras } from '../../../../lib/marketplace-api';
import { isSent } from '../../../../lib/post-progress';
import { dayKey, fmt, today } from '../../../../lib/v2-format';
import { creatorById, platformStats, useV2Data, type V2Post } from '../../../../lib/v2-posts';
import { sampleAnalytics } from '../../../../lib/v2-preview-data';
import { color } from '../../../../theme/v2';
import { dialog } from '../../../v2/Dialog';
import { toast } from '../../../v2/Toast';
import { Avatar, Button, FilterButton, Icon, Press, Screen, Seg, Sheet, Skeleton, SwipeTabs, UnderlineTabs } from '../../../v2';
import { SocialMark } from '../../../shared/SocialMark';
import { AnalyticsPane } from '../analytics/AnalyticsPane';
import { money as dollars } from '../analytics/series';
import { LoadError, StateCard } from '../posts/LoadError';
import { useV2Failed } from '../posts/useV2Refresh';
import { useSalesView } from '../useSalesView';
import { CreatorProfile } from './CreatorProfile';
import { CreatorActivity } from './CreatorActivity';
import { PostGrid } from './PostGrid';

type Page = 'profile' | 'posts' | 'analytics' | 'activity';
const PAGES: { key: Page; label: string }[] = [
  { key: 'posts', label: 'Posts' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'activity', label: 'Activity' },
];
const PROFILE: { key: Page; label: string } = { key: 'profile', label: 'Profile' };

type Sort = 'new' | 'old' | 'views';
const SORTS: readonly { key: Sort; label: string }[] = [
  { key: 'new', label: 'Newest' },
  { key: 'old', label: 'Oldest' },
  { key: 'views', label: 'Most views' },
];

export interface CreatorScreenProps {
  id: string;
  /** Admin: the Message word in the header. */
  onMessage?: () => void;
  /** Creator app: the settings disc in the header. */
  onSettings?: () => void;
  /** Tab root: no back chevron, bottom clear of the tab bar. */
  tabRoot?: boolean;
  onPost: (p: V2Post) => void;
  /** Posts a day the campaign asks for; the campaign default when not given. */
  postsPerDay?: number;
  /** The Profile tab is on, and the screen opens on it (the company side). */
  profile?: boolean;
  /** The profile they made, as the company sees it. undefined while it loads, null when there is none. */
  resume?: MarketCreator | null;
  /** Their other accounts and their campaigns. undefined while it loads, null when the server could not say. */
  extras?: CreatorExtras | null;
  /** Their photo, for a creator the company's posts do not know yet. */
  photo?: string | null;
  /** Pull to refresh. */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Try again after a failed load. */
  onRetry?: () => void;
  /** They asked to leave (migration 234): the day it ends and why. */
  /** Takes this creator off the campaign today. Absent: nothing to remove them with (their own profile, a tab root). */
  onRemove?: () => Promise<void>;
  leaving?: { endsOn: string; reason: string } | null;
  /** Let them go today instead. Rejects with a message to show. */
  onRelease?: () => Promise<void>;
}

/** The accounts a creator posts on for this company, each opening the profile itself. */
export function campaignLinks(c: { tiktok?: string | null; instagram?: string | null } | null | undefined): { key: 'tiktok' | 'instagram'; handle: string; url: string }[] {
  const out: { key: 'tiktok' | 'instagram'; handle: string; url: string }[] = [];
  if (c?.tiktok) out.push({ key: 'tiktok', handle: c.tiktok, url: `https://www.tiktok.com/@${c.tiktok}` });
  if (c?.instagram) out.push({ key: 'instagram', handle: c.instagram, url: `https://www.instagram.com/${c.instagram}` });
  return out;
}

/**
 * Development builds only: Elan Romo's page shows one sample live post when he has none, so the owner can see how a
 * live post looks on a creator's Profile (owner 2026-12-08). Never in a release build, never saved, opens nothing.
 */
const DEV_SAMPLE_NAME = /^elan romo$/i;
const DEV_SAMPLE_ID = 'dev-sample-live';

function devSample(id: string, name: string | null | undefined, real: V2Post[]): V2Post[] {
  if (!__DEV__ || !name || !DEV_SAMPLE_NAME.test(name.trim()) || real.length > 0) return [];
  const base = sampleAnalytics().posts.find((p) => p.state === 'Posted');
  if (!base) return [];
  const day = today();
  return [{ ...base, id: DEV_SAMPLE_ID, assignmentId: null, creatorId: id, creatorName: name, state: 'Posted', date: day, sentDay: day }];
}

function Figure({ v, label }: { v: string | number; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={styles.figure}>{v}</Text>
      <Text style={styles.figureLabel}>{label}</Text>
    </View>
  );
}

/**
 * The day feed the Analytics pane reads, for one creator: each live post puts
 * its views and sales on the day it went out.
 */
function creatorDays(posts: V2Post[]): AnalyticsDay[] {
  const m = new Map<string, AnalyticsDay>();
  for (const p of posts) {
    const k = dayKey(p.date);
    const d = m.get(k) ?? {
      day: k,
      views: 0,
      instagramViews: 0,
      signups: 0,
      salesCents: 0,
      postIds: [],
    };
    d.views += p.views;
    d.instagramViews = (d.instagramViews ?? 0) + p.instagram.views;
    d.postIds.push(p.id);
    m.set(k, d);
  }
  return [...m.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

const NO_MONEY = { sales: false };

export function CreatorScreen({ id, onMessage, onSettings, tabRoot = false, onPost, postsPerDay = DEFAULT_TERMS.posts_per_day_min, profile = false, resume, extras, photo = null, refreshing = false, onRefresh, onRetry, leaving, onRelease, onRemove }: CreatorScreenProps) {
  const insets = useSafeAreaInsets();
  const posts = useV2Data((s) => s.posts);
  const creators = useV2Data((s) => s.creators);
  const loaded = useV2Data((s) => s.loaded);
  const loading = useV2Data((s) => s.loading);
  const failed = useV2Failed();
  const { spend } = useSalesView();
  const money = useMemo(() => ({ sales: false, spend }), [spend]);
  const refresh: ReactElement<RefreshControlProps> | undefined = onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.grey4} colors={[color.blue]} /> : undefined;
  const [page, setPage] = useState<Page>(profile ? 'profile' : 'posts');
  const [sort, setSort] = useState<Sort>('new');
  const [sorting, setSorting] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [releaseError, setReleaseError] = useState<string | null>(null);

  const now = today();
  const c = creatorById(creators, id);
  // Everything they made, newest first, never a day still to come.
  // Only posts that are live and tracked on a platform: a post still being recorded or in review is not a post here (owner 2026-12-08).
  const real = useMemo(() => posts.filter((p) => p.creatorId === id && p.state === 'Posted' && p.date <= now).sort((a, b) => b.date.getTime() - a.date.getTime()), [posts, id, now]);
  const sampleName = c?.name ?? resume?.full_name ?? null;
  const mine = real.length === 0 && __DEV__ ? devSample(id, sampleName, real) : real;
  // The development sample opens nothing.
  const openPost = (p: V2Post) => {
    if (p.id !== DEV_SAMPLE_ID) onPost(p);
  };
  const grid = useMemo(() => {
    if (sort === 'views') return mine.slice().sort((a, b) => b.views - a.views);
    return sort === 'old' ? mine.slice().reverse() : mine;
  }, [mine, sort]);
  // The company side is three tabs (owner 2026-12-09): the profile they filled in, Posts (their week and its posts), Analytics.
  const tabs = profile ? [PROFILE, { key: 'activity' as Page, label: 'Posts' }, ...PAGES.filter((t) => t.key === 'analytics')] : PAGES;
  const tabKeys = tabs.map((t) => t.key);
  // Someone still setting up has made nothing here: they are known by the profile they filled in.
  const who = c?.name ?? resume?.full_name?.trim() ?? null;
  const campaignDays = useV2Data((st) => st.postDays);
  const live = useMemo(() => mine.filter((p) => p.state === 'Posted'), [mine]);
  // Progress counts a post from the day it was sent, in review or live (the same count as Posts > Progress).
  const sent = useMemo(() => mine.filter(isSent), [mine]);
  const days = useMemo(() => creatorDays(live), [live]);
  const views = live.reduce((n, p) => n + p.views, 0);
  const likes = live.reduce((n, p) => n + platformStats(p, 'all').likes, 0);
  const links = campaignLinks(c);
  // What they have been paid for this company's posts: managers only, never on the creator's own page.
  const paid = !tabRoot && spend ? (c?.earnedCents ?? 0) : null;
  const bottom = tabRoot ? 12 : insets.bottom + 16;

  const right = onSettings ? (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Settings"
      onPress={onSettings}
      style={{
        width: 36,
        height: 36,
        borderRadius: 999,
        backgroundColor: color.grey2,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 8,
      }}
    >
      <Icon name="settings" size={20} color={color.ink} />
    </Press>
  ) : onMessage ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Press accessibilityRole="button" accessibilityLabel="Message" onPress={onMessage} style={styles.message}>
        <Icon name="chat_bubble" size={16} color={color.blueDeep} />
        <Text style={styles.messageText}>Message</Text>
      </Press>
      {onRemove ? (
        // The one thing under the dots is taking them off the campaign, asked once more before it is done.
        <Press
          accessibilityRole="button"
          accessibilityLabel="Remove creator"
          disabled={removing}
          hitSlop={6}
          onPress={() =>
            dialog.alert(`Remove ${who?.split(' ')[0] ?? 'this creator'}?`, undefined, [
              {
                text: 'Remove',
                style: 'destructive',
                onPress: () => {
                  setRemoving(true);
                  onRemove().catch((e: unknown) => {
                    setRemoving(false);
                    toast.error(e instanceof Error ? e.message : 'Could not remove. Try again.');
                  });
                },
              },
              { text: 'Cancel', style: 'cancel' },
            ])
          }
          style={{ width: 36, height: 36, borderRadius: 999, backgroundColor: color.grey2, alignItems: 'center', justifyContent: 'center', opacity: removing ? 0.4 : 1 }}
        >
          <Icon name="more_horiz" size={20} color={color.ink} />
        </Press>
      ) : null}
    </View>
  ) : undefined;
  const header = tabRoot ? (
    <View
      style={{
        height: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingRight: 12,
      }}
    >
      {right}
    </View>
  ) : null;

  if (failed || (!tabRoot && loaded && !loading && !c && !resume && (!profile || resume === null))) {
    return (
      <Screen back={!tabRoot} tabRoot={tabRoot} right={c ? right : undefined}>
        {header}
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: 2,
            paddingBottom: insets.bottom + 40,
          }}
          refreshControl={refresh}
        >
          {failed ? <LoadError onRetry={onRetry ?? onRefresh ?? (() => undefined)} what="this creator" /> : <StateCard icon="person" title="Creator not found" />}
        </ScrollView>
      </Screen>
    );
  }

  if (!loaded || (!c && !tabRoot && (loading || (profile && resume === undefined)))) {
    return (
      <Screen back={!tabRoot} tabRoot={tabRoot} right={right}>
        {header}
        <View style={{ paddingHorizontal: 20, paddingTop: 2, gap: 18 }}>
          <Skeleton h={60} />
          <Skeleton h={46} />
          <Skeleton h={94} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen back={!tabRoot} tabRoot={tabRoot} right={right}>
      {header}
      {/* One swipe area for the whole page: a sideways swipe anywhere moves to the next or previous tab. */}
      <SwipeTabs keys={tabKeys} value={page} onChange={setPage} style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 2, marginBottom: 12 }}>
          <UnderlineTabs items={tabs} value={page} onChange={setPage} style={{ flex: 1 }} />
          {page === 'posts' ? <FilterButton size={38} active={sort === 'new' ? 0 : 1} onPress={() => setSorting(true)} /> : null}
        </View>
        {leaving ? (
          <Press accessibilityRole="button" accessibilityLabel={`Leaving ${dayLabel(leaving.endsOn)}`} onPress={() => setLeaveOpen(true)} style={styles.leaving}>
            <Icon name="logout" size={18} color={color.amber} />
            <Text numberOfLines={1} style={styles.leavingText}>Leaving {dayLabel(leaving.endsOn)}</Text>
            <Icon name="chevron_right" size={22} color={color.amber} />
          </Press>
        ) : null}
        {page === 'profile' ? null : (
          <View style={{ paddingHorizontal: 20 }}>
            <View style={styles.who}>
              <Avatar name={who ?? undefined} photo={c?.photo ?? photo} tone={c?.tone ?? 'grey'} size={64} ring={false} />
              <View style={styles.figures}>
                <Figure v={live.length} label="posts" />
                <Figure v={fmt(views)} label="views" />
                <Figure v={fmt(likes)} label="likes" />
                {paid != null ? <Figure v={dollars(paid)} label="paid out" /> : null}
              </View>
            </View>
            <View style={styles.names}>
              <Text numberOfLines={1} style={styles.name}>
                {who ?? 'Creator'}
              </Text>
              {links.length ? (
                links.map((a) => (
                  <Press key={a.key} accessibilityRole="link" accessibilityLabel={`${a.key === 'tiktok' ? 'TikTok' : 'Instagram'}, @${a.handle}`} onPress={() => void Linking.openURL(a.url).catch(() => undefined)} hitSlop={6} style={styles.link}>
                    <SocialMark k={a.key} size={18} round />
                    <Text numberOfLines={1} style={styles.linkText}>
                      @{a.handle}
                    </Text>
                  </Press>
                ))
              ) : c?.handle ? (
                <Text numberOfLines={1} style={styles.handle}>
                  {c.handle}
                </Text>
              ) : null}
            </View>
          </View>
        )}
        <View style={{ flex: 1 }}>
          {page === 'analytics' ? (
            <AnalyticsPane
              posts={live}
              days={days}
              view={tabRoot ? NO_MONEY : money}
              onPost={(pid) => {
                const p = mine.find((x) => x.id === pid);
                if (p) onPost(p);
              }}
              onSeeAll={() => setPage(profile ? 'activity' : 'posts')}
              bottomInset={bottom}
              refreshControl={refresh}
            />
          ) : page === 'profile' ? (
            <CreatorProfile name={resume?.full_name?.trim() || who || 'Creator'} photo={c?.photo ?? photo} resume={resume} extras={extras} posts={mine.length} views={views} bottomInset={bottom}
              campaign={c ?? null}
              paidCents={paid}
              onPosts={() => setPage('activity')}
            />
          ) : page === 'activity' ? (
            <CreatorActivity posts={sent} perDay={Math.max(1, c?.perDay ?? postsPerDay)} postDays={c?.postDays ?? campaignDays} now={now} onPost={profile ? openPost : onPost} bottomInset={bottom} refreshControl={refresh} />
          ) : (
            <PostGrid posts={grid} onPost={onPost} empty="No posts yet" bottomInset={bottom} refreshControl={refresh} />
          )}
        </View>
      </SwipeTabs>
      <Sheet open={sorting} onClose={() => setSorting(false)} title="Sort">
        <Seg options={SORTS} value={sort} onChange={setSort} />
      </Sheet>
      {/* Their reason in their words, and the one thing a manager can do about it. */}
      <Sheet
        open={leaveOpen && !!leaving}
        onClose={() => setLeaveOpen(false)}
        title={leaving ? `Leaving ${dayLabel(leaving.endsOn)}` : undefined}
        footer={
          onRelease ? (
            <Button
              variant="amber"
              label={releasing ? 'Letting go' : 'Let go today'}
              disabled={releasing}
              onPress={async () => {
                setReleasing(true);
                setReleaseError(null);
                try {
                  await onRelease();
                  setLeaveOpen(false);
                } catch (e) {
                  setReleaseError(e instanceof Error ? e.message : 'That did not go through. Try again.');
                } finally {
                  setReleasing(false);
                }
              }}
            />
          ) : undefined
        }
      >
        {leaving?.reason ? <Text style={{ fontSize: 18, lineHeight: 26, color: color.ink }}>“{leaving.reason}”</Text> : null}
        {releaseError ? <Text style={{ fontSize: 15, lineHeight: 20, color: color.pink, marginTop: 8 }}>{releaseError}</Text> : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  leaving: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingLeft: 14,
    paddingRight: 8,
    marginHorizontal: 20,
    marginBottom: 12,
    borderRadius: 14,
    backgroundColor: color.amberTint,
  },
  leavingText: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.amber },
  message: {
    height: 36,
    paddingHorizontal: 14,
    marginRight: 12,
    borderRadius: 999,
    backgroundColor: color.blueTint,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  messageText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
    color: color.blueDeep,
  },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 2,
  },
  figures: { flex: 1, flexDirection: 'row' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, minWidth: 0 },
  linkText: { flexShrink: 1, fontSize: 14, lineHeight: 18, fontWeight: '600', color: color.blueDeep },
  names: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 2,
    paddingTop: 10,
    paddingBottom: 12,
  },
  name: {
    flexShrink: 1,
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: color.ink,
  },
  handle: {
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '500',
    color: color.grey4,
  },
  figure: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '800',
    letterSpacing: -0.3,
    color: color.ink,
    fontVariant: ['tabular-nums'],
  },
  figureLabel: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '500',
    color: color.grey4,
  },
});
