import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sendMediaMessage } from './messages-api';
import { uploadManagerChatMedia } from './manager-messages-api';

const api = vi.hoisted(() => ({
  sign: vi.fn(), put: vi.fn(), insert: vi.fn(), invoke: vi.fn(),
}));
vi.mock('./briefs-api', () => ({}));
vi.mock('./supabase', () => ({
  supabase: {
    storage: { from: (bucket: string) => ({ createSignedUploadUrl: (path: string) => api.sign(bucket, path) }) },
    from: () => ({ insert: api.insert }), functions: { invoke: api.invoke },
  },
}));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('expo-file-system/legacy', () => ({ FileSystemUploadType: { BINARY_CONTENT: 0 }, uploadAsync: api.put }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

describe('native chat uploads', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.sign.mockResolvedValue({ data: { signedUrl: 'https://storage.example/upload' }, error: null });
    api.put.mockResolvedValue({ status: 200 });
    api.insert.mockResolvedValue({ error: null });
  });

  it('streams a photo from disk before writing the post thread message', async () => {
    await sendMediaMessage({ companyId: 'co', creatorId: 'maya', authorId: 'me', assignmentId: 'post', localUri: 'file:///picture.jpg', contentType: 'image/jpeg', media: 'image' });
    expect(api.sign).toHaveBeenCalledWith('videos', expect.stringMatching(/^co\/chat\/maya\/.+\.jpg$/));
    expect(api.put).toHaveBeenCalledWith('https://storage.example/upload', 'file:///picture.jpg', expect.objectContaining({ httpMethod: 'PUT', uploadType: 0 }));
    expect(api.put.mock.invocationCallOrder[0]).toBeLessThan(api.insert.mock.invocationCallOrder[0]);
    expect(api.insert).toHaveBeenCalledWith(expect.objectContaining({ assignment_id: 'post', body: expect.stringContaining(api.sign.mock.calls[0][1]) }));
  });

  it('uses the manager chat bucket and keeps the original video format', async () => {
    const path = await uploadManagerChatMedia({ companyId: 'co', chatId: 'chat', localUri: 'file:///clip.mov', mime: 'video/quicktime', ext: 'mov' });
    expect(api.sign).toHaveBeenCalledWith('manager-chat', path);
    expect(path).toMatch(/^co\/chat\/.+\.mov$/);
    expect(api.put.mock.calls[0][2].headers['content-type']).toBe('video/quicktime');
  });
});
