// Analytics pane: how the creator program is doing, on one screen. Span pills
// (7, 30, 90 days, all time), then one card: the three numbers that matter
// (views, revenue, accounts, for those who may see them), each a switch for
// its line on the one big chart, so any of them can be read together, and the
// TikTok against Instagram split of the views on one thin line. Dragging on
// the chart reads any day in all of them, and a tap pins it. Under it a short
// page of top posts: the posts that gained the most in
// the span, or on the pinned day, whenever they were posted, so an old post
// that takes off shows on the day it did. Posts only ever show views: no sale
// is put on a post, since nothing says which post it came from. The page itself never scrolls: the
// chart takes all the height the rest leaves.
import { useDeferredValue, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, type RefreshControlProps } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import type { AnalyticsDay } from '../../../../lib/analytics-api';
import { REFERENCE_VIDEOS } from '../../../../lib/inspiration';
import { fmt, type SalesView } from '../../../../lib/v2-format';
import { creatorFor, type V2Creator, type V2Post } from '../../../../lib/v2-posts';
import { color, radius, shadow } from '../../../../theme/v2';
import { VideoTile } from '../../../creator/v2/profile/VideoTile';
import { Icon, PillTabs, Press } from '../../../v2';
import { CreatorTag } from '../creator/PostGrid';
import { PostFrame } from '../posts/PostFrame';
import { MetricChart } from './MetricChart';
import { firstDate, gainedBetween } from './periods';
import { PlatformSplit, type Platform } from './PlatformSplit';
import { bucketsFor, changeOf, metricsFor, SPANS, sumOf, windowFor, type Metric, type MetricKey, type Span } from './series';

export interface AnalyticsPaneProps {
  /** Live posts in scope (scopedPosts). */
  posts: V2Post[];
  /** Roster: with it each top post names who made it. Left out on one creator's own page. */
  creators?: V2Creator[];
  days: AnalyticsDay[];
  onPost: (id: string) => void;
  onSeeAll: () => void;
  /** Which of sales and creator pay this viewer sees. */
  view?: SalesView & { spend?: boolean };
  bottomInset: number;
  /** Pull to refresh; the pane still fits the screen without scrolling. */
  refreshControl?: ReactElement<RefreshControlProps>;
  /** Dashboard: the last seven days, with no span pills or platform split. */
  snapshot?: boolean;
  onOpen?: () => void;
  /** Above everything: the Dashboard's Review card. */
  header?: ReactNode;
  /** Nothing is live yet: the numbers are the real ones (zeros), and Top posts says so. */
  first?: boolean;
  /** Dashboard, before the first post: the company's reference videos so far. Top posts holds their five places. */
  references?: string[];
  /** Opens the screen where reference videos are pasted. */
  onReferences?: () => void;
}

const NO_SALES: SalesView = { sales: false };
const CHART_MIN_H = 150;
/** The Dashboard shares its height with Review, so its chart may run shorter. */
const SNAP_CHART_MIN_H = 48;
const TOP_HEAD_H = 36;
const TOP_PAD = 12;
const TOP_MAX = 12;
/** The Dashboard with no posts to show: one line, and the chart takes the room. */
const SNAP_EMPTY_H = 44;
const TOP_GAP = 8;

/** One number over the chart, and the switch for its line. The creator's own Analytics uses it too. */
export function MetricTab({ m, on, value, change, onPress }: { m: Metric; on: boolean; value: string; change: number | null; onPress: () => void }) {
  const up = change != null && change > 0;
  return (
    <Press accessibilityRole="switch" accessibilityLabel={m.label} accessibilityState={{ checked: on }} onPress={onPress} style={[styles.metric, on ? { backgroundColor: m.tint } : null]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text numberOfLines={1} style={[styles.metricLabel, on ? { color: color.ink } : null]}>
          {m.label}
        </Text>
        {/* The switch itself: a check in the line's color when on the chart, a plus on a raised white disc when not. */}
        <View style={[styles.metricMark, on ? { backgroundColor: m.color } : styles.metricMarkOff]}>
          <Icon name={on ? 'check' : 'add'} size={13} weight={700} color={on ? color.white : m.color} />
        </View>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={styles.metricValue}>
        {value}
      </Text>
      {/* No empty line under the number: the row is only there when there is a change to show. */}
      {change != null ? (
          <View style={{ height: 14, flexDirection: 'row', alignItems: 'center', gap: 1 }}>
            <Icon name="arrow_upward" size={10} weight={700} color={up ? color.green : color.grey4} style={up ? undefined : { transform: [{ rotate: '180deg' }] }} />
            <Text
              style={{
                fontSize: 11,
                lineHeight: 14,
                fontWeight: '700',
                color: up ? color.green : color.grey4,
                fontVariant: ['tabular-nums'],
              }}
            >
              {Math.abs(change) > 999 ? '999+' : Math.abs(change)}%
            </Text>
          </View>
      ) : null}
    </Press>
  );
}

export function AnalyticsPane({ posts, creators, days, onPost, onSeeAll, view = NO_SALES, bottomInset, refreshControl, snapshot = false, onOpen, header, first = false, references, onReferences }: AnalyticsPaneProps) {
  const [span, setSpan] = useState<Span>('7d');
  const [picked, setPicked] = useState<MetricKey[]>(['views']);
  const [sel, setSel] = useState<number | null>(null);
  const [platform, setPlatform] = useState<Platform>('all');
  const [paneW, setPaneW] = useState(0);
  const [paneH, setPaneH] = useState(0);
  const [chartH, setChartH] = useState(0);

  const metrics = useMemo(() => metricsFor(view, platform), [view, platform]);
  // The lines on the chart: every picked metric this viewer has, never none.
  const shown = useMemo(() => {
    const on = metrics.filter((m) => picked.includes(m.key));
    return on.length ? on : metrics.slice(0, 1);
  }, [metrics, picked]);
  const toggle = (key: MetricKey) => {
    const on = shown.map((m) => m.key);
    if (!on.includes(key)) setPicked([...on, key]);
    else if (on.length > 1) setPicked(on.filter((k) => k !== key));
  };

  const since = useMemo(() => firstDate(days, posts), [days, posts]);
  const win = useMemo(() => windowFor(span, since), [span, since]);
  const buckets = useMemo(() => bucketsFor(win.from, win.to, days, posts), [win, days, posts]);
  const before = useMemo(() => (win.prevFrom ? bucketsFor(win.prevFrom, win.from, days, posts) : null), [win, days, posts]);
  const at = sel != null ? (buckets[sel] ?? null) : null;
  // The strip follows the cursor a beat behind, so a drag across the chart never waits on it.
  const topAt = useDeferredValue(at);
  const top = useMemo(() => {
    const from = topAt ? topAt.from : win.from;
    const to = topAt ? topAt.to : win.to;
    return posts
      .map((p) => ({ p, ...gainedBetween(p, from, to, platform) }))
      .filter((r) => r.views > 0)
      .sort((a, b) => b.views - a.views)
      .slice(0, TOP_MAX);
  }, [posts, win, platform, topAt]);
  // The strip keeps the span's height on a day with no posts, so picking days never resizes the chart.
  const spanHasTop = useMemo(() => posts.some((p) => gainedBetween(p, win.from, win.to, platform).views > 0), [posts, win, platform]);
  const [page, setPage] = useState(0);
  const selectDay = (index: number | null) => {
    setPage(0);
    setSel(index);
  };
  // The split of the span, or of the day under the finger.
  const igViews = at ? at.igViews : buckets.reduce((n, b) => n + b.igViews, 0);
  const allViews = at ? at.views : buckets.reduce((n, b) => n + b.views, 0);

  const series = useMemo(
    () =>
      shown.map((m) => ({
        key: m.key,
        values: buckets.map(m.of),
        color: m.color,
        format: m.format,
      })),
    [buckets, shown],
  );
  const labels = useMemo(() => buckets.map((b) => b.label), [buckets]);

  const slots = snapshot && references && (first || top.length === 0) ? references.slice(0, REFERENCE_VIDEOS) : null;
  // A short laptop window has room beside the chart instead of below it.
  const beside = paneW >= 820 && paneH - bottomInset < 540;
  const cardW = beside ? Math.round((paneW - 50) * 0.38) : paneW - 40;
  const pageSize = slots ? REFERENCE_VIDEOS : Math.min(TOP_MAX, Math.max(3, Math.floor((cardW - 20) / (snapshot ? 106 : 82))));
  const lastPage = Math.max(0, Math.ceil(top.length / pageSize) - 1);
  const start = Math.min(page, lastPage) * pageSize;
  const posterW = Math.max(1, Math.floor((cardW - 28 - TOP_GAP * (pageSize - 1)) / pageSize));
  const posterH = Math.max(1, Math.min(Math.round(posterW * 1.3), Math.round((paneH - bottomInset) * (beside ? 0.5 : 0.23))));

  return (
    <ScrollView
      refreshControl={refreshControl}
      alwaysBounceVertical={!!refreshControl}
      showsVerticalScrollIndicator={false}
      style={{ flex: 1 }}
      onLayout={({ nativeEvent: { layout } }) => {
        setPaneW(Math.round(layout.width));
        setPaneH(Math.round(layout.height));
      }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingHorizontal: 20,
        paddingBottom: bottomInset,
      }}
    >
      {header}
      {snapshot ? null : (
        <PillTabs
          items={SPANS}
          value={span}
          onChange={(s) => {
            setSpan(s);
            selectDay(null);
          }}
          compact
          style={{ marginBottom: 10 }}
        />
      )}

      <View style={{ flex: 1, flexDirection: beside ? 'row' : 'column', gap: 10 }}>
        <View style={[styles.card, { flex: 1, padding: 8, marginBottom: 0 }, snapshot ? { paddingTop: 0 } : null]}>
          {snapshot ? (
            <Press accessibilityRole="button" accessibilityLabel="Analytics" onPress={onOpen} style={styles.snapHead}>
              <Text style={styles.topTitle}>Analytics</Text>
              <Text style={styles.snapSpan}>{at?.label ?? 'Last 7 days'}</Text>
              <View style={{ flex: 1 }} />
              <Icon name="chevron_right" size={22} color={color.grey3} />
            </Press>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {metrics.map((m) => (
              <MetricTab key={m.key} m={m} on={shown.includes(m)} value={m.format(at ? m.of(at) : sumOf(buckets, m))} change={at || !before ? null : changeOf(sumOf(buckets, m), sumOf(before, m))} onPress={() => toggle(m.key)} />
            ))}
          </View>
          <View style={{ flex: 1, minHeight: snapshot ? SNAP_CHART_MIN_H : CHART_MIN_H, paddingHorizontal: 6 }} onLayout={(e) => setChartH(Math.round(e.nativeEvent.layout.height))}>
            {/* Laid over its slot, so the chart never props the card taller than the screen allows. */}
            {chartH > 0 ? (
              <View style={{ position: 'absolute', top: 0, left: 6, right: 6 }}>
                <MetricChart series={series} labels={labels} sel={sel} onSel={selectDay} pickable={span !== 'all'} endsToday k={`${span}:${shown.map((m) => m.key).join('+')}:${shown.some((m) => m.key === 'views') ? platform : ''}`} height={chartH} />
              </View>
            ) : null}
          </View>
          {snapshot ? null : (
          <View style={{ paddingHorizontal: 2, paddingTop: 6 }}>
            <PlatformSplit
              tiktok={allViews - igViews}
              instagram={igViews}
              picked={platform}
              onPick={(p) => {
                setPage(0);
                setPlatform(p);
                // A platform only narrows views, so its line is on the chart.
                if (p !== 'all' && !shown.some((m) => m.key === 'views')) setPicked([...shown.map((m) => m.key), 'views']);
              }}
            />
          </View>
          )}
        </View>

        <View style={[styles.card, styles.top, beside ? { width: cardW } : null]}>
          <View style={styles.topHead}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={styles.topTitle}>{slots ? (slots.length >= REFERENCE_VIDEOS ? 'Reference posts' : `Add ${REFERENCE_VIDEOS} reference posts`) : 'Top posts'}</Text>
              {at ? (
                <Press accessibilityRole="button" accessibilityLabel={`${at.label}, clear`} onPress={() => selectDay(null)} hitSlop={8} style={styles.day}>
                  <Text numberOfLines={1} style={styles.dayText}>
                    {at.label}
                  </Text>
                  <Icon name="close" size={14} weight={700} color={color.white} />
                </Press>
              ) : null}
            </View>
            {!slots && lastPage > 0 ? (
              <View style={{ flexDirection: 'row', marginRight: 8 }}>
                {([-1, 1] as const).map((step) => {
                  const disabled = step < 0 ? start === 0 : start + pageSize >= top.length;
                  return (
                    <Press key={step} accessibilityRole="button" accessibilityLabel={step < 0 ? 'Previous posts' : 'Next posts'} disabled={disabled} onPress={() => setPage(start / pageSize + step)} style={{ width: 32, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={step < 0 ? 'chevron_left' : 'chevron_right'} size={22} color={disabled ? color.grey2 : color.blueDeep} />
                    </Press>
                  );
                })}
              </View>
            ) : null}
            {slots ? (
              <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: '700', color: color.grey4, fontVariant: ['tabular-nums'] }}>
                {slots.length}/{REFERENCE_VIDEOS}
              </Text>
            ) : first ? null : (
            <Press accessibilityRole="button" onPress={onSeeAll} hitSlop={8}>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  fontWeight: '600',
                  color: color.blueDeep,
                }}
              >
                See all
              </Text>
            </Press>
            )}
          </View>
          <View style={{ height: slots ? posterH : snapshot && (first || !spanHasTop) ? SNAP_EMPTY_H : posterH }}>
            {slots ? (
              // A new company's five reference videos: each place takes a link, and a filled one shows its cover.
              <View style={{ flexDirection: 'row', gap: TOP_GAP }}>
                {Array.from({ length: REFERENCE_VIDEOS }, (_, i) => {
                  const url = slots[i];
                  const next = i === slots.length;
                  return url ? (
                    <View key={i} style={{ width: posterW, height: posterH, flexDirection: 'row' }}>
                      <VideoTile url={url} ratio={posterW / posterH} onPress={onReferences} />
                    </View>
                  ) : (
                    <Press
                      key={i}
                      accessibilityRole="button"
                      accessibilityLabel={`Add reference video ${i + 1}`}
                      onPress={onReferences}
                      style={{ width: posterW, height: posterH, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: next ? color.blueTint : color.grey1 }}
                    >
                      <Icon name="add" size={24} weight={700} color={next ? color.blueDeep : color.grey3} />
                    </Press>
                  );
                })}
              </View>
            ) : first ? (
              // Managers do not post: the line about a first post is the creator side's (owner 2026-12-08).
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.grey4 }}>No posts yet</Text>
              </View>
            ) : top.length === 0 ? (
              <View
                style={{
                  flex: 1,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text
                  style={{
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: '500',
                    color: color.grey4,
                  }}
                >
                  No posts
                </Text>
              </View>
            ) : paneW > 0 ? (
              <Animated.View key={`${span}:${platform}`} entering={FadeIn.duration(220)} style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', gap: TOP_GAP }}>
                  {top.slice(start, start + pageSize).map(({ p, views }, i) => (
                    <Press key={p.id} accessibilityRole="button" accessibilityLabel={p.title} onPress={() => onPost(p.id)} style={{ width: posterW }}>
                      <PostFrame post={p} width={posterW} height={posterH} radius={10} />
                      {creators ? <CreatorTag creator={creatorFor(creators, p)} max={posterW - 27} style={{ position: 'absolute', left: 24, top: 3 }} /> : null}
                      <View style={[styles.rank, start + i === 0 ? { backgroundColor: color.blue } : null]}>
                        <Text
                          style={{
                            fontSize: 10,
                            lineHeight: 13,
                            fontWeight: '800',
                            color: start + i === 0 ? color.white : color.ink,
                          }}
                        >
                          {start + i + 1}
                        </Text>
                      </View>
                      {/* Views sit on the poster, as on the Posts grid. Money is never put on a post: nothing says which post a sale came from. */}
                      <View style={styles.cardViews}>
                        <Icon name="play_arrow" size={15} color={color.white} />
                        <Text numberOfLines={1} style={styles.cardViewsText}>
                          {fmt(views)}
                        </Text>
                      </View>
                    </Press>
                  ))}
                </View>
              </Animated.View>
            ) : null}
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: color.card,
    borderRadius: radius.card,
    marginBottom: 10,
    ...shadow.card,
  },
  snapHead: { height: 42, paddingLeft: 6, paddingRight: 2, flexDirection: 'row', alignItems: 'center', gap: 8 },
  snapSpan: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: color.grey4 },
  metric: {
    flex: 1,
    minWidth: 0,
    borderRadius: 12,
    paddingLeft: 10,
    paddingRight: 7,
    paddingVertical: 7,
    // Off still reads as a button: a grey tile with a plus to tap.
    backgroundColor: color.grey1,
  },
  metricMark: {
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricMarkOff: {
    backgroundColor: color.card,
    ...shadow.create,
  },
  metricLabel: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: color.grey4,
  },
  metricValue: {
    marginTop: 2,
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
    color: color.ink,
    fontVariant: ['tabular-nums'],
  },
  top: {
    marginBottom: 0,
    paddingHorizontal: 14,
    paddingBottom: TOP_PAD,
    overflow: 'hidden',
  },
  topHead: {
    height: TOP_HEAD_H,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  day: {
    height: 24,
    paddingLeft: 10,
    paddingRight: 7,
    borderRadius: radius.pill,
    backgroundColor: color.blue,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  dayText: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
    color: color.white,
    fontVariant: ['tabular-nums'],
  },
  topTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '800',
    letterSpacing: -0.2,
    color: color.ink,
  },
  rank: {
    position: 'absolute',
    top: 5,
    left: 4,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
    backgroundColor: color.card,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.create,
  },
  cardViews: {
    position: 'absolute',
    left: 5,
    bottom: 5,
    height: 20,
    paddingLeft: 3,
    paddingRight: 7,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.5)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 1,
  },
  cardViewsText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: color.white,
    fontVariant: ['tabular-nums'],
  },
});
