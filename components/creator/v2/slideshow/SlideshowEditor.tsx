/* eslint-disable react-hooks/refs -- gesture closures read refs when they fire, never during render */
// The slideshow editor, one screen for managers and creators. The slide fills
// the stage on black; swipe it for the next one or tap a thumbnail in the
// strip under it. Tools sit down the right edge. Tap a text to type on it,
// drag anything to move it (cyan lines mark the centre, the feed's buttons
// show through so nothing lands under them), pinch to resize, drop on the bin
// to delete. Nothing here scrolls and nothing opens a second editor.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { stText, uid, type ClipDoc, type GsMedia, type StOverlay, type StText } from '../../../../lib/brief-library';
import { classicWidth } from '../../../../lib/classic-metrics';
import { color, editor } from '../../../../theme/v2';
import { OverlayFill, PlayBadge, overlayAspect, overlaySrc, useOverlayShape } from '../../../admin/v2/newbrief/ClipFrame';
import type { OverlayCrop } from '../../../../lib/edit-document';
import { useMediaAspect } from '../../../../lib/media-aspect';
import { TEXT_SAFE_TOP } from '../../slides/frame';
import { OverlayCropper } from '../../studio/overlays/OverlayCropper';
import { MediaPickerSheet } from '../../../admin/v2/newbrief/MediaPickerSheet';
import { Icon, Press, tap, type IconName } from '../../../v2';
import { StTextBlock } from '../../../v2/StTextView';
import { clampCrop, type SlideCrop } from '../slides/model';
import { TikTokChrome } from '../story/TikTokChrome';
import { SlideView, cropBox, cropTransform, type EdSlide } from './SlideView';
import { StageItem } from './StageItem';
import { MAX_SIZE, MIN_SIZE, TextMode } from './TextMode';

/** Strip row and button row under the stage. */
const STRIP_H = 68;
/** A creator has a row of dots in its place. */
const DOTS_H = 28;
const ACTION_H = 64;
const NO_CROP: SlideCrop = { z: 1, x: 0, y: 0 };

export interface SlideshowEditorProps {
  slides: EdSlide[];
  index: number;
  onIndex: (i: number) => void;
  onDoc: (id: string, doc: ClipDoc) => void;
  onBack: () => void;
  backIcon?: 'close' | 'chevron_left';
  /** The one button under the strip. Absent: its room stays, with nothing in it. */
  primary?: { label: string; onPress: () => void; disabled?: boolean } | null;
  /** The + tile at the end of the strip. */
  onAdd?: () => void;
  /** Removes the slide in view. */
  onDelete?: (id: string) => void;
  /** A creator's photo behind the slide: pick or replace it. */
  onPhoto?: (id: string) => void;
  /** Pan and zoom of that photo. */
  onCrop?: (id: string, crop: SlideCrop | null) => void;
  /** A photo just added to this slide: its crop opens by itself, once per `n`. */
  cropNow?: { id: string; n: number } | null;
  /** Opens the brief. */
  onBrief?: () => void;
  handle?: string;
  /** With no slides yet: what the empty frame says under its add mark. */
  empty?: ReactNode;
  /** Sheets the caller lays over the editor. */
  children?: ReactNode;
}

export function SlideshowEditor({ slides, index, onIndex, onDoc, onBack, backIcon = 'chevron_left', primary, onAdd, onDelete, onPhoto, onCrop, cropNow, onBrief, handle, empty, children }: SlideshowEditorProps) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const bottom = Math.max(insets.bottom, 12);
  const stageH = Math.max(160, win.height - insets.top - (onPhoto ? DOTS_H : STRIP_H) - ACTION_H - bottom);
  const fw = Math.min(win.width, Math.floor((stageH * 9) / 16));
  const fh = Math.round((fw * 16) / 9);
  const size = useMemo(() => ({ w: fw, h: fh }), [fw, fh]);

  const n = slides.length;
  const i = Math.max(0, Math.min(index, n - 1));
  const cur: EdSlide | undefined = slides[i];

  const [editId, setEditId] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [overBin, setOverBin] = useState(false);
  const [guides, setGuides] = useState({ v: false, h: false });
  const [cropping, setCropping] = useState(false);
  /** The placed picture tapped last: Crop is on the rail for it. */
  const [picSel, setPicSel] = useState<string | null>(null);
  /** The placed picture on the crop screen. */
  const [cropPic, setCropPic] = useState<string | null>(null);
  const [pick, setPick] = useState(false);

  // Handlers read the slide in view when they fire, so two changes in one frame build on each other.
  const live = useRef<{ id: string; doc: ClipDoc } | null>(cur ? { id: cur.id, doc: cur.doc } : null);
  useLayoutEffect(() => {
    live.current = cur ? { id: cur.id, doc: cur.doc } : null;
  }, [cur]);
  const set = (patch: Partial<ClipDoc>) => {
    const l = live.current;
    if (!l) return;
    const next = { ...l.doc, ...patch };
    live.current = { id: l.id, doc: next };
    onDoc(l.id, next);
  };
  const setText = (id: string, patch: Partial<StText>) => set({ texts: (live.current?.doc.texts ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const setOverlay = (id: string, patch: Partial<StOverlay>) => set({ overlays: (live.current?.doc.overlays ?? []).map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const remove = (id: string) => {
    const d = live.current?.doc;
    if (!d) return;
    set({ texts: d.texts.filter((x) => x.id !== id), overlays: d.overlays.filter((o) => o.id !== id) });
    setOverBin(false);
    tap();
  };
  const addText = () => {
    const d = live.current?.doc;
    if (!d) return;
    const t = stText('', { w: 76, y: d.texts.length ? 50 : 22 });
    set({ texts: d.texts.concat([t]) });
    setEditId(t.id);
  };
  const finishEdit = () => {
    const d = live.current?.doc;
    const t = d?.texts.find((x) => x.id === editId);
    if (d && t && !t.text.trim()) set({ texts: d.texts.filter((x) => x.id !== t.id) });
    setEditId(null);
  };
  const addOverlay = (m: GsMedia) => {
    const d = live.current?.doc;
    if (!d) return;
    const o: StOverlay = { id: uid(), src: m.src, label: m.label ?? '', x: 50, y: 55, w: 44, ...(m.kind === 'video' ? { kind: 'video' as const, poster: m.poster ?? null, dur: m.dur } : {}) };
    set({ overlays: d.overlays.concat([o]) });
    setPick(false);
  };

  // A pinch resizes from the size the item had when the fingers went down.
  const pinch = useRef({ id: '', base: 0, w: 0, most: 1 });
  const pinchStart = (id: string) => {
    const d = live.current?.doc;
    const t = d?.texts.find((x) => x.id === id);
    const o = d?.overlays.find((x) => x.id === id);
    if (!t) {
      pinch.current = { id, base: o ? o.w : 0, w: 0, most: 1 };
      return;
    }
    const size = t.size || 24;
    const w = t.w || 70;
    // The widest line as typed, on the 300 wide frame the sizes are counted on.
    const line = Math.max(...t.text.split('\n').map((l) => classicWidth(l))) * size;
    // Lines that fit their box can grow until the widest fills the frame; a text the box is wrapping grows until its box does.
    const most = line > 0 && line <= 3 * w ? Math.max(1, 291 / line) : Math.max(1, 100 / w);
    pinch.current = { id, base: size, w, most };
  };
  const pinchMove = (k: number) => {
    const { id, base, w: baseW, most } = pinch.current;
    const d = live.current?.doc;
    if (!id || !base || !d) return;
    const t = d.texts.find((x) => x.id === id);
    if (t) {
      // The whole block grows and shrinks as one: its box keeps step with its letters, so every line breaks where it did.
      const next = Math.round(Math.max(MIN_SIZE, Math.min(MAX_SIZE, base * Math.min(k, most))));
      if (next !== t.size) setText(id, { size: next, w: Math.round(Math.max(8, Math.min(100, (baseW * next) / base)) * 10) / 10 });
      return;
    }
    const o = d.overlays.find((x) => x.id === id);
    if (o) {
      const w = Math.round(Math.max(15, Math.min(100, base * k)));
      if (w !== o.w) setOverlay(id, { w });
    }
  };
  const onGuides = (g: { v: boolean; h: boolean }) => {
    if ((g.v && !guides.v) || (g.h && !guides.h)) tap();
    setGuides(g);
  };
  const onOver = (on: boolean) => {
    if (on) tap();
    setOverBin(on);
  };

  // Leaving a slide puts its tools away.
  const [seen, setSeen] = useState(cur?.id);
  if (seen !== cur?.id) {
    setSeen(cur?.id);
    setEditId(null);
    setCropping(false);
  }

  // A photo just added is framed first: its crop opens as soon as it is on the slide in view.
  const [cropped, setCropped] = useState(0);
  if (cropNow && cropNow.n !== cropped && cur && cur.id === cropNow.id && cur.photo && onCrop) {
    setCropped(cropNow.n);
    setCropping(true);
  }

  // Swipe: the slide follows the finger with its neighbours beside it, then the one let go on settles in.
  // The row is never put back to zero after a slide change: that reset crossed to the UI thread a frame after the
  // new slide was drawn, so for one frame the wrong slide showed. Slides sit at fixed places in the row instead
  // (counted from `anchor`), the row rests wherever the slide in view is, and a jump from outside (a thumbnail)
  // moves the anchor, not the row.
  const tx = useSharedValue(0);
  const home = useSharedValue(0);
  const at = useSharedValue({ i, n });
  const [anchor, setAnchor] = useState(i);
  const [seenI, setSeenI] = useState(i);
  const [glidedTo, setGlidedTo] = useState<number | null>(null);
  if (seenI !== i) {
    if (glidedTo !== i) setAnchor(anchor + (i - seenI));
    setSeenI(i);
    setGlidedTo(null);
  }
  useLayoutEffect(() => {
    at.set({ i, n });
  }, [i, n, at]);
  const base = (i - anchor) * win.width;
  const api = useRef({ i, n, onIndex, tapStage: () => undefined as void });
  const tapStage = () => {
    if (!cur) return;
    if (onPhoto && !cur.photo) onPhoto(cur.id);
    else addText();
  };
  useLayoutEffect(() => {
    api.current = { i, n, onIndex, tapStage };
  });
  // The arrows under the slide and a swipe move it the same way: the row glides a slide over, then the index follows.
  const stepTo = useCallback((d: number) => {
    const a = api.current;
    const j = a.i + d;
    if (j < 0 || j >= a.n) return;
    setGlidedTo(j);
    a.onIndex(j);
  }, []);
  const slideW = win.width;
  const slide = useCallback(
    (d: number) => {
      'worklet';
      const to = home.get() - d * slideW;
      tx.set(
        withTiming(to, { duration: 200 }, (done) => {
          'worklet';
          if (!done) return;
          home.set(to);
          const a = at.get();
          at.set({ i: a.i + d, n: a.n });
          scheduleOnRN(stepTo, d);
        }),
      );
    },
    [home, tx, at, slideW, stepTo],
  );
  const stageGesture = useMemo(() => {
    const W = win.width;
    const swipe = Gesture.Pan()
      .activeOffsetX([-14, 14])
      .failOffsetY([-14, 14])
      .onUpdate((e) => {
        'worklet';
        tx.set(home.get() + e.translationX);
      })
      .onEnd((e) => {
        'worklet';
        const want = e.translationX < -W * 0.22 || e.velocityX < -600 ? 1 : e.translationX > W * 0.22 || e.velocityX > 600 ? -1 : 0;
        // Past either end there is no slide to go to: the row comes back.
        const a = at.get();
        const d = a.i + want < 0 || a.i + want >= a.n ? 0 : want;
        if (d === 0) {
          tx.set(withTiming(home.get(), { duration: 180 }));
          return;
        }
        slide(d);
      });
    const tapG = Gesture.Tap()
      .maxDistance(10)
      .runOnJS(true)
      .onEnd((_e, ok) => {
        if (ok) api.current.tapStage();
      });
    // The tap waits for the swipe to give up, so a short drag is never read as a tap.
    return Gesture.Exclusive(swipe, tapG);
  }, [win.width, tx, home, at, slide]);
  // At either end the row gives a little and comes back.
  const first = i === 0;
  const last = i >= n - 1;
  const glide = (d: -1 | 1) => {
    if ((d < 0 && first) || (d > 0 && last)) return;
    scheduleOnUI(slide, d);
  };
  const rowStyle = useAnimatedStyle(() => {
    const r = home.get();
    const v = tx.get() - r;
    const a = at.get();
    const held = (v > 0 && a.i <= 0) || (v < 0 && a.i >= a.n - 1);
    return { transform: [{ translateX: r + (held ? v * 0.25 : v) }] };
  });

  // Crop: one finger moves the photo, two zoom it. The photo follows the fingers on the UI thread and is saved
  // when they lift, so it never lags a finger and nothing is written while it moves.
  const cz = useSharedValue(1);
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const start = useSharedValue<SlideCrop>(NO_CROP);
  const aspect = cur?.aspect ?? null;
  const curCrop = cur?.crop ?? null;
  useEffect(() => {
    const c = clampCrop(curCrop ?? NO_CROP, aspect);
    cz.set(c.z);
    cx.set(c.x);
    cy.set(c.y);
  }, [curCrop, aspect, cur?.id, cz, cx, cy]);
  const cropRef = useRef({ id: '', onCrop });
  useLayoutEffect(() => {
    cropRef.current = { id: cur?.id ?? '', onCrop };
  });
  const saveCrop = useCallback((c: SlideCrop) => {
    cropRef.current.onCrop?.(cropRef.current.id, c.z === 1 && c.x === 0 && c.y === 0 ? null : c);
  }, []);
  const cropGesture = useMemo(() => {
    const begin = () => {
      'worklet';
      start.set({ z: cz.get(), x: cx.get(), y: cy.get() });
    };
    const put = (c: SlideCrop) => {
      'worklet';
      const n = clampCrop(c, aspect);
      cz.set(n.z);
      cx.set(n.x);
      cy.set(n.y);
    };
    const end = () => {
      'worklet';
      scheduleOnRN(saveCrop, { z: cz.get(), x: cx.get(), y: cy.get() });
    };
    return Gesture.Simultaneous(
      Gesture.Pan()
        .onStart(begin)
        .onUpdate((e) => {
          'worklet';
          const s = start.get();
          const z = cz.get();
          // The move is counted in the zoomed photo's measure, so the photo stays under the finger at any zoom.
          put({ z, x: s.x + ((e.translationX / fw) * 100) / z, y: s.y + ((e.translationY / fh) * 100) / z });
        })
        .onEnd(end),
      Gesture.Pinch()
        .onStart(begin)
        .onUpdate((e) => {
          'worklet';
          put({ z: start.get().z * e.scale, x: cx.get(), y: cy.get() });
        })
        .onEnd(end),
    );
  }, [fw, fh, aspect, cz, cx, cy, start, saveCrop]);
  const cropStyle = useAnimatedStyle(() => ({ transform: cropTransform({ z: cz.get(), x: cx.get(), y: cy.get() }, fw, fh) }));

  const chrome = useSharedValue(0);
  useEffect(() => {
    chrome.set(withTiming(drag ? 1 : 0, { duration: 160 }));
  }, [drag, chrome]);
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chrome.get() * 0.55 }));
  // Tools and the strip step back while something is dragged or typed.
  const rest = useSharedValue(1);
  const typing = !!(editId && cur?.doc.texts.some((x) => x.id === editId));
  useEffect(() => {
    rest.set(withTiming(drag || typing ? 0 : 1, { duration: 140 }));
  }, [drag, typing, rest]);
  const restStyle = useAnimatedStyle(() => ({ opacity: rest.get() }));

  const editT = editId && cur ? cur.doc.texts.find((x) => x.id === editId) : undefined;
  const busy = !!editT || cropping;
  const scale = fw / 300;

  // A tool says what it is under its icon; back and done are plain.
  const railBtn = (label: string, onPress: () => void, child: ReactNode, name?: string) => (
    <Press key={label} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={{ width: 52, height: name ? 50 : 44, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
      {child}
      {name ? <Text style={[{ fontSize: 10, lineHeight: 12, fontWeight: '600', color: editor.white }, SHADOW]}>{name}</Text> : null}
    </Press>
  );
  const railIcon = (name: IconName) => <Icon name={name} size={28} color={editor.white} style={SHADOW} />;

  // Thumbnails share the width, so a long deck still shows whole.
  const tiles = n + (onAdd ? 1 : 0);
  const tw = Math.max(20, Math.min(34, Math.floor((win.width - 32 - (tiles - 1) * 6) / Math.max(1, tiles))));
  const th = Math.round((tw * 16) / 9);

  // The slide in view and the one on either side, each drawn once and kept by its own id. The photo of the slide
  // in view is this drawing, not a second one inside the editing layer: when a neighbour becomes the slide in
  // view its picture is already on screen, where a picture swapped into the same frame showed the last slide's
  // photo for a frame after every swipe.
  const still = (k: number) => {
    const s = slides[k];
    return s ? (
      <View key={s.id} pointerEvents="none" style={{ position: 'absolute', left: (k - anchor) * win.width, width: win.width, height: stageH, alignItems: 'center', justifyContent: 'center' }}>
        <SlideView slide={s} width={fw} height={fh} radius={14} texts={k !== i} />
      </View>
    ) : null;
  };

  return (
    <View style={{ flex: 1, backgroundColor: editor.black }}>
      <View style={{ height: insets.top }} />
      <View style={{ height: stageH, overflow: 'hidden' }}>
        <Animated.View style={[{ width: win.width, height: stageH }, rowStyle]}>
          {[i - 1, i, i + 1].map(still)}
          <View style={{ position: 'absolute', left: base, width: win.width, height: stageH, alignItems: 'center', justifyContent: 'center' }}>
            {cur ? (
              <View style={{ width: fw, height: fh, borderRadius: 14, overflow: 'hidden' }}>
                {cropping && cur.photo ? <Animated.Image source={{ uri: cur.photo }} resizeMode="cover" style={[cropBox(cur.aspect, fw, fh), cropStyle]} /> : null}
                <GestureDetector gesture={cropping ? cropGesture : stageGesture}>
                  <View style={StyleSheet.absoluteFill} />
                </GestureDetector>

                <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, chromeStyle]}>
                  <TikTokChrome handle={handle} caption="" width={fw} bare />
                </Animated.View>
                <View pointerEvents="none" style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1.5, marginLeft: -0.75, backgroundColor: editor.guide, opacity: guides.v ? 1 : 0 }} />
                <View pointerEvents="none" style={{ position: 'absolute', top: '50%', left: 0, right: 0, height: 1.5, marginTop: -0.75, backgroundColor: editor.guide, opacity: guides.h ? 1 : 0 }} />

                {cur.doc.overlays.map((o) => (
                  <StageItem key={`${cur.id}:${o.id}`} x={o.x} y={o.y} size={size} disabled={busy} opacity={cropping ? 0.5 : 1} onTap={() => setPicSel(picSel === o.id ? null : o.id)} onMove={(p) => setOverlay(o.id, p)} onDrag={setDrag} onGuides={onGuides} onOver={onOver} onDrop={() => remove(o.id)} onPinchStart={() => pinchStart(o.id)} onPinch={pinchMove}>
                    <PicBox o={o} width={(o.w / 100) * fw} selected={picSel === o.id} />
                  </StageItem>
                ))}
                {cur.doc.texts
                  .filter((x) => x.id !== editId)
                  .map((x) => (
                    <StageItem key={`${cur.id}:${x.id}`} x={x.x} y={x.y} size={size} disabled={busy} opacity={cropping ? 0.5 : 1} safeTop={TEXT_SAFE_TOP * 100} onTap={() => setEditId(x.id)} onMove={(p) => setText(x.id, p)} onDrag={setDrag} onGuides={onGuides} onOver={onOver} onDrop={() => remove(x.id)} onPinchStart={() => pinchStart(x.id)} onPinch={pinchMove}>
                      <View style={{ paddingVertical: 6 }}>
                        <StTextBlock x={x} scale={scale} width={((x.w || 70) / 100) * fw} />
                      </View>
                    </StageItem>
                  ))}

                {onPhoto && !cur.photo && !drag ? (
                  // The one thing to do on an empty slide, in its middle and over anything placed on it, so a picture
                  // the brief put there never hides it.
                  <View pointerEvents="box-none" style={{ position: 'absolute', left: 28, right: 28, top: '50%', alignItems: 'center', gap: 12 }}>
                    <Press accessibilityRole="button" accessibilityLabel="Add image" onPress={() => onPhoto(cur.id)} style={{ height: 50, paddingLeft: 18, paddingRight: 22, borderRadius: 999, backgroundColor: color.blue, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Icon name="add_photo_alternate" size={22} color={editor.white} />
                      <Text allowFontScaling={false} style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: editor.white }}>Add image</Text>
                    </Press>
                    {cur.hint && !cur.doc.overlays.length ? <Text pointerEvents="none" numberOfLines={3} style={{ textAlign: 'center', fontSize: 15, lineHeight: 21, fontWeight: '600', color: editor.w70 }}>{cur.hint}</Text> : null}
                  </View>
                ) : null}

                {cropping ? (
                  <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    {[1, 2].map((k) => (
                      <View key={`h${k}`} style={{ position: 'absolute', left: 0, right: 0, top: (fh * k) / 3, height: 1, backgroundColor: editor.w35 }} />
                    ))}
                    {[1, 2].map((k) => (
                      <View key={`v${k}`} style={{ position: 'absolute', top: 0, bottom: 0, left: (fw * k) / 3, width: 1, backgroundColor: editor.w35 }} />
                    ))}
                  </View>
                ) : null}

                <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, bottom: 14, alignItems: 'center' }, { opacity: drag ? 1 : 0 }]}>
                  <View style={{ width: 52, height: 52, borderRadius: 999, backgroundColor: overBin ? editor.tiktok : editor.k55, alignItems: 'center', justifyContent: 'center', transform: [{ scale: overBin ? 1.15 : 1 }] }}>
                    <Icon name="delete" size={24} color={editor.white} />
                  </View>
                </Animated.View>
              </View>
            ) : onPhoto ? (
              <Press accessibilityRole="button" accessibilityLabel="Add photos" onPress={() => onPhoto('')} style={{ width: fw, height: fh, borderRadius: 14, overflow: 'hidden', backgroundColor: editor.panel, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 16 }}>
                <View style={ADD_MARK}>
                  <Icon name="add_photo_alternate" size={28} color={editor.white} />
                </View>
                {empty}
              </Press>
            ) : null}
          </View>
        </Animated.View>
      </View>

      {/* Back and the tools, over the stage. */}
      <Animated.View pointerEvents={drag || editT ? 'none' : 'box-none'} style={[{ position: 'absolute', left: 0, right: 0, top: insets.top + 4, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6 }, restStyle]}>
        {cropping ? <View /> : railBtn(backIcon === 'close' ? 'Close' : 'Back', onBack, railIcon(backIcon))}
        {cropping ? (
          cur?.crop ? railBtn('Reset', () => cur && onCrop?.(cur.id, null), railIcon('replay')) : null
        ) : cur ? (
          // A little down from the corner, clear of the frame's rounded top.
          <View style={{ gap: 6, marginTop: 40 }}>
            {picSel && cur.doc.overlays.some((o) => o.id === picSel) ? railBtn('Crop picture', () => setCropPic(picSel), railIcon('crop'), 'Crop') : null}
            {railBtn('Text', addText, <Text style={[{ fontSize: 24, lineHeight: 28, fontWeight: '700', color: editor.white }, SHADOW]}>Aa</Text>, 'Text')}
            {onPhoto ? railBtn(cur.photo ? 'Change photo' : 'Add photo', () => onPhoto(cur.id), railIcon('photo_library'), 'Photo') : null}
            {onCrop && cur.photo ? railBtn('Crop', () => setCropping(true), railIcon('crop'), 'Crop') : null}
            {railBtn('Add picture', () => setPick(true), railIcon('layers'), 'Overlay')}
            {onPhoto && onAdd ? railBtn('Add slide', onAdd, railIcon('add'), 'Add') : null}
            {onBrief ? railBtn('Brief', onBrief, railIcon('list_alt'), 'Brief') : null}
            {onDelete && n > 1 ? railBtn('Delete slide', () => onDelete(cur.id), railIcon('delete'), 'Delete') : null}
          </View>
        ) : onBrief ? (
          railBtn('Brief', onBrief, railIcon('list_alt'), 'Brief')
        ) : null}
      </Animated.View>

      {/* Strip and the one button. */}
      <Animated.View pointerEvents={drag || editT ? 'none' : 'auto'} style={[{ paddingBottom: bottom }, restStyle]}>
        {onPhoto ? (
          // A creator swipes the post the way the feed shows it: a dot a slide, white where it stands, hollow until it has a photo.
          <View pointerEvents={cropping ? 'none' : 'auto'} style={{ height: DOTS_H, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, opacity: cropping ? 0 : 1 }}>
            {n > 1
              ? slides.map((s, k) => (
                  <Press key={s.id} accessibilityRole="button" accessibilityLabel={`Slide ${k + 1}`} accessibilityState={{ selected: k === i }} onPress={() => onIndex(k)} hitSlop={{ top: 12, bottom: 12, left: 3, right: 3 }} style={{ width: k === i ? 8 : 6, height: k === i ? 8 : 6, borderRadius: 4, backgroundColor: !s.photo ? 'transparent' : k === i ? editor.white : editor.w40, borderWidth: s.photo ? 0 : 1.5, borderColor: k === i ? editor.white : editor.w40 }} />
                ))
              : null}
          </View>
        ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ height: STRIP_H, flexGrow: 0 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 6, paddingHorizontal: 16 }}>
          {slides.map((s, k) => {
            const on = k === i;
            return (
              <Press key={s.id} accessibilityRole="button" accessibilityLabel={`Slide ${k + 1}`} accessibilityState={{ selected: on }} onPress={() => onIndex(k)} hitSlop={{ top: 8, bottom: 8 }} style={{ width: tw, height: th, borderRadius: 7, overflow: 'hidden', boxShadow: on ? `0 0 0 2px ${editor.white}` : undefined }}>
                <SlideView slide={s} width={tw} height={th} base={fw} />
                {onPhoto && !s.photo ? (
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: editor.k45, alignItems: 'center', justifyContent: 'center' }]}>
                    <Icon name="add" size={Math.min(18, tw - 4)} color={editor.white} />
                  </View>
                ) : null}
              </Press>
            );
          })}
          {onAdd ? (
            <Press accessibilityRole="button" accessibilityLabel="Add slide" onPress={onAdd} hitSlop={{ top: 8, bottom: 8 }} style={{ width: tw, height: th, borderRadius: 7, backgroundColor: editor.w14, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="add" size={Math.min(22, tw - 2)} color={editor.white} />
            </Press>
          ) : null}
        </ScrollView>
        )}
        <View style={{ height: ACTION_H, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {/* A creator's post: Previous and Next at either side, for a thumb that would rather tap than swipe. */}
          {onPhoto && n > 1 && !cropping ? (
            <Press accessibilityRole="button" accessibilityLabel="Previous slide" disabled={first} onPress={() => glide(-1)} hitSlop={6} style={[ARROW, first ? { opacity: 0.3 } : null]}>
              <Icon name="chevron_left" size={28} color={editor.white} />
            </Press>
          ) : null}
          <View style={{ flex: 1 }}>
            {cropping ? (
              // The crop is already saved as the fingers lift; this closes it, where a thumb looks for it.
              <Press accessibilityRole="button" onPress={() => setCropping(false)} style={{ height: 52, borderRadius: 999, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: editor.white }}>Done</Text>
              </Press>
            ) : primary ? (
              <Press accessibilityRole="button" disabled={primary.disabled} onPress={primary.onPress} style={{ height: 52, borderRadius: 999, backgroundColor: primary.disabled ? editor.w14 : color.blue, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: primary.disabled ? editor.w40 : editor.white }}>{primary.label}</Text>
              </Press>
            ) : null}
          </View>
          {onPhoto && n > 1 && !cropping ? (
            <Press accessibilityRole="button" accessibilityLabel="Next slide" disabled={last} onPress={() => glide(1)} hitSlop={6} style={[ARROW, last ? { opacity: 0.3 } : null]}>
              <Icon name="chevron_right" size={28} color={editor.white} />
            </Press>
          ) : null}
        </View>
      </Animated.View>

      {editT ? <TextMode key={editT.id} t={editT} frameW={fw} onChange={(next) => setText(editT.id, next)} onDone={finishEdit} /> : null}
      <MediaPickerSheet open={pick} onClose={() => setPick(false)} onPick={addOverlay} />
      {(() => {
        const target = cropPic ? cur?.doc.overlays.find((o) => o.id === cropPic) : null;
        return target ? (
          <PicCropper
            o={target}
            onClose={() => setCropPic(null)}
            onDone={(crop) => {
              setOverlay(target.id, { crop });
              setCropPic(null);
              tap();
            }}
          />
        ) : null;
      })()}
      {children}
    </View>
  );
}

/** A placed picture or recording at the shape the post shows it: the file's own, or its crop. */
function PicBox({ o, width, selected }: { o: StOverlay; width: number; selected: boolean }) {
  const shape = useOverlayShape(o);
  return (
    <View style={{ width, height: width / shape, overflow: 'hidden', borderWidth: 1.5, borderColor: selected ? editor.white : 'transparent' }}>
      <OverlayFill o={o} />
      {o.kind === 'video' ? <PlayBadge size={22} /> : null}
    </View>
  );
}

/** The crop screen for a placed picture: the whole file with a frame to drag. A recording is cropped on its still. */
function PicCropper({ o, onDone, onClose }: { o: StOverlay; onDone: (crop: OverlayCrop | null) => void; onClose: () => void }) {
  const aspect = useMediaAspect(overlaySrc(o), 1 / overlayAspect(o));
  return <OverlayCropper overlay={{ crop: o.crop ?? undefined }} asset={null} source={{ uri: overlaySrc(o), aspect }} onDone={onDone} onClose={onClose} />;
}

const ARROW = { width: 52, height: 52, borderRadius: 999, backgroundColor: editor.w14, alignItems: 'center', justifyContent: 'center' } as const;
const ADD_MARK = { width: 64, height: 64, borderRadius: 999, backgroundColor: editor.w14, alignItems: 'center', justifyContent: 'center' } as const;
const SHADOW = { textShadowColor: editor.k50, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 } as const;
