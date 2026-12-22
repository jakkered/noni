import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, useScrollToTop } from 'expo-router';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountCard, ApplicantCard, CreatorQueueCard, MusicCard } from '../../../components/admin/v2/review/ReviewCards';
import { ManagerSetup } from '../../../components/admin/v2/setup/ManagerSetup';
import { InviteCreators } from '../../../components/admin/v2/review/InviteCreators';
import { LaneEmpty } from '../../../components/admin/v2/review/ReviewStates';
import { TodayPosts } from '../../../components/admin/v2/review/TodayPosts';
import { useV2Refresh } from '../../../components/admin/v2/posts/useV2Refresh';
import { ViewFlagCard, ViewFlagSheet } from '../../../components/admin/v2/review/ViewFlags';
import { ElsewhereStrip } from '../../../components/shared';
import { Icon as LineIcon } from '../../../components/ui/Icon';
import { Chip, Icon, Press, Seg, Sheet, Skeleton, TabPane, useTabBarInset } from '../../../components/v2';
import { toast } from '../../../components/v2/Toast';
import { useAuth } from '../../../lib/auth';
import { groupByCreator, pendingAccounts, reviewTotal, useReviewQueue } from '../../../lib/admin-review-queue';
import { useCompany } from '../../../lib/company-context';
import { todaysPosts } from '../../../lib/post-progress';
import { useV2Data } from '../../../lib/v2-posts';
import { useShowManagerSetup } from '../../../lib/setup';
import { color, motion, radius, shadow, text } from '../../../theme/v2';

type Lane = 'posts' | 'music' | 'accounts' | 'creators';
/** The order everywhere the lanes are listed: posts, applicants, accounts, music last (owner 2026-12-08). */
const LANES: readonly Lane[] = ['posts', 'creators', 'accounts', 'music'];

/** Where a creator gets the app and finds the campaign to apply to. */
/** Spec: a short skeleton before content so the list never flashes in half loaded. */
const SKELETON_MS = 500;

function BellButton({ count, onPress }: { count: number; onPress: () => void }) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
      onPress={onPress}
      style={{ width: 40, height: 40, borderRadius: radius.pill, backgroundColor: color.card, alignItems: 'center', justifyContent: 'center', ...shadow.card }}
    >
      <LineIcon name="bell" size={19} color={color.ink} />
      {count > 0 ? (
        <View style={{ position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: radius.pill, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 0 2px ${color.bg}` }}>
          <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: '700', color: color.white }}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
    </Press>
  );
}

/** Wraps a list card: rises in, fades out when approved, neighbours slide up. */
function Item({ children, index }: { children: React.ReactNode; index: number }) {
  return (
    <Animated.View entering={FadeInDown.duration(260).delay(Math.min(index, 6) * 40)} exiting={FadeOut.duration(180)} layout={LinearTransition.duration(240)}>
      {children}
    </Animated.View>
  );
}

/** The first tab: the setup list until setup is done, then Review. */
export default function FirstTab() {
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const setup = useShowManagerSetup(profile);
  if (!setup) return <ReviewScreen />;
  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <ManagerSetup />
    </View>
  );
}

function ReviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottom = useTabBarInset();
  const { profile, activeCompany } = useAuth();
  const { openNotifications, unreadNotifications } = useCompany();
  const companyId = profile?.active_company_id;

  const status = useReviewQueue((s) => s.status);
  const posts = useReviewQueue((s) => s.posts);
  const music = useReviewQueue((s) => s.music);
  const accounts = useReviewQueue((s) => s.accounts);
  const applicants = useReviewQueue((s) => s.applicants);
  const flags = useReviewQueue((s) => s.flags);
  const avatars = useReviewQueue((s) => s.avatars);
  const queueCompany = useReviewQueue((s) => s.companyId);
  const load = useReviewQueue((s) => s.load);

  // The Dashboard's Review card names the lane it was tapped on.
  // A fake views push names its flag: Review opens with that flag up.
  const { lane: asked, flag: askedFlag } = useLocalSearchParams<{ lane?: string; flag?: string }>();
  const [flagId, setFlagId] = useState<string | null>(askedFlag ?? null);
  const [seenFlag, setSeenFlag] = useState(askedFlag);
  if (askedFlag !== seenFlag) {
    setSeenFlag(askedFlag);
    if (askedFlag) setFlagId(askedFlag);
  }
  const [lane, setLane] = useState<Lane>(() => LANES.find((l) => l === asked) ?? 'posts');
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) {
    setSeen(asked);
    const to = LANES.find((l) => l === asked);
    if (to) setLane(to);
  }
  const [refreshing, setRefreshing] = useState(false);
  const [held, setHeld] = useState(true);
  // Invite creators, from the Applicants lane: the company's group link for a group chat, or the invite email.
  const [invite, setInvite] = useState(false);

  const scrollRef = useRef<ScrollViewInstance>(null);
  useScrollToTop(scrollRef);

  useFocusEffect(
    useCallback(() => {
      if (!companyId) return;
      const ready = useReviewQueue.getState().companyId === companyId && useReviewQueue.getState().status === 'ready';
      void load(companyId, { quiet: ready });
      if (ready) {
        setHeld(false);
        return;
      }
      setHeld(true);
      const t = setTimeout(() => setHeld(false), SKELETON_MS);
      return () => clearTimeout(t);
    }, [companyId, load]),
  );

  const onRefresh = useCallback(async () => {
    if (!companyId) return;
    setRefreshing(true);
    await Promise.all([load(companyId, { quiet: true }), useV2Data.getState().load(companyId, true)]);
    setRefreshing(false);
  }, [companyId, load]);

  // What was approved for today, wherever it stands. The minute turns a time into Posting.
  useV2Refresh(companyId);
  const teamPosts = useV2Data((s) => s.posts);
  const team = useV2Data((s) => s.creators);
  const postsReady = useV2Data((s) => s.loaded && s.companyId === companyId);
  const [minute, setMinute] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setMinute(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const todays = useMemo(() => (postsReady ? todaysPosts(teamPosts, new Date(Math.max(minute, Date.now()))) : []), [postsReady, teamPosts, minute]);

  const groups = useMemo(() => groupByCreator(posts, avatars), [posts, avatars]);
  const pending = pendingAccounts(accounts);
  const total = reviewTotal({ posts, music, accounts, applicants, flags });
  const openFlag = flagId ? (flags.find((f) => f.id === flagId) ?? null) : null;
  const loading = queueCompany !== companyId || status === 'idle' || (status === 'loading' && !refreshing) || held;
  const failed = status === 'error';

  const openPost = (id: string, creatorId?: string) =>
    router.push({ pathname: '/(admin)/review/[id]', params: creatorId ? { id, creator: creatorId } : { id } });
  const openCreator = (creatorId: string) => router.push({ pathname: '/(admin)/review/creator/[creatorId]', params: { creatorId } });

  const body = () => {
    if (loading && !failed) {
      return [0, 1, 2, 3].map((i) => <Skeleton key={i} h={76} />);
    }
    if (failed && total === 0) {
      return <LaneEmpty icon="cloud_off" title="Could not load" action="Retry" actionIcon="refresh" onAction={() => companyId && void load(companyId)} />;
    }
    if (lane === 'posts') {
      if (groups.length === 0 && todays.length === 0) {
        // Today's posts are still being read: never "Nothing to review" for a moment first.
        if (!postsReady) return [0, 1].map((i) => <Skeleton key={i} h={76} />);
        return <LaneEmpty icon="check_circle" title="Nothing to review" action="Open Briefs" onAction={() => router.push('/(admin)/(tabs)/briefs')} />;
      }
      return (
        <>
          {groups.map((g, i) => (
            <Item key={g.creatorId} index={i}>
              <CreatorQueueCard group={g} onPress={() => openCreator(g.creatorId)} onPost={(id) => openPost(id, g.creatorId)} />
            </Item>
          ))}
          {todays.length ? (
            <View style={{ marginTop: groups.length ? 20 : 0 }}>
              <TodayPosts posts={todays} creators={team} onPost={(p) => openPost(p.assignmentId ?? p.id)} />
            </View>
          ) : null}
        </>
      );
    }
    if (lane === 'music') {
      if (music.length === 0) {
        return <LaneEmpty icon="music_note" title="No songs waiting" action="Open Briefs" onAction={() => router.push('/(admin)/(tabs)/briefs')} />;
      }
      return music.map((m, i) => (
        <Item key={m.assignment.id} index={i}>
          <MusicCard item={m} photo={avatars[m.assignment.creator_id] ?? null} onPress={() => router.push({ pathname: '/(admin)/music/[id]', params: { id: m.assignment.id } })} />
        </Item>
      ));
    }
    if (lane === 'creators') {
      if (applicants.length === 0) {
        return <LaneEmpty icon="group" title="No applicants waiting" action="Invite creators" actionIcon="add" onAction={() => setInvite(true)} />;
      }
      return applicants.map((c, i) => (
        <Item key={c.application_id ?? c.creator_id} index={i}>
          <ApplicantCard creator={c} photo={avatars[c.creator_id] ?? null} onPress={() => router.push({ pathname: '/(admin)/review/applicant/[creatorId]', params: { creatorId: c.creator_id } })} />
        </Item>
      ));
    }
    if (accounts.length === 0) {
      return <LaneEmpty icon="person" title="No accounts waiting" action="Open Creators" onAction={() => router.push('/(admin)/creators')} />;
    }
    return accounts.map((a, i) => (
      <Item key={a.id} index={i}>
        <AccountCard account={a} photo={avatars[a.creator_id] ?? null} onPress={() => router.push({ pathname: '/(admin)/account-approval/[accountId]', params: { accountId: a.id } })} />
      </Item>
    ));
  };

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 20, paddingBottom: bottom }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={color.grey3} />}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 14, paddingBottom: 8 }}>
          <Text style={text.title}>Review</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {loading || total === 0 ? null : <Chip icon="schedule" label={`${total} waiting`} />}
            <BellButton count={unreadNotifications} onPress={openNotifications} />
          </View>
        </View>
        <ElsewhereStrip style={{ marginTop: 4, marginBottom: 4 }} />
        {loading || flags.length === 0 ? null : (
          <View style={{ gap: 8, marginTop: 8 }}>
            {flags.map((f) => (
              <Animated.View key={f.id} exiting={FadeOut.duration(180)} layout={LinearTransition.duration(240)}>
                <ViewFlagCard flag={f} photo={f.creator_id ? (avatars[f.creator_id] ?? null) : null} onPress={() => setFlagId(f.id)} />
              </Animated.View>
            ))}
          </View>
        )}
        <Seg<Lane>
          style={{ marginTop: 8, marginBottom: 16 }}
          value={lane}
          onChange={setLane}
          options={[
            // A lane with nothing waiting shows no badge.
            { key: 'posts', label: 'Posts', count: loading ? undefined : posts.length || undefined, tone: 'blue' },
            { key: 'creators', label: 'Applicants', count: loading ? undefined : applicants.length || undefined, tone: 'green' },
            { key: 'accounts', label: 'Accounts', count: loading ? undefined : pending.length || undefined, tone: 'amber' },
            { key: 'music', label: 'Music', count: loading ? undefined : music.length || undefined, tone: 'purple' },
          ]}
        />
        {failed && total > 0 ? (
          <Press accessibilityRole="button" onPress={() => companyId && void load(companyId)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, marginBottom: 12, borderRadius: radius.option, backgroundColor: color.pinkTint }}>
            <Text style={[text.meta, { flex: 1, color: color.pink }]}>Could not refresh. Showing the last list. Tap to retry.</Text>
          </Press>
        ) : null}
        {lane === 'creators' && !loading && applicants.length > 0 ? (
          <Press accessibilityRole="button" accessibilityLabel="Invite creators" onPress={() => setInvite(true)} hitSlop={8} style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, marginTop: -6, marginBottom: 8, paddingHorizontal: 2 }}>
            <Icon name="add" size={18} weight={700} color={color.blueDeep} />
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.blueDeep }}>Invite creators</Text>
          </Press>
        ) : null}
        <TabPane k={loading ? 'loading' : lane}>{body()}</TabPane>
      </ScrollView>
      <ViewFlagSheet flag={openFlag} photo={openFlag?.creator_id ? (avatars[openFlag.creator_id] ?? null) : null} onClose={() => setFlagId(null)} />
      <InviteCreators open={invite} companyId={companyId ?? undefined} companyName={activeCompany?.name} onClose={() => setInvite(false)} onSent={() => companyId && void load(companyId, { quiet: true })} />
    </View>
  );
}
