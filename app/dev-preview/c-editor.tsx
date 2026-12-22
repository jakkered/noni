// Dev preview of the creator's video editor with a seeded document and no
// session. ?mode=template for the template editor, ?empty=1 for no clips,
// ?select=clip or ?select=overlay to open with something selected,
// ?select=edit to open typing on the first text, ?drag=1 to show the drag guides, ?at=ms for
// the playhead, ?video=1 to make the second clip a real video, ?video=all for four video clips: a cut inside
// one file, a cut to another file, then a clip that carries straight on. ?captions=1 seeds timed words.
import { AutoEditCard } from '../../components/creator/v2/record/AutoEditCard';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { ReelEditor } from '../../components/creator/briefs/reel/ReelEditor';
import { useOverlayUi } from '../../components/creator/studio/overlays/overlay-ui-store';
import { useTimelineScale } from '../../components/creator/studio/timeline/scale';
import { toast } from '../../components/v2/Toast';
import { rememberWords } from '../../lib/auto-edit';
import { emptyVideoDocument, type Block, type MediaAsset, type Overlay, type VideoDocument } from '../../lib/edit-document';
import { useStudioStore } from '../../lib/studio-store';
import { editor } from '../../theme/v2';

const OWNER = 'dev-preview-editor';
const SAMPLE_VIDEO = 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4';

/** A flat stand-in frame: a wall, a table line and a figure, so the filmstrip and the stage have something to show. */
function frame(wall: string, figure: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 160" width="90" height="160"><rect width="90" height="160" fill="${wall}"/><rect y="118" width="90" height="42" fill="rgba(0,0,0,0.22)"/><circle cx="45" cy="62" r="15" fill="${figure}"/><rect x="22" y="80" width="46" height="62" rx="20" fill="${figure}"/></svg>`;
  // Raw after the comma: react-native-web encodes an svg data URI itself.
  return `data:image/svg+xml;utf8,${svg}`;
}

function shot(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 150" width="120" height="150"><rect width="120" height="150" rx="10" fill="#FFFFFF"/><rect x="12" y="14" width="60" height="10" rx="5" fill="#0B0B0C"/><rect x="12" y="34" width="96" height="52" rx="8" fill="#DCEBFF"/><rect x="12" y="96" width="96" height="8" rx="4" fill="#C9CCD3"/><rect x="12" y="112" width="70" height="8" rx="4" fill="#C9CCD3"/></svg>`;
  return `data:image/svg+xml;utf8,${svg}`;
}

const SECOND_VIDEO = 'https://test-videos.co.uk/vids/sintel/mp4/h264/360/Sintel_360_10s_1MB.mp4';

function seed(empty: boolean, video: boolean, source: string, all = false): VideoDocument {
  const base = emptyVideoDocument();
  if (empty) return base;
  if (all) {
    const clip = (n: number, assetId: string, inMs: number, ms: number): Block => ({ id: `b${n}`, layout: 'single', cells: [{ id: `c${n}`, assetId, inMs, outMs: inMs + ms, speed: 1, muted: false, crop: null }] });
    const file = (id: string, uri: string): MediaAsset => ({ id, kind: 'video', localUri: uri, storagePath: `seed/${id}.mp4`, durationMs: 10000, width: 640, height: 360 });
    return { ...base, assets: [file('a0', SAMPLE_VIDEO), file('a1', SECOND_VIDEO)], blocks: [clip(0, 'a0', 500, 2500), clip(1, 'a0', 6000, 2500), clip(2, 'a1', 1000, 2000), clip(3, 'a1', 3000, 2000)], subtitles: { ...base.subtitles, enabled: false } };
  }
  const looks: [string, string, number][] = [
    ['#C7B299', '#3B2F2A', 3200],
    ['#8FA7B8', '#22313B', 2400],
    ['#B9C4A3', '#2E3A24', 4000],
    ['#D2A6A0', '#40262A', 2800],
  ];
  const assets: MediaAsset[] = looks.map(([wall, figure], i) =>
    video && i === 1
      ? { id: `a${i}`, kind: 'video', localUri: source, storagePath: `seed/a${i}.mp4`, durationMs: 10000, width: 640, height: 360 }
      : { id: `a${i}`, kind: 'image', localUri: frame(wall, figure), storagePath: `seed/a${i}.jpg`, durationMs: null, width: 90, height: 160 },
  );
  const blocks: Block[] = looks.map(([, , ms], i) => ({
    id: `b${i}`,
    layout: 'single',
    cells: [{ id: `c${i}`, assetId: `a${i}`, inMs: video && i === 1 ? 2000 : 0, outMs: (video && i === 1 ? 2000 : 0) + ms, speed: 1, muted: false, crop: null }],
  }));
  const pic: MediaAsset = { id: 'pic', kind: 'image', localUri: shot(), storagePath: 'seed/pic.jpg', durationMs: null, width: 120, height: 150 };
  const overlays: Overlay[] = [
    { kind: 'text', id: 'o1', text: 'POV: you found it', color: '#FFFFFF', bg: false, size: 0.06, x: 0.5, y: 0.24, startMs: 300, endMs: 3000 },
    { kind: 'image', id: 'o2', assetId: 'pic', x: 0.5, y: 0.52, width: 0.5, startMs: 3600, endMs: 6400 },
    { kind: 'text', id: 'o3', text: 'Link in bio', color: '#FFFFFF', bg: true, size: 0.05, x: 0.5, y: 0.7, startMs: 9800, endMs: 12200 },
  ];
  return {
    ...base,
    assets: [...assets, pic],
    blocks,
    overlays,
    subtitles: { ...base.subtitles, enabled: false },
    audio: { track: { id: 'seed-track', title: 'Golden hour', artist: 'Sample', dur: 42, cover: null, igAudioId: null, url: null, previewUrl: null }, start: 4, vol: 100, voice: 100 },
  };
}

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default function Preview() {
  const params = useLocalSearchParams<{ mode?: string; empty?: string; select?: string; at?: string; video?: string; missing?: string; drag?: string; ai?: string; captions?: string }>();
  const captions = one(params.captions);
  const ai = one(params.ai);
  const template = one(params.mode) === 'template';
  const empty = one(params.empty) === '1';
  const video = one(params.video) === '1' || one(params.video) === 'bad';
  const all = one(params.video) === 'all';
  const select = one(params.select);
  const at = Number(one(params.at) ?? 0);
  const doc = useStudioStore((s) => (s.ownerId === OWNER && s.document?.format === 'video' ? s.document : null));
  const [scripts, setScripts] = useState<Record<string, string>>({ b0: 'I kept losing track of every sub I pay for.', b1: 'So I tried this.' });
  const missing = useMemo(() => (one(params.missing) === '1' ? ['a2'] : undefined), [params.missing]);

  useEffect(() => {
    // ?video=bad points the clip at a file that cannot load, to see playback carry on past it.
    let initial = seed(empty, video, one(params.video) === 'bad' ? 'https://example.invalid/nope.mp4' : SAMPLE_VIDEO, all);
    if (captions) {
      initial = { ...initial, subtitles: { ...initial.subtitles, enabled: true } };
      if (captions === '1') {
        const lines = ['I kept losing track of my subscriptions.', 'So I tried this.', 'Now I can see what renews this week.'];
        lines.forEach((line, i) => {
          initial = rememberWords(initial, `a${i}`, line.split(' ').map((w, j) => ({ w, s: j * 360, e: j * 360 + 310 })));
        });
      }
    }
    useStudioStore.getState().load(initial, OWNER);
    useTimelineScale.getState().reset();
    const store = useStudioStore.getState();
    if (Number.isFinite(at) && at > 0) store.setPlayhead(at);
    if (select === 'clip') store.select({ kind: 'block', blockId: 'b1', cellIndex: 0 });
    if (select === 'overlay' || select === 'edit') store.select({ kind: 'overlay', overlayId: 'o1' });
    if (select === 'edit') useOverlayUi.getState().openEditor('o1');
    if (one(params.drag) === '1') useOverlayUi.getState().setDrag({ dragging: true, guideV: true, overBin: false });
    // For driving the preview from a debugger.
    Object.assign(globalThis, { __studio: useStudioStore, __scale: useTimelineScale, __overlayUi: useOverlayUi });
  }, [empty, video, all, select, at, params.video, params.drag, captions]);

  if (!doc) return <View style={{ flex: 1, backgroundColor: editor.black }} />;
  return (
    <View style={{ flex: 1 }}>
    <ReelEditor
      doc={doc}
      items={[]}
      companyId="dev"
      cuts={0}
      place="any"
      status="Subscriptions hook"
      onBack={() => toast.show('Saved to drafts')}
      onNext={() => toast.show(template ? 'Saved' : 'Next')}
      onSaveDraft={captions && !template ? () => toast.show('Draft saved') : undefined}
      soundMode={captions && !template ? 'none' : null}
      onAddClip={() => toast.show('Camera')}
      onAi={template ? undefined : () => toast.show('Auto edit')}
      aiLabel="Auto edit"
      captionTools={template ? undefined : { status: captions === 'failed' || captions === 'getting' ? captions : 'complete', retry: () => toast.show('Retry') }}
      // ?ai=1 shows Auto edit at work, ?ai=2 what it did.
      stageSlot={
        ai ? (
          <AutoEditCard running={ai === '1'} lines={ai === '1' ? null : ['Cut the opening silences and the restart on things that coaches look for', 'Added three punch-ins on Huge mistake', 'Captions on, low in the frame']} fresh onUndo={() => toast.show('Undo')} onAgain={() => undefined} onDone={() => undefined} />
        ) : undefined
      }
      onClose={template ? () => toast.show('Closed') : undefined}
      title={template ? 'Subscriptions hook' : undefined}
      scripts={template ? scripts : undefined}
      onScript={template ? (id, t) => setScripts((s) => ({ ...s, [id]: t })) : undefined}
      missing={missing}
    />
    </View>
  );
}
