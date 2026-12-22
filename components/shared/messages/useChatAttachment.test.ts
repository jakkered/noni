import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';

import { pickChatAttachment, useChatAttachment } from './useChatAttachment';

const picker = vi.hoisted(() => ({
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));
const mock = vi.hoisted(() => ({
  manipulate: vi.fn(), renderAsync: vi.fn(), saveAsync: vi.fn(),
  releaseImage: vi.fn(), releaseContext: vi.fn(), error: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-image-picker', () => picker);
vi.mock('expo-image-manipulator', () => ({ ImageManipulator: { manipulate: mock.manipulate }, SaveFormat: { JPEG: 'jpeg' } }));
vi.mock('../../v2/Toast', () => ({ toast: { error: mock.error } }));

describe('chat attachments', () => {
  const photo = { canceled: false, assets: [{ uri: 'file:///camera.heic', mimeType: 'image/heic', type: 'image' }] };
  beforeEach(() => {
    vi.resetAllMocks();
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
    picker.launchCameraAsync.mockResolvedValue(photo);
    picker.launchImageLibraryAsync.mockResolvedValue(photo);
    mock.manipulate.mockReturnValue({ renderAsync: mock.renderAsync, release: mock.releaseContext });
    mock.renderAsync.mockResolvedValue({ saveAsync: mock.saveAsync, release: mock.releaseImage });
    mock.saveAsync.mockResolvedValue({ uri: 'file:///small.jpg' });
  });

  it.each([true, false])('waits for iOS dismissal and opens the picker once (camera %s)', async (camera) => {
    // Render the hook once with real React refs, driving the native callbacks by hand.
    const { renderToStaticMarkup } = await vi.importActual<{ renderToStaticMarkup: (node: ReactElement) => string }>('react-dom/server');
    const send = vi.fn().mockResolvedValue(undefined);
    let attachment!: ReturnType<typeof useChatAttachment>;
    function Chat() {
      attachment = useChatAttachment(send);
      return null;
    }
    renderToStaticMarkup(createElement(Chat));
    attachment.pick(camera);
    attachment.pick(!camera);
    expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
    attachment.sheet.onDismiss();
    attachment.sheet.onDismiss();
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(picker.launchCameraAsync).toHaveBeenCalledTimes(camera ? 1 : 0);
    expect(picker.launchImageLibraryAsync).toHaveBeenCalledTimes(camera ? 0 : 1);
  });

  it.each([true, false])('downsamples a photo and releases both native objects (camera %s)', async (camera) => {
    expect(await pickChatAttachment(camera)).toEqual({ uri: 'file:///small.jpg', mime: 'image/jpeg', video: false });
    expect(mock.manipulate).toHaveBeenCalledWith('file:///camera.heic', { maxWidth: 2048, maxHeight: 2048 });
    expect(mock.releaseImage).toHaveBeenCalledOnce();
    expect(mock.releaseContext).toHaveBeenCalledOnce();
    expect(picker.requestCameraPermissionsAsync).toHaveBeenCalledTimes(camera ? 1 : 0);
  });

  it('never opens the camera after denial and skips cancelled selections', async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false });
    expect(await pickChatAttachment(true)).toBeNull();
    expect(picker.launchCameraAsync).not.toHaveBeenCalled();
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickChatAttachment(false)).toBeNull();
    expect(mock.manipulate).not.toHaveBeenCalled();
  });

  it('keeps video files and durations intact', async () => {
    picker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///clip.mov', mimeType: 'video/quicktime', duration: 2800 }] });
    expect(await pickChatAttachment(true)).toEqual({ uri: 'file:///clip.mov', video: true, mime: 'video/quicktime', duration: 2800 });
    expect(mock.manipulate).not.toHaveBeenCalled();
  });

  it('releases native memory even when saving fails', async () => {
    mock.saveAsync.mockRejectedValue(new Error('disk full'));
    await expect(pickChatAttachment(false)).rejects.toThrow('disk full');
    expect(mock.releaseImage).toHaveBeenCalledOnce();
    expect(mock.releaseContext).toHaveBeenCalledOnce();
  });
});
