// A picture laid on a slide, drawn from where it is stored at the place, size
// and crop the bake gives it. Only looked at: editing has its own layer.
import { useMemo, type JSX } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import type { MediaAsset, SlideImage } from '../lib/edit-document';
import { IMAGE_CORNER_RADIUS } from './creator/studio/overlays/geometry';
import { useOverlayImage } from './creator/studio/overlays/useOverlayImage';

export function SlidePic({ pic, stageWidth, stageHeight }: { pic: SlideImage; stageWidth: number; stageHeight: number }): JSX.Element | null {
  const asset = useMemo((): MediaAsset => {
    const direct = /^(https?:|file:|ph:|data:|content:|assets-library:)/.test(pic.path);
    return { id: pic.path, kind: 'image', localUri: direct ? pic.path : null, storagePath: direct ? null : pic.path, durationMs: null, width: null, height: null };
  }, [pic.path]);
  const { uri, aspect: whole, known } = useOverlayImage(asset);
  // Until its shape is known it would be drawn in the wrong one.
  if (!uri || !known) return null;
  const crop = pic.crop ?? null;
  const width = pic.width * stageWidth;
  const height = width / (crop ? (whole * crop.width) / crop.height : whole);
  const file = crop
    ? { position: 'absolute' as const, width: width / crop.width, height: height / crop.height, left: (-crop.x * width) / crop.width, top: (-crop.y * height) / crop.height }
    : StyleSheet.absoluteFill;
  return (
    <View pointerEvents="none" style={[styles.card, { width, height, left: pic.x * stageWidth - width / 2, top: pic.y * stageHeight - height / 2, borderRadius: stageWidth * IMAGE_CORNER_RADIUS }]}>
      <Image source={{ uri }} resizeMode="cover" style={file} />
    </View>
  );
}

const styles = StyleSheet.create({ card: { position: 'absolute', overflow: 'hidden' } });
