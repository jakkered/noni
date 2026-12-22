// The week card on a creator's Home: this week against the posts a day the
// campaign asks for. A ring for each day, then the picked day (today to start)
// as a row of frames: the posts sent, a frame for each post still to make (which
// post, a plus, and Create on the next one due), and the drafts stacked in one
// frame. Three frames across, four when the drafts sit beside three posts; more
// than that page. A day with nothing to show (a day off) is one line, and the
// room goes to what is under the card.
import { setPostDay } from '../../../lib/post-day';
import { sendDay } from '../../../lib/post-window';
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { postLabel, weekProgress, type DayCell } from '../../../lib/post-progress';
import { postLinks, viewCount } from '../../../lib/post-views';
import { addDays, DAY_LETTERS, DAY_NAMES, fmt, sameDay, shortDate, today, weekOffset } from '../../../lib/v2-format';
import { useDraftMedia } from '../../../lib/v2-media';
import type { V2Post } from '../../../lib/v2-posts';
import { tourRef } from '../../../lib/tour';
import { color, editor, radius, shadow } from '../../../theme/v2';
import { PostFrame } from '../../admin/v2/posts/PostFrame';
import { Chip, GoalRing, Icon, Press, Sheet, tap } from '../../v2';
import { SocialMark } from '../../shared/SocialMark';
import { toast } from '../../v2/Toast';

/** Frames across the card; one more when the drafts sit beside three posts. */
const COLS = 3;
const GAP = 8;
/** Frame height when the screen gives none. */
const TILE_H = 124;
/** A row of the Drafts sheet. */
const SHEET_H = 150;

export interface WeekGoalProps {
  /** Every post of the creator's in this campaign. */
  posts: V2Post[];
  /** Posts a day the campaign asks for. */
  perDay: number;
  /** The most posts a day the campaign pays for; today shows a frame for each. */
  perDayMax?: number;
  /** Weekdays posts are due on, 0 Sunday to 6 Saturday; every day when absent. */
  postDays?: readonly number[] | null;
  /** First day posts are due. */
  start?: Date | null;
  /** Unfinished posts: they sit in today's row until sent or discarded. */
  drafts?: V2Post[];
  onPost: (p: V2Post) => void;
  /** Throws a draft away (asks first). */
  onDiscard?: (p: V2Post) => void;
  /** Deletes a draft without asking: the Drafts sheet asks inside itself, so no second sheet opens over one that is closing. */
  onDelete?: (p: V2Post) => Promise<void>;
  /** Starts a new post. */
  onCreate?: () => void;
  /** Height of the frames; Home sets it from the room the screen has. */
  tileH?: number;
  /** Told whether the picked day has frames on show, so Home can hand the room on when it has none. */
  onFrames?: (shown: boolean) => void;
  /** Days still to come can be picked, and show the frames they will ask for. */
  peekAhead?: boolean;
}

/** How far ahead a post can be made (set_creator_post_day allows two weeks). */
const AHEAD_DAYS = 14;
const AHEAD_WEEKS = 2;

/** The card around its frames, and the card with no frames at all. */
export const WEEK_CHROME = 210;
export const WEEK_BARE = 130;

const WATCH = [
  { platform: 'tiktok', name: 'TikTok' },
  { platform: 'instagram', name: 'Instagram' },
  { platform: 'facebook', name: 'Facebook' },
  { platform: 'youtube', name: 'YouTube' },
] as const;
type WatchLink = { platform: (typeof WATCH)[number]['platform']; name: string; url: string; views: string; stats: V2Post['tiktok'] | null };

/** Where a live post can be watched: each platform it has a link on, the one with more views first. */
function linksOf(p: V2Post): WatchLink[] {
  const url = { ...p.postUrls, ...postLinks(p) };
  return WATCH.filter((w) => !!url[w.platform])
    .map((w) => {
      const status = w.platform === 'tiktok' || w.platform === 'instagram' ? p.viewStatus?.[w.platform] : undefined;
      const stats = status === 'unavailable' ? null : p[w.platform] ?? null;
      return { ...w, url: url[w.platform] as string, stats, views: stats ? viewCount(stats.views, status, fmt) : '' };
    })
    .sort((x, y) => (y.stats?.views ?? -1) - (x.stats?.views ?? -1));
}

function stateLabel(p: V2Post): string {
  return p.state === 'Recording' ? 'Draft' : postLabel(p);
}

/** A post or draft as a frame: its cover, its state in a pill, and for a draft with no cover yet, its title. */
function PostTile({ post, draft, height, onPress, onDiscard, more = 0 }: { post: V2Post; draft: boolean; height: number; onPress: () => void; onDiscard?: () => void; /** Drafts stacked in this frame; it shows the newest. */ more?: number }) {
  // A draft's frame is its own first clip, so two drafts never look the same.
  const p = useDraftMedia(post);
  return (
    <Press accessibilityRole="button" accessibilityLabel={more > 1 ? `${more} drafts` : `${p.title}, ${stateLabel(p)}`} onPress={onPress} style={{ flex: 1, height }}>
      <PostFrame post={p} width="100%" height={height} radius={16} plain={draft} />
      {/* Sent: this one is done for the day. */}
      {!draft && (p.state === 'Posted' || p.state === 'Waiting' || p.state === 'Approved') ? (
        // In the middle, the size of the plus it took the place of.
        <View pointerEvents="none" style={styles.checkWrap}>
          <View style={styles.check}>
            <Icon name="check" size={26} weight={700} color={color.white} style={{ width: 30, height: 30, lineHeight: 30 }} />
          </View>
        </View>
      ) : null}
      <View style={[styles.pill, draft ? { backgroundColor: color.blue } : null]}>
        <Text numberOfLines={1} style={styles.pillText}>{more > 1 ? 'Drafts' : stateLabel(p)}</Text>
      </View>
      {more > 1 ? (
        <View style={styles.discard}>
          <Text style={styles.pillText}>{more}</Text>
        </View>
      ) : null}
      {onDiscard ? (
        <Press accessibilityRole="button" accessibilityLabel={`Discard ${p.title}`} onPress={onDiscard} hitSlop={8} style={styles.discard}>
          <Icon name="close" size={15} weight={700} color={color.white} />
        </Press>
      ) : null}
    </Press>
  );
}

const GLIDE = { duration: 260, easing: Easing.out(Easing.cubic) };
const SOFT = { duration: 180 };

/** One draft in the Drafts sheet. It glides to its place when another leaves, dims while another is in question, and fades away when deleted. */
function DraftCell({ post, at, w, dim, picked, leaving, onPress, onX }: { post: V2Post; /** Its place in the grid, counting only drafts that stay. */ at: number; w: number; dim: boolean; picked: boolean; leaving: boolean; onPress: () => void; onX?: () => void }) {
  const left = (at % COLS) * (w + GAP);
  const top = Math.floor(at / COLS) * (SHEET_H + GAP);
  const x = useSharedValue(left);
  const y = useSharedValue(top);
  const o = useSharedValue(1);
  const k = useSharedValue(1);
  useEffect(() => {
    // A draft on its way out stays where it was.
    if (leaving) return;
    x.set(withTiming(left, GLIDE));
    y.set(withTiming(top, GLIDE));
  }, [left, top, leaving, x, y]);
  useEffect(() => {
    o.set(withTiming(leaving ? 0 : dim ? 0.28 : 1, leaving ? { duration: 220 } : SOFT));
    k.set(withTiming(leaving ? 0.9 : 1, { duration: 220 }));
  }, [dim, leaving, o, k]);
  const style = useAnimatedStyle(() => ({ opacity: o.get(), transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: k.get() }] }));
  return (
    <Animated.View pointerEvents={leaving ? 'none' : 'auto'} style={[{ position: 'absolute', left: 0, top: 0, width: w, height: SHEET_H }, style]}>
      <PostTile post={post} draft height={SHEET_H} onPress={onPress} onDiscard={picked ? undefined : onX} />
      {picked ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)} pointerEvents="none" style={styles.veil}>
          <Icon name="delete" size={28} color={color.white} />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

/**
 * Every draft, three across. Deleting one is asked and done in place: its X puts it in question (the others dim, the
 * header turns into Keep and Delete), Delete fades it away and the rest glide up. One sheet throughout: a second sheet
 * opened over this one as it closed froze the screen.
 */
function DraftsSheet({ open, onClose, drafts, onOpen, onDelete, onDiscard }: { open: boolean; onClose: () => void; drafts: V2Post[]; onOpen: (p: V2Post) => void; onDelete?: (p: V2Post) => Promise<void>; onDiscard?: (p: V2Post) => void }) {
  const { width: screen, height } = useWindowDimensions();
  const w = Math.floor((screen - 40 - GAP * (COLS - 1)) / COLS);
  const [asking, setAsking] = useState<string | null>(null);
  const [gone, setGone] = useState<V2Post[]>([]);
  const [page, setPage] = useState(0);
  // Keep the outgoing tile until its fade ends, even if a reload already removed it.
  const staying = drafts.filter((d) => !gone.some((x) => x.id === d.id));
  const perPage = COLS * Math.max(1, Math.floor((height - 210) / (SHEET_H + GAP)));
  const pages = Math.ceil(staying.length / perPage);
  const current = Math.max(0, Math.min(page, pages - 1));
  const visible = staying.slice(current * perPage, (current + 1) * perPage);
  const all = [...visible, ...gone];
  const rows = Math.max(1, Math.ceil(visible.length / COLS));
  const tall = rows * (SHEET_H + GAP) - GAP;
  const h = useSharedValue(tall);
  useEffect(() => {
    h.set(withTiming(tall, GLIDE));
  }, [tall, h]);
  const box = useAnimatedStyle(() => ({ height: h.get() }));
  const ask = useSharedValue(0);
  useEffect(() => {
    ask.set(withTiming(asking ? 1 : 0, SOFT));
  }, [asking, ask]);
  const titleStyle = useAnimatedStyle(() => ({ opacity: 1 - ask.get() }));
  const askStyle = useAnimatedStyle(() => ({ opacity: ask.get() }));

  useEffect(() => {
    if (!open || staying.length > 0) return;
    const t = setTimeout(onClose, 240);
    return () => clearTimeout(t);
  }, [open, staying.length, onClose]);

  const remove = () => {
    const d = all.find((x) => x.id === asking);
    if (!d || !onDelete) return;
    tap();
    setAsking(null);
    setGone((g) => [...g, d]);
    onDelete(d).catch((e: unknown) => {
      // It could not be deleted: it comes back.
      setGone((g) => g.filter((item) => item.id !== d.id));
      toast.error(e instanceof Error && e.message ? e.message : 'Could not delete this draft');
    });
  };

  return (
    <Sheet fixed open={open} onClose={() => (asking ? setAsking(null) : onClose())} onGone={() => { setAsking(null); setGone([]); setPage(0); }}>
      <View style={styles.sheetHead}>
        <Animated.View pointerEvents={asking ? 'none' : 'auto'} style={[styles.sheetHeadRow, titleStyle]}>
          <Text style={styles.sheetTitle}>Drafts</Text>
          <Text style={styles.sheetCount}>{staying.length}</Text>
          {pages > 1 ? (
            <View style={{ marginLeft: 'auto', flexDirection: 'row', gap: 12 }}>
              <Press accessibilityRole="button" accessibilityLabel="Previous drafts" disabled={!current} onPress={() => setPage(current - 1)} hitSlop={6} style={styles.turn}>
                <Icon name="chevron_left" size={18} color={!current ? color.grey3 : color.blueDeep} />
              </Press>
              <Press accessibilityRole="button" accessibilityLabel="More drafts" disabled={current === pages - 1} onPress={() => setPage(current + 1)} hitSlop={6} style={styles.turn}>
                <Icon name="chevron_right" size={18} color={current === pages - 1 ? color.grey3 : color.blueDeep} />
              </Press>
            </View>
          ) : null}
        </Animated.View>
        <Animated.View pointerEvents={asking ? 'auto' : 'none'} style={[styles.sheetHeadRow, styles.fill, askStyle]}>
          <Text numberOfLines={1} style={[styles.sheetTitle, { flex: 1 }]}>
            Delete draft?
          </Text>
          <Press accessibilityRole="button" accessibilityLabel="Keep it" onPress={() => setAsking(null)} style={styles.keep}>
            <Text style={styles.keepText}>Keep</Text>
          </Press>
          <Press accessibilityRole="button" accessibilityLabel="Delete this draft" onPress={remove} style={styles.del}>
            <Icon name="delete" size={17} color={color.white} />
            <Text style={styles.delText}>Delete</Text>
          </Press>
        </Animated.View>
      </View>
      <Animated.View style={box}>
        {all.map((d) => {
          const leaving = gone.some((item) => item.id === d.id);
          const at = leaving ? 0 : visible.findIndex((x) => x.id === d.id);
          return (
            <DraftCell
              key={d.id}
              post={d}
              at={at}
              w={w}
              leaving={leaving}
              picked={asking === d.id}
              dim={asking !== null && asking !== d.id}
              // While one is in question, a tap anywhere else lets it go.
              onPress={() => (asking ? setAsking(null) : onOpen(d))}
              onX={onDelete ? () => (tap(), setAsking(d.id)) : onDiscard ? () => onDiscard(d) : undefined}
            />
          );
        })}
      </Animated.View>
    </Sheet>
  );
}

type Tile = { kind: 'post'; post: V2Post } | { kind: 'drafts' } | { kind: 'open'; extra: boolean; n: number } | { kind: 'missed' };

export function WeekGoal({ posts, perDay, perDayMax, postDays, start, drafts = [], onPost, onDiscard, onDelete, onCreate, tileH = TILE_H, onFrames }: WeekGoalProps) {
  const now = today();
  // The posting window closes at 9pm New York: after it, a post made now is the next posting day's.
  const [, setBeat] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setBeat((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const active = sendDay(postDays);
  const closed = active > now;
  // Posts can be made up to two weeks ahead, so the card turns to the weeks to come.
  const last = addDays(now, AHEAD_DAYS);
  const [turned, setTurned] = useState<number | null>(null);
  const weekAt = turned ?? weekOffset(active, now);
  const week = weekProgress(posts, { perDay, days: postDays, start, now, week: weekAt });
  const [picked, setPicked] = useState<Date | null>(null);
  const [page, setPage] = useState(0);
  const cell: DayCell = week.days.find((d) => sameDay(d.day, picked ?? active)) ?? week.days.find((d) => d.status !== 'off' && d.day >= now && d.day <= last) ?? week.days[0];
  const isToday = sameDay(cell.day, now);
  const goal = Math.max(1, Math.round(perDay));
  // A day off asks for nothing: no count to chase, no Done to earn and no frames to fill.
  const dayOff = cell.target === 0;
  // Today, ahead of the start date: nothing is due yet, and the day is still open to post on.
  const early = dayOff && isToday && cell.day < week.from;
  const met = !dayOff && cell.count >= goal;
  const most = Math.max(goal, Math.round(perDayMax ?? goal));

  // Today: what was sent, the drafts, then a frame for every post the day still pays for. The ones
  // past what the day asks for are bonus frames. A day off has no frames to fill: only what the creator
  // already sent or left open that day. A past day shows what it asked for and did not get.
  const tiles: Tile[] = cell.posts.map((post) => ({ kind: 'post', post }));
  let cols = COLS;
  if (isToday) {
    // A draft is not sent yet, so its frame stays open: one for every post the day still pays for.
    const open = dayOff && !early ? 0 : Math.max(0, most - cell.count);
    for (let i = 0; i < open; i++) tiles.push({ kind: 'open', extra: cell.count + i >= (early ? goal : cell.target), n: cell.count + i });
  } else if (cell.day > now) {
    // A day still to come: the frames it will ask for.
    for (let i = cell.count; i < cell.target; i++) tiles.push({ kind: 'open', extra: false, n: i });
  } else {
    for (let i = cell.count; i < cell.target; i++) tiles.push({ kind: 'missed' });
  }
  // Every draft sits in one frame on the day a post sent now is for, the last in sight on the first page: after three posts when there are that many.
  if (drafts.length && sameDay(cell.day, active)) {
    if (tiles.length >= COLS) cols = COLS + 1;
    tiles.splice(Math.min(tiles.length, cols - 1), 0, { kind: 'drafts' });
  }
  const bare = tiles.length === 0;
  useEffect(() => {
    onFrames?.(!bare);
  }, [bare, onFrames]);
  const pages = Math.max(1, Math.ceil(tiles.length / cols));
  const at = Math.min(page, pages - 1);
  const shown = tiles.slice(at * cols, at * cols + cols);
  const pick = (d: Date) => {
    setPicked(d);
    setPage(0);
  };
  const turnWeek = (by: number) => {
    tap();
    const to = weekAt + by;
    setTurned(to);
    setPage(0);
    // Back on the week a post is made for now, the day is that day again; another week opens on its first day to post on.
    setPicked(to === weekOffset(active, now) ? null : addDays(now, 400));
  };
  const days = Math.round((cell.day.getTime() - now.getTime()) / 86_400_000);
  const heading = isToday ? "Today's Posts" : days === 1 ? "Tomorrow's Posts" : days > 6 ? `${DAY_NAMES[cell.day.getDay()]}, ${shortDate(cell.day)}` : `${DAY_NAMES[cell.day.getDay()]}'s Posts`;
  // A live post opens where it is live. On more than one platform, the creator picks which.
  const [watch, setWatch] = useState<V2Post | null>(null);
  const watchLinks = watch ? linksOf(watch) : [];
  const watchStats = watchLinks.some((l) => l.stats !== null);
  // Three across are narrower, so everything in them is a size down.
  const trio = watchLinks.length === 3;
  const go = (url: string) => void Linking.openURL(url).catch(() => toast.error('Could not open the post'));
  const open = (p: V2Post) => {
    const links = p.state === 'Posted' ? linksOf(p) : [];
    if (links.length > 1) setWatch(p);
    else if (links.length === 1) go(links[0].url);
    else onPost(p);
  };
  const [stack, setStack] = useState(false);
  const turn = (d: number) => {
    tap();
    setPage(at + d);
  };

  return (
    <View style={styles.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Press accessibilityRole="button" accessibilityLabel="Week before" disabled={weekAt <= 0} haptic={false} onPress={() => turnWeek(-1)} hitSlop={10} style={[styles.week, { opacity: weekAt <= 0 ? 0 : 1 }]}>
          <Icon name="chevron_left" size={18} color={color.blueDeep} />
        </Press>
        {week.days.map((d, i) => {
          const on = sameDay(d.day, cell.day);
          // A day still to come is open: a post can be made ahead for it. A day off stays shut, and so does one too far ahead.
          const shut = d.status === 'off' || d.day > last;
          const isNow = sameDay(d.day, now);
          return (
            <Press key={i} accessibilityRole="button" accessibilityLabel={`${d.day.toDateString()}, ${d.count} of ${d.target}`} accessibilityState={{ selected: on }} disabled={shut && !isNow} haptic={!on} onPress={() => pick(d.day)} style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 6, borderRadius: 12, backgroundColor: on ? color.blueTint : 'transparent' }}>
              <GoalRing count={d.count} target={d.target || goal} status={d.status} size={34} />
              <Text style={{ fontSize: 12, lineHeight: 14, fontWeight: isNow ? '800' : '600', color: isNow ? color.blueDeep : color.grey3 }}>{DAY_LETTERS[i]}</Text>
            </Press>
          );
        })}
        <Press accessibilityRole="button" accessibilityLabel="Week after" disabled={weekAt >= AHEAD_WEEKS} haptic={false} onPress={() => turnWeek(1)} hitSlop={10} style={[styles.week, { opacity: weekAt >= AHEAD_WEEKS ? 0 : 1 }]}>
          <Icon name="chevron_right" size={18} color={color.blueDeep} />
        </Press>
      </View>
      <View style={styles.rule} />
      <View style={styles.head}>
        <Text numberOfLines={1} style={styles.title}>{heading}</Text>
        {pages > 1 ? (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Press accessibilityRole="button" accessibilityLabel="Posts before" disabled={at === 0} haptic={false} onPress={() => turn(-1)} hitSlop={8} style={[styles.turn, { opacity: at === 0 ? 0.35 : 1 }]}>
              <Icon name="chevron_left" size={18} color={color.blueDeep} />
            </Press>
            <Press accessibilityRole="button" accessibilityLabel="More posts" disabled={at === pages - 1} haptic={false} onPress={() => turn(1)} hitSlop={8} style={[styles.turn, { opacity: at === pages - 1 ? 0.35 : 1 }]}>
              <Icon name="chevron_right" size={18} color={color.blueDeep} />
            </Press>
          </View>
        ) : met ? (
          <Chip small tone="green" icon="check" label="Done" />
        ) : dayOff ? (
          <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>{cell.day < week.from ? `Starts ${week.from.toLocaleDateString(undefined, { weekday: 'long' })}` : 'Day off'}</Text>
        ) : isToday && closed ? (
          // Past 9pm New York: nothing more can go out today.
          <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>Closed for today</Text>
        ) : cell.day >= now ? (
          // What is left to make: the one number to bring down.
          <View style={styles.due}>
            <Icon name="layers" size={16} color={color.blueDeep} />
            <Text allowFontScaling={false} numberOfLines={1} style={styles.dueText}>{goal - cell.count} due{isToday ? ' today' : ''}</Text>
          </View>
        ) : bare ? (
          <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: color.grey4 }}>No posts</Text>
        ) : null}
      </View>
      {dayOff ? null : (
        <View accessible accessibilityLabel={`${cell.count} of ${goal} posts`} style={styles.barRow}>
          <View style={styles.bar}>
            {cell.count > 0 ? <View style={[styles.barOn, { width: `${Math.min(100, (cell.count / goal) * 100)}%` }]} /> : null}
          </View>
          <Text allowFontScaling={false} style={styles.barText}>{Math.min(cell.count, goal)} / {goal}</Text>
        </View>
      )}
      {bare ? null : <View style={{ flexDirection: 'row', gap: GAP, marginTop: 12, height: tileH }}>
        {shown.map((t, i) => {
          if (t.kind === 'post') {
            return <PostTile key={t.post.id} post={t.post} draft={false} height={tileH} onPress={() => open(t.post)} />;
          }
          if (t.kind === 'drafts') {
            // One draft opens straight away; more open the list.
            const one = drafts.length === 1;
            return <PostTile key="drafts" post={drafts[0]} draft more={drafts.length} height={tileH} onPress={() => (one ? onPost(drafts[0]) : setStack(true))} onDiscard={one && onDiscard ? () => onDiscard(drafts[0]) : undefined} />;
          }
          if (t.kind === 'open') {
            const key = `o${at}-${i}`;
            // One post at a time: the next one due has the plus. The ones after it are locked until it is sent.
            // A campaign that asks for one to three a day: the first is owed, the rest are there to take or leave.
            const label = `Post ${t.n + 1}`;
            const optional = t.extra;
            // The next frame of today, or of a day still to come, is the one to fill: a post started from a later day is for that day.
            // Today's frames shut when the posting window does: the next post is made on the day it will go out.
            const locked = cell.day < now || cell.day > last || (isToday && closed) || tiles.find((x) => x.kind === 'open') !== t;
            const body = (
              <>
                <View style={[styles.plus, locked ? { backgroundColor: color.grey2 } : null]}>
                  {/* The glyph gets a box taller than itself: at its own height iOS trims the top of the lock. */}
                  <Icon name={locked ? 'lock' : 'add'} size={locked ? 20 : 26} weight={locked ? 500 : 700} color={locked ? color.grey3 : color.white} style={{ width: 30, height: 30, lineHeight: 30 }} />
                </View>
                <View style={{ alignItems: 'center' }}>
                  <Text allowFontScaling={false} numberOfLines={1} style={[styles.slotTitle, locked ? { color: color.grey3 } : null]}>{label}</Text>
                  {optional ? <Text allowFontScaling={false} numberOfLines={1} style={[styles.slotNote, locked ? { color: color.grey3 } : null]}>Optional</Text> : null}
                </View>
              </>
            );
            return onCreate && !locked ? (
              <Press key={key} ref={tourRef('home.post1')} accessibilityRole="button" accessibilityLabel={`Create ${label.toLowerCase()}${optional ? ', optional' : ''}`} onPress={() => { setPostDay(isToday ? null : cell.day); onCreate(); }} style={[styles.slot, { height: tileH }]}>
                {body}
              </Press>
            ) : (
              <View key={key} accessible accessibilityLabel={`${label}${optional ? ', optional' : ''}, locked`} style={[styles.slot, { height: tileH }, locked ? styles.slotLocked : null]}>{body}</View>
            );
          }
          return (
            <View key={`m${at}-${i}`} style={[styles.slot, { height: tileH, backgroundColor: color.pinkTint }]}>
              <Text style={{ fontSize: 13, lineHeight: 16, fontWeight: '700', color: color.pink }}>Missed</Text>
            </View>
          );
        })}
        {/* A short row keeps the frames their size. */}
        {Array.from({ length: Math.max(0, cols - shown.length) }, (_, i) => (
          <View key={`pad${i}`} style={{ flex: 1 }} />
        ))}
      </View>}
      <Sheet open={watch !== null} onClose={() => setWatch(null)} fixed title="Watch on">
        {/* A missing reading leaves the link available without inventing a zero. */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {watchLinks.map((l) => (
            <Press
              key={l.platform}
              accessibilityRole="link"
              accessibilityLabel={l.stats ? `${l.name}, ${l.views} views, ${fmt(l.stats.likes)} likes, ${fmt(l.stats.comments)} comments` : l.name}
              onPress={() => {
                setWatch(null);
                go(l.url);
              }}
              style={[styles.watch, { height: watchStats ? (trio ? 164 : 176) : trio ? 116 : watchLinks.length > 2 ? 124 : 148 }, watchLinks.length > 3 ? styles.watchSmall : null, trio ? { borderRadius: 20, gap: 8 } : null]}
            >
              <SocialMark k={l.platform} size={trio ? 48 : 56} round />
              <Text numberOfLines={1} style={[styles.watchName, trio ? { fontSize: 15, lineHeight: 20 } : null]}>{l.name}</Text>
              {watchStats && l.stats ? (
                <>
                  <Text numberOfLines={1} style={[styles.watchViews, trio ? { fontSize: 14, lineHeight: 18 } : null]}>{l.views} views</Text>
                  <View style={[styles.watchRow, trio ? { gap: 3 } : null]}>
                    <Icon name="favorite" size={trio ? 12 : 14} color={color.grey3} />
                    <Text style={[styles.watchStat, trio ? { fontSize: 12, lineHeight: 16 } : null]}>{fmt(l.stats.likes)}</Text>
                    <Icon name="chat_bubble" size={trio ? 12 : 14} color={color.grey3} style={{ marginLeft: trio ? 4 : 8 }} />
                    <Text style={[styles.watchStat, trio ? { fontSize: 12, lineHeight: 16 } : null]}>{fmt(l.stats.comments)}</Text>
                  </View>
                </>
              ) : null}
            </Press>
          ))}
        </View>
      </Sheet>
      <DraftsSheet
        open={stack}
        onClose={() => setStack(false)}
        drafts={drafts}
        onOpen={(d) => {
          setStack(false);
          onPost(d);
        }}
        onDelete={onDelete}
        onDiscard={
          onDiscard
            ? (d) => {
                setStack(false);
                onDiscard(d);
              }
            : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, borderRadius: 22, backgroundColor: color.card, ...shadow.card },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 34, paddingHorizontal: 2 },
  title: { flexShrink: 1, fontSize: 26, lineHeight: 32, fontWeight: '800', letterSpacing: -0.6, color: color.ink },
  count: { fontSize: 15, lineHeight: 20, fontWeight: '800', color: color.ink, fontVariant: ['tabular-nums'] },
  week: { width: 18, height: 34, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  turn: { width: 26, height: 26, borderRadius: radius.pill, backgroundColor: color.blueTint, alignItems: 'center', justifyContent: 'center' },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  slot: { flex: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: color.blueTint, borderWidth: 1.5, borderStyle: 'dashed', borderColor: color.blueSoft },
  slotLocked: { backgroundColor: color.grey1, borderColor: color.grey2 },
  slotNote: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: color.blueDeep },
  slotTitle: { fontSize: 17, lineHeight: 22, fontWeight: '700', color: color.ink },
  plus: { width: 50, height: 50, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: color.blue },
  rule: { height: StyleSheet.hairlineWidth, marginTop: 10, marginBottom: 14, backgroundColor: color.grey2 },
  due: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 13, borderRadius: radius.pill, backgroundColor: color.blueTint },
  dueText: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.blueDeep },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 20, marginTop: 12, paddingHorizontal: 2 },
  bar: { flex: 1, height: 10, borderRadius: radius.pill, backgroundColor: color.grey2, overflow: 'hidden' },
  barOn: { height: 10, borderRadius: radius.pill, backgroundColor: color.blue },
  barText: { fontSize: 14, lineHeight: 18, fontWeight: '700', color: color.grey4, fontVariant: ['tabular-nums'] },
  // Level with the plus and the lock beside it: those sit above their label, so the middle of the frame less half of that.
  checkWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 30, alignItems: 'center', justifyContent: 'center' },
  check: { width: 50, height: 50, borderRadius: radius.pill, backgroundColor: color.greenBright, alignItems: 'center', justifyContent: 'center', ...shadow.card },
  watch: { flex: 1, height: 148, borderRadius: 22, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  // Half the row each, less half the gap between them.
  watchSmall: { flexGrow: 0, flexShrink: 0, flexBasis: '48%' },
  watchRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: -4 },
  watchStat: { fontSize: 13, lineHeight: 17, fontWeight: '600', color: color.grey4, fontVariant: ['tabular-nums'] },
  watchName: { fontSize: 17, lineHeight: 22, fontWeight: '800', letterSpacing: -0.2, color: color.ink },
  watchViews: { marginTop: -6, fontSize: 15, lineHeight: 19, fontWeight: '700', color: color.ink, fontVariant: ['tabular-nums'] },
  pill: { position: 'absolute', left: 6, bottom: 6, height: 22, paddingHorizontal: 8, borderRadius: radius.pill, backgroundColor: editor.k55, justifyContent: 'center', maxWidth: '85%' },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: color.white },
  veil: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 16, backgroundColor: editor.k55, alignItems: 'center', justifyContent: 'center' },
  sheetHead: { height: 40, marginTop: -4, marginBottom: 14 },
  sheetHeadRow: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 8 },
  sheetTitle: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4, color: color.ink },
  sheetCount: { fontSize: 17, lineHeight: 22, fontWeight: '700', color: color.grey3, fontVariant: ['tabular-nums'] },
  keep: { height: 38, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: color.grey1, alignItems: 'center', justifyContent: 'center' },
  keepText: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.ink },
  del: { height: 38, paddingLeft: 12, paddingRight: 16, borderRadius: radius.pill, backgroundColor: color.pink, flexDirection: 'row', alignItems: 'center', gap: 5 },
  delText: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: color.white },
  discard: { position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: radius.pill, backgroundColor: editor.k55, alignItems: 'center', justifyContent: 'center' },
});
