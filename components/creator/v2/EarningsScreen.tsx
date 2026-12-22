// Earnings tab: Analytics | Posts under the campaign bar, the same underline
// tabs a manager's Home has. Analytics never scrolls: the wallet on top (the
// balance that is theirs, Payouts, and Cash out or the bank on its right, all
// in one card), the span pills, then one card with the creator's views and
// what they earned as lines on the manager's chart, and the TikTok against
// Instagram split under it. Posts is every live post of theirs as a grid:
// both platforms or one, most viewed, newest or oldest first. Every number is
// real: before a first live post the lines sit at zero (owner 2026-12-08: no
// mock numbers) and Posts offers the first post.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import type { AnalyticsDay } from '../../../lib/analytics-api';
import { bankOffered, CashOutError, payoutSetupLabel, type PayoutSummary } from '../../../lib/payouts-api';
import { dayKey, fmt, money } from '../../../lib/v2-format';
import type { V2Post } from '../../../lib/v2-posts';
import { color, radius, shadow, space } from '../../../theme/v2';
import { MetricTab } from '../../admin/v2/analytics/AnalyticsPane';
import { MetricChart } from '../../admin/v2/analytics/MetricChart';
import { firstDate, scopedPosts } from '../../admin/v2/analytics/periods';
import { PlatformSplit, type Platform } from '../../admin/v2/analytics/PlatformSplit';
import { bucketsFor, changeOf, metricsFor, money as short$, SPANS, sumOf, windowFor, type Metric, type Span } from '../../admin/v2/analytics/series';
import { GridTile, RATIO } from '../../admin/v2/creator/PostGrid';
import { Button, Icon, InstagramMark, PillTabs, Press, Screen, Sheet, Skeleton, SwipeTabs, TabPane, TikTokMark, UnderlineTabs } from '../../v2';
import { toast } from '../../v2/Toast';
import { DoneScreen } from './campaign/DoneScreen';
import { CreatorBar } from './HomeHeader';
import { LoadError } from './LoadError';

type Tab = 'analytics' | 'posts';
const TABS: readonly { key: Tab; label: string }[] = [
  { key: 'analytics', label: 'Analytics' },
  { key: 'posts', label: 'Posts' },
];
const TAB_KEYS = TABS.map((t) => t.key);

/** Under a dollar waits for the Sunday payout. */
const MIN_CASH_OUT = 100;

type Sort = 'views' | 'new' | 'old';
const SORTS: readonly { key: Sort; label: string }[] = [
  { key: 'views', label: 'Most views' },
  { key: 'new', label: 'Newest' },
  { key: 'old', label: 'Oldest' },
];
const COLS = 3;
const GAP = 6;

/** What the creator made, as a line next to their views. */
const EARNED: Metric = { key: 'spent', label: 'Earned', color: color.green, tint: color.greenTint, of: (b) => b.spentCents, format: short$ };
const NO_SALES = { sales: false };

export interface EarningsScreenProps {
  /** Every post of this creator; the pane scopes to live ones. */
  posts: V2Post[];
  loaded: boolean;
  summary: PayoutSummary | null;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** The posts failed to load and nothing is on screen: shows Retry in place of the pane. */
  failed?: boolean;
  onRetry?: () => void;
  onPost: (p: V2Post) => void;
  /** Payout history. */
  onPayouts: () => void;
  /** Opens bank setup. */
  onBank?: () => void;
  /** Sends the balance to the bank; resolves with the cents sent, rejects with a CashOutError. */
  onCashOut?: () => Promise<number>;
  /** Starts a post: what Posts offers before the first one. */
  onCreate?: () => void;
}

/**
 * Views per day from the creator's own posts: the views each post gained that day, where the day by
 * day record exists; a post without one counts whole on the day it went live.
 */
export function daysFromPosts(posts: V2Post[]): AnalyticsDay[] {
  const m = new Map<string, AnalyticsDay>();
  const at = (day: string) => {
    let d = m.get(day);
    if (!d) {
      d = { day, views: 0, instagramViews: 0, signups: 0, salesCents: 0, postIds: [] as string[] };
      m.set(day, d);
    }
    return d;
  };
  for (const p of posts) {
    const live = at(dayKey(p.date));
    live.postIds.push(p.id);
    if (p.daily) {
      for (const day in p.daily) {
        const d = at(day);
        d.views += p.daily[day].views;
        d.instagramViews = (d.instagramViews ?? 0) + p.daily[day].instagramViews;
      }
    } else {
      live.views += p.views;
      live.instagramViews = (live.instagramViews ?? 0) + p.instagram.views;
    }
  }
  return [...m.values()].sort((x, y) => x.day.localeCompare(y.day));
}

/** Include a verified zero even when the provider hasn't supplied a link. */
function onPlatform(p: V2Post, k: 'tt' | 'ig') {
  const key = k === 'tt' ? 'tiktok' : 'instagram';
  return !!p.viewStatus?.[key] || !!p.postUrls?.[key] || p[key].views > 0;
}

function PlatformPill({ k, on, onPress }: { k: Platform; on: boolean; onPress: () => void }) {
  return (
    <Press accessibilityRole="button" accessibilityLabel={k === 'tt' ? 'TikTok' : k === 'ig' ? 'Instagram' : 'All'} accessibilityState={{ selected: on }} onPress={onPress} hitSlop={4} style={[styles.platform, on ? { backgroundColor: color.ink } : null]}>
      {k === 'all' ? <Text style={[styles.platformText, on ? { color: color.white } : null]}>All</Text> : k === 'tt' ? <TikTokMark size={16} color={on ? color.white : color.ink} /> : <InstagramMark size={15} color={on ? color.white : color.ink} />}
    </Press>
  );
}

/** Every live post of the creator's: both platforms or one, sorted three ways. */
function PostsGrid({ live, first, onPost, onCreate, refreshing, onRefresh }: { live: V2Post[]; first: boolean; onPost: (p: V2Post) => void; onCreate?: () => void; refreshing: boolean; onRefresh?: () => void }) {
  const [grid, setGrid] = useState({ width: 0, height: 0 });
  const [page, setPage] = useState(0);
  const width = grid.width - space.screen * 2;
  const columns = Math.max(COLS, Math.ceil(width / 180));
  const tile = Math.max(1, Math.min(Math.floor((width + GAP) / columns) - GAP, Math.floor((grid.height - 52) / RATIO)));
  const rowsPerPage = Math.max(1, Math.floor((grid.height - 52 + GAP) / (Math.round(tile * RATIO) + GAP)));
  const perPage = columns * rowsPerPage;
  const [platform, setPlatform] = useState<Platform>('all');
  const [sort, setSort] = useState<Sort>('views');
  // On one platform a tile shows the views from that platform alone.
  const list = useMemo(() => {
    const key = platform === 'tt' ? 'tiktok' : 'instagram';
    const rows = platform === 'all' ? live : live.filter((p) => onPlatform(p, platform)).map((p) => ({
      ...p, views: p[key].views, viewStatus: p.viewStatus?.[key] ? { [key]: p.viewStatus[key] } : undefined,
    }));
    return rows.slice().sort((a, b) => (sort === 'views' ? b.views - a.views : sort === 'new' ? b.date.getTime() - a.date.getTime() : a.date.getTime() - b.date.getTime()));
  }, [live, platform, sort]);
  const views = useMemo(() => list.reduce((n, p) => n + p.views, 0), [list]);
  const lastPage = Math.max(0, Math.ceil(list.length / perPage) - 1);
  const currentPage = Math.min(page, lastPage);
  const open = useRef(onPost);
  const byId = useRef(new Map<string, V2Post>());
  useEffect(() => {
    open.current = onPost;
    byId.current = new Map(live.map((p) => [p.id, p]));
  }, [onPost, live]);
  const openPost = useCallback((id: string) => {
    const p = byId.current.get(id);
    if (p) open.current(p);
  }, []);
  const renderItem = useCallback(({ item }: { item: V2Post }) => <GridTile p={item} width={tile} corner={12} onPost={openPost} />, [tile, openPost]);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: space.screen }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 2, marginBottom: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.count}>{`${list.length.toLocaleString('en-US')} ${list.length === 1 ? 'post' : 'posts'}`}</Text>
            <Text numberOfLines={1} style={styles.countViews}>{`${fmt(views)} views`}</Text>
          </View>
          {(['all', 'tt', 'ig'] as const).map((k) => (
            <PlatformPill key={k} k={k} on={platform === k} onPress={() => { setPlatform(k); setPage(0); }} />
          ))}
        </View>
        <PillTabs items={SORTS} value={sort} onChange={(next) => { setSort(next); setPage(0); }} compact style={{ marginBottom: 10 }} />
      </View>
      <View style={{ flex: 1 }} onLayout={({ nativeEvent: { layout } }) => setGrid({ width: layout.width, height: layout.height })}>
        <FlatList
          key={columns}
          data={grid.height ? list.slice(currentPage * perPage, (currentPage + 1) * perPage) : []}
          keyExtractor={(p) => p.id}
          numColumns={columns}
          refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.grey4} /> : undefined}
          showsVerticalScrollIndicator={false}
          initialNumToRender={12}
          windowSize={7}
          columnWrapperStyle={{ gap: GAP }}
          contentContainerStyle={{ flexGrow: 1, gap: GAP, paddingHorizontal: space.screen, paddingBottom: 8 }}
          renderItem={renderItem}
          ListEmptyComponent={
            first ? (
              // Nothing posted yet: one plus, and it starts the post.
              <Press accessibilityRole="button" accessibilityLabel="Make your first post" disabled={!onCreate} onPress={onCreate} style={styles.firstPost}>
                <View style={styles.firstPlus}>
                  <Icon name="add" size={26} weight={700} color={color.white} style={{ width: 30, height: 30, lineHeight: 30 }} />
                </View>
                <Text style={styles.firstTitle}>Make your first post</Text>
              </Press>
            ) : (
              <Text style={{ paddingVertical: 40, textAlign: 'center', fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>No posts</Text>
            )
          }
        />
        {lastPage > 0 ? (
          <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Press accessibilityRole="button" accessibilityLabel="Previous posts" disabled={!currentPage} onPress={() => setPage(currentPage - 1)} style={styles.pager}>
              <Icon name="chevron_left" size={24} color={currentPage ? color.blue : color.grey2} />
            </Press>
            <Text style={styles.countViews}>{currentPage + 1} / {lastPage + 1}</Text>
            <Press accessibilityRole="button" accessibilityLabel="Next posts" disabled={currentPage === lastPage} onPress={() => setPage(currentPage + 1)} style={styles.pager}>
              <Icon name="chevron_right" size={24} color={currentPage < lastPage ? color.blue : color.grey2} />
            </Press>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function EarningsScreen({ posts, loaded, summary, refreshing = false, onRefresh, failed = false, onRetry, onPost, onPayouts, onBank, onCashOut, onCreate }: EarningsScreenProps) {
  const small = useWindowDimensions().height < 700;
  const [tab, setTab] = useState<Tab>('analytics');
  const [span, setSpan] = useState<Span>('7d');
  const [picked, setPicked] = useState<string[]>(['views', 'spent']);
  const [sel, setSel] = useState<number | null>(null);
  const [platform, setPlatform] = useState<Platform>('all');
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  // The room the pane has. The pane is given exactly this height: sized by flex inside the scroll view it could only
  // grow, never shrink back, so anything added above the chart pushed the bottom off the screen.
  const [room, setRoom] = useState(0);
  const [chartH, setChartH] = useState(0);

  const live = useMemo(() => scopedPosts(posts), [posts]);
  // Nothing live yet: the numbers stay real, and Posts asks for the first post.
  const first = loaded && !failed && live.length === 0;
  const days = useMemo(() => daysFromPosts(live), [live]);
  const since = useMemo(() => firstDate(days, live), [days, live]);
  const win = useMemo(() => windowFor(span, since), [span, since]);
  const buckets = useMemo(() => bucketsFor(win.from, win.to, days, live), [win, days, live]);
  const before = useMemo(() => (win.prevFrom ? bucketsFor(win.prevFrom, win.from, days, live) : null), [win, days, live]);
  const at = sel != null ? (buckets[sel] ?? null) : null;
  const metrics = useMemo(() => [...metricsFor(NO_SALES, platform, 1), EARNED], [platform]);
  // The lines on the chart: never none.
  const shown = useMemo(() => {
    const on = metrics.filter((m) => picked.includes(m.key));
    return on.length ? on : metrics.slice(0, 1);
  }, [metrics, picked]);
  const toggle = (key: string) => {
    const on = shown.map((m) => m.key as string);
    if (!on.includes(key)) setPicked([...on, key]);
    else if (on.length > 1) setPicked(on.filter((k) => k !== key));
  };
  const series = useMemo(() => shown.map((m) => ({ key: m.key, values: buckets.map(m.of), color: m.color, format: m.format })), [buckets, shown]);
  const labels = useMemo(() => buckets.map((b) => b.label), [buckets]);
  const igViews = at ? at.igViews : buckets.reduce((n, b) => n + b.igViews, 0);
  const allViews = at ? at.views : buckets.reduce((n, b) => n + b.views, 0);

  const wallet = summary?.wallet;
  const ready = !!wallet?.payout_ready;
  const available = wallet?.available_cents ?? 0;
  const canCash = ready && available >= MIN_CASH_OUT && !!onCashOut;
  const dollars = Math.floor(Math.max(0, available) / 100).toLocaleString('en-US');
  const cents = String(Math.max(0, Math.round(available)) % 100).padStart(2, '0');
  // Everything they have made: what is here, what is on its way and what was already paid out.
  const total = available + (wallet?.pending_cents ?? 0) + (summary?.paidCents ?? 0);
  const settingUp = !!summary && payoutSetupLabel(summary.wallet) === 'Setting up';
  const confirm = async () => {
    if (!onCashOut || sending) return;
    setSending(true);
    try {
      const got = await onCashOut();
      setAsking(false);
      setSent(got);
    } catch (e) {
      setAsking(false);
      if (e instanceof CashOutError && e.code === 'no_bank' && onBank) onBank();
      else toast.error(e instanceof Error && e.message ? e.message : 'Cash out is down. Try again soon.');
    } finally {
      setSending(false);
    }
  };
  const refresh = onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.grey4} /> : undefined;

  return (
    <Screen tabRoot>
      <CreatorBar />
      <View style={{ paddingHorizontal: space.screen }}>
        <UnderlineTabs items={TABS} value={tab} onChange={setTab} size={17} fill style={{ marginBottom: 14 }} />
      </View>
      <SwipeTabs keys={TAB_KEYS} value={tab} onChange={setTab} style={{ flex: 1 }}>
        {!loaded ? (
          <View style={{ paddingHorizontal: space.screen, gap: space.cardGap }}>
            <Skeleton h={132} />
            <Skeleton h={30} />
            <Skeleton h={300} />
          </View>
        ) : failed ? (
          <ScrollView contentContainerStyle={{ paddingHorizontal: space.screen }} refreshControl={refresh}>
            <LoadError title="Could not load your earnings" onRetry={() => (onRetry ?? onRefresh)?.()} retrying={refreshing} />
          </ScrollView>
        ) : tab === 'posts' ? (
          <TabPane k="p">
            <PostsGrid live={live} first={first} onPost={onPost} onCreate={onCreate} refreshing={refreshing} onRefresh={onRefresh} />
          </TabPane>
        ) : (
          <TabPane k="a">
            {/* Everything fits the screen; the scroll view is only there for pull to refresh. */}
            <ScrollView style={{ flex: 1 }} onLayout={(e) => setRoom(Math.floor(e.nativeEvent.layout.height))} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.screen }} showsVerticalScrollIndicator={false} refreshControl={refresh}>
              <Animated.View entering={FadeIn.duration(220)} style={[{ gap: 10, overflow: 'hidden' }, room ? { height: room } : { flex: 1 }]}>
                {/* The wallet, one card and one row: the balance and all they have earned on the left; Payouts, and the bank or Cash out, on the right. */}
                <View style={styles.wallet}>
                  <Press accessibilityRole="button" accessibilityLabel={`Balance ${money(available)}, ${money(total)} earned in total`} disabled={!ready} onPress={onPayouts} scaleTo={0.99} style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.walletLabel}>Balance</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                      <Text style={[styles.balanceSign, small ? { marginTop: 4, fontSize: 22, lineHeight: 26 } : null]}>$</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.balance, small ? { fontSize: 40, lineHeight: 44, letterSpacing: -1.4 } : null]}>{dollars}</Text>
                      <Text style={[styles.balanceCents, small ? { marginTop: 4, fontSize: 22, lineHeight: 26 } : null]}>{`.${cents}`}</Text>
                    </View>
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Total earned</Text>
                      <Text numberOfLines={1} style={styles.totalValue}>{money(total)}</Text>
                    </View>
                  </Press>
                  {/* One thing on the right. Locked: a grey Connect bank that says when it opens. Then Connect bank.
                      With a bank: Cash out, and the way into Payouts, which nobody sees before that (owner 2026-12-10). */}
                  <View style={styles.walletSide}>
                    {!summary ? null : ready ? (
                      <>
                        <Press accessibilityRole="button" accessibilityLabel="Cash out" accessibilityState={{ disabled: !canCash }} disabled={!canCash} onPress={() => setAsking(true)} style={[styles.walletButton, { opacity: canCash ? 1 : 0.45 }]}>
                          <Text style={styles.walletButtonText}>Cash out</Text>
                        </Press>
                        <Press accessibilityRole="button" accessibilityLabel="View payouts" onPress={onPayouts} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <Text style={styles.walletLink}>View payouts</Text>
                          <Icon name="chevron_right" size={18} color={color.blueDeep} />
                        </Press>
                      </>
                    ) : bankOffered(settingUp, available) ? (
                      <Press accessibilityRole="button" accessibilityLabel={settingUp ? 'Finish bank setup' : 'Connect bank'} onPress={onBank} style={styles.walletButton}>
                        <Text style={styles.walletButtonText}>{settingUp ? 'Finish setup' : 'Connect bank'}</Text>
                      </Press>
                    ) : (
                      <Press accessibilityRole="button" accessibilityLabel="Connect bank, opens at $10" onPress={() => toast.show('Opens at $10')} style={styles.walletGhost}>
                        <Icon name="lock" size={15} color={color.grey3} />
                        <Text style={styles.walletGhostText}>Connect bank</Text>
                      </Press>
                    )}
                  </View>
                </View>

                <PillTabs
                  items={SPANS}
                  value={span}
                  onChange={(s) => {
                    setSpan(s);
                    setSel(null);
                  }}
                  compact
                />

                <View style={[styles.card, { flex: 1, minHeight: 0 }]}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {metrics.map((m) => (
                      <MetricTab key={m.key} m={m} on={shown.includes(m)} value={m.format(at ? m.of(at) : sumOf(buckets, m))} change={at || !before ? null : changeOf(sumOf(buckets, m), sumOf(before, m))} onPress={() => toggle(m.key)} />
                    ))}
                  </View>
                  <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 6 }} onLayout={(e) => setChartH(Math.round(e.nativeEvent.layout.height))}>
                    {/* Laid over its slot, so the chart never props the card taller than the screen allows. */}
                    {chartH > 0 ? (
                      <View style={{ position: 'absolute', top: 0, left: 6, right: 6 }}>
                        <MetricChart series={series} labels={labels} sel={sel} onSel={setSel} pickable={span !== 'all'} endsToday k={`${span}:${shown.map((m) => m.key).join('+')}:${platform}`} height={chartH} />
                      </View>
                    ) : null}
                  </View>
                  <View style={{ paddingHorizontal: 2, paddingTop: 6 }}>
                    <PlatformSplit
                      tiktok={allViews - igViews}
                      instagram={igViews}
                      picked={platform}
                      onPick={(p) => {
                        setPlatform(p);
                        // A platform only narrows views, so its line is on the chart.
                        if (p !== 'all' && !shown.some((m) => m.key === 'views')) setPicked([...shown.map((m) => m.key as string), 'views']);
                      }}
                    />
                  </View>
                </View>
              </Animated.View>
            </ScrollView>
          </TabPane>
        )}
      </SwipeTabs>

      <Sheet open={asking} onClose={() => (sending ? undefined : setAsking(false))} footer={<Button label={sending ? 'Sending' : `Cash out ${money(available)}`} disabled={sending} onPress={() => void confirm()} />}>
        <View style={{ alignItems: 'center', paddingTop: 8, paddingBottom: 4, gap: 14 }}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 60, lineHeight: 68, fontWeight: '800', letterSpacing: -2.4, color: color.ink, fontVariant: ['tabular-nums'] }}>{money(available)}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: color.greenTint }}>
            <Icon name="account_balance" size={18} color={color.green} />
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.green }}>To your bank</Text>
          </View>
        </View>
      </Sheet>
      <Modal visible={sent !== null} animationType="fade" statusBarTranslucent onRequestClose={() => setSent(null)}>
        {sent !== null ? (
          <DoneScreen
            title={`${money(sent)} cashed out!`}
            onDone={() => {
              setSent(null);
              onRefresh?.();
            }}
          />
        ) : null}
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pager: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  wallet: { flexDirection: 'row', gap: 12, borderRadius: 24, backgroundColor: color.card, paddingVertical: 14, paddingLeft: 18, paddingRight: 14, ...shadow.card },
  walletSide: { alignItems: 'flex-end', justifyContent: 'center', gap: 10 },
  walletGhost: { height: 42, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: color.grey1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  walletGhostText: { fontSize: 15, lineHeight: 20, fontWeight: '700', letterSpacing: -0.2, color: color.grey3 },
  walletLabel: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: color.grey4 },
  walletLink: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: color.blueDeep },
  balanceSign: { marginTop: 6, marginRight: 2, fontSize: 26, lineHeight: 30, fontWeight: '800', color: color.grey3 },
  balance: { flexShrink: 1, fontSize: 52, lineHeight: 56, fontWeight: '800', letterSpacing: -2, color: color.ink, fontVariant: ['tabular-nums'] },
  balanceCents: { marginTop: 6, marginLeft: 2, fontSize: 26, lineHeight: 30, fontWeight: '800', letterSpacing: -0.6, color: color.grey3, fontVariant: ['tabular-nums'] },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  totalLabel: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: color.grey4 },
  totalValue: { fontSize: 14, lineHeight: 20, fontWeight: '800', color: color.ink, fontVariant: ['tabular-nums'] },
  walletButton: { height: 42, paddingHorizontal: 18, borderRadius: radius.pill, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' },
  walletButtonText: { fontSize: 15, lineHeight: 20, fontWeight: '800', letterSpacing: -0.2, color: color.white },
  card: { padding: 8, borderRadius: radius.card, backgroundColor: color.card, ...shadow.card },
  count: { fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.3, color: color.ink },
  countViews: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: color.grey4 },
  platform: { minWidth: 44, height: 34, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: color.grey2, alignItems: 'center', justifyContent: 'center' },
  platformText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: color.ink },
  firstPost: { height: 200, alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 16, backgroundColor: color.blueTint },
  firstPlus: { width: 44, height: 44, borderRadius: radius.pill, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' },
  firstTitle: { fontSize: 16, lineHeight: 21, fontWeight: '800', letterSpacing: -0.2, color: color.ink },
});
