// The timeline: a ruler, the overlay bars, the filmstrip of clips with an add
// tile at its end, the captions and the sound lane, all sliding under a fixed
// centre playhead. One gesture surface covers it. A touch is read once at touch
// down: on a handle of the selected clip it trims, on the selected overlay
// bar it moves or resizes that overlay, held still on a clip it picks the
// clips up as tiles to reorder, anywhere else it scrubs. A tap selects.
//
// A bar being moved or resized is drawn on the UI thread under the finger and
// written to the document once, when the finger lifts: nothing else on the
// screen redraws while it moves, it keeps its row, and near either edge of the
// screen the strip rolls under it. A clip trim does change the document as it
// goes (the preview shows the frame at the cut), at most once a frame.
//
// The scroll offset lives on the UI thread and only ever slides the strip.
// Anything that changes the layout (zoom, a trim from the left) keeps its
// anchor still through the scale's origin, which renders with the layout.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Image, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withDecay,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import {
  blockRanges,
  MIN_OVERLAY_MS,
  moveBlock,
  trimCell,
  updateOverlay,
  type Block,
  type MediaAsset,
  type VideoDocument,
} from '../../../../lib/edit-document';
import { onVideo, useStudioStore } from '../../../../lib/studio-store';
import { editableLines, type EditableLine } from '../../../../lib/caption-edit';
import type { CaptionStatus } from '../../../../lib/caption-status';
import { formatSeconds } from '../../../../lib/video-edit';
import { color, editor } from '../../../../theme/v2';
import { Icon } from '../../../v2/Icon';
import { useEvent } from '../../editor/useEvent';
import { soft, thud, tick } from '../haptics';
import { BlockThumbs } from './BlockThumbs';
import {
  ADD_W,
  AUDIO_H,
  BAR_HANDLE_W,
  BAR_REACH_IN,
  BAR_REACH_OUT,
  buildModel,
  CAPTION_H,
  CELL_GAP,
  CLIP_H,
  CLIP_INSET,
  CLIP_RADIUS,
  CLIP_TOP,
  grabAt,
  HANDLE_REACH_IN,
  HANDLE_REACH_OUT,
  HANDLE_W,
  hitTest,
  lanesUnder,
  LANE_SLOP,
  MIN_BAR_W,
  NO_BOX,
  OVERLAY_AREA_H,
  overlaySnapTargets,
  reorderSlot,
  RULER_H,
  selectedBox,
  TILE_GAP,
  TILE_PITCH,
  TILE_W,
  tileRowStart,
  tileSlot,
  type BarBox,
  type ClipBox,
  type OverlayDrag,
  type TimelineModel,
} from './layout';
import { msForOffset, offsetForMs, originAfterCut, rulerStepMs, useTimelineScale, zoomAround, type Scale } from './scale';
import { playheadMoving } from './playhead-motion';
import { usePlaybackRate } from './playback-rate';
import { useAssetFrames } from './useAssetFrames';

const SCRUB_THROTTLE_MS = 33;
const HOLD_MS = 280;
const SNAP_PX = 7;
const EDGE_PX = 44;
const EDGE_SPEED = 0.45;
/** Keep drags on neighbouring bars from grabbing the selection. */
const BAR_SLOP = 2;
/** Playing: each frame the strip closes this share of its distance to the playhead it was last told. */
const FOLLOW_PULL = 0.2;
/** Further than this from the playhead while playing is a seek: the strip goes there at once. */
const FOLLOW_JUMP_PX = 36;

// What the one pan is doing. Decided at touch down, entered when the finger moves.
const IDLE = 0;
const PENDING = 1;
const SCRUB = 2;
const TRIM_IN = 3;
const TRIM_OUT = 4;
const OV_MOVE = 5;
const OV_START = 6;
const OV_END = 7;
const REORDER = 8;

type Busy = 'idle' | 'scrub' | 'trim' | 'overlay' | 'reorder' | 'pinch' | 'park';

export type TimelineStripProps = {
  doc: VideoDocument;
  /** Hold to reorder lands here instead of a plain move (a reel keeps a locked plug in place). */
  onReorder?: (blockId: string, toIndex: number) => void;
  /** The add tile after the last clip; without it there is no tile. */
  onAddClip?: () => void;
  addLabel?: string;
  /** The sound lane; without it the lane is not drawn. `title` null is the empty lane. */
  sound?: { title: string | null };
  onSound?: () => void;
  /** The caption lane; without it the lane is not drawn. A tap says which moment of the video was touched. */
  onCaption?: (ms: number) => void;
  captionStatus?: CaptionStatus;
  /** Assets this phone can neither play nor upload; their clips are marked. */
  missing?: readonly string[];
};

const Ruler = memo(function Ruler({ totalMs, msPerPx, top }: { totalMs: number; msPerPx: number; top: number }): JSX.Element {
  const stepMs = rulerStepMs(msPerPx);
  const marks: JSX.Element[] = [];
  for (let t = 0; t <= totalMs; t += stepMs) {
    const x = t / msPerPx;
    marks.push(
      <Text key={`l${t}`} style={[styles.rulerLabel, { left: x - 22 }]}>
        {`${Math.floor(t / 60000)}:${String(Math.floor(t / 1000) % 60).padStart(2, '0')}`}
      </Text>,
    );
    const mid = t + stepMs / 2;
    if (mid < totalMs) marks.push(<View key={`t${t}`} style={[styles.rulerDot, { left: mid / msPerPx - 1 }]} />);
  }
  return (
    <View style={[styles.ruler, { top, width: totalMs / msPerPx + 44 }]} pointerEvents="none">
      {marks}
    </View>
  );
});

/** One clip's filmstrip. It takes its own block, not the document, so a change elsewhere never redraws it. */
const Clip = memo(function Clip(props: { block: Block; assets: readonly MediaAsset[]; box: ClipBox; msPerPx: number; missing: boolean }): JSX.Element | null {
  const { block, assets, box, msPerPx, missing } = props;
  const laneH = block.cells.length > 1 ? (CLIP_H - CELL_GAP) / 2 : CLIP_H;
  const width = Math.max(1, box.width - CLIP_INSET * 2);
  return (
    <View style={[styles.clip, { left: box.x + CLIP_INSET, width }]} pointerEvents="none">
      {block.cells.map((cell, i) => (
        <View key={cell.id} style={[styles.cell, { top: i * (laneH + CELL_GAP), height: laneH }]}>
          <BlockThumbs asset={assets.find((a) => a.id === cell.assetId) ?? null} clip={cell} width={width} height={laneH} msPerPx={msPerPx} />
        </View>
      ))}
      {missing ? (
        <View style={styles.clipMissing}>
          <Icon name="error" size={16} color={editor.warn} />
        </View>
      ) : null}
    </View>
  );
});

/** The selected clip: a white frame with a grab handle outside each end, and its length. */
function ClipFrame({ box, cellIndex }: { box: ClipBox; cellIndex: number }): JSX.Element {
  const split = box.cells > 1;
  const laneH = split ? (CLIP_H - CELL_GAP) / 2 : CLIP_H;
  const top = CLIP_TOP + (split ? cellIndex * (laneH + CELL_GAP) : 0);
  return (
    <View pointerEvents="none" style={[styles.frame, { left: box.x - HANDLE_W, width: box.width + HANDLE_W * 2, top, height: laneH }]}>
      <View style={[styles.handle, styles.handleL]}>
        <View style={styles.grip} />
      </View>
      <View style={styles.frameMid}>
        {box.width > 44 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{formatSeconds(box.endMs - box.startMs)}</Text>
          </View>
        ) : null}
      </View>
      <View style={[styles.handle, styles.handleR]}>
        <View style={styles.grip} />
      </View>
    </View>
  );
}

/** The bar under a finger: where it is right now, on the UI thread. */
type LiveBar = { on: SharedValue<number>; x0: SharedValue<number>; x1: SharedValue<number> };

const Bar = memo(function Bar({ bar, label, selected, live, viewportLeft }: { bar: BarBox; label: string; selected: boolean; live: LiveBar | null; viewportLeft: SharedValue<number> }): JSX.Element {
  const tint = bar.kind === 'text' ? editor.laneText : editor.laneImage;
  const roomy = bar.height >= 20;
  const { x, width } = bar;
  // While it is dragged the bar follows the finger; the document catches up when the finger lifts.
  const place = useAnimatedStyle(() => {
    const moving = live && live.on.get() !== 0;
    const left = moving ? live.x0.get() : x;
    const w = moving ? Math.max(MIN_BAR_W, live.x1.get() - left) : width;
    return { left: left + CLIP_INSET, width: w - 2 * CLIP_INSET, zIndex: live ? 3 : 0 };
  });
  // Long overlays can span many screens. Keep the label in view as the timeline moves.
  const caption = useAnimatedStyle(() => {
    const moving = live && live.on.get() !== 0;
    const left = moving ? live.x0.get() : x;
    const right = moving ? live.x1.get() : x + width;
    return { marginLeft: Math.max(0, Math.min(viewportLeft.get(), right - 64) - left) };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.bar, { top: bar.y, height: bar.height, backgroundColor: tint, borderRadius: Math.min(6, bar.height / 2) }, selected ? styles.barOn : null, place]}
    >
      {selected ? <View style={[styles.barHandle, styles.barHandleL]} /> : null}
      {bar.height >= 14 && bar.width > (selected ? 52 : 34) ? (
        <Animated.View style={[styles.barBody, selected ? { paddingHorizontal: BAR_HANDLE_W + 4 } : null, caption]}>
          <Icon name={bar.kind === 'text' ? 'title' : 'image'} size={roomy ? 15 : 11} color={editor.white} />
          <Text numberOfLines={1} style={styles.barText}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
      {selected ? <View style={[styles.barHandle, styles.barHandleR]} /> : null}
    </Animated.View>
  );
});

/** The sound lane. Its label stays in view while the lane slides under it. */
function AudioLane(props: { title: string | null; top: number; totalPx: number; offset: SharedValue<number>; origin: SharedValue<number>; centre: SharedValue<number> }): JSX.Element {
  const { title, top, totalPx, offset, origin, centre } = props;
  const width = Math.max(totalPx, 120);
  const label = useAnimatedStyle(() => {
    const left = offset.get() - origin.get() - centre.get() + 10;
    return { transform: [{ translateX: Math.max(0, Math.min(Math.max(0, width - 110), left)) }] };
  });
  return (
    <View pointerEvents="none" style={[styles.audio, { top, width, backgroundColor: title ? editor.laneAudio : editor.laneGhost }]}>
      <Animated.View style={[styles.audioLabel, label]}>
        <Icon name={title ? 'music_note' : 'add'} size={13} color={title ? editor.white : editor.w60} />
        <Text numberOfLines={1} style={[styles.audioText, { color: title ? editor.white : editor.w60 }]}>
          {title ?? 'Add sound'}
        </Text>
      </Animated.View>
    </View>
  );
}

const CAPTIONS_SAY: Record<CaptionStatus, string> = { off: 'Add captions', getting: 'Getting captions', failed: 'Try captions again', complete: 'No speech heard' };

/** One block per caption line, with its words. */
const CaptionBlocks = memo(function CaptionBlocks({ lines, msPerPx }: { lines: readonly EditableLine[]; msPerPx: number }): JSX.Element {
  // Which line is being said, not the playhead: this draws again only when the line changes.
  const current = useStudioStore((s) => lines.find((l) => s.playheadMs >= l.startMs && s.playheadMs < l.endMs)?.id ?? null);
  return (
    <>
      {lines.map((l) => (
        <View key={l.id} style={[styles.caption, { left: l.startMs / msPerPx + CLIP_INSET, width: Math.max(4, (l.endMs - l.startMs) / msPerPx - CLIP_INSET * 2) }, l.id === current ? styles.captionOn : null]}>
          <Text numberOfLines={1} style={[styles.captionText, l.id === current ? styles.captionTextOn : null]}>
            {l.text}
          </Text>
        </View>
      ))}
    </>
  );
});

/** The caption lane: the lines where they are said, or what there is to say about them before there are any. */
function CaptionLane(props: { status: CaptionStatus; lines: readonly EditableLine[]; on: boolean; top: number; totalPx: number; msPerPx: number; offset: SharedValue<number>; origin: SharedValue<number>; centre: SharedValue<number> }): JSX.Element {
  const { lines, on, top, totalPx, msPerPx, offset, origin, centre } = props;
  const { status } = props;
  const width = Math.max(totalPx, 120);
  const label = useAnimatedStyle(() => {
    const left = offset.get() - origin.get() - centre.get() + 10;
    return { transform: [{ translateX: Math.max(0, Math.min(Math.max(0, width - 150), left)) }] };
  });
  const empty = lines.length === 0;
  return (
    <View pointerEvents="none" style={[styles.captions, { top, width }, empty ? { backgroundColor: editor.laneGhost } : null]}>
      {empty ? (
        <Animated.View style={[styles.audioLabel, { width: 150 }, label]}>
          <Icon name="closed_caption" size={14} color={editor.w60} />
          <Text numberOfLines={1} style={[styles.audioText, { color: editor.w60 }]}>
            {CAPTIONS_SAY[on ? (status === 'off' ? 'getting' : status) : 'off']}
          </Text>
        </Animated.View>
      ) : (
        <CaptionBlocks lines={lines} msPerPx={msPerPx} />
      )}
    </View>
  );
}

type ReorderState = { blockId: string; held: number };

function Tile(props: { doc: VideoDocument; blockId: string; index: number; held: number; target: SharedValue<number>; dragX: SharedValue<number>; rowX: SharedValue<number> }): JSX.Element {
  const { doc, blockId, index, held, target, dragX, rowX } = props;
  const block = doc.blocks.find((b) => b.id === blockId);
  const cell = block?.cells[0] ?? null;
  const asset = cell ? (doc.assets.find((a) => a.id === cell.assetId) ?? null) : null;
  const { frames, frameIntervalMs } = useAssetFrames(asset);
  const uri = asset?.kind === 'image' ? asset.localUri : cell ? (frames[Math.floor(cell.inMs / Math.max(1, frameIntervalMs))] ?? frames[0] ?? null) : null;
  const mine = index === held;
  const style = useAnimatedStyle(() => {
    if (mine) {
      return {
        transform: [{ translateX: dragX.get() - rowX.get() - TILE_W / 2 }, { scale: withSpring(1.12, { damping: 18, stiffness: 320 }) }],
        zIndex: 5,
      };
    }
    return {
      transform: [{ translateX: withSpring(tileSlot(index, held, target.get()) * TILE_PITCH, { damping: 26, stiffness: 340, mass: 0.8 }) }, { scale: 1 }],
      zIndex: 1,
    };
  });
  return (
    <Animated.View style={[styles.tile, mine ? styles.tileHeld : null, style]}>
      {uri ? <Image source={{ uri }} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill} /> : null}
      <View style={styles.tileBadge}>
        <Text style={styles.tileText}>{index + 1}</Text>
      </View>
    </Animated.View>
  );
}

export function TimelineStrip(props: TimelineStripProps): JSX.Element {
  const { doc, onReorder, onAddClip, addLabel = 'Add clip', sound, onSound, onCaption, missing } = props;
  const msPerPx = useTimelineScale((s) => s.msPerPx);
  const originPx = useTimelineScale((s) => s.originPx);
  const selection = useStudioStore((s) => s.selection);
  const [width, setWidth] = useState(0);
  const [reorder, setReorder] = useState<ReorderState | null>(null);

  const model = useMemo<TimelineModel>(() => buildModel(doc, msPerPx), [doc, msPerPx]);
  const box = useMemo(() => selectedBox(model, selection), [model, selection]);
  const hasCaptions = !!onCaption;
  const hasSound = !!sound && !!onSound;
  const lanes = useMemo(() => ({ add: !!onAddClip, audio: hasSound, captions: hasCaptions }), [onAddClip, hasSound, hasCaptions]);
  const under = useMemo(() => lanesUnder(hasCaptions, hasSound), [hasCaptions, hasSound]);
  const captionDoc = hasCaptions ? doc : null;
  const lines = useMemo(() => (captionDoc ? editableLines(captionDoc) : []), [captionDoc]);

  const latest = useRef({ doc, model, width, lanes, onReorder, onAddClip, onSound, onCaption });
  useLayoutEffect(() => {
    latest.current = { doc, model, width, lanes, onReorder, onAddClip, onSound, onCaption };
  });
  const busy = useRef<Busy>('idle');
  /** The bar being moved or resized. */
  const drag = useRef<{ id: string; kind: OverlayDrag; base: { startMs: number; endMs: number }; targets: number[] } | null>(null);
  const lastScrubAt = useRef(0);

  // UI thread state.
  const offset = useSharedValue(0);
  const lo = useSharedValue(0);
  const hi = useSharedValue(0);
  const origin = useSharedValue(0);
  const centre = useSharedValue(0);
  const viewportLeft = useDerivedValue(() => offset.get() - origin.get() - centre.get());
  const totalPx = useSharedValue(0);
  const count = useSharedValue(0);
  const mode = useSharedValue(IDLE);
  const pending = useSharedValue(SCRUB);
  const decaying = useSharedValue(false);
  const swallowTap = useSharedValue(false);
  const startOffset = useSharedValue(0);
  /** How far the finger had already moved when the drag was recognised, so nothing jumps to catch up with it. */
  const startTx = useSharedValue(0);
  const lastTx = useSharedValue(0);
  // The bar in hand: its edges now and when it was picked up (content x), and the x its edges snap to.
  const ovOn = useSharedValue(0);
  const ovX0 = useSharedValue(0);
  const ovX1 = useSharedValue(0);
  const ovBase0 = useSharedValue(0);
  const ovBase1 = useSharedValue(0);
  const ovOffset0 = useSharedValue(0);
  const ovSnap = useSharedValue(-1);
  const snapPx = useSharedValue<number[]>([]);
  const minBarPx = useSharedValue(0);
  const liveBar = useMemo<LiveBar>(() => ({ on: ovOn, x0: ovX0, x1: ovX1 }), [ovOn, ovX0, ovX1]);
  const holdTimer = useSharedValue(0);
  const sel = useSharedValue(NO_BOX);
  const dragX = useSharedValue(0);
  const rowX = useSharedValue(0);
  const rowMin = useSharedValue(0);
  const rowMax = useSharedValue(0);
  const reordering = useSharedValue(false);
  const target = useDerivedValue(() => reorderSlot(dragX.get(), rowX.get(), count.get()));

  const scaleNow = (): Scale => {
    const s = useTimelineScale.getState();
    return { msPerPx: s.msPerPx, originPx: s.originPx };
  };

  // The origin means nothing across two openings of the editor; the zoom is kept.
  useLayoutEffect(() => {
    const s = useTimelineScale.getState();
    s.setScale({ msPerPx: s.msPerPx, originPx: 0 });
  }, []);

  useEffect(() => {
    lo.set(originPx);
    hi.set(originPx + model.totalPx);
    origin.set(originPx);
    totalPx.set(model.totalPx);
    count.set(model.clips.length);
    centre.set(width / 2);
    sel.set(box);
    minBarPx.set(MIN_OVERLAY_MS / msPerPx);
    // The document now holds what the finger left: the bar is drawn from it again.
    if (!drag.current) ovOn.set(0);
  }, [originPx, model, width, box, msPerPx, lo, hi, origin, totalPx, count, centre, sel, minBarPx, ovOn]);

  // The strip follows the playhead whenever no finger owns it. Paused, it sits on the playhead. Playing, it moves
  // by itself on the UI thread at the speed the video plays, every frame, and only leans towards the playhead it
  // is told: however unevenly those arrive, the strip glides, through a cut like anywhere else.
  const following = useSharedValue(0);
  const followTo = useSharedValue(0);
  const followPxPerMs = useSharedValue(0);
  useEffect(() => {
    if (width <= 0) return;
    const start = useStudioStore.getState();
    offset.set(offsetForMs(start.playheadMs, scaleNow()));
    followTo.set(offsetForMs(start.playheadMs, scaleNow()));
    following.set(start.playing ? 1 : 0);
    const unsubscribe = useStudioStore.subscribe((state, prev) => {
      if (state.playing && !prev.playing && busy.current === 'scrub') {
        // Play pressed while the strip was still coasting.
        cancelAnimation(offset);
        decaying.set(false);
        busy.current = 'idle';
      }
      if (busy.current !== 'idle') {
        following.set(0);
        return;
      }
      if (state.playheadMs === prev.playheadMs && state.document === prev.document && state.playing === prev.playing) return;
      const scale = scaleNow();
      const px = offsetForMs(state.playheadMs, scale);
      followTo.set(px);
      followPxPerMs.set(usePlaybackRate.getState().rate / scale.msPerPx);
      following.set(state.playing ? 1 : 0);
      if (!(state.playing && prev.playing)) offset.set(px);
    });
    return () => {
      unsubscribe();
      following.set(0);
    };
  }, [width, offset, decaying, following, followTo, followPxPerMs]);
  useFrameCallback((info) => {
    if (following.get() === 0 || mode.get() !== IDLE || decaying.get()) return;
    const dt = Math.min(64, info.timeSincePreviousFrame ?? 16);
    const to = followTo.get();
    let next = offset.get() + followPxPerMs.get() * dt * playheadMoving.get();
    const gap = to - next;
    next = Math.abs(gap) > FOLLOW_JUMP_PX ? to : next + gap * FOLLOW_PULL;
    offset.set(Math.max(lo.get(), Math.min(hi.get(), next)));
  });

  const settleOnPlayhead = (animated: boolean) => {
    const px = offsetForMs(useStudioStore.getState().playheadMs, scaleNow());
    offset.set(animated ? withTiming(px, { duration: 180, easing: Easing.out(Easing.cubic) }) : px);
  };

  // ---- Scrub ------------------------------------------------------------

  const jsScrubStart = useEvent(() => {
    busy.current = 'scrub';
    useStudioStore.getState().setPlaying(false);
  });
  const jsScrubPx = useEvent((px: number) => {
    if (busy.current !== 'scrub') return;
    const now = Date.now();
    if (now - lastScrubAt.current < SCRUB_THROTTLE_MS) return;
    lastScrubAt.current = now;
    // Sliding over a cut is silent and never stops: no tick, no snap.
    useStudioStore.getState().setPlayhead(msForOffset(px, scaleNow(), latest.current.model.totalMs));
  });
  const jsScrubEnd = useEvent((px: number) => {
    if (busy.current !== 'scrub') return;
    busy.current = 'idle';
    useStudioStore.getState().setPlayhead(msForOffset(px, scaleNow(), latest.current.model.totalMs));
  });

  // ---- Trim -------------------------------------------------------------

  const trim = useRef<{ blockId: string; cellIndex: number; edge: 'in' | 'out'; scale0: Scale; dur0: number; removed: number; atLimit: boolean } | null>(null);

  const jsTrimStart = useEvent((isIn: boolean) => {
    const store = useStudioStore.getState();
    const s = store.selection;
    if (s?.kind !== 'block' || store.document?.format !== 'video') return;
    const range = blockRanges(store.document).find((r) => r.block.id === s.blockId);
    if (!range) return;
    store.setPlaying(false);
    store.gestureBegin();
    busy.current = 'trim';
    trim.current = { blockId: s.blockId, cellIndex: s.cellIndex, edge: isIn ? 'in' : 'out', scale0: scaleNow(), dur0: range.endMs - range.startMs, removed: 0, atLimit: false };
    soft();
  });
  // The finger reports far more often than the screen draws: only the newest position is worked out, once a frame.
  const trimDx = useRef(0);
  const trimFrame = useRef<number | null>(null);
  const applyTrim = useEvent((dx: number) => {
    const t = trim.current;
    const store = useStudioStore.getState();
    const base = store.gestureBase;
    if (!t || base?.format !== 'video') return;
    // Always from the document the drag started on, so finger travel maps to one trim and rounding never piles up.
    const next = trimCell(base, t.blockId, t.cellIndex, t.edge, dx * t.scale0.msPerPx);
    const range = blockRanges(next).find((r) => r.block.id === t.blockId);
    if (!range) return;
    const removed = t.dur0 - (range.endMs - range.startMs);
    const still = removed === t.removed;
    if (!still) t.atLimit = false;
    else if (!t.atLimit && Math.abs(dx * t.scale0.msPerPx - (t.edge === 'in' ? removed : -removed)) > 120) {
      // The finger kept going and the clip did not: it is at the end of its footage or its shortest.
      t.atLimit = true;
      tick();
    }
    t.removed = removed;
    store.gestureUpdate(() => next);
    // A trim from the left keeps everything after the cut still, so the handle is what moves.
    if (t.edge === 'in') useTimelineScale.getState().setScale(originAfterCut(t.scale0, removed));
    store.setPlayhead(t.edge === 'in' ? range.startMs : Math.max(range.startMs, range.endMs - 1));
  });
  const jsTrimUpdate = useEvent((dx: number) => {
    trimDx.current = dx;
    if (trimFrame.current !== null) return;
    trimFrame.current = requestAnimationFrame(() => {
      trimFrame.current = null;
      applyTrim(trimDx.current);
    });
  });
  const jsTrimEnd = useEvent(() => {
    if (!trim.current) return;
    if (trimFrame.current !== null) {
      cancelAnimationFrame(trimFrame.current);
      trimFrame.current = null;
      applyTrim(trimDx.current);
    }
    trim.current = null;
    useStudioStore.getState().gestureEnd();
    busy.current = 'idle';
    settleOnPlayhead(true);
  });

  // ---- Overlay bar ------------------------------------------------------

  /** The bar's edges for a finger that has moved `tx`, on the UI thread: kept inside the video, never shorter than the shortest text, pulled onto a cut, the playhead or another bar's edge when close. */
  const ovApply = useCallback(
    (tx: number) => {
      'worklet';
      const m = mode.get();
      const d = tx - startTx.get() + (offset.get() - ovOffset0.get());
      const b0 = ovBase0.get();
      const b1 = ovBase1.get();
      const len = b1 - b0;
      const tot = totalPx.get();
      const targets = snapPx.get();
      let x0 = b0;
      let x1 = b1;
      let hit = -1;
      let best = SNAP_PX;
      if (m === OV_MOVE) {
        const max = Math.max(0, tot - len);
        let at = Math.max(0, Math.min(max, b0 + d));
        const raw = at;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (Math.abs(t - raw) <= best && t <= max) {
            best = Math.abs(t - raw);
            at = t;
            hit = t;
          }
        }
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (Math.abs(t - (raw + len)) < best && t - len >= 0) {
            best = Math.abs(t - (raw + len));
            at = t - len;
            hit = t;
          }
        }
        x0 = at;
        x1 = at + len;
      } else if (m === OV_START) {
        const max = Math.max(0, b1 - minBarPx.get());
        let at = Math.max(0, Math.min(max, b0 + d));
        const raw = at;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (Math.abs(t - raw) <= best && t <= max) {
            best = Math.abs(t - raw);
            at = t;
            hit = t;
          }
        }
        x0 = at;
      } else if (m === OV_END) {
        const min = Math.min(tot, b0 + minBarPx.get());
        let at = Math.max(min, Math.min(tot, b1 + d));
        const raw = at;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (Math.abs(t - raw) <= best && t >= min) {
            best = Math.abs(t - raw);
            at = t;
            hit = t;
          }
        }
        x1 = at;
      } else return;
      ovX0.set(x0);
      ovX1.set(x1);
      if (hit !== ovSnap.get()) {
        ovSnap.set(hit);
        if (hit >= 0) runOnJS(tick)();
      }
    },
    [mode, startTx, offset, ovOffset0, ovBase0, ovBase1, totalPx, snapPx, minBarPx, ovX0, ovX1, ovSnap],
  );

  // Held near either edge of the screen, the strip rolls under the bar so it can go anywhere in the video.
  const ovFrame = useFrameCallback((info) => {
    const m = mode.get();
    if (m !== OV_MOVE && m !== OV_START && m !== OV_END) return;
    const dt = Math.min(48, info.timeSincePreviousFrame ?? 16);
    const x = dragX.get();
    const w = centre.get() * 2;
    const step = x < EDGE_PX ? -EDGE_SPEED * dt : x > w - EDGE_PX ? EDGE_SPEED * dt : 0;
    if (step === 0) return;
    const next = Math.max(lo.get(), Math.min(hi.get(), offset.get() + step));
    if (next === offset.get()) return;
    offset.set(next);
    ovApply(lastTx.get());
  }, false);

  const jsOverlayStart = useEvent((which: number) => {
    const store = useStudioStore.getState();
    const s = store.selection;
    if (s?.kind !== 'overlay' || store.document?.format !== 'video') return;
    const o = store.document.overlays.find((x) => x.id === s.overlayId);
    if (!o) return;
    store.setPlaying(false);
    busy.current = 'overlay';
    const targets = overlaySnapTargets(store.document, o.id, store.playheadMs);
    drag.current = { id: o.id, kind: which === OV_START ? 'start' : which === OV_END ? 'end' : 'move', base: { startMs: o.startMs, endMs: o.endMs }, targets };
    const { msPerPx: scale } = scaleNow();
    snapPx.set(targets.map((t) => t / scale));
    ovFrame.setActive(true);
    soft();
  });
  /** The finger lifted: the bar's place is written once, as one undo step, and the playhead goes where the strip was left. */
  const jsOverlayEnd = useEvent((x0: number, x1: number, offsetPx: number) => {
    const d = drag.current;
    ovFrame.setActive(false);
    if (!d) {
      ovOn.set(0);
      return;
    }
    drag.current = null;
    busy.current = 'idle';
    const scale = scaleNow();
    const total = latest.current.model.totalMs;
    const length = d.base.endMs - d.base.startMs;
    // A pixel is several milliseconds: an edge left on a snap line lands on that line's exact time.
    const settle = (px: number): { ms: number; exact: boolean } => {
      const ms = px * scale.msPerPx;
      const near = d.targets.find((t) => Math.abs(t - ms) <= scale.msPerPx * 0.75);
      return near === undefined ? { ms: Math.round(ms), exact: false } : { ms: near, exact: true };
    };
    let startMs = d.base.startMs;
    let endMs = d.base.endMs;
    if (d.kind === 'move') {
      const a = settle(x0);
      const b = settle(x1);
      startMs = !a.exact && b.exact ? b.ms - length : a.ms;
      startMs = Math.max(0, Math.min(Math.max(0, total - length), startMs));
      endMs = startMs + length;
    } else if (d.kind === 'start') {
      startMs = Math.max(0, Math.min(d.base.endMs - MIN_OVERLAY_MS, settle(x0).ms));
    } else {
      endMs = Math.min(total, Math.max(d.base.startMs + MIN_OVERLAY_MS, settle(x1).ms));
    }
    const store = useStudioStore.getState();
    const changed = startMs !== d.base.startMs || endMs !== d.base.endMs;
    if (changed) store.commit(onVideo((doc0) => updateOverlay(doc0, d.id, { startMs, endMs })));
    else ovOn.set(0);
    // The strip may have rolled: the playhead is whatever sits under the centre line now.
    useStudioStore.getState().setPlayhead(msForOffset(offsetPx, scale, total));
  });

  // The strip went away under a finger: the open trim or bar drag is closed, not left to swallow undo and autosave.
  useEffect(
    () => () => {
      if (trim.current) useStudioStore.getState().gestureEnd();
      if (trimFrame.current !== null) cancelAnimationFrame(trimFrame.current);
    },
    [],
  );

  // ---- Reorder ----------------------------------------------------------

  const frame = useFrameCallback((info) => {
    if (!reordering.get()) return;
    const dt = info.timeSincePreviousFrame ?? 16;
    const x = dragX.get();
    const w = centre.get() * 2;
    if (x < EDGE_PX) rowX.set(Math.min(rowMax.get(), rowX.get() + EDGE_SPEED * dt));
    else if (x > w - EDGE_PX) rowX.set(Math.max(rowMin.get(), rowX.get() - EDGE_SPEED * dt));
  }, false);

  const held = useRef<ReorderState | null>(null);
  const jsReorderStart = useEvent((cx: number, fingerX: number) => {
    const { model: m, width: w } = latest.current;
    const clip = m.clips.find((c) => cx >= c.x && cx < c.x + c.width);
    const store = useStudioStore.getState();
    if (!clip) return;
    store.setPlaying(false);
    if (m.clips.length < 2) {
      // Nothing to reorder against: a hold just picks the clip.
      store.select({ kind: 'block', blockId: clip.blockId, cellIndex: 0 });
      soft();
      return;
    }
    busy.current = 'reorder';
    const start = tileRowStart(m.clips.length, clip.index, fingerX, w);
    const rowW = m.clips.length * TILE_PITCH - TILE_GAP;
    rowX.set(start);
    rowMax.set(Math.max(start, 16));
    rowMin.set(Math.min(start, w - 16 - rowW));
    dragX.set(start + clip.index * TILE_PITCH + TILE_W / 2);
    dragX.set(withSpring(fingerX, { damping: 22, stiffness: 300 }));
    reordering.set(true);
    frame.setActive(true);
    store.select(null);
    held.current = { blockId: clip.blockId, held: clip.index };
    setReorder(held.current);
    thud();
  });
  const jsReorderEnd = useEvent((to: number) => {
    reordering.set(false);
    frame.setActive(false);
    const r = held.current;
    held.current = null;
    if (busy.current !== 'reorder' || !r) return;
    busy.current = 'idle';
    setReorder(null);
    if (to === r.held) return;
    const store = useStudioStore.getState();
    const land = latest.current.onReorder;
    if (land) land(r.blockId, to);
    else store.commit(onVideo((d) => moveBlock(d, r.blockId, to)));
    const now = useStudioStore.getState().document;
    const range = now?.format === 'video' ? blockRanges(now).find((x) => x.block.id === r.blockId) : undefined;
    if (range) useStudioStore.getState().setPlayhead(range.startMs);
    thud();
  });
  const jsSlotTick = useEvent(() => tick());
  useAnimatedReaction(
    () => (reordering.get() ? target.get() : -1),
    (now, before) => {
      if (now >= 0 && before !== null && before >= 0 && now !== before) runOnJS(jsSlotTick)();
    },
  );

  // ---- Pinch ------------------------------------------------------------

  const pinch0 = useRef<{ msPerPx: number; offset: number } | null>(null);
  const jsPinchStart = useEvent((offsetPx: number) => {
    if (busy.current !== 'idle' && busy.current !== 'scrub') return;
    busy.current = 'pinch';
    useStudioStore.getState().setPlaying(false);
    pinch0.current = { msPerPx: scaleNow().msPerPx, offset: offsetPx };
  });
  const jsPinchUpdate = useEvent((scale: number) => {
    const p = pinch0.current;
    if (!p || !(scale > 0)) return;
    useTimelineScale.getState().setScale(zoomAround(scaleNow(), p.offset, p.msPerPx / scale));
  });
  const jsPinchEnd = useEvent(() => {
    const p = pinch0.current;
    if (!p) return;
    pinch0.current = null;
    busy.current = 'idle';
    useStudioStore.getState().setPlayhead(msForOffset(p.offset, scaleNow(), latest.current.model.totalMs));
    settleOnPlayhead(false);
  });

  // ---- Tap --------------------------------------------------------------

  /** What was tapped stays under the playhead: already inside it, nothing moves; outside, the strip glides to its nearer end. */
  const park = (startMs: number, endMs: number) => {
    const store = useStudioStore.getState();
    const at = store.playheadMs;
    if (at >= startMs && at < endMs) return;
    const last = Math.max(startMs, endMs - 1);
    busy.current = 'park';
    store.setPlayhead(Math.abs(at - startMs) <= Math.abs(at - last) ? startMs : last);
    busy.current = 'idle';
    settleOnPlayhead(true);
  };

  const jsTap = useEvent((cx: number, y: number) => {
    const { model: m, lanes: l, onAddClip: add, onSound: openSound, onCaption: openCaption } = latest.current;
    const store = useStudioStore.getState();
    const hit = hitTest(m, cx, y, l);
    if (hit.kind === 'clip') {
      const s = store.selection;
      const same = s?.kind === 'block' && s.blockId === hit.blockId && s.cellIndex === hit.cellIndex;
      store.select(same ? null : { kind: 'block', blockId: hit.blockId, cellIndex: hit.cellIndex });
      const clip = m.clips.find((c) => c.blockId === hit.blockId);
      if (!same && clip) {
        store.setPlaying(false);
        park(clip.startMs, clip.endMs);
      }
      soft();
    } else if (hit.kind === 'overlay') {
      const o = store.document?.format === 'video' ? store.document.overlays.find((x) => x.id === hit.overlayId) : undefined;
      if (!o) return;
      store.setPlaying(false);
      store.select({ kind: 'overlay', overlayId: o.id });
      park(o.startMs, o.endMs);
      soft();
    } else if (hit.kind === 'add') {
      soft();
      add?.();
    } else if (hit.kind === 'audio') {
      soft();
      openSound?.();
    } else if (hit.kind === 'caption') {
      soft();
      store.select(null);
      openCaption?.(hit.ms);
    } else if (store.selection) {
      store.select(null);
    }
  });

  // ---- The gesture ------------------------------------------------------

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .maxPointers(1)
      .activeOffsetX([-10, 10])
      .shouldCancelWhenOutside(false)
      .onBegin((e) => {
        const coasting = decaying.get();
        cancelAnimation(offset);
        swallowTap.set(coasting);
        if (coasting) {
          decaying.set(false);
          runOnJS(jsScrubEnd)(offset.get());
        }
        const cx = e.x - centre.get() + offset.get() - origin.get();
        const s = sel.get();
        let next = SCRUB;
        if (s.kind === 'clip' && e.y >= s.y0 - LANE_SLOP && e.y <= s.y1 + LANE_SLOP) {
          const grab = grabAt(cx, s.x0, s.x1, HANDLE_REACH_OUT, HANDLE_REACH_IN);
          if (grab === 'start') next = TRIM_IN;
          else if (grab === 'end') next = TRIM_OUT;
        } else if (s.kind === 'overlay' && e.y >= s.y0 - BAR_SLOP && e.y <= s.y1 + BAR_SLOP) {
          // A short bar is all body inside, so it can still be moved; its ends are grabbed from outside.
          const grab = grabAt(cx, s.x0, s.x1, BAR_REACH_OUT, s.x1 - s.x0 < 36 ? 0 : BAR_REACH_IN);
          if (grab === 'start') next = OV_START;
          else if (grab === 'end') next = OV_END;
          else if (grab === 'body') next = OV_MOVE;
        }
        pending.set(next);
        mode.set(PENDING);
        dragX.set(e.x);
        cancelAnimation(holdTimer);
        holdTimer.set(0);
        const onClip = e.y >= CLIP_TOP && e.y <= CLIP_TOP + CLIP_H && cx >= 0 && cx <= totalPx.get();
        if (next === SCRUB && onClip && !coasting) {
          const fingerX = e.x;
          holdTimer.set(
            withDelay(
              HOLD_MS,
              withTiming(1, { duration: 1 }, (finished) => {
                if (finished && mode.get() === PENDING) {
                  mode.set(REORDER);
                  runOnJS(jsReorderStart)(cx, fingerX);
                }
              }),
            ),
          );
        }
      })
      .onStart((e) => {
        cancelAnimation(holdTimer);
        if (mode.get() !== PENDING) return;
        const next = pending.get();
        mode.set(next);
        startOffset.set(offset.get());
        startTx.set(e.translationX);
        lastTx.set(e.translationX);
        if (next === SCRUB) runOnJS(jsScrubStart)();
        else if (next === TRIM_IN || next === TRIM_OUT) runOnJS(jsTrimStart)(next === TRIM_IN);
        else {
          const s = sel.get();
          ovBase0.set(s.x0);
          ovBase1.set(s.x1);
          ovX0.set(s.x0);
          ovX1.set(s.x1);
          ovOffset0.set(offset.get());
          ovSnap.set(-1);
          snapPx.set([]);
          ovOn.set(1);
          runOnJS(jsOverlayStart)(next);
        }
      })
      .onUpdate((e) => {
        const m = mode.get();
        const tx = e.translationX - startTx.get();
        if (m === SCRUB) offset.set(Math.max(lo.get(), Math.min(hi.get(), startOffset.get() - tx)));
        else if (m === TRIM_IN || m === TRIM_OUT) runOnJS(jsTrimUpdate)(tx);
        else if (m === OV_MOVE || m === OV_START || m === OV_END) {
          dragX.set(e.x);
          lastTx.set(e.translationX);
          ovApply(e.translationX);
        } else if (m === REORDER) dragX.set(e.x);
      })
      .onEnd((e, success) => {
        if (mode.get() !== SCRUB) return;
        mode.set(IDLE);
        if (success && Math.abs(e.velocityX) > 60 && hi.get() > lo.get()) {
          decaying.set(true);
          offset.set(
            withDecay({ velocity: -e.velocityX, clamp: [lo.get(), hi.get()], deceleration: 0.998 }, (finished) => {
              if (!finished) return;
              decaying.set(false);
              runOnJS(jsScrubEnd)(offset.get());
            }),
          );
        } else {
          runOnJS(jsScrubEnd)(offset.get());
        }
      })
      .onFinalize(() => {
        cancelAnimation(holdTimer);
        const m = mode.get();
        mode.set(IDLE);
        if (m === TRIM_IN || m === TRIM_OUT) runOnJS(jsTrimEnd)();
        else if (m === OV_MOVE || m === OV_START || m === OV_END) runOnJS(jsOverlayEnd)(ovX0.get(), ovX1.get(), offset.get());
        else if (m === REORDER) runOnJS(jsReorderEnd)(target.get());
        else if (m === SCRUB) runOnJS(jsScrubEnd)(offset.get());
      });

    const tap = Gesture.Tap()
      .maxDuration(260)
      .maxDistance(10)
      .onEnd((e, success) => {
        if (!success || swallowTap.get()) return;
        runOnJS(jsTap)(e.x - centre.get() + offset.get() - origin.get(), e.y);
      });

    const pinch = Gesture.Pinch()
      .onStart(() => {
        cancelAnimation(offset);
        decaying.set(false);
        runOnJS(jsPinchStart)(offset.get());
      })
      .onUpdate((e) => {
        runOnJS(jsPinchUpdate)(e.scale);
      })
      .onFinalize(() => {
        runOnJS(jsPinchEnd)();
      });

    return Gesture.Race(pinch, pan, tap);
  }, [
    offset, lo, hi, origin, centre, totalPx, mode, pending, decaying, swallowTap, startOffset, holdTimer, sel, dragX, target,
    startTx, lastTx, ovOn, ovX0, ovX1, ovBase0, ovBase1, ovOffset0, ovSnap, snapPx, ovApply,
    jsScrubStart, jsScrubEnd, jsTrimStart, jsTrimUpdate, jsTrimEnd, jsOverlayStart, jsOverlayEnd,
    jsReorderStart, jsReorderEnd, jsPinchStart, jsPinchUpdate, jsPinchEnd, jsTap,
  ]);

  // While the strip coasts or is dragged, the store follows it.
  useAnimatedReaction(
    () => offset.get(),
    (px, before) => {
      if (before === null || px === before) return;
      if (mode.get() === SCRUB || decaying.get()) runOnJS(jsScrubPx)(px);
    },
  );

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: centre.get() - offset.get() }] }));
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: rowX.get() }] }));

  // Every lane gets a real size: a parent with no width may not draw children placed outside it.
  const contentW = Math.max(model.totalPx, 120) + ADD_W + 64;
  // Give unused rows back to the preview. The lanes keep their local touch coordinates.
  const unused = model.rows > 1 ? 0 : OVERLAY_AREA_H - (model.bars[0]?.height ?? 0);
  const selectedClip = selection?.kind === 'block' ? (model.clips.find((c) => c.blockId === selection.blockId) ?? null) : null;
  const selectedOverlayId = selection?.kind === 'overlay' ? selection.overlayId : null;
  const missingSet = useMemo(() => new Set(missing ?? []), [missing]);
  const labels = useMemo(() => new Map(doc.overlays.map((o) => [o.id, o.kind === 'text' ? o.text.trim().replace(/\s+/g, ' ') || 'Text' : 'Image'])), [doc.overlays]);

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={[styles.root, { height: under.height, marginTop: -unused }]}
        onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}
        accessibilityLabel="Timeline"
      >
        {width > 0 ? (
          <Animated.View style={[styles.slide, { width: contentW, height: under.height }, slide, reorder ? styles.dim : null]}>
            <View style={{ width: contentW, height: under.height, transform: [{ translateX: originPx }] }}>
              <Ruler totalMs={model.totalMs} msPerPx={msPerPx} top={unused} />
              {model.bars.map((bar) => (
                <Bar key={bar.overlayId} bar={bar} label={labels.get(bar.overlayId) ?? ''} selected={bar.overlayId === selectedOverlayId} live={bar.overlayId === selectedOverlayId ? liveBar : null} viewportLeft={viewportLeft} />
              ))}
              <View style={[styles.clips, { width: contentW }, reorder ? styles.hidden : null]} pointerEvents="none">
                {model.clips.map((c) => {
                  const block = doc.blocks[c.index];
                  if (!block) return null;
                  const gone = block.cells.some((cell) => missingSet.has(cell.assetId));
                  return <Clip key={c.blockId} block={block} assets={doc.assets} box={c} msPerPx={msPerPx} missing={gone} />;
                })}
                {onAddClip ? (
                  <View style={[styles.add, { left: model.addX }]} accessibilityRole="button" accessibilityLabel={addLabel}>
                    <Icon name="add" size={22} color={editor.white} />
                  </View>
                ) : null}
              </View>
              {selectedClip && !reorder ? <ClipFrame box={selectedClip} cellIndex={selection?.kind === 'block' ? selection.cellIndex : 0} /> : null}
              {hasCaptions ? <CaptionLane status={props.captionStatus ?? 'off'} lines={lines} on={doc.subtitles.enabled} top={under.captionTop} totalPx={model.totalPx} msPerPx={msPerPx} offset={offset} origin={origin} centre={centre} /> : null}
              {sound ? <AudioLane top={under.audioTop} title={sound.title} totalPx={model.totalPx} offset={offset} origin={origin} centre={centre} /> : null}
            </View>
          </Animated.View>
        ) : null}
        {reorder ? (
          <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(100)} style={[styles.tray, { width: model.clips.length * TILE_PITCH }, rowStyle]} pointerEvents="none">
            {model.clips.map((c) => (
              <Tile key={c.blockId} doc={doc} blockId={c.blockId} index={c.index} held={reorder.held} target={target} dragX={dragX} rowX={rowX} />
            ))}
          </Animated.View>
        ) : null}
        {width > 0 && !reorder ? <View pointerEvents="none" style={[styles.playhead, { left: width / 2 - 1, top: unused + RULER_H - 4 }]} /> : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%', overflow: 'hidden' },
  slide: { position: 'absolute', top: 0, left: 0 },
  dim: { opacity: 0.35 },
  hidden: { opacity: 0 },
  ruler: { position: 'absolute', left: 0, height: RULER_H },
  rulerLabel: { position: 'absolute', top: 2, width: 44, textAlign: 'center', fontSize: 10, lineHeight: 12, fontWeight: '500', color: editor.w45, fontVariant: ['tabular-nums'] },
  rulerDot: { position: 'absolute', top: 7, width: 2, height: 2, borderRadius: 1, backgroundColor: editor.w28 },
  clips: { position: 'absolute', top: CLIP_TOP, left: 0, height: CLIP_H },
  clip: { position: 'absolute', top: 0, height: CLIP_H, borderRadius: CLIP_RADIUS, overflow: 'hidden', backgroundColor: editor.clip },
  cell: { position: 'absolute', left: 0, right: 0, overflow: 'hidden', backgroundColor: editor.clip },
  clipMissing: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: editor.k60 },
  add: { position: 'absolute', top: 0, width: ADD_W, height: CLIP_H, borderRadius: CLIP_RADIUS, backgroundColor: editor.w16, alignItems: 'center', justifyContent: 'center' },
  frame: { position: 'absolute', flexDirection: 'row' },
  frameMid: { flex: 1, borderTopWidth: 2.5, borderBottomWidth: 2.5, borderColor: editor.white },
  handle: { width: HANDLE_W, backgroundColor: editor.white, alignItems: 'center', justifyContent: 'center' },
  handleL: { borderTopLeftRadius: CLIP_RADIUS, borderBottomLeftRadius: CLIP_RADIUS },
  handleR: { borderTopRightRadius: CLIP_RADIUS, borderBottomRightRadius: CLIP_RADIUS },
  grip: { width: 3, height: 14, borderRadius: 1.5, backgroundColor: editor.k60 },
  badge: { position: 'absolute', top: 4, left: 5, paddingHorizontal: 5, height: 16, borderRadius: 5, backgroundColor: editor.k60, justifyContent: 'center' },
  badgeText: { fontSize: 10, lineHeight: 12, fontWeight: '600', color: editor.white, fontVariant: ['tabular-nums'] },
  bar: { position: 'absolute', overflow: 'hidden', justifyContent: 'center' },
  barOn: { borderWidth: 1.5, borderColor: editor.white },
  barBody: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7 },
  barText: { flexShrink: 1, fontSize: 12, lineHeight: 14, fontWeight: '600', color: editor.white },
  barHandle: { position: 'absolute', top: 0, bottom: 0, width: BAR_HANDLE_W, maxWidth: '24%', backgroundColor: editor.white },
  barHandleL: { left: 0 },
  barHandleR: { right: 0 },
  captions: { position: 'absolute', left: 0, height: CAPTION_H, borderRadius: 7, overflow: 'hidden', justifyContent: 'center' },
  caption: { position: 'absolute', top: 0, height: CAPTION_H, borderRadius: 6, paddingHorizontal: 6, justifyContent: 'center', overflow: 'hidden', backgroundColor: editor.w18 },
  captionOn: { backgroundColor: editor.white },
  captionText: { fontSize: 11, lineHeight: 14, fontWeight: '600', color: editor.white },
  captionTextOn: { color: editor.black },
  audio: { position: 'absolute', left: 0, height: AUDIO_H, borderRadius: 7, overflow: 'hidden', justifyContent: 'center' },
  audioLabel: { flexDirection: 'row', alignItems: 'center', gap: 4, width: 110, paddingLeft: 2 },
  audioText: { flexShrink: 1, fontSize: 11, lineHeight: 14, fontWeight: '600' },
  playhead: { position: 'absolute', bottom: 0, width: 2, borderRadius: 1, backgroundColor: color.white },
  tray: { position: 'absolute', top: CLIP_TOP + (CLIP_H - TILE_W) / 2, left: 0, height: TILE_W },
  tile: { position: 'absolute', top: 0, left: 0, width: TILE_W, height: TILE_W, borderRadius: 10, overflow: 'hidden', backgroundColor: editor.clip },
  tileHeld: { borderWidth: 2, borderColor: editor.white },
  tileBadge: { position: 'absolute', left: 4, bottom: 4, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: editor.k60, alignItems: 'center', justifyContent: 'center' },
  tileText: { fontSize: 10, lineHeight: 12, fontWeight: '700', color: editor.white, fontVariant: ['tabular-nums'] },
});
