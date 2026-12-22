import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined, getAllKeys: async () => [] } }));
vi.mock('../../../../lib/media-aspect', () => ({ knownAspect: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => Math.random().toString(36) }));

import { assetById, parseEditDocument, serializeEditDocument, type MediaAsset } from '../../../../lib/edit-document';
import type { Brief } from '../../../../lib/brief-library';
import { recordToDoc, type RecordClip } from './model';
import { syncClips } from './sync-clips';

const take = (id: string, slot: number, ms: number): RecordClip => ({
  slot,
  gs: null,
  asset: { id, kind: 'video', localUri: `file:///${id}.mov`, storagePath: null, durationMs: ms, width: 1080, height: 1920 } as MediaAsset,
});
const words = (id: string) => ({ id, text: id, x: 50, y: 17, w: 60, size: 26, font: 0, color: '#FFFFFF', align: 'center', style: 'outline', spans: [] });
const clip = (id: string, overlays: unknown[] = []) => ({ id, text: id, onScreen: id, cta: false, green: false, gs: null, doc: { texts: [words(id)], overlays } });
const shot = { id: 'pic', src: 'https://x.co/storage/v1/object/sign/brief-assets/co/library/1.jpg?token=a', label: 'App', x: 50, y: 62, w: 43 };
const recording = { ...shot, id: 'rec', kind: 'video', src: 'https://x.co/storage/v1/object/sign/brief-assets/co/library/1.mov?token=a', poster: null, dur: 9 };

/** Every picture on the video has its file, and a save and a read keep all of them. */
function expectWhole(doc: ReturnType<typeof syncClips>, pictures: number) {
  const pics = doc.overlays.filter((o) => o.kind === 'image');
  expect(pics).toHaveLength(pictures);
  for (const o of pics) if (o.kind === 'image') expect(assetById(doc, o.assetId)).not.toBeNull();
  const read = parseEditDocument(serializeEditDocument(doc));
  expect(read?.format === 'video' ? read.overlays.filter((o) => o.kind === 'image').length : -1).toBe(pictures);
}

describe.each([['screenshot', shot], ['recording', recording]])('a clip filmed again keeps its %s', (_n, overlay) => {
  it.each([0, 1, 2])('on clip %i of 3', (slot) => {
    const brief = { type: 'Talking Head', clips: [0, 1, 2].map((i) => clip(`c${i}`, i === slot ? [overlay] : [])) } as unknown as Brief;
    const first = [take('a', 0, 4000), take('b', 1, 5000), take('c', 2, 6000)];
    const { doc } = recordToDoc(first, brief);
    for (const ms of [2500, 9000]) {
      const again = first.map((c, i) => (i === slot ? take('again', slot, ms) : c));
      expectWhole(syncClips(doc, again, new Set(['a', 'b', 'c']), undefined, brief), 1);
    }
  });

  it('hands the same edit back when nothing changed on the camera', () => {
    const brief = { type: 'Talking Head', clips: [clip('c0', [overlay])] } as unknown as Brief;
    const { doc } = recordToDoc([take('a', 0, 4000)], brief);
    expect(syncClips(doc, [take('a', 0, 4000)], new Set(['a']), undefined, brief)).toBe(doc);
  });

  it('when every clip was filmed again, or text runs over the whole video', () => {
    const brief = { type: 'Talking Head', clips: [clip('c0'), clip('c1', [overlay])] } as unknown as Brief;
    const { doc } = recordToDoc([take('a', 0, 4000), take('b', 1, 5000)], brief);
    expectWhole(syncClips(doc, [take('x', 0, 3000), take('y', 1, 7000)], new Set(['a', 'b']), undefined, brief), 1);
    // The creator moved it in the editor first.
    const moved = { ...doc, overlays: doc.overlays.map((o) => (o.kind === 'image' ? { ...o, x: 0.25, y: 0.25 } : o)) };
    expectWhole(syncClips(moved, [take('x', 0, 3000), take('y', 1, 7000)], new Set(['a', 'b']), undefined, brief), 1);
    const whole = { ...doc, overlays: [...doc.overlays, { ...doc.overlays[0], id: 'whole', startMs: 0, endMs: 9000 }] };
    expectWhole(syncClips(whole, [take('a', 0, 4000), take('y', 1, 7000)], new Set(['a', 'b']), undefined, brief), 1);
  });
});

describe('a Long Text clip', () => {
  it('is muted, since it is filmed with no mic and its file has no sound', () => {
    const { doc } = recordToDoc([take('a', 0, 6000)], null, { text: 'Read this twice', seven: true });
    expect(doc.blocks[0].cells[0].muted).toBe(true);
  });
  it('is the only kind that is: a talking clip keeps its voice', () => {
    const { doc } = recordToDoc([take('a', 0, 6000)], null);
    expect(doc.blocks[0].cells[0].muted).toBe(false);
  });
});
