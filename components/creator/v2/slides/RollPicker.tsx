// The camera roll for a slideshow, inside the app the way TikTok shows it:
// every photo in a grid, a number on each one chosen (the order of the
// slides), the chosen ones in a row at the bottom, and one button to add them.
// It reads the camera roll, so the phone asks for photo access the first time;
// with no access the caller falls back to the phone's own picker.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Modal, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import * as MediaLibrary from 'expo-media-library/legacy';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PickedPhoto } from '../../../../lib/submissions';
import { color, radius } from '../../../../theme/v2';
import { Button, Icon, IconButton, Press } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { persistPick } from '../../briefs/drafts';
import { centeredCrop } from '../../slides/photo-crop';
import { INSTAGRAM_ASPECT, TIKTOK_ASPECT } from '../../briefs/slides/photo-picker';

const COLS = 3;
const GAP = 2;
const PAGE = 90;
const TRAY = 56;

type Tile = { id: string; uri: string; width: number; height: number };

/** True when the camera roll can be read (asks the first time). */
export async function rollAccess(): Promise<boolean> {
  try {
    const perm = await MediaLibrary.requestPermissionsAsync(false, ['photo']);
    return perm.granted;
  } catch {
    return false;
  }
}

/** A camera roll photo as a file the post can use: its real file (a jpeg copy of a HEIC), kept with the draft. */
async function toPicked(t: Tile): Promise<PickedPhoto> {
  const info = await MediaLibrary.getAssetInfoAsync(t.id);
  let uri = info.localUri ?? info.uri;
  let mimeType: string | null = /\.png$/i.test(uri) ? 'image/png' : 'image/jpeg';
  if (!/\.(jpe?g|png)$/i.test(uri)) {
    const out = await ImageManipulator.manipulateAsync(uri, [], { compress: 1, format: ImageManipulator.SaveFormat.JPEG });
    uri = out.uri;
    mimeType = 'image/jpeg';
  }
  const source = { width: info.width || t.width, height: info.height || t.height };
  const photo: PickedPhoto = { uri, mimeType };
  if (source.width > 0 && source.height > 0) {
    photo.source = source;
    photo.crop = centeredCrop(source, TIKTOK_ASPECT);
    photo.cropInstagram = centeredCrop(source, INSTAGRAM_ASPECT);
  }
  return persistPick(photo);
}

export function RollPicker({ open, limit, onClose, onDone }: { open: boolean; limit: number; onClose: () => void; onDone: (photos: PickedPhoto[]) => void }) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [chosen, setChosen] = useState<Tile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const cursor = useRef<{ after: string | undefined; more: boolean; loading: boolean }>({ after: undefined, more: true, loading: false });
  const side = Math.floor((width - GAP * (COLS - 1)) / COLS);

  const more = async () => {
    const c = cursor.current;
    if (c.loading || !c.more) return;
    c.loading = true;
    try {
      const page = await MediaLibrary.getAssetsAsync({ mediaType: 'photo', first: PAGE, after: c.after, sortBy: [MediaLibrary.SortBy.creationTime] });
      c.after = page.endCursor;
      c.more = page.hasNextPage;
      setTiles((cur) => [...cur, ...page.assets.map((a) => ({ id: a.id, uri: a.uri, width: a.width, height: a.height }))]);
    } catch {
      c.more = false;
    } finally {
      c.loading = false;
      setLoading(false);
    }
  };

  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTiles([]);
      setChosen([]);
      setLoading(true);
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!open) return;
    cursor.current = { after: undefined, more: true, loading: false };
    void more();
  }, [open]);

  const finish = async (list: Tile[]) => {
    if (busy || list.length === 0) return;
    setBusy(true);
    try {
      // One at a time: full size camera photos opened all at once can run the phone out of memory.
      const photos: PickedPhoto[] = [];
      for (const t of list) photos.push(await toPicked(t));
      onDone(photos);
    } catch {
      toast.error('Could not open that photo. Try again.');
      setBusy(false);
    }
  };

  const tap = (t: Tile) => {
    if (busy) return;
    if (limit <= 1) return void finish([t]);
    const at = chosen.findIndex((c) => c.id === t.id);
    if (at >= 0) return setChosen(chosen.filter((c) => c.id !== t.id));
    if (chosen.length >= limit) return toast.show(`${limit} photos at most`);
    setChosen([...chosen, t]);
  };

  if (!open) return null;
  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: color.card, paddingTop: insets.top }}>
        <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 }}>
          <IconButton name="close" label="Close" onPress={onClose} />
          <Text style={{ flex: 1, textAlign: 'center', marginRight: 44, fontSize: 17, fontWeight: '700', color: color.ink }}>Camera roll</Text>
        </View>
        {loading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={color.grey4} />
          </View>
        ) : (
          <FlatList
            data={tiles}
            keyExtractor={(t) => t.id}
            numColumns={COLS}
            extraData={chosen}
            onEndReached={() => void more()}
            onEndReachedThreshold={1.5}
            showsVerticalScrollIndicator={false}
            columnWrapperStyle={{ gap: GAP }}
            contentContainerStyle={{ gap: GAP, paddingBottom: 12 }}
            getItemLayout={(_d, index) => ({ length: side + GAP, offset: (side + GAP) * Math.floor(index / COLS), index })}
            renderItem={({ item }) => {
              const n = chosen.findIndex((c) => c.id === item.id) + 1;
              return (
                <Press accessibilityRole="imagebutton" accessibilityLabel={n ? `Photo ${n}, chosen` : 'Photo'} accessibilityState={{ selected: n > 0 }} onPress={() => tap(item)} style={{ width: side, height: side, backgroundColor: color.grey1 }}>
                  <Image source={{ uri: item.uri }} resizeMode="cover" style={{ width: side, height: side, opacity: n ? 0.6 : 1 }} />
                  {limit > 1 ? (
                    <View style={{ position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: n ? color.blue : 'rgba(0,0,0,0.25)', borderWidth: n ? 0 : 1.5, borderColor: color.white }}>
                      {n ? <Text allowFontScaling={false} style={{ fontSize: 13, fontWeight: '800', color: color.white }}>{n}</Text> : null}
                    </View>
                  ) : null}
                </Press>
              );
            }}
          />
        )}
        {limit > 1 ? (
          <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 12), gap: 10, borderTopWidth: 1, borderTopColor: color.grey1 }}>
            {chosen.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ height: TRAY, flexGrow: 0 }} contentContainerStyle={{ gap: 8 }}>
                {chosen.map((c, k) => (
                  <Press key={c.id} accessibilityRole="button" accessibilityLabel={`Remove photo ${k + 1}`} onPress={() => tap(c)} style={{ width: TRAY, height: TRAY, borderRadius: radius.thumb, overflow: 'hidden', backgroundColor: color.grey1 }}>
                    <Image source={{ uri: c.uri }} resizeMode="cover" style={{ width: TRAY, height: TRAY }} />
                    <View style={{ position: 'absolute', top: 3, right: 3, width: 18, height: 18, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name="close" size={12} color={color.white} />
                    </View>
                  </Press>
                ))}
              </ScrollView>
            ) : null}
            <Button block label={busy ? 'Adding' : chosen.length === 1 ? 'Add 1 photo' : chosen.length ? `Add ${chosen.length} photos` : 'Add photos'} disabled={busy || chosen.length === 0} onPress={() => void finish(chosen)} />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
