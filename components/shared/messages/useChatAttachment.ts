import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { toast } from '../../v2/Toast';

export type ChatAttachment = { uri: string; video: boolean; mime: string; duration?: number | null };

export async function pickChatAttachment(camera: boolean): Promise<ChatAttachment | null> {
  if (camera && Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      toast.error('Allow camera access in Settings.');
      return null;
    }
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images', 'videos'], quality: 1 };
  const result = camera
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  if (!asset?.uri) return null;
  if (asset.type === 'video' || asset.mimeType?.startsWith('video/')) {
    return { uri: asset.uri, video: true, mime: asset.mimeType || 'video/mp4', duration: asset.duration };
  }

  // Limit the native decode before making a preview or uploading a large camera photo.
  const context = ImageManipulator.manipulate(asset.uri, { maxWidth: 2048, maxHeight: 2048 });
  try {
    const image = await context.renderAsync();
    try {
      const { uri } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
      return { uri, video: false, mime: 'image/jpeg' };
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

export function useChatAttachment(send: (asset: ChatAttachment) => Promise<void>) {
  const [open, setOpen] = useState(false);
  const pending = useRef<boolean | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const launch = async (camera: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const asset = await pickChatAttachment(camera);
      if (asset && mounted.current) await send(asset);
    } catch {
      if (mounted.current) toast.error('Could not attach media.');
    } finally {
      busy.current = false;
    }
  };

  return {
    show: () => { if (!busy.current) setOpen(true); },
    sheet: {
      open,
      onClose: () => setOpen(false),
      onDismiss: () => {
        const camera = pending.current;
        pending.current = null;
        if (camera !== null) void launch(camera);
      },
    },
    pick: (camera: boolean) => {
      if (pending.current !== null || busy.current) return;
      setOpen(false);
      // Browsers require the original tap. Native pickers need the Modal gone.
      if (Platform.OS === 'web') void launch(camera);
      else pending.current = camera;
    },
  };
}
