/* eslint-disable react-hooks/refs -- gesture closures read shared values when they fire, never during render */
// The reel editor over the studio engine, laid out like Instagram's Edits: a
// black canvas, close or back on the left of the top bar and the primary
// pill on the right, the preview centred above one slim transport row (time,
// play, undo and redo), then the timeline under a fixed centre playhead and
// one row of tools. Selecting a clip or an overlay swaps that row for its
// own tools behind a back chevron. A plug the manager locked (after the
// hook, at the end) snaps back when a reorder moves it out of place.
//
// With `onClose` the same editor edits a campaign manager's template over
// the brief screen: close and the title in the top bar, a Save pill, and with
// `scripts` a first Script tool that opens the teleprompter sheet for the
// clip under the playhead.
import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, FadeIn, FadeInDown, FadeOut, SlideInDown, runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';

import {
  addAsset,
  addOverlay,
  blockAt,
  blockRanges,
  assetById,
  canSplitOverlay,
  defaultOverlayWindow,
  documentDurationMs,
  duplicateBlock,
  MAX_BLOCKS,
  MAX_OVERLAYS,
  MIN_CLIP_MS,
  MIN_OVERLAY_MS,
  newId,
  splitBlockAt,
  splitOverlayAt,
  swapCells,
  updateCell,
  updateOverlay,
  type ImageOverlay,
  type MediaAsset,
  type Overlay,
  type TextOverlay,
  type VideoDocument,
} from '../../../../lib/edit-document';
import type { CtaPlacement } from '../../../../lib/briefs-api';
import type { CaptionTools } from '../../../../lib/caption-status';
import { useKeyboardHeight } from '../../../../lib/keyboard';
import { DEFAULT_SHOT_PLACEMENT } from '../../../../lib/media-library-api';
import { CLASSIC_TEXT_COLOR } from '../../../../lib/overlay-boxes';
import { onVideo, useStudioStore } from '../../../../lib/studio-store';
import { color, editor } from '../../../../theme/v2';
import { Icon, type IconName } from '../../../v2/Icon';
import { Press } from '../../../v2/Press';
import { toast } from '../../../v2/Toast';
import { rigid, soft, thud } from '../../studio/haptics';
import { OverlayLayer } from '../../studio/overlays';
import { BIN_Y, MAX_IMAGE_WIDTH, MIN_IMAGE_WIDTH } from '../../studio/overlays/geometry';
import { OverlayCropper } from '../../studio/overlays/OverlayCropper';
import { beginGesture, deleteOverlay, selectOverlay, updateGesture } from '../../studio/overlays/overlay-actions';
import { useOverlayUi } from '../../studio/overlays/overlay-ui-store';
import { PicturePickerSheet, type PicturePick } from '../../studio/overlays/PicturePickerSheet';
import { TIMELINE_H } from '../../studio/timeline/layout';
import { usePlaybackRate } from '../../studio/timeline/playback-rate';
import { TimelineStrip } from '../../studio/timeline/TimelineStrip';
import { togglePlayback, VideoStage } from '../../studio/timeline/VideoStage';
import { AudioSheet } from '../../../admin/v2/audio/AudioSheet';
import { CaptionEditor } from './CaptionEditor';
import type { ReelPlanItem } from './plan';
import { deleteItemBlocks, reorderBlocks } from './sync';

const TEXT_DEFAULTS = { size: 0.05, x: 0.5, y: 0.3 } as const;
const HINT_MS = 2600;

/** Where a locked plug stays; nothing to say when the creator places it. */
function plugHint(place: CtaPlacement): string | null {
  if (place === 'after_hook') return 'Plug stays after the hook';
  if (place === 'end') return 'Plug stays last';
  return null;
}

export type ReelEditorProps = {
  doc: VideoDocument;
  items: ReelPlanItem[];
  companyId: string;
  cuts: number;
  /** Where the plug goes: locked after the hook or at the end, or any (the creator moves it). */
  place: CtaPlacement;
  onBack: () => void;
  /** Next in the creator flow; Save when `onClose` is given. */
  onNext: () => void;
  /** Keeps the post as a draft and leaves for Home; without it the top bar has no Save draft. */
  onSaveDraft?: () => void;
  onAddClip: () => void;
  /** Re record a clip; without it the clip tools have no Retake. */
  onRedoClip?: (item: ReelPlanItem) => void;
  /** The AI tool; without it the toolbar has no AI. */
  onAi?: () => void;
  /** Top bar label in place of the auto cut count. */
  status?: string;
  /** Label under the sparkles tool; AI by default. */
  aiLabel?: string;
  /** A small card laid over the bottom left corner of the video, such as Auto edit's activity. */
  stageSlot?: ReactNode;
  /** Preview captions from the words Edit my video heard. */
  captions?: boolean;
  /** Creator posts can correct the words directly. Templates keep their visibility toggle. */
  captionTools?: CaptionTools;
  /** Template editing: close and `title` in the top bar, a Save pill in place of Next. */
  onClose?: () => void;
  title?: string;
  /** Teleprompter text per block id. Present: the toolbar leads with Script and its sheet. */
  scripts?: Record<string, string>;
  onScript?: (blockId: string, text: string) => void;
  /** The brief's sound rule: 'none' hides the Sound tool and lane. */
  soundMode?: 'none' | 'pick' | 'creator' | null;
  /** Talking head posts start a new sound at 25. */
  talkingHead?: boolean;
  /** Assets this phone can neither play nor upload; their clips are marked on the timeline. */
  missing?: readonly string[];
};

/** 0:07, 1:23. */
function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function Tool({ icon, label, on = false, dim = false, busy = false, onPress }: { icon: IconName; label: string; on?: boolean; dim?: boolean; busy?: boolean; onPress: () => void }): JSX.Element {
  const fg = on ? color.blue : editor.white;
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: dim, selected: on }} disabled={dim} onPress={onPress} scaleTo={0.92} style={[styles.tool, dim ? styles.off : null]}>
      {busy ? <ActivityIndicator size="small" color={fg} style={{ height: 24 }} /> : <Icon name={icon} size={24} color={fg} />}
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.toolText, { color: fg }]}>
        {label}
      </Text>
    </Press>
  );
}

export function MeasuredOverlayLayer({ doc, captions = false, onEditCaption }: { doc: VideoDocument; captions?: boolean; onEditCaption?: () => void }): JSX.Element {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {size ? <OverlayLayer doc={doc} stageWidth={size.w} stageHeight={size.h} captions={captions} onEditCaption={onEditCaption} /> : null}
    </View>
  );
}

/** Time, play and pause, undo and redo. The only part of the chrome that follows the playhead. */
/** Where the playhead is, over the length. On its own so the buttons beside it are not drawn again on every frame of playback. */
function Clock({ total }: { total: number }): JSX.Element {
  const playheadMs = useStudioStore((s) => s.playheadMs);
  return (
    <Text style={styles.time}>
      {fmt(playheadMs)}
      <Text style={styles.timeTotal}> / {fmt(total)}</Text>
    </Text>
  );
}

/** Play and pause answer the touch itself, not the lift of the finger. */
function pressPlay(): void {
  soft();
  togglePlayback();
}

function Transport({ total }: { total: number }): JSX.Element {
  const playing = useStudioStore((s) => s.playing);
  const canUndo = useStudioStore((s) => s.past.length > 0 && s.gestureBase === null);
  const canRedo = useStudioStore((s) => s.future.length > 0 && s.gestureBase === null);
  return (
    <View style={styles.transport}>
      <View style={styles.transportSide}>
        <Clock total={total} />
      </View>
      <Press accessibilityRole="button" accessibilityLabel={playing ? 'Pause' : 'Play'} accessibilityState={{ disabled: total === 0 }} disabled={total === 0} haptic={false} hitSlop={10} onPressIn={pressPlay} scaleTo={0.9} style={[styles.playBtn, total === 0 ? styles.off : null]}>
        <Icon name={playing ? 'pause' : 'play_arrow'} size={30} color={editor.white} />
      </Press>
      <View style={[styles.transportSide, styles.transportEnd]}>
        <Press accessibilityRole="button" accessibilityLabel="Undo" accessibilityState={{ disabled: !canUndo }} disabled={!canUndo} onPress={() => useStudioStore.getState().undo()} style={styles.miniBtn}>
          <Icon name="undo" size={22} color={canUndo ? editor.white : editor.w28} />
        </Press>
        <Press accessibilityRole="button" accessibilityLabel="Redo" accessibilityState={{ disabled: !canRedo }} disabled={!canRedo} onPress={() => useStudioStore.getState().redo()} style={styles.miniBtn}>
          <Icon name="redo" size={22} color={canRedo ? editor.white : editor.w28} />
        </Press>
      </View>
    </View>
  );
}

/**
 * Watching: the tools are put away and the video has the screen. Play, a bar to drag through the whole video,
 * and the handle that brings the tools back. Holding the video plays it at double speed.
 */
function WatchBar({ total, bottom, onEdit }: { total: number; bottom: number; onEdit: () => void }): JSX.Element {
  const playing = useStudioStore((s) => s.playing);
  const playheadMs = useStudioStore((s) => s.playheadMs);
  const fast = usePlaybackRate((s) => s.rate) > 1;
  const [width, setWidth] = useState(0);
  /** 0 to 1 along the bar. A finger owns it while it drags; otherwise it follows the playhead. */
  const at = useSharedValue(0);
  const held = useSharedValue(false);
  const resume = useRef(false);
  useEffect(() => {
    if (!held.get()) at.set(total > 0 ? Math.min(1, playheadMs / total) : 0);
  }, [playheadMs, total, at, held]);
  // The finger reports more often than the player can seek: only the newest spot is asked for, once a frame.
  const want = useRef(0);
  const frame = useRef<number | null>(null);
  const seek = useCallback(
    (f: number) => {
      want.current = f;
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        useStudioStore.getState().setPlayhead(Math.round(want.current * total));
      });
    },
    [total],
  );
  const grab = useCallback(() => {
    const store = useStudioStore.getState();
    resume.current = store.playing;
    store.setPlaying(false);
  }, []);
  const drop = useCallback(
    (f: number) => {
      const store = useStudioStore.getState();
      store.setPlayhead(Math.round(f * total));
      if (resume.current && f < 1) store.setPlaying(true);
      resume.current = false;
    },
    [total],
  );
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  const drag = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .hitSlop({ top: 16, bottom: 16, left: 8, right: 8 })
        .onBegin((e) => {
          if (width <= 0) return;
          held.set(true);
          const f = Math.max(0, Math.min(1, e.x / width));
          at.set(f);
          runOnJS(grab)();
          runOnJS(seek)(f);
        })
        .onUpdate((e) => {
          if (width <= 0) return;
          const f = Math.max(0, Math.min(1, e.x / width));
          at.set(f);
          runOnJS(seek)(f);
        })
        .onFinalize(() => {
          if (!held.get()) return;
          held.set(false);
          runOnJS(drop)(at.get());
        }),
    [width, at, held, grab, seek, drop],
  );
  const fill = useAnimatedStyle(() => ({ width: at.get() * width }));
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: at.get() * width - 7 }, { scale: held.get() ? 1.3 : 1 }] }));
  return (
    <View style={[styles.watch, { paddingBottom: Math.max(bottom, 10) }]}>
      <View style={styles.watchRow}>
        <Press accessibilityRole="button" accessibilityLabel={playing ? 'Pause' : 'Play'} disabled={total === 0} haptic={false} hitSlop={10} onPressIn={pressPlay} scaleTo={0.9} style={styles.playBtn}>
          <Icon name={playing ? 'pause' : 'play_arrow'} size={32} color={editor.white} />
        </Press>
        <Text style={styles.time}>
          {fmt(playheadMs)}
          <Text style={styles.timeTotal}> / {fmt(total)}</Text>
        </Text>
        <View style={styles.watchGap}>{fast ? <Text style={styles.watchFast}>2x</Text> : null}</View>
        <Press accessibilityRole="button" accessibilityLabel="Edit" onPress={onEdit} style={styles.playBtn}>
          <Icon name="keyboard_arrow_up" size={32} color={editor.white} />
        </Press>
      </View>
      <GestureDetector gesture={drag}>
        <View accessibilityRole="adjustable" accessibilityLabel="Video position" style={styles.watchTrackHit} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <View style={styles.watchTrack}>
            <Animated.View style={[styles.watchFill, fill]} />
          </View>
          <Animated.View style={[styles.watchKnob, knob]} />
        </View>
      </GestureDetector>
    </View>
  );
}

/** Script tool: blue when the clip under the playhead has a line. Follows the playhead on its own. */
function ScriptTool({ doc, scripts, onPress }: { doc: VideoDocument; scripts: Record<string, string>; onPress: () => void }): JSX.Element {
  const blockId = useStudioStore((s) => blockAt(doc, s.playheadMs)?.block.id ?? null);
  const on = !!(blockId && scripts[blockId]?.trim());
  return <Tool icon="notes" label="Script" on={on} dim={!blockId} onPress={onPress} />;
}

/** Dark bottom sheet with the script for one clip: the clip under the playhead when it opened. */
function ScriptSheet({ doc, scripts, onScript, onClose }: { doc: VideoDocument; scripts: Record<string, string>; onScript: (blockId: string, text: string) => void; onClose: () => void }): JSX.Element {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const [blockId] = useState(() => blockAt(doc, useStudioStore.getState().playheadMs)?.block.id ?? null);
  const n = doc.blocks.findIndex((b) => b.id === blockId) + 1;
  const value = blockId ? (scripts[blockId] ?? '') : '';
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={[styles.sheetWrap, { paddingBottom: keyboard }]}>
        <Animated.View entering={FadeIn.duration(200)} style={StyleSheet.absoluteFill}>
          <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} style={[StyleSheet.absoluteFill, styles.sheetScrim]} />
        </Animated.View>
        <Animated.View entering={SlideInDown.duration(240).easing(Easing.bezier(0.2, 0.8, 0.2, 1))} style={[styles.sheet, { paddingBottom: keyboard > 0 ? 12 : Math.max(insets.bottom, 20) }]}>
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>{n > 0 ? `Clip ${n} script` : 'Script'}</Text>
            <Press accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} style={styles.sheetDone}>
              <Text style={styles.sheetDoneText}>Done</Text>
            </Press>
          </View>
          <TextInput
            autoFocus
            multiline
            value={value}
            onChangeText={(t) => blockId && onScript(blockId, t)}
            placeholder="Script"
            placeholderTextColor={editor.w45}
            keyboardAppearance="dark"
            selectionColor={editor.white}
            textAlignVertical="top"
            style={styles.scriptInput}
          />
        </Animated.View>
      </View>
    </Modal>
  );
}

/** Cut only the selection, then keep the piece under the playhead selected. */
function SplitTool({ doc, overlay }: { doc: VideoDocument; overlay: Overlay | null }): JSX.Element {
  const canSplit = useStudioStore((s) => {
    if (overlay) return canSplitOverlay(doc, overlay, s.playheadMs);
    if (s.selection?.kind !== 'block' || doc.blocks.length >= MAX_BLOCKS) return false;
    const { blockId } = s.selection;
    const range = blockRanges(doc).find((r) => r.block.id === blockId);
    return !!range && s.playheadMs - range.startMs >= MIN_CLIP_MS && range.endMs - s.playheadMs >= MIN_CLIP_MS;
  });
  const split = () => {
    const store = useStudioStore.getState();
    const { selection, document: before, playheadMs } = store;
    if (before?.format !== 'video') return;
    store.setPlaying(false);
    if (selection?.kind === 'overlay') {
      const index = before.overlays.findIndex((o) => o.id === selection.overlayId);
      const next = splitOverlayAt(before, selection.overlayId, playheadMs);
      if (next === before) return;
      store.commit(() => next);
      selectOverlay(next.overlays[index + 1].id);
    } else if (selection?.kind === 'block') {
      const index = before.blocks.findIndex((b) => b.id === selection.blockId);
      if (blockAt(before, playheadMs)?.block.id !== selection.blockId) return;
      const next = splitBlockAt(before, playheadMs);
      if (next === before) return;
      store.commit(() => next);
      store.select({ ...selection, blockId: next.blocks[index + 1].id });
    } else return;
    thud();
  };
  return <Tool icon="content_cut" label="Split" dim={!canSplit} onPress={split} />;
}

export function ReelEditor(props: ReelEditorProps): JSX.Element {
  const { doc, items, companyId, cuts, place, onBack, onNext, onSaveDraft, onAddClip, onRedoClip, onAi, status, aiLabel = 'AI', stageSlot, captions = false, onClose, title = '', scripts, onScript, soundMode = null, talkingHead = false, missing } = props;
  const [soundOpen, setSoundOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const selection = useStudioStore((s) => s.selection);
  const editingText = useOverlayUi((s) => s.editingOverlayId !== null);
  const stageRef = useRef<React.ElementRef<typeof VideoStage>>(null);
  const [picking, setPicking] = useState(false);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [captionOpen, setCaptionOpen] = useState(false);
  /** The tools are put away and the video is only watched. */
  const [watch, setWatch] = useState(false);
  const template = !!onClose;
  const [snapHint, setSnapHint] = useState(false);
  useEffect(() => {
    if (!snapHint) return;
    const t = setTimeout(() => setSnapHint(false), HINT_MS);
    return () => clearTimeout(t);
  }, [snapHint]);

  // Nothing keeps playing under another screen, a sheet of the app switcher, or after the editor is gone.
  const pause = useCallback(() => useStudioStore.getState().setPlaying(false), []);
  useEffect(() => {
    // The editor always opens still: the video moves only once Play is pressed.
    pause();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') pause();
    });
    return () => {
      sub.remove();
      pause();
    };
  }, [pause]);
  useFocusEffect(useCallback(() => pause, [pause]));

  const total = documentDurationMs(doc);
  /** No clips yet: Next has nothing to send, so it waits for the first clip. */
  const empty = !template && doc.blocks.length === 0;
  const commit = useStudioStore.getState().commit;

  const block = selection?.kind === 'block' ? (doc.blocks.find((b) => b.id === selection.blockId) ?? null) : null;
  const overlay = selection?.kind === 'overlay' ? (doc.overlays.find((o) => o.id === selection.overlayId) ?? null) : null;
  const selectedItem = block ? (items.find((p) => p.blockIds.includes(block.id)) ?? null) : null;
  const plugSelected = selectedItem?.role === 'cta';
  const hint = snapHint || plugSelected ? plugHint(place) : null;

  /** Hold to reorder: a locked plug snaps back to its place, with a short why. */
  const reorder = (blockId: string, to: number) => {
    let snapped = false;
    commit(
      onVideo((d) => {
        const next = reorderBlocks(d, items, place, blockId, to);
        snapped = next.snapped;
        return next.doc;
      }),
    );
    if (snapped) setSnapHint(true);
  };
  const canAdd = doc.overlays.length < MAX_OVERLAYS && total > 0;

  const addText = () => {
    if (!canAdd) return;
    const store = useStudioStore.getState();
    store.setPlaying(false);
    const made: TextOverlay = {
      kind: 'text',
      id: newId('o'),
      text: '',
      color: CLASSIC_TEXT_COLOR,
      bg: false,
      ...TEXT_DEFAULTS,
      ...defaultOverlayWindow(doc, store.playheadMs),
    };
    // Added inside a gesture the edit sheet finishes, so cancelling leaves no trace.
    beginGesture();
    updateGesture((d) => addOverlay(d, made));
    if (store.playheadMs < made.startMs || store.playheadMs >= made.endMs) store.setPlayhead(made.startMs);
    selectOverlay(made.id);
    useOverlayUi.getState().openEditor(made.id);
  };

  const addPicture = (pick: PicturePick) => {
    setPicking(false);
    const store = useStudioStore.getState();
    const asset: MediaAsset = {
      id: newId('a'),
      kind: pick.kind,
      localUri: pick.localUri,
      storagePath: pick.storagePath,
      durationMs: pick.durationMs,
      width: pick.width,
      height: pick.height,
    };
    const made: ImageOverlay = {
      kind: 'image',
      id: newId('o'),
      assetId: asset.id,
      x: DEFAULT_SHOT_PLACEMENT.x,
      y: DEFAULT_SHOT_PLACEMENT.y,
      width: DEFAULT_SHOT_PLACEMENT.w,
      ...defaultOverlayWindow(doc, store.playheadMs),
    };
    commit(onVideo((d) => (d.overlays.length >= MAX_OVERLAYS ? d : addOverlay(addAsset(d, asset), made))));
    if (store.playheadMs < made.startMs || store.playheadMs >= made.endMs) store.setPlayhead(made.startMs);
    selectOverlay(made.id);
  };

  const editCaptions = useCallback(() => {
    pause();
    useStudioStore.getState().select(null);
    setCaptionOpen(true);
  }, [pause]);
  const toggleCaptions = () => {
    if (props.captionTools && doc.subtitles.enabled) return editCaptions();
    const on = !doc.subtitles.enabled;
    commit(onVideo((d) => ({ ...d, subtitles: { ...d.subtitles, enabled: on } })));
    toast.show(on ? 'Captions on' : 'Captions off');
  };

  /** A copy of the selected clip right after it, selected, with the playhead on it. */
  const duplicateClip = () => {
    if (!block || doc.blocks.length >= MAX_BLOCKS) return;
    pause();
    const before = new Set(doc.blocks.map((b) => b.id));
    commit(onVideo((d) => duplicateBlock(d, block.id)));
    const now = useStudioStore.getState();
    const next = now.document?.format === 'video' ? now.document : null;
    const range = next ? blockRanges(next).find((r) => !before.has(r.block.id)) : undefined;
    if (range) {
      now.select({ kind: 'block', blockId: range.block.id, cellIndex: 0 });
      now.setPlayhead(range.startMs);
    }
    thud();
  };
  const cellIndex = selection?.kind === 'block' ? selection.cellIndex : 0;
  const cell = block ? (block.cells[cellIndex] ?? block.cells[0] ?? null) : null;
  /** Only a clip with its own sound can be muted: a picture or a template placeholder has none. */
  const hasSound = !!cell && assetById(doc, cell.assetId)?.kind === 'video';
  const toggleMute = () => {
    if (!block || !cell) return;
    commit(
      onVideo((d) => {
        const now = d.blocks.find((b) => b.id === block.id)?.cells[cellIndex];
        return now ? updateCell(d, block.id, cellIndex, { muted: !now.muted }) : d;
      }),
    );
    soft();
  };

  /** A copy of the selected text or picture a little lower, over the same stretch of video. */
  const duplicateOverlay = () => {
    if (!overlay || doc.overlays.length >= MAX_OVERLAYS) return;
    const copy: Overlay = { ...overlay, id: newId('o'), y: overlay.y + 0.08 < BIN_Y - 0.03 ? overlay.y + 0.08 : Math.max(0.1, overlay.y - 0.08) };
    commit(onVideo((d) => addOverlay(d, copy)));
    selectOverlay(copy.id);
    thud();
  };
  const fullVideo = !!overlay && overlay.startMs <= 0 && overlay.endMs >= total;
  /** The picture pop-up being cropped. */
  const [cropId, setCropId] = useState<string | null>(null);
  const cropTarget = cropId ? doc.overlays.find((o) => o.id === cropId) : null;
  const cropping = cropTarget?.kind === 'image' ? cropTarget : null;
  /** On: over the whole video. Off: back to the clip under the playhead. */
  const toggleFullVideo = () => {
    if (!overlay) return;
    const store = useStudioStore.getState();
    const under = blockAt(doc, store.playheadMs);
    const window = defaultOverlayWindow(doc, store.playheadMs);
    // One short clip: the usual window is the whole video again, so off means the first half.
    const short = window.startMs <= 0 && window.endMs >= total ? { startMs: 0, endMs: Math.max(MIN_OVERLAY_MS, Math.round(total / 2)) } : window;
    const next = fullVideo && under && doc.blocks.length > 1 ? { startMs: under.startMs, endMs: under.endMs } : fullVideo ? short : { startMs: 0, endMs: total };
    commit(onVideo((d) => updateOverlay(d, overlay.id, next)));
    soft();
  };

  const deleteClip = () => {
    if (!block) return;
    pause();
    // Plan ids stay; the plan drops dead blocks when it reads them, so undo restores the clip with its text.
    commit(onVideo((d) => deleteItemBlocks(d, items, [block.id])));
    rigid();
  };
  const deleteSelectedOverlay = () => {
    if (!overlay) return;
    deleteOverlay(overlay.id);
    rigid();
  };
  const openSound = () => {
    pause();
    setSoundOpen(true);
  };
  const leave = (go: () => void) => () => {
    pause();
    go();
  };

  const titleSize = title.length > 40 ? 12 : title.length > 28 ? 13 : 15;
  const label = status ?? (cuts ? `${cuts} pause${cuts === 1 ? '' : 's'} cut` : '');
  const showSound = soundMode !== 'none';
  const context = block ? 'clip' : overlay ? 'overlay' : 'main';

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={[styles.header, captionOpen && { display: 'none' }]}>
        {template ? (
          <Press accessibilityRole="button" accessibilityLabel="Close" onPress={leave(() => onClose?.())} style={styles.headerBtn}>
            <Icon name="close" size={26} color={editor.white} />
          </Press>
        ) : (
          <Press accessibilityRole="button" accessibilityLabel="Back" onPress={leave(onBack)} style={styles.headerBtn}>
            <Icon name="chevron_left" size={30} color={editor.white} />
          </Press>
        )}
        {template ? (
          <Text numberOfLines={2} style={[styles.headerText, { fontSize: titleSize }]}>
            {title}
          </Text>
        ) : (
          <Text numberOfLines={1} style={styles.headerText}>
            {label}
          </Text>
        )}
        {template ? (
          <Press accessibilityRole="button" accessibilityLabel="Save" onPress={leave(onNext)} style={styles.pill}>
            <Text style={styles.pillText}>Save</Text>
          </Press>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {onSaveDraft && !empty ? (
              <Press accessibilityRole="button" accessibilityLabel="Save draft" onPress={leave(onSaveDraft)} style={[styles.pill, styles.ghost]}>
                <Text style={styles.pillText}>Save draft</Text>
              </Press>
            ) : null}
            <Press accessibilityRole="button" accessibilityLabel="Next" accessibilityState={{ disabled: empty }} disabled={empty} onPress={leave(onNext)} style={[styles.pill, empty ? styles.off : null]}>
              <Text style={styles.pillText}>Next</Text>
            </Press>
          </View>
        )}
      </View>

      <View style={styles.stageWrap} pointerEvents={captionOpen ? 'none' : 'box-none'}>
        <VideoStage ref={stageRef} doc={doc} watch={watch}>
          <View style={StyleSheet.absoluteFill} pointerEvents={watch ? 'none' : 'box-none'}>
            <MeasuredOverlayLayer doc={doc} captions={captions} onEditCaption={props.captionTools && !watch && !editingText && !captionOpen ? editCaptions : undefined} />
          </View>
        </VideoStage>
        {/* The handle on the video: down puts the tools away to watch it, the bar under it brings them back. */}
        {!watch && total > 0 && !editingText && !captionOpen ? (
          <Press
            accessibilityRole="button"
            accessibilityLabel="Watch"
            hitSlop={10}
            onPress={() => {
              useStudioStore.getState().select(null);
              setWatch(true);
            }}
            style={styles.watchHandle}>
            <Icon name="keyboard_arrow_down" size={30} color={editor.white} style={styles.watchHandleIcon} />
          </Press>
        ) : null}
        {stageSlot ? (
          <View pointerEvents="box-none" style={styles.stageSlot}>
            {stageSlot}
          </View>
        ) : null}
      </View>

      {captionOpen && props.captionTools ? (
        <CaptionEditor doc={doc} tools={props.captionTools} onClose={() => setCaptionOpen(false)} />
      ) : watch ? (
        <WatchBar total={total} bottom={insets.bottom} onEdit={() => setWatch(false)} />
      ) : (
      <>
      <Transport total={total} />

      <View style={[styles.timeline, doc.blocks.length === 0 ? { height: TIMELINE_H } : null]}>
        {doc.blocks.length === 0 ? (
          <Press accessibilityRole="button" accessibilityLabel={template ? 'Add clip' : 'Record'} onPress={leave(onAddClip)} style={styles.emptyClip}>
            <Icon name={template ? 'add' : 'videocam'} size={22} color={editor.white} />
            <Text style={styles.emptyClipText}>{template ? 'Add clip' : 'Record'}</Text>
          </Press>
        ) : (
          <TimelineStrip
            doc={doc}
            onReorder={reorder}
            onAddClip={leave(onAddClip)}
            addLabel={template ? 'Add clip' : 'Record another clip'}
            sound={showSound ? { title: doc.audio?.track.title ?? null } : undefined}
            onSound={openSound}
            captionStatus={props.captionTools?.status}
            onCaption={props.captionTools ? (ms) => {
              useStudioStore.getState().setPlayhead(ms);
              toggleCaptions();
            } : undefined}
            missing={missing}
          />
        )}
        {hint ? (
          <Animated.View entering={FadeIn.duration(140)} exiting={FadeOut.duration(140)} style={styles.hint} pointerEvents="none">
            <Icon name="lock" size={13} color={editor.white} />
            <Text style={styles.hintText}>{hint}</Text>
          </Animated.View>
        ) : null}
      </View>

      <View style={[styles.toolbar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {context === 'main' ? (
          <Animated.View key="main" entering={FadeIn.duration(140)} style={styles.toolRow}>
            <View style={styles.tools}>
              {scripts && onScript ? (
                <ScriptTool
                  doc={doc}
                  scripts={scripts}
                  onPress={() => {
                    pause();
                    setScriptOpen(true);
                  }}
                />
              ) : null}
              <Tool icon="title" label="Text" dim={!canAdd} onPress={addText} />
              <Tool
                icon="add_photo_alternate"
                label="Image"
                dim={!canAdd}
                onPress={() => {
                  pause();
                  setPicking(true);
                }}
              />
              {showSound ? <Tool icon="music_note" label="Sound" on={!!doc.audio} dim={total === 0} onPress={openSound} /> : null}
              <Tool icon={props.captionTools?.status === 'failed' ? 'error' : 'closed_caption'} label="Captions" busy={props.captionTools?.status === 'getting'} on={doc.subtitles.enabled} dim={total === 0} onPress={toggleCaptions} />
              {onAi ? <Tool icon="auto_awesome" label={aiLabel} dim={total === 0} onPress={leave(onAi)} /> : null}
            </View>
          </Animated.View>
        ) : (
          <Animated.View key={context} entering={FadeInDown.duration(160)} style={styles.toolRow}>
            <Press accessibilityRole="button" accessibilityLabel="Done" onPress={() => useStudioStore.getState().select(null)} style={styles.toolBack}>
              <Icon name="chevron_left" size={28} color={editor.white} />
            </Press>
            <View style={styles.toolRule} />
            <View style={styles.tools}>
              <SplitTool doc={doc} overlay={overlay} />
              {block ? (
                <>
                  {plugSelected ? null : <Tool icon="content_copy" label="Duplicate" dim={doc.blocks.length >= MAX_BLOCKS} onPress={duplicateClip} />}
                  {hasSound && cell ? <Tool icon={cell.muted ? 'volume_off' : 'volume_up'} label={cell.muted ? 'Muted' : 'Sound on'} on={cell.muted} onPress={toggleMute} /> : null}
                  {block.cells.length === 2 ? <Tool icon="swap_horiz" label="Swap" onPress={() => commit(onVideo((d) => swapCells(d, block.id)))} /> : null}
                  {selectedItem && onRedoClip ? <Tool icon="videocam" label="Retake" onPress={leave(() => onRedoClip(selectedItem))} /> : null}
                  {template && doc.blocks.length < 2 ? null : <Tool icon="delete" label="Delete" onPress={deleteClip} />}
                </>
              ) : overlay ? (
                <>
                  {overlay.kind === 'text' ? <Tool icon="edit" label="Edit" onPress={() => useOverlayUi.getState().openEditor(overlay.id)} /> : null}
                  <Tool icon="content_copy" label="Duplicate" dim={doc.overlays.length >= MAX_OVERLAYS} onPress={duplicateOverlay} />
                  {overlay.kind === 'image' ? <Tool icon="crop" label="Crop" on={!!overlay.crop} onPress={() => { useStudioStore.getState().setPlaying(false); setCropId(overlay.id); }} /> : null}
                  <Tool icon="fit_screen" label="Full video" on={fullVideo} onPress={toggleFullVideo} />
                  <Tool icon="delete" label="Delete" onPress={deleteSelectedOverlay} />
                </>
              ) : null}
            </View>
          </Animated.View>
        )}
      </View>
      </>
      )}

      {cropping ? (
        <OverlayCropper
          key={cropping.id}
          overlay={cropping}
          asset={doc.assets.find((a) => a.id === cropping.assetId) ?? null}
          onClose={() => setCropId(null)}
          onDone={(crop) => {
            // What is left of the picture stays the size it was on the video: a narrower crop is a narrower pop-up.
            const scale = (crop?.width ?? 1) / (cropping.crop?.width ?? 1);
            const width = Math.max(MIN_IMAGE_WIDTH, Math.min(MAX_IMAGE_WIDTH, cropping.width * scale));
            commit(onVideo((d) => updateOverlay(d, cropping.id, { crop: crop ?? undefined, width })));
            setCropId(null);
            soft();
          }}
        />
      ) : null}
      {picking ? <PicturePickerSheet companyId={companyId} onPick={addPicture} onClose={() => setPicking(false)} /> : null}
      <AudioSheet
        open={soundOpen}
        onClose={() => setSoundOpen(false)}
        len={Math.max(1, Math.round(total / 1000))}
        value={doc.audio ?? null}
        defaultVol={talkingHead ? 25 : 100}
        onChange={(v) => commit(onVideo((d) => ({ ...d, audio: v })))}
        onRemove={() => commit(onVideo((d) => ({ ...d, audio: null })))}
      />
      {scriptOpen && scripts && onScript ? <ScriptSheet doc={doc} scripts={scripts} onScript={onScript} onClose={() => setScriptOpen(false)} /> : null}
    </View>
  );
}

const TOOL_H = 60;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: editor.black },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', paddingLeft: 6, paddingRight: 14, gap: 6 },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, minWidth: 0, textAlign: 'center', fontSize: 15, lineHeight: 18, fontWeight: '600', color: editor.white },
  pill: { height: 34, minWidth: 64, paddingHorizontal: 16, borderRadius: 999, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' },
  pillText: { fontSize: 14, lineHeight: 18, fontWeight: '700', color: editor.white },
  off: { opacity: 0.35 },
  ghost: { minWidth: 0, paddingHorizontal: 14, backgroundColor: 'rgba(255,255,255,0.16)' },
  transport: { height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  transportSide: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 4 },
  transportEnd: { justifyContent: 'flex-end', paddingLeft: 0 },
  time: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: editor.white, fontVariant: ['tabular-nums'] },
  timeTotal: { color: editor.w45 },
  playBtn: { width: 48, height: 44, alignItems: 'center', justifyContent: 'center' },
  miniBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  timeline: { overflow: 'hidden', justifyContent: 'center' },
  stageWrap: { flex: 1, minHeight: 0 },
  stageSlot: { position: 'absolute', left: 10, bottom: 40, width: 252 },
  watchHandle: { position: 'absolute', alignSelf: 'center', bottom: 6, width: 56, height: 32, alignItems: 'center', justifyContent: 'center' },
  watchHandleIcon: { textShadowColor: editor.k50, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  watch: { paddingHorizontal: 12, paddingTop: 4 },
  watchRow: { height: 44, flexDirection: 'row', alignItems: 'center' },
  watchGap: { flex: 1, alignItems: 'flex-end', paddingRight: 6 },
  watchFast: { fontSize: 13, lineHeight: 16, fontWeight: '700', color: editor.white, fontVariant: ['tabular-nums'] },
  watchTrackHit: { height: 28, marginHorizontal: 8, justifyContent: 'center' },
  watchTrack: { height: 4, borderRadius: 2, backgroundColor: editor.w25, overflow: 'hidden' },
  watchFill: { height: 4, backgroundColor: editor.white },
  watchKnob: { position: 'absolute', left: 0, width: 14, height: 14, borderRadius: 7, backgroundColor: editor.white },
  emptyClip: { alignSelf: 'center', width: 132, height: 56, borderRadius: 10, backgroundColor: editor.w14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  emptyClipText: { fontSize: 14, lineHeight: 18, fontWeight: '600', color: editor.white },
  hint: { position: 'absolute', top: 0, alignSelf: 'center', height: 28, paddingHorizontal: 12, borderRadius: 999, backgroundColor: editor.field, flexDirection: 'row', alignItems: 'center', gap: 6 },
  hintText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: editor.white },
  toolbar: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: editor.w10, marginTop: 8 },
  toolRow: { height: TOOL_H, flexDirection: 'row', alignItems: 'center' },
  tools: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  tool: { flex: 1, minWidth: 0, height: TOOL_H, alignItems: 'center', justifyContent: 'center', gap: 6 },
  toolText: { maxWidth: '100%', fontSize: 11, lineHeight: 13, fontWeight: '500' },
  toolBack: { width: 52, height: TOOL_H, alignItems: 'center', justifyContent: 'center' },
  toolRule: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: editor.w20 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheetScrim: { backgroundColor: editor.k60 },
  sheet: { backgroundColor: editor.sheet, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingTop: 12 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  sheetTitle: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: editor.white },
  sheetDone: { height: 36, paddingHorizontal: 16, borderRadius: 999, backgroundColor: editor.white, alignItems: 'center', justifyContent: 'center' },
  sheetDoneText: { fontSize: 14, fontWeight: '700', color: color.ink },
  scriptInput: { height: 132, borderRadius: 14, backgroundColor: editor.field, color: editor.white, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, lineHeight: 24, fontWeight: '600' },
});
