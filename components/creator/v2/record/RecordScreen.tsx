/* eslint-disable react-hooks/refs -- gesture closures read refs when they fire, never during render */
// Record (V2Library.jsx RecordScreen). Guided: one clip per line, the words to
// say at the top of the frame by the lens and nothing else over the face (the
// clip's on-screen text is put on in the editor, over that clip, never on the
// camera). An extra clip can be filmed between any two. Every clip shows its
// own seconds in the strip above the record button. Long Text and green
// screen video clips are timed. Outline and free: as many clips as you like,
// the script in a sheet. Retake drops the current clip; guided clips auto
// advance. Clips persist locally and to recording_drafts between launches.
//
// The camera is the 9:16 frame that posts, as wide as the screen, under the
// status bar, with nothing shaded over it: what is in the frame is the post.
// Every preview of what the post carries (the clip's words, the green screen
// picture) is laid out in it. Below the frame, in the bottom left corner, the
// camera roll: videos go to the editor, photos open as a slideshow.
//
// Tap record, tap again to stop, and again for the next clip: the screen
// answers each tap at once and the file is finished behind it. The delete key
// discards the last clip. The blue check plays every clip back to back; Back
// returns here with every clip, Next opens the editor on top of this screen,
// so Back in the editor lands on that playback and Back again on the camera.
// A double tap on the picture flips the camera, mid take too. On the app's own
// recording camera (modules/take-camera) the take keeps recording through the
// flip, one clip with its sound unbroken. A build without it falls back to
// expo-camera: the take ends, the camera turns and the next take starts on
// its own. A Long Text clip is silent, so it is filmed on expo-camera with the
// mic off: a camera that holds the mic is paused by iOS during a phone call,
// and the take came back empty. The ring round the
// record button is the post so far, one arc per clip with a white mark where
// each ends. A timer counts in, a pinch zooms, and the screen stays awake
// while the camera is open.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Linking, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useIsFocused, useNavigation } from 'expo-router';
import * as Brightness from 'expo-brightness';
import { CameraView, type CameraType } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as VideoThumbnails from 'expo-video-thumbnails';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import type { Brief, GsMedia, StText } from '../../../../lib/brief-library';
import { MAX_BLOCKS, type MediaAsset } from '../../../../lib/edit-document';
import { LONG_TEXT_SECONDS, longTextOverlay } from '../../../../lib/long-text';
import type { PickedPhoto } from '../../../../lib/submissions';
import { color, editor, motion } from '../../../../theme/v2';
import { MediaFill } from '../../../admin/v2/newbrief/ClipFrame';
import { MediaPickerSheet } from '../../../admin/v2/newbrief/MediaPickerSheet';
import { pickedPhotoFromAsset } from '../../../creator/briefs/slides/photo-picker';
import { persistPick } from '../../../creator/briefs/drafts';
import { videoAsset } from '../../../creator/studio/capture/media-assets';
import { PermissionGate } from '../../../creator/studio/capture/PermissionGate';
import { COUNTDOWN_OPTIONS, MAX_CLIP_MS, VIDEO_BITRATE, type CountdownSeconds } from '../../../creator/studio/capture/constants';
import { useCapturePermissions } from '../../../creator/studio/capture/useCapturePermissions';
import { useRecorder, type TakeCam } from '../../../creator/studio/capture/useRecorder';
import { TakeCamera, type TakeCameraHandle } from '../../../../modules/take-camera';
import { Button, Icon, Press, Sheet, tap, type IconName } from '../../../v2';
import { dialog } from '../../../v2/Dialog';
import { toast } from '../../../v2/Toast';
import { StTextBlock } from '../../../v2/StTextView';
import { prewarmPostCaption } from '../../../../lib/post-caption';
import { CaptionCard } from '../CaptionCard';
import { SentOverlay } from '../SentOverlay';
import { StageItem } from '../slideshow/StageItem';
import { MAX_SIZE, MIN_SIZE, TextMode } from '../slideshow/TextMode';
import { ClipLoop } from './ClipReview';
import { latestLibraryThumb, pickFromCameraRoll } from './library';
import { useMediaAspect } from '../../../../lib/media-aspect';
import { clock, gsPlacement, guidedOrder, loadRecordDraft, recordDraftClearedSince, saveRecordDraft, secs, type RecordClip, type RecordDraft, type RecordMode } from './model';

const RED = editor.tiktok;
/** The words to say: the biggest of these sizes (font, line height) that keeps the line this short, so the card stays off the face. */
const SAY_SIZES = [[22, 30], [20, 27], [18, 24], [16, 22]] as const;
const SAY_MAX_H = 180;
/** A flip re-sets the camera and nothing reports when it is done: a take may start this long after one (plus the arm wait). */
const FLIP_SETTLE_MS = 200;
/** After a flip or a camera start, the torch is turned on again this long after: past the camera's own change. */
const TORCH_REARM_MS = 250;
/** The front light: how white the screen goes over the picture. */
const LIGHT_WASH = 0.82;
const SHADOW = { textShadowColor: editor.k50, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 } as const;

/** Milliseconds into the live take. Only the small piece that shows the time re-renders, never the camera screen. */
function useElapsed(startedAt: number | null, every = 100): number {
  const [ms, setMs] = useState(0);
  useEffect(() => {
    if (startedAt === null) return;
    const t = setInterval(() => setMs(Date.now() - startedAt), every);
    return () => {
      clearInterval(t);
      setMs(0);
    };
  }, [startedAt, every]);
  return startedAt === null ? 0 : ms;
}

/** The time at the top: the post so far, counting up through the live take. */
function RecTime({ startedAt, rec, baseS, limitS, top }: { startedAt: number | null; rec: boolean; baseS: number; limitS: number; top: number }) {
  const t = useElapsed(startedAt) / 1000;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', alignSelf: 'center', top, height: 26, paddingLeft: rec ? 8 : 10, paddingRight: 10, borderRadius: 999, backgroundColor: editor.k45, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {rec ? <View style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: RED }} /> : null}
      <Text style={{ fontSize: 13, lineHeight: 26, fontWeight: '700', color: editor.white, fontVariant: ['tabular-nums'] }}>
        {limitS > 0 ? clock(t) : clock(baseS + t)}
        {limitS > 0 ? <Text style={{ color: editor.w60 }}>{` / ${clock(limitS)}`}</Text> : null}
      </Text>
    </View>
  );
}

/** Seconds one lap of the ring stands for: the smallest that still has room for the post so far. */
const RING_LAPS = [15, 30, 60, 120, 180, 300, 600, 1200, 1800, 3600];
const RING_R = 39.5;
const RING_LEN = 2 * Math.PI * RING_R;
/** The white mark where a clip ends, in degrees of the ring. */
const RING_MARK = 2.6;

/**
 * The ring round the record button. A timed clip fills it once over its limit.
 * Anything else: the post so far in red, growing with the live take, with a
 * white mark where each clip ends.
 */
function TakeRing({ segs, startedAt, limitS }: { segs: number[]; startedAt: number | null; limitS: number }) {
  const t = useElapsed(startedAt, 50) / 1000;
  const ends = limitS > 0 ? [] : segs.reduce<number[]>((all, sec) => [...all, (all[all.length - 1] ?? 0) + sec], []);
  const totalS = (ends[ends.length - 1] ?? 0) + t;
  const lapS = limitS > 0 ? limitS : (RING_LAPS.find((lap) => totalS < lap) ?? totalS);
  const frac = lapS > 0 ? Math.min(1, totalS / lapS) : 0;
  if (frac <= 0) return null;
  return (
    <Svg pointerEvents="none" width={84} height={84} viewBox="0 0 84 84" style={{ position: 'absolute', left: -5, top: -5 }}>
      <Circle cx={42} cy={42} r={RING_R} stroke={RED} strokeWidth={5} fill="none" strokeDasharray={`${RING_LEN * frac} ${RING_LEN}`} rotation={-90} origin="42, 42" />
      {ends.map((end, i) => (
        <Circle key={i} cx={42} cy={42} r={RING_R} stroke={editor.white} strokeWidth={5} fill="none" strokeDasharray={`${(RING_LEN * RING_MARK) / 360} ${RING_LEN}`} rotation={-90 + Math.min(1, end / lapS) * 360 - RING_MARK} origin="42, 42" />
      ))}
    </Svg>
  );
}

/** How far through a green screen video the take is. */
function GsBar({ startedAt, limitS }: { startedAt: number | null; limitS: number }) {
  const t = useElapsed(startedAt) / 1000;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 12, right: 12, top: 4, height: 3, borderRadius: 2, backgroundColor: editor.w25, overflow: 'hidden' }}>
      <View style={{ height: '100%', width: `${(limitS > 0 ? Math.min(1, t / limitS) : 0) * 100}%`, backgroundColor: editor.white }} />
    </View>
  );
}

/**
 * The words to say, at the top of the frame beside the lens. The whole line shows for the whole take and is never cut:
 * a line too long for the card at one size takes the next size down, and at the smallest the card grows instead.
 *
 * Nothing about it moves while it is read. The size is worked out out of sight (the line is laid out at every size at
 * once, unseen), and the card only ever draws a line at the size already chosen for it: no fade in, no step from one
 * size to the next, and the line before stays up until the next one is ready, so the card never blinks between clips.
 */
function SayCard({ text, top }: { text: string; top: number }) {
  const [shown, setShown] = useState<{ text: string; step: number } | null>(null);
  const heights = useRef<{ text: string; h: (number | undefined)[] }>({ text, h: [] });
  if (heights.current.text !== text) heights.current = { text, h: [] };
  const measured = (i: number, h: number) => {
    const m = heights.current;
    if (m.text !== text) return;
    m.h[i] = h;
    if (SAY_SIZES.some((_, k) => m.h[k] === undefined)) return;
    const fit = m.h.findIndex((v) => (v ?? 0) <= SAY_MAX_H + 1);
    const step = fit === -1 ? SAY_SIZES.length - 1 : fit;
    setShown((cur) => (cur && cur.text === text && cur.step === step ? cur : { text, step }));
  };
  const box = { position: 'absolute' as const, left: 52, right: 56, top, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16 };
  return (
    <>
      {shown?.text === text ? null : (
        <View pointerEvents="none" style={[box, { opacity: 0 }]}>
          {SAY_SIZES.map(([size, line], i) => (
            <Text key={i} onLayout={(e) => measured(i, e.nativeEvent.layout.height)} style={{ position: i ? 'absolute' : 'relative', left: i ? 14 : undefined, right: i ? 14 : undefined, top: i ? 8 : undefined, fontSize: size, lineHeight: line, fontWeight: '700' }}>
              {text}
            </Text>
          ))}
        </View>
      )}
      {shown ? (
        <View pointerEvents="none" style={[box, { backgroundColor: editor.k55 }]}>
          <Text style={{ fontSize: SAY_SIZES[shown.step][0], lineHeight: SAY_SIZES[shown.step][1], fontWeight: '700', color: editor.white }}>{shown.text}</Text>
        </View>
      ) : null}
    </>
  );
}

/** The seconds of the take being filmed, on its tile. */
function LiveSecs({ startedAt, size }: { startedAt: number | null; size: number }) {
  const ms = useElapsed(startedAt);
  return <Text style={[TILE_TEXT, { fontSize: size, color: editor.white }]}>{secs(ms)}</Text>;
}
const TILE_TEXT = { lineHeight: 14, fontWeight: '700', fontVariant: ['tabular-nums'], textShadowColor: editor.k70, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 } as const;

export interface RecordScreenProps {
  mode: RecordMode;
  brief: Brief | null;
  /** The creator's copy of a Long Text post; it can arrive after the camera opens. */
  initialText?: string;
  /** Local draft key: the brief id, or a free key. */
  draftKey: string;
  /** A video picked from the library arrives as the first clip. */
  initialClip?: MediaAsset | null;
  onClose: () => void;
  /** Hand the kept clips to the editor. */
  onNext: (clips: RecordClip[], draft: RecordDraft) => Promise<void> | void;
  /** Long Text: send from the caption sheet. `placed` is the text where the creator put it, null where Noni laid it out. Resolves once the server has it. */
  onSubmit: (clips: RecordClip[], text: string, placed: StText | null, caption?: string) => Promise<void>;
  /** Long Text: the post its caption is written for, made when the caption sheet opens. */
  ensurePost?: (draftAssignmentId: string | null) => Promise<{ id: string; caption?: string | null }>;
  companyId?: string | null;
  /** After the Sent moment. */
  onSent: () => void;
  /** Each kept clip, for the server side draft: the post it went to and where the upload landed. */
  onClip?: (clip: RecordClip, assignmentId: string | null) => Promise<{ assignmentId: string | null; storagePath: string | null }>;
  /** From scratch: photos picked from the camera roll, in the order tapped. They open as a slideshow. */
  onPhotos?: (photos: PickedPhoto[]) => void;
}

export function RecordScreen({ mode, brief, initialText = '', draftKey, initialClip = null, onClose, onNext, onSubmit, ensurePost, companyId, onSent, onClip, onPhotos }: RecordScreenProps) {
  const insets = useSafeAreaInsets();
  const { width: W, height: SH } = useWindowDimensions();
  useKeepAwake();
  const permissions = useCapturePermissions();
  const cameraRef = useRef<TakeCam | null>(null);
  const expoCam = useCallback((cam: CameraView | null) => {
    cameraRef.current = cam;
  }, []);
  // The app's own camera, behind the two calls a take needs.
  const ownCam = useCallback((cam: TakeCameraHandle | null) => {
    cameraRef.current = cam ? { recordAsync: () => cam.record(), stopRecording: () => void cam.stop().catch(() => undefined) } : null;
  }, []);
  const guided = mode === 'guided' && !!brief?.clips?.length;
  const lines = useMemo(() => (guided ? (brief?.clips ?? []) : []), [guided, brief]);
  const n = lines.length;
  const seven = guided && brief?.type === 'Long Text';
  /** The app's own camera. It always takes the mic, so a silent Long Text clip is not filmed on it. */
  const OwnCamera = seven ? null : TakeCamera;

  const [draft, setDraft] = useState<RecordDraft | null>(null);
  const [facing, setFacing] = useState<CameraType>('front');
  const [cameraReadyAt, setCameraReadyAt] = useState<number | null>(null);
  const [script, setScript] = useState(false);
  const [gsPick, setGsPick] = useState(false);
  const [editText, setEditText] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [post, setPost] = useState<{ id: string; caption?: string | null } | null>(null);
  const captionText = useRef<string | undefined>(undefined);
  const [ltGuides, setLtGuides] = useState({ v: false, h: false });
  const ltPinch = useRef(0);
  const [busy, setBusy] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState(0);
  const [flash, setFlash] = useState(false);
  const [countdown, setCountdown] = useState<CountdownSeconds>(0);
  const [counting, setCounting] = useState<number | null>(null);
  const [nextAsked, setNextAsked] = useState(false);
  const [libThumb, setLibThumb] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  /** A flip asked for and waiting for the camera to be free; `resume` starts the next take once it has turned. */
  const [swap, setSwap] = useState<{ resume: boolean } | null>(null);
  const [resume, setResume] = useState(false);
  // The editor opens on top of this screen: the camera and the mic are let go until it is back in front.
  const focused = useIsFocused();
  const draftRef = useRef<RecordDraft | null>(null);

  // Restore the local draft, seed the Long Text words and a library pick.
  useEffect(() => {
    let live = true;
    void loadRecordDraft(draftKey).then((d) => {
      if (!live) return;
      const base: RecordDraft = d ?? { clips: [], gsMap: {}, myText: '', ci: 0, assignmentId: null };
      if (initialClip && !base.clips.some((c) => c?.asset.localUri === initialClip.localUri)) base.clips = [...base.clips, { slot: base.clips.length, asset: initialClip, gs: null }];
      draftRef.current = base;
      saveRecordDraft(draftKey, base);
      setDraft(base);
      // Takes from another day, opened from scratch: carry on with them or start clean.
      if (d && mode === 'free' && !initialClip && d.clips.some(Boolean)) {
        dialog.alert('Continue your draft?', undefined, [
          {
            text: 'Start over',
            style: 'destructive',
            onPress: () => {
              const fresh: RecordDraft = { clips: [], gsMap: {}, myText: '', ci: 0, assignmentId: null };
              draftRef.current = fresh;
              saveRecordDraft(draftKey, fresh);
              setDraft(fresh);
            },
          },
          { text: 'Continue', style: 'cancel' },
        ]);
      }
    });
    return () => {
      live = false;
    };
  }, [draftKey, initialClip, mode]);

  /**
   * Every change to the draft: the ref is the truth, so a take that lands
   * between two renders (or after the screen is gone) is built on the latest
   * draft and written to the phone straight away, never on a stale copy.
   */
  const [openedAt] = useState(() => Date.now());
  const update = useCallback(
    (fn: (d: RecordDraft) => RecordDraft) => {
      const d = draftRef.current;
      if (!d) return;
      const next = fn(d);
      if (next === d) return;
      draftRef.current = next;
      // Next or Submit cleared this draft: a clip upload landing afterwards must not write it back.
      if (!recordDraftClearedSince(draftKey, openedAt)) saveRecordDraft(draftKey, next);
      setDraft(next);
    },
    [draftKey, openedAt],
  );

  const ci = draft?.ci ?? 0;
  const done = useMemo(() => draft?.clips ?? [], [draft]);
  const gsMap = useMemo(() => draft?.gsMap ?? {}, [draft]);
  // The creator's own edit wins; until they make one it is their copy of the master.
  const myText = draft?.myTextSet ? draft.myText : draft?.myText || initialText;
  const draftPostId = draft?.assignmentId;
  useEffect(() => {
    if (seven && draftPostId && done.some(Boolean) && myText.trim()) prewarmPostCaption(draftPostId, { onScreen: [myText] });
  }, [seven, draftPostId, done, myText]);
  // The Long Text on the camera: where the creator put it, or laid out to fit until they move, size or style it.
  const ltText: StText | null = seven && (editText || /\S/.test(myText)) ? (draft?.lt ? { ...draft.lt, text: myText } : { ...longTextOverlay(myText), text: myText }) : null;
  // Guided: the slots in playing order. Below n they are the template's clips; an extra clip filmed in between has a slot from n up.
  const order = useMemo(() => (guided ? guidedOrder(draft, n) : []), [guided, draft, n]);
  const extra = guided && ci >= n;
  const gIdx = guided ? ci : done.length;
  const curLine = guided ? (lines[ci] ?? null) : null;
  // A green clip the manager gave no background still lets the creator pick one.
  const ownGs = !guided || (brief?.type === 'Greenscreen' && !curLine?.gs);
  const gsCur: GsMedia | null = curLine?.green ? (curLine.gs ?? null) : (gsMap[gIdx] ?? null);
  const greenOn = !!curLine?.green || !!gsMap[gIdx];
  const timed = seven || gsCur?.kind === 'video';
  const limitS = seven ? LONG_TEXT_SECONDS : gsCur?.kind === 'video' ? gsCur.dur : 0;

  /** A change to the Long Text. Typing alone keeps Noni's layout, so the size still follows the length; anything else pins it. */
  const setLt = (next: StText) => {
    const cur = ltText;
    const styled = !!cur && (next.size !== cur.size || next.x !== cur.x || next.y !== cur.y || next.style !== cur.style || next.font !== cur.font || next.color !== cur.color || next.align !== cur.align || next.spans.length > 0);
    update((d) => ({ ...d, myText: next.text, myTextSet: true, lt: d.lt || styled ? next : null }));
  };

  const handleAsset = (asset: MediaAsset) => {
    const d = draftRef.current;
    if (!d) return;
    const slot = guided ? d.ci : d.clips.length;
    const clip: RecordClip = { slot, asset, gs: guided && lines[slot]?.green ? (lines[slot].gs ?? null) : (d.gsMap[slot] ?? null) };
    update((x) => {
      const clips = Array.from(x.clips, (c) => c ?? null);
      while (clips.length < slot) clips.push(null);
      clips[slot] = clip;
      // A green screen picked for one clip stays on for the next, until it is taken off.
      const carried = !guided && x.gsMap[slot] && !x.gsMap[slot + 1] ? { ...x.gsMap, [slot + 1]: x.gsMap[slot] } : x.gsMap;
      return { ...x, clips, gsMap: carried };
    });
    if (onClip) {
      void onClip(clip, d.assignmentId).then(({ assignmentId, storagePath }) => {
        update((x) => {
          // Only the take that was uploaded gets the path: a retake since then is a different file.
          const at = x.clips.findIndex((c) => c?.asset.id === asset.id);
          const clips = storagePath && at >= 0 ? x.clips.map((c, i) => (i === at && c ? { ...c, asset: { ...c.asset, storagePath } } : c)) : x.clips;
          const post = assignmentId && assignmentId !== x.assignmentId ? assignmentId : x.assignmentId;
          return clips === x.clips && post === x.assignmentId ? x : { ...x, clips, assignmentId: post };
        });
      });
    }
    // On to the clip that plays next.
    const ord = guided ? guidedOrder(d, n) : [];
    const after = ord[ord.indexOf(slot) + 1];
    if (guided && after !== undefined) setTimeout(() => update((x) => (x.ci === slot ? { ...x, ci: after } : x)), 350);
  };

  const recorder = useRecorder({ cameraRef, cameraReadyAt, onAsset: handleAsset });
  // What the screen shows follows the taps; the camera catches up behind it.
  // A flip mid take is one recording to the person filming: the screen stays on it while the camera turns.
  const rec = recorder.live || !!swap?.resume || resume;
  /** A take stopped on screen whose file is still being closed or read. */
  const saving = recorder.pending > 0 || (recorder.phase === 'recording' && !recorder.live);

  // Light, back camera: the torch, in the picture and the take. expo-camera only turns it on when the prop changes,
  // and a flip (new lens) or the camera starting again (back from the editor) leaves it off while the prop still
  // says on. So after each of those it is held off a moment, then turned on again, behind the camera's own change.
  const torchFor = `${facing}|${focused}|${cameraReadyAt}`;
  const [torchArmed, setTorchArmed] = useState<string | null>(null);
  useEffect(() => {
    const t0 = setTimeout(() => setTorchArmed(torchFor), TORCH_REARM_MS);
    return () => clearTimeout(t0);
  }, [torchFor]);
  const torch = flash && facing === 'back';
  // Light, front camera: no torch there, so the screen lights the face while a take runs, a flip mid take included.
  const lit = flash && facing === 'front' && rec;
  useEffect(() => {
    if (!lit) return;
    let gone = false;
    let prev: number | null = null;
    void (async () => {
      try {
        const now = await Brightness.getBrightnessAsync();
        if (gone) return;
        prev = now;
        await Brightness.setBrightnessAsync(1);
      } catch {
        // The white still lights the face at the brightness the phone is at.
      }
    })();
    return () => {
      gone = true;
      if (prev !== null) Brightness.setBrightnessAsync(prev).catch(() => undefined);
    };
  }, [lit]);

  // Timed clips stop themselves at the limit; on the app's own camera so does a take at the longest a clip may be.
  const stop = recorder.stop;
  const stopAtS = timed && limitS > 0 ? limitS : OwnCamera ? MAX_CLIP_MS / 1000 : 0;
  useEffect(() => {
    if (recorder.startedAt === null || stopAtS <= 0) return;
    const t = setTimeout(stop, Math.max(0, stopAtS * 1000 - (Date.now() - recorder.startedAt)));
    return () => clearTimeout(t);
  }, [recorder.startedAt, stopAtS, stop]);

  // First frames for the strip, each asked for once.
  const thumbAsked = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    for (const c of done) {
      const uri = c?.asset.localUri;
      if (!c || !uri || thumbAsked.current.has(c.asset.id)) continue;
      thumbAsked.current.add(c.asset.id);
      VideoThumbnails.getThumbnailAsync(uri, { time: 0, quality: 0.4 }).then(
        (t) => mounted.current && setThumbs((m) => ({ ...m, [c.asset.id]: t.uri })),
        () => undefined,
      );
    }
  }, [done]);

  // A take in flight is never thrown away by leaving: back waits for it.
  const navigation = useNavigation();
  const locked = rec || saving;
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !locked });
    if (!locked) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [navigation, locked]);

  const kept = done.filter((c): c is RecordClip => !!c);
  // Every clip of the post in seconds, a take still being saved included, so the time and the ring never step back.
  const flyingMs = recorder.flyingMs;
  const segs = useMemo(() => [...done.filter((c): c is RecordClip => !!c).map((c) => c.asset.durationMs ?? 0), ...flyingMs].map((ms) => ms / 1000), [done, flyingMs]);
  const total = segs.reduce((a, sec) => a + sec, 0);
  const allDone = guided ? lines.every((_, i) => !!done[i]) : kept.length > 0;
  const sayText = guided && !seven ? (curLine?.text ?? '').trim() : '';

  const full = !guided && kept.length + recorder.pending >= MAX_BLOCKS;
  const start = () => {
    // A flip in hand turns the camera first.
    if (cameraReadyAt === null || recorder.phase === 'starting' || swap) return;
    // A guided clip lands in its slot before the next one starts; from scratch the next take can start at once.
    if (guided && saving) return;
    tap();
    if (counting !== null) return setCounting(null);
    if (full) return toast.show(`A post holds ${MAX_BLOCKS} clips`);
    if (countdown > 0) return setCounting(countdown);
    recorder.start();
  };
  // The count in: one tick a second, then the take starts on its own. A tap on the button calls it off.
  const startNow = recorder.start;
  useEffect(() => {
    if (counting === null) return;
    if (counting <= 0) {
      const t0 = setTimeout(() => {
        setCounting(null);
        startNow();
      }, 0);
      return () => clearTimeout(t0);
    }
    const t1 = setTimeout(() => {
      tap();
      setCounting((c) => (c === null ? null : c - 1));
    }, 1000);
    return () => clearTimeout(t1);
  }, [counting, startNow]);

  // Pinch to zoom, from the zoom the pinch began at.
  const zoomRef = useRef({ base: 0, now: 0 });
  useEffect(() => {
    zoomRef.current.now = zoom;
  }, [zoom]);
  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .runOnJS(true)
        .onStart(() => {
          zoomRef.current.base = zoomRef.current.now;
        })
        .onUpdate((e) => {
          const next = Math.max(0, Math.min(1, zoomRef.current.base + (e.scale - 1) * 0.35));
          if (Math.abs(next - zoomRef.current.now) > 0.004) setZoom(next);
        }),
    [],
  );

  const dropClip = (at: number) => {
    const d = draftRef.current;
    if (!d?.clips[at]) return;
    tap();
    update((x) => {
      const clips = x.clips.slice();
      if (guided) clips[at] = null;
      else clips.splice(at, 1);
      if (guided && at >= n) {
        // An extra clip goes with its take: the clip that played after it is in hand.
        const ord = guidedOrder(x, n);
        const i = ord.indexOf(at);
        const left = ord.filter((sl) => sl !== at);
        return { ...x, clips, order: left, ci: left[Math.min(i, left.length - 1)] ?? 0 };
      }
      return { ...x, clips: clips.map((c, i) => (c && !guided ? { ...c, slot: i } : c)), ci: guided ? at : x.ci };
    });
  };
  /** Guided: one more clip of the creator's own, between two of the template's. It lands before the clip in hand, or after it once that one is filmed. */
  const addExtra = () => {
    const d = draftRef.current;
    if (!d || !guided) return;
    const ord = guidedOrder(d, n);
    // An empty extra is already waiting to be filmed.
    if (d.ci >= n && !d.clips[d.ci]) return;
    if (ord.length >= MAX_BLOCKS) return toast.show(`A post holds ${MAX_BLOCKS} clips`);
    tap();
    const id = Math.max(n, d.clips.length, ...ord.map((sl) => sl + 1));
    const at = Math.max(0, ord.indexOf(d.ci));
    const ins = d.clips[d.ci] ? at + 1 : at;
    update((x) => ({ ...x, order: [...ord.slice(0, ins), id, ...ord.slice(ins)], ci: id }));
  };
  /** Guided: another clip picked from the strip. An extra never filmed goes away. */
  const pickSlot = (slot: number) =>
    update((x) => {
      const ord = guidedOrder(x, n);
      const left = ord.filter((sl) => sl < n || sl === slot || !!x.clips[sl]);
      return { ...x, ci: slot, ...(left.length !== ord.length || x.order ? { order: left } : {}) };
    });
  // Retake is the clip in hand, or the one just filmed when auto advance has already moved on to an empty slot.
  const lastFilmed = (() => {
    for (let i = order.indexOf(ci) - 1; i >= 0; i--) if (done[order[i]]) return order[i];
    return -1;
  })();
  const retakeAt = guided ? (done[ci] ? ci : lastFilmed) : kept.length - 1;
  const retake = () => {
    if (retakeAt < 0 || saving) return;
    const at = retakeAt;
    dialog.alert(guided ? 'Discard this clip?' : 'Discard last clip?', undefined, [
      { text: 'Discard', style: 'destructive', onPress: () => dropClip(at) },
      { text: 'Keep', style: 'cancel' },
    ]);
  };
  const finish = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      if (seven) {
        // The text is the post: one with none yet asks for it first.
        if (!/\S/.test(myText)) {
          setEditText(true);
          return;
        }
        // Watched back under its words; the caption is the last look before it goes.
        setSendOpen(true);
        if (!post && ensurePost) void ensurePost(draft.assignmentId).then(setPost).catch(() => undefined);
      } else {
        // The clips as they are now, not as they were when this screen last drew.
        const now = draftRef.current ?? draft;
        await onNext(now.clips.filter((c): c is RecordClip => !!c), now);
      }
    } catch (e) {
      toast.error(e instanceof Error ? `Could not continue. ${e.message}` : 'Could not continue', { label: 'Retry', onPress: () => void finishRef.current() });
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (sending) return;
    tap();
    setSending(true);
    try {
      await onSubmit(kept, myText, draftRef.current?.lt ?? null, captionText.current);
      setSendOpen(false);
      setSent(true);
      setTimeout(onSent, 1500);
    } catch (e) {
      toast.error(e instanceof Error ? `Could not send. ${e.message}` : 'Could not send. Try again.');
    } finally {
      setSending(false);
    }
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });

  // Flip. The app's own camera turns under the take, which keeps recording. On expo-camera the camera cannot turn
  // with a file open, so mid take the take ends here, the camera turns and the next take starts by itself: two clips
  // that play back to back. There a guided or timed clip is one take, so it only flips between takes.
  const flip = () => {
    if (swap || resume || counting !== null || sevenClip || !granted) return;
    if (OwnCamera) {
      tap();
      setFacing((f) => (f === 'front' ? 'back' : 'front'));
      return;
    }
    if (recorder.live) {
      if (guided || timed || kept.length + flyingMs.length + 1 >= MAX_BLOCKS) return;
      tap();
      setSwap({ resume: true });
      recorder.stop();
      return;
    }
    tap();
    setSwap({ resume: false });
  };
  // The camera is free (the last file is closed): turn it. It reports ready only once, when it first opens, so the
  // next take is armed on the clock instead.
  const cameraFree = recorder.phase === 'idle';
  useEffect(() => {
    if (!swap || !cameraFree) return;
    const t0 = setTimeout(() => {
      setFacing((f) => (f === 'front' ? 'back' : 'front'));
      setCameraReadyAt(Date.now() + FLIP_SETTLE_MS);
      setSwap(null);
      if (swap.resume) setResume(true);
    }, 0);
    return () => clearTimeout(t0);
  }, [swap, cameraFree]);
  useEffect(() => {
    if (!resume) return;
    const t0 = setTimeout(() => {
      setResume(false);
      startNow(1);
    }, 0);
    return () => clearTimeout(t0);
  }, [resume, startNow]);
  /** The stop tap: it also calls off a take that was about to start after a flip. */
  const stopTake = () => {
    setSwap((x) => (x ? { resume: false } : x));
    setResume(false);
    recorder.stop();
  };
  const flipRef = useRef(flip);
  useEffect(() => {
    flipRef.current = flip;
  });
  // On the picture: pinch to zoom, double tap to flip.
  const onPicture = useMemo(
    () =>
      Gesture.Simultaneous(
        pinch,
        Gesture.Tap()
          .numberOfTaps(2)
          .maxDelay(260)
          .runOnJS(true)
          .onStart(() => flipRef.current()),
      ),
    [pinch],
  );

  // The check: straight on to the editor. A take still landing is waited for, then it goes by itself.
  const next = () => {
    if (saving && !seven) return setNextAsked(true);
    void finish();
  };
  useEffect(() => {
    if (!nextAsked || saving) return;
    const t0 = setTimeout(() => {
      setNextAsked(false);
      void finishRef.current();
    }, 0);
    return () => clearTimeout(t0);
  }, [nextAsked, saving]);

  // The camera roll, from the corner tile: videos join the clips and open the editor, photos open as a slideshow.
  const library = !!onPhotos && !guided && !brief;
  useEffect(() => {
    if (!library) return;
    let live = true;
    void latestLibraryThumb().then((uri) => live && setLibThumb(uri));
    return () => {
      live = false;
    };
  }, [library]);
  const pickLibrary = async () => {
    if (picking || rec || saving) return;
    setPicking(true);
    try {
      const picked = await pickFromCameraRoll();
      void latestLibraryThumb().then((uri) => mounted.current && setLibThumb(uri));
      if (!picked) return;
      if ('denied' in picked) {
        toast.error('Allow photo access to add from your camera roll.', picked.settings ? { label: 'Settings', onPress: () => void Linking.openSettings() } : undefined);
        return;
      }
      if (picked.videos.length > 0) {
        if (picked.photos.length > 0) toast.show('Photos left out');
        const assets = await Promise.all(picked.videos.map((v) => videoAsset(v.uri, Math.round(v.duration ?? 0), v.width > 0 && v.height > 0 ? { width: v.width, height: v.height } : null)));
        assets.slice(0, Math.max(0, MAX_BLOCKS - kept.length)).forEach(handleAsset);
        await finishRef.current();
        return;
      }
      const photos = await Promise.all(picked.photos.map((a) => persistPick(pickedPhotoFromAsset(a))));
      if (photos.length > 0) onPhotos?.(photos);
    } catch {
      toast.error('Could not open your camera roll. Try again.');
    } finally {
      if (mounted.current) setPicking(false);
    }
  };

  // Record button: the inner disc shrinks to a square while recording; a red ring fills on timed clips.
  const inner = useSharedValue(64);
  useEffect(() => {
    inner.set(withTiming(rec ? 30 : 64, { duration: 140, easing: motion.sheetEase }));
  }, [rec, inner]);
  const innerStyle = useAnimatedStyle(() => ({ width: inner.get(), height: inner.get(), borderRadius: rec ? 8 : 999 }));

  const scriptY = useSharedValue(1);
  useEffect(() => {
    scriptY.set(withTiming(script ? 0 : 1, { duration: 320, easing: motion.sheetEase }));
  }, [script, scriptY]);
  const scriptStyle = useAnimatedStyle(() => ({ transform: [{ translateY: scriptY.get() * 520 }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: 1 - scriptY.get() }));

  // Guided: the words to say take the top of the frame, so a title only shows on a clip with none.
  const title = guided
    ? seven
      ? `${LONG_TEXT_SECONDS} second clip`
      : sayText
        ? ''
        : extra
          ? 'Your own clip'
          : `Clip ${ci + 1} of ${n}`
    : (brief?.title ?? '');
  // The green screen picture at its own shape, where the edit puts it.
  const gsShape = useMediaAspect(gsCur ? (gsCur.kind === 'video' ? gsCur.poster : gsCur.src) : null, 0.8);
  const gsAt = gsPlacement(gsShape);

  // The frame that posts: 9:16, as wide as the screen, under the status bar. A phone too short for that fills the screen instead.
  const FH = Math.min(SH, (W * 16) / 9);
  const FW = (FH * 9) / 16;
  const frameLeft = (W - FW) / 2;
  const frameTop = Math.max(0, Math.min(insets.top, SH - FH));
  const frameRadius = frameTop > 0 ? 18 : 0;
  // What is left under the frame, above the home bar, holds the camera roll tile when there is room for it.
  const barRoom = SH - frameTop - FH - insets.bottom;
  const tileInBar = barRoom >= 48;
  // Inside the frame the status bar only matters when the frame runs under it.
  const pad = Math.max(8, insets.top - frameTop + 4);
  const padBottom = Math.max(20, insets.bottom - (SH - frameTop - FH) + 16);

  const idle = !rec && counting === null;
  const granted = permissions.state === 'granted';
  const canRetake = idle && retakeAt >= 0;
  const canNext = idle && (allDone || (!guided && recorder.pending > 0));
  const sevenClip = seven && allDone && !rec ? (kept[0] ?? null) : null;
  const showLibrary = library && idle && granted && (tileInBar || kept.length === 0);
  // Guided tiles share the width, so a long post still shows whole with nothing to scroll.
  const canExtra = guided && !seven;
  const tiles = order.length + (canExtra ? 1 : 0);
  const tileW = Math.max(22, Math.min(44, Math.floor((FW - 32 - Math.max(0, tiles - 1) * 6) / Math.max(1, tiles))));
  const tileH = Math.round(tileW * 1.32);
  const tileFont = tileW < 32 ? 9 : 11;
  // From scratch and outlines: one tile per clip with its seconds, the take being filmed counting on the last. The newest that fit.
  const FREE_W = 40;
  const freeRoom = Math.max(1, Math.floor((FW - 32 + 6) / (FREE_W + 6)));
  const freeTiles = guided
    ? []
    : [...kept.map((c) => ({ key: c.asset.id, ms: c.asset.durationMs ?? 0, thumb: thumbs[c.asset.id] ?? null, live: false })), ...flyingMs.map((ms, i) => ({ key: `fly-${i}`, ms, thumb: null as string | null, live: false })), ...(rec ? [{ key: 'live', ms: 0, thumb: null as string | null, live: true }] : [])].slice(-freeRoom);

  const railBtn = (label: string, icon: IconName, on: boolean, onPress: () => void, note?: string) => (
    <Press key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={onPress} style={{ width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 38, height: 38, borderRadius: 999, backgroundColor: on ? editor.white : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={28} color={on ? editor.black : editor.white} style={on ? undefined : SHADOW} />
      </View>
      {note ? <Text style={[{ fontSize: 11, lineHeight: 13, fontWeight: '700', color: editor.white, marginTop: 2 }, SHADOW]}>{note}</Text> : null}
    </Press>
  );
  const libraryTile = (
    <Press accessibilityRole="button" accessibilityLabel="Camera roll" disabled={picking} onPress={() => void pickLibrary()} style={{ width: 42, height: 42, borderRadius: 10, borderWidth: 2, borderColor: editor.white, backgroundColor: editor.tile, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      {libThumb ? <Image source={{ uri: libThumb }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {picking ? <ActivityIndicator size="small" color={editor.white} /> : !libThumb ? <Icon name="photo_library" size={22} color={editor.white} /> : null}
    </Press>
  );

  return (
    <View style={{ flex: 1, backgroundColor: lit ? editor.white : editor.black }}>
      <View style={{ position: 'absolute', left: frameLeft, top: frameTop, width: FW, height: FH, borderRadius: frameRadius, overflow: 'hidden', backgroundColor: editor.black }}>
        {granted ? (
          OwnCamera ? (
            <OwnCamera ref={ownCam} style={StyleSheet.absoluteFill} facing={facing} zoom={zoom} torch={torch} active={focused} bitrate={VIDEO_BITRATE} onReady={() => setCameraReadyAt(Date.now())} onError={(e) => toast.error(`The camera did not start. ${e.nativeEvent.message}`)} />
          ) : (
            // Stabilisation stays off: turning it on as a take starts re-sets the camera, which stalls the picture and zooms the recording in past what the frame shows.
            <CameraView ref={expoCam} style={StyleSheet.absoluteFill} facing={facing} mode="video" mute={seven} mirror={facing === 'front'} zoom={zoom} enableTorch={torch && torchArmed === torchFor} videoQuality="1080p" videoBitrate={VIDEO_BITRATE} videoStabilizationMode="off" active={focused} onCameraReady={() => setCameraReadyAt(Date.now())} onMountError={(e) => toast.error(`The camera did not start. ${e.message}`)} />
          )
        ) : permissions.state === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <ActivityIndicator color={editor.white} />
          </View>
        ) : (
          <PermissionGate permissions={permissions} />
        )}

        {/* The one Long Text take, playing back under its words once it is filmed. */}
        {sevenClip?.asset.localUri ? <ClipLoop key={sevenClip.asset.id} uri={sevenClip.asset.localUri} /> : null}

        {/* The front light: the whole screen goes white, with the picture faint under it so the face is still in sight. */}
        {lit ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: editor.white, opacity: LIGHT_WASH }]} /> : null}

        {/* Pinch anywhere on the picture to zoom, double tap to flip. */}
        {granted ? (
          <GestureDetector gesture={onPicture}>
            <View style={StyleSheet.absoluteFill} />
          </GestureDetector>
        ) : null}

        {/* What the post will carry: the green screen picture where the edit puts it, and the clip's words. */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {greenOn && gsCur ? (
            <View style={{ position: 'absolute', left: FW * (gsAt.x - gsAt.width / 2), top: FH * gsAt.y - (FW * gsAt.width) / gsShape / 2, width: FW * gsAt.width, height: (FW * gsAt.width) / gsShape, borderRadius: FW * 0.025, overflow: 'hidden', boxShadow: `0 0 ${FW * 0.04}px ${editor.k40}` }}>
              <MediaFill src={gsCur.kind === 'video' ? (gsCur.poster ?? null) : gsCur.src} />
            </View>
          ) : null}
        </View>
        {greenOn && gsCur?.kind === 'video' ? <GsBar startedAt={recorder.startedAt} limitS={limitS} /> : null}

        {/* The Long Text: tap to type on it, drag to move it, pinch to size it. */}
        {ltText && !editText ? (
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            <View pointerEvents="none" style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1.5, marginLeft: -0.75, backgroundColor: editor.guide, opacity: ltGuides.v ? 1 : 0 }} />
            <View pointerEvents="none" style={{ position: 'absolute', top: '50%', left: 0, right: 0, height: 1.5, marginTop: -0.75, backgroundColor: editor.guide, opacity: ltGuides.h ? 1 : 0 }} />
            <StageItem
              x={ltText.x}
              y={ltText.y}
              size={{ w: FW, h: FH }}
              bin={false}
              disabled={rec || saving || counting !== null}
              onTap={() => setEditText(true)}
              onMove={(at) => setLt({ ...ltText, ...at })}
              onDrag={() => undefined}
              onGuides={setLtGuides}
              onOver={() => undefined}
              onDrop={() => undefined}
              onPinchStart={() => {
                ltPinch.current = ltText.size;
              }}
              onPinch={(k) => {
                const size = Math.round(Math.max(Math.min(MIN_SIZE, ltPinch.current), Math.min(MAX_SIZE, ltPinch.current * k)));
                if (ltPinch.current && size !== ltText.size) setLt({ ...ltText, size });
              }}
            >
              <View style={{ paddingVertical: 6 }}>
                <StTextBlock x={ltText} scale={FW / 300} width={(ltText.w / 100) * FW} />
              </View>
            </StageItem>
          </View>
        ) : null}

        {/* Close, and what is being filmed. */}
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 6, right: 54, top: pad, height: 44, flexDirection: 'row', alignItems: 'center' }}>
          <Press
            accessibilityLabel="Close"
            disabled={locked}
            onPress={() => {
              // The takes stay in the draft on this phone; say so on the way out.
              if (kept.length > 0) toast.show(kept.length === 1 ? 'Clip kept' : 'Clips kept');
              onClose();
            }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: locked ? 0 : 1 }}>
            <Icon name="close" size={28} color={editor.white} style={SHADOW} />
          </Press>
          {title ? <Text numberOfLines={1} style={[{ flex: 1, textAlign: 'center', fontSize: 15, lineHeight: 20, fontWeight: '700', color: editor.white }, SHADOW]}>{title}</Text> : null}
        </View>

        {/* The time: this take while it runs, the post so far between takes. */}
        {seven || !guided ? (
          rec || (!guided && segs.length > 0 && counting === null) ? <RecTime startedAt={recorder.startedAt} rec={rec} baseS={total} limitS={timed ? limitS : 0} top={pad + (title ? 46 : 9)} /> : null
        ) : rec && timed ? (
          // A guided clip shows its seconds on its tile; one timed by a green screen video also shows how long it has, just above the strip.
          <RecTime startedAt={recorder.startedAt} rec baseS={0} limitS={limitS} top={FH - padBottom - 84 - 18 - tileH - 36} />
        ) : null}

        {/* Tools down the right edge: flip, count in, light, green screen. Gone while a take runs. */}
        {idle && granted && !sevenClip ? (
          <View style={{ position: 'absolute', right: 4, top: pad - 2, alignItems: 'center', gap: 4 }}>
            {railBtn('Flip camera', 'sync', false, flip)}
            {railBtn('Timer', 'timer', countdown > 0, () => setCountdown(COUNTDOWN_OPTIONS[(COUNTDOWN_OPTIONS.indexOf(countdown) + 1) % COUNTDOWN_OPTIONS.length]), countdown ? `${countdown}s` : undefined)}
            {railBtn('Light', flash ? 'flash_on' : 'flash_off', flash, () => setFlash((f) => !f))}
            {ownGs ? railBtn(gsMap[gIdx] ? 'Replace green screen' : 'Green screen', 'wallpaper', !!gsMap[gIdx], () => setGsPick(true)) : null}
            {ownGs && gsMap[gIdx] ? (
              <Press accessibilityLabel="Remove green screen" onPress={() => update((d) => { const m = { ...d.gsMap }; delete m[gIdx]; return { ...d, gsMap: m }; })} style={{ width: 30, height: 30, borderRadius: 999, backgroundColor: editor.k45, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="close" size={16} color={editor.white} />
              </Press>
            ) : null}
          </View>
        ) : null}

        {/* The count in. */}
        {counting !== null && counting > 0 ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <Text style={{ fontSize: 120, lineHeight: 132, fontWeight: '800', color: editor.white, textShadowColor: editor.k50, textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 12, fontVariant: ['tabular-nums'] }}>{counting}</Text>
          </View>
        ) : null}

        {sayText ? <SayCard text={sayText} top={pad} /> : null}
        {seven && brief && !allDone && idle ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: 12, right: 60, top: pad + 48, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18, backgroundColor: editor.k55 }}>
            <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: '700', color: editor.white }}>{brief.title}</Text>
            {brief.notes ? <Text numberOfLines={3} style={{ fontSize: 13, lineHeight: 18, color: editor.w75, marginTop: 4 }}>{brief.notes}</Text> : null}
          </View>
        ) : null}
        {/* With no words yet there is nothing on the picture to tap. */}
        {seven && !ltText && idle ? (
          <Press onPress={() => setEditText(true)} style={{ position: 'absolute', alignSelf: 'center', bottom: padBottom + 84 + 18 + 76, height: 32, paddingHorizontal: 14, borderRadius: 999, backgroundColor: editor.w92, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="edit" size={16} color={color.ink} />
            <Text style={{ fontSize: 13, fontWeight: '700', color: color.ink }}>Add text</Text>
          </Press>
        ) : null}
        {!guided && brief && counting === null ? (
          <Press onPress={() => setScript(true)} style={{ position: 'absolute', left: 12, top: pad + 48, height: 30, paddingLeft: 12, paddingRight: 8, borderRadius: 999, backgroundColor: editor.w92, flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: color.blueDeep }}>Brief</Text>
            <Icon name="keyboard_arrow_down" size={18} color={color.blueDeep} />
          </Press>
        ) : null}

        {/* Bottom: the guided clips, then discard, record, check. */}
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingBottom: padBottom }}>
          {guided ? (
            <View style={{ flexDirection: 'row', gap: 6, paddingBottom: 18, alignItems: 'center', justifyContent: 'center' }}>
              {order.map((slot) => {
                const got = done[slot];
                const on = slot === ci;
                const own = slot >= n;
                return (
                  <Press
                    key={slot}
                    accessibilityRole="button"
                    accessibilityLabel={own ? 'Your own clip' : `Clip ${slot + 1}`}
                    accessibilityState={{ selected: on }}
                    disabled={rec || saving || counting !== null}
                    onPress={() => pickSlot(slot)}
                    style={{ width: tileW, height: tileH, borderRadius: 9, overflow: 'hidden', backgroundColor: got ? editor.black : editor.w08, borderWidth: got ? 0 : 1.5, borderColor: editor.w45, borderStyle: 'dashed', boxShadow: on ? `0 0 0 2.5px ${editor.white}` : 'none', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 3 }}>
                    {got && thumbs[got.asset.id] ? <Image source={{ uri: thumbs[got.asset.id] }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
                    {on && rec ? (
                      <LiveSecs startedAt={recorder.startedAt} size={tileFont} />
                    ) : (
                      <Text style={[TILE_TEXT, { fontSize: tileFont, color: editor.white }]}>{got ? secs(got.asset.durationMs ?? 0) : own ? '' : slot + 1}</Text>
                    )}
                  </Press>
                );
              })}
              {canExtra && idle && !saving ? (
                <Press accessibilityRole="button" accessibilityLabel="Add your own clip" onPress={addExtra} style={{ width: tileW, height: tileH, borderRadius: 9, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="add" size={Math.min(24, tileW - 2)} color={editor.white} style={SHADOW} />
                </Press>
              ) : canExtra ? (
                <View style={{ width: tileW, height: tileH }} />
              ) : null}
            </View>
          ) : freeTiles.length > 0 ? (
            <View pointerEvents="none" style={{ flexDirection: 'row', gap: 6, paddingBottom: 18, alignItems: 'center', justifyContent: 'center' }}>
              {freeTiles.map((t) => (
                <View key={t.key} style={{ width: FREE_W, height: 52, borderRadius: 9, overflow: 'hidden', backgroundColor: t.thumb ? editor.black : editor.w16, boxShadow: t.live ? `0 0 0 2.5px ${editor.white}` : 'none', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 3 }}>
                  {t.thumb ? <Image source={{ uri: t.thumb }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
                  {t.live ? <LiveSecs startedAt={recorder.startedAt} size={11} /> : <Text style={[TILE_TEXT, { fontSize: 11, color: editor.white }]}>{secs(t.ms)}</Text>}
                </View>
              ))}
            </View>
          ) : null}
          <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'flex-start', paddingLeft: 4 }}>{showLibrary && !tileInBar ? libraryTile : null}</View>
            {/* The take starts and stops as the finger lands, not when it lifts. */}
            <Press accessibilityLabel={rec ? 'Stop' : 'Record'} disabled={!granted || !!sevenClip} onPressIn={() => { if (!rec) start(); else if (!seven) { tap(); stopTake(); } }} haptic={false} scaleTo={0.94} style={{ width: 84, height: 84, borderRadius: 999, borderWidth: 5, borderColor: rec || (!timed && segs.length > 0) ? editor.w40 : editor.white, alignItems: 'center', justifyContent: 'center' }}>
              {sevenClip ? null : <TakeRing segs={segs} startedAt={recorder.startedAt} limitS={timed ? limitS : 0} />}
              <Animated.View style={[{ backgroundColor: RED }, innerStyle]} />
            </Press>
            <View pointerEvents="box-none" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
              <Press disabled={!canRetake} onPress={retake} accessibilityLabel="Discard last clip" style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', opacity: canRetake ? 1 : 0 }}>
                <Icon name="backspace" size={32} color={editor.white} style={SHADOW} />
              </Press>
              <Press disabled={!canNext || busy} onPress={next} accessibilityLabel="Next" style={{ width: 48, height: 48, borderRadius: 999, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center', opacity: canNext ? 1 : 0 }}>
                {busy || nextAsked ? <ActivityIndicator size="small" color={editor.white} /> : <Icon name="check" size={28} weight={700} color={editor.white} />}
              </Press>
            </View>
          </View>
        </View>
      </View>

      {/* Under the frame, bottom left: the camera roll. */}
      {showLibrary && tileInBar ? <View style={{ position: 'absolute', left: 16, top: frameTop + FH + (barRoom - 42) / 2 }}>{libraryTile}</View> : null}

      {/* Script sheet */}
      {!guided && brief ? (
        <>
          <Animated.View pointerEvents={script ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, { backgroundColor: editor.k35 }, scrimStyle]}>
            <Press scaleTo={1} haptic={false} onPress={() => setScript(false)} style={{ flex: 1 }} />
          </Animated.View>
          <Animated.View style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '60%', backgroundColor: editor.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10, paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 24) + 10 }, scriptStyle]}>
            <View style={{ width: 40, height: 5, borderRadius: 999, backgroundColor: color.grey2, alignSelf: 'center', marginBottom: 10 }} />
            <Text style={{ fontSize: 20, lineHeight: 24, fontWeight: '700', letterSpacing: -0.2, color: color.ink, marginBottom: 10 }}>{brief.title}</Text>
            <Text numberOfLines={12} style={{ fontSize: 15, lineHeight: 20, color: color.ink }}>{brief.notes}</Text>
          </Animated.View>
        </>
      ) : null}

      {seven && editText && ltText ? <TextMode t={ltText} frameW={FW} onChange={setLt} onDone={() => setEditText(false)} /> : null}
      <Sheet
        open={sendOpen}
        fixed
        onClose={() => (sending ? undefined : setSendOpen(false))}
        title={sending ? 'Sending' : 'Send for review'}
        footer={<Button icon="send" label={sending ? 'Sending' : 'Send'} disabled={sending} onPress={() => void send()} />}
      >
        {post && companyId ? (
          <CaptionCard assignmentId={post.id} companyId={companyId} caption={post.caption} onText={(v) => { captionText.current = v; }} onChange={(v) => setPost((cur) => (cur ? { ...cur, caption: v || null } : cur))} editable={!sending} auto hints={() => ({ onScreen: [myText] })} />
        ) : ensurePost ? (
          <View style={{ height: 96, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={color.grey4} />
          </View>
        ) : null}
      </Sheet>

      <MediaPickerSheet open={gsPick} onClose={() => setGsPick(false)} onPick={(m) => { update((d) => ({ ...d, gsMap: { ...d.gsMap, [gIdx]: m } })); setGsPick(false); tap(); }} />
      {sent ? <SentOverlay assignmentId={draftRef.current?.assignmentId ?? null} /> : null}
    </View>
  );
}
