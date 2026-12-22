import { describe, expect, it, vi } from 'vitest';

import type { MediaAsset } from './edit-document';
import { cameraUploadPath, missingAssetIds, studioAssetPath, trackCameraUpload, uploadCounts } from './studio-uploads';

vi.mock('expo-file-system', () => ({ File: class {}, Paths: { document: '' } }));
vi.mock('expo-image-manipulator', () => ({ manipulateAsync: vi.fn(), SaveFormat: { JPEG: 'jpeg' } }));
vi.mock('./storage-upload', () => ({ uploadFileToStorage: vi.fn(), waitForStableFile: vi.fn() }));
vi.mock('./projects-api', () => ({ saveProject: vi.fn() }));
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }));

const asset = (id: string, over: Partial<MediaAsset> = {}): MediaAsset => ({ id, kind: 'video', localUri: `file:///${id}.mp4`, storagePath: null, durationMs: 1000, width: null, height: null, ...over });

describe('missingAssetIds', () => {
  const assets = [asset('up', { storagePath: 'co/p/asset-up.mp4', localUri: null }), asset('here'), asset('gone'), asset('nofile', { localUri: null })];
  const exists = (uri: string) => !uri.includes('gone');

  it('lists what is neither uploaded nor on the phone', () => {
    expect(missingAssetIds(assets, 'p', exists)).toEqual(['gone', 'nofile']);
  });

  it('ignores an asset nothing on the timeline uses', () => {
    expect(missingAssetIds(assets, 'p', exists, new Set(['up', 'here', 'nofile']))).toEqual(['nofile']);
    expect(missingAssetIds(assets, 'p', exists, new Set(['up', 'here']))).toEqual([]);
  });
});

describe('uploadCounts', () => {
  const assets = [asset('up', { storagePath: 'x' }), asset('a'), asset('b'), asset('gone'), asset('stale')];
  const used = new Set(['up', 'a', 'b', 'gone']);

  it('counts what still has to go up, and what gave up, among assets the post uses', () => {
    expect(uploadCounts(assets, used, ['gone'], new Set())).toEqual({ pending: 2, failed: 0 });
    expect(uploadCounts(assets, used, ['gone'], new Set(['b']))).toEqual({ pending: 1, failed: 1 });
  });

  it('a failed upload of a clip that was since deleted no longer holds the send', () => {
    expect(uploadCounts([asset('a')], new Set(['a']), [], new Set(['deleted-clip']))).toEqual({ pending: 1, failed: 0 });
    expect(uploadCounts(assets, used, ['gone'], new Set(['stale']))).toEqual({ pending: 2, failed: 0 });
  });

  it('nothing pending once everything used is uploaded', () => {
    expect(uploadCounts([asset('up', { storagePath: 'x' })], new Set(['up']), [], new Set())).toEqual({ pending: 0, failed: 0 });
  });
});

describe('studioAssetPath', () => {
  it('joins the camera upload during Next and reuses the completed file only on its own post', async () => {
    const upload = Promise.withResolvers<void>();
    const camera = trackCameraUpload('post', 'take', 'co/post/draft.mp4', upload.promise);
    expect(cameraUploadPath('post', 'take')).toBe(camera);
    expect(missingAssetIds([asset('take')], 'post', () => false)).toEqual([]);
    expect(await cameraUploadPath('different', 'take')).toBeNull();
    upload.resolve();
    expect(await camera).toBe('co/post/draft.mp4');
    expect(await cameraUploadPath('post', 'take')).toBe('co/post/draft.mp4');
  });

  it('releases a failed camera upload for the editor to retry', async () => {
    const failed = trackCameraUpload('post', 'retry', 'co/post/failed.mp4', Promise.reject(new Error('offline')));
    expect(await failed).toBeNull();
    expect(await cameraUploadPath('post', 'retry')).toBeNull();
    expect(missingAssetIds([asset('retry')], 'post', () => false)).toEqual(['retry']);
  });

  it('is stable per assignment and asset, so a retry lands on the same object', () => {
    expect(studioAssetPath('co', 'post', asset('a1'))).toBe('co/post/asset-a1.mp4');
    expect(studioAssetPath('co', 'post', asset('i1', { kind: 'image' }))).toBe('co/post/asset-i1.jpg');
  });
});
