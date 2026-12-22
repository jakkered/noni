import { describe, expect, it, vi } from 'vitest';

import { recordToDoc } from '../components/creator/v2/record/model';
import { applyEditPlan, captionLines, correctCaption, nearbyCaption, outputWords, readAutoEdit, rememberWords, timelineTakes, unheardTakes } from './auto-edit';
import { takeWords } from './caption-status';
import { parseEditDocument, serializeEditDocument, type MediaAsset, type VideoDocument } from './edit-document';
import { useStudioStore, onVideo } from './studio-store';
import { supabase } from './supabase';

vi.mock('./supabase', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../modules/video-editor', () => ({ isVideoEditorAvailable: () => false, speechBounds: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000000' }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

const take = (id: string): MediaAsset => ({ id, kind: 'video', localUri: null, storagePath: 'co/post/' + id, durationMs: 3000, width: 1080, height: 1920 });
const clips = ['one', 'two'].map((id, slot) => ({ slot, asset: take(id), gs: null }));
const raw = recordToDoc(clips, null).doc;
const lines = (doc: VideoDocument) => captionLines(outputWords(doc));
const first = rememberWords(raw, 'one', [
  { w: 'Start.', s: 100, e: 400 },
  { w: 'Hello', s: 2100, e: 2500 },
  { w: 'my', s: 2600, e: 2900 },
]);
const doc = rememberWords(first, 'two', [
  { w: 'fren.', s: 100, e: 400 },
  { w: 'Bye.', s: 1500, e: 1800 },
]);

describe('Creator video captions', () => {
  it('starts new videos with captions and leaves Long Text alone', () => {
    expect(raw.subtitles.enabled).toBe(true);
    expect(recordToDoc(clips, null, { text: 'Already on screen', seven: true }).doc.subtitles.enabled).toBe(false);
    const off = { ...doc, subtitles: { enabled: false, y: 0.7 } };
    expect((parseEditDocument(serializeEditDocument(off)) as VideoDocument).subtitles.enabled).toBe(false);
  });

  it('only hears audible takes, in timeline order, without adding deleted clips to Auto edit', () => {
    const muted = { ...raw.blocks[0], cells: [{ ...raw.blocks[0].cells[0], muted: true }] };
    const edited = { ...raw, blocks: [muted, raw.blocks[1], raw.blocks[1]] };
    expect(unheardTakes(edited).map((t) => t.id)).toEqual(['two']);
    expect(unheardTakes(rememberWords(edited, 'two', []))).toEqual([]);
    expect(timelineTakes({ ...doc, blocks: [doc.blocks[1]] }).map((t) => t.id)).toEqual(['two']);
    expect(rememberWords(doc, 'gone', [])).toBe(doc);
  });

  it('selects the previewed line even in pauses, or after speech ends', () => {
    const track = lines(doc);
    expect(track.map((l) => l.text)).toEqual(['Start.', 'Hello my fren.', 'Bye.']);
    expect([0, 100, 1800, 3399, 3400, 6000].map((ms) => nearbyCaption(track, ms)?.text)).toEqual(['Start.', 'Start.', 'Hello my fren.', 'Hello my fren.', 'Bye.', 'Bye.']);
    expect(nearbyCaption([], 0)).toBeNull();
  });

  it('corrects across a cut and keeps the original audio, trims and word times through a draft round trip', () => {
    const corrected = correctCaption(doc, lines(doc)[1], 'Hello dear friend.');
    const loaded = parseEditDocument(serializeEditDocument(corrected)) as VideoDocument;
    expect(lines(loaded)[1].text).toBe('Hello dear friend.');
    expect(outputWords(loaded).map(({ s, e }) => [s, e])).toEqual(outputWords(doc).map(({ s, e }) => [s, e]));
    expect(loaded.blocks).toEqual(doc.blocks);
    expect(lines(doc)[1].text).toBe('Hello my fren.');
    expect(rememberWords(loaded, 'two', [])).toBe(loaded);
    expect(correctCaption(loaded, lines(loaded)[1], ' Hello  dear friend. ')).toBe(loaded);
  });

  it('inserts and deletes words without moving later speech or clearing other takes', () => {
    const more = correctCaption(doc, lines(doc)[1], 'Hello my best friend.');
    expect(lines(more)[1].text).toBe('Hello my best friend.');
    expect(readAutoEdit(more)?.words.two).toEqual([['best', 100, 250], ['friend.', 250, 400], ['Bye.', 1500, 1800]]);
    const prefix = correctCaption(more, lines(more)[1], 'Well Hello my best friend.');
    expect(lines(prefix)[1].text).toBe('Well Hello my best friend.');
    const less = correctCaption(prefix, lines(prefix)[1], '');
    expect(lines(less).map((l) => l.text)).toEqual(['Start.', 'Bye.']);
    expect(lines(less)[1].startMs).toBe(4500);
  });

  it('keeps the correction on its source after trimming, speed changes and undo', () => {
    const store = useStudioStore.getState();
    store.load(doc, 'post');
    store.commit(onVideo((d) => correctCaption(d, lines(d)[1], 'Hello my friend.')));
    const changed = useStudioStore.getState().document as VideoDocument;
    const block = doc.blocks[1];
    const sped: VideoDocument = { ...changed, blocks: [{ ...block, cells: [{ ...block.cells[0], speed: 2, inMs: 50 }] }] };
    expect(lines(sped)[0]).toMatchObject({ text: 'friend.', startMs: 25 });
    store.undo();
    expect(useStudioStore.getState().document).toBe(doc);
    store.redo();
    expect(useStudioStore.getState().document).toBe(changed);
  });

  it('preserves corrections when a slower Auto edit finishes', () => {
    const changed = correctCaption(doc, lines(doc)[1], 'Hello my friend.');
    const result = applyEditPlan(changed, {
      keeps: [{ asset_id: 'two', in_ms: 0, out_ms: 3000, speed: 1, zoom: 1, reason: '' }],
      texts: [], inserts: [], captions: { enabled: true, position: 'lower' },
      sound: { use_brief_track: false, track_volume: 0, voice_volume: 100 },
      cut_ms: 3000, summary: [], ai: true,
    }, timelineTakes(doc), {
      words: [{ asset_id: 'two', duration_ms: 3000, words: [{ w: 'fren.', s: 100, e: 400 }, { w: 'Bye.', s: 1500, e: 1800 }] }],
    });
    expect(lines(result)[0].text).toBe('friend.');
  });
});

describe('Camera and editor handoff', () => {
  const invoke = vi.mocked(supabase.functions.invoke);
  const response = (unheard: string[] = []) => ({ data: { takes: [{ asset_id: 'one', words: [] }], unheard }, error: null });
  it('shares the in-flight call and reuses a silent answer, scoped by assignment and media path', async () => {
    invoke.mockReset().mockResolvedValue(response());
    const one = take('one');
    const camera = takeWords('post', one);
    expect(takeWords('post', one)).toBe(camera);
    expect(await camera).toEqual([]);
    await takeWords('post', one);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('auto-edit', expect.objectContaining({ body: expect.objectContaining({ mode: 'words' }) }));
    await takeWords('post', { ...one, storagePath: 'co/post/new' });
    await takeWords('other', one);
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('retries an unheard take and leaves a failed take available for a manual retry', async () => {
    invoke.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response(['one'])).mockResolvedValueOnce(response());
    expect(await takeWords('retry', take('one'))).toBeNull();
    expect(await takeWords('retry', take('one'))).toEqual([]);
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});
