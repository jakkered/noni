// A creator's posts as a profile grid: three across, edge to edge, each tile
// the post's frame with its views in the bottom corner (TikTok and Instagram
// together). A post that is not live yet wears its state there instead.
import { memo, type ReactElement, type ReactNode } from 'react';
import { FlatList, Text, View, useWindowDimensions, type RefreshControlProps, type StyleProp, type ViewStyle } from 'react-native';

import { combinedStatus, viewCount } from '../../../../lib/post-views';
import { postLabel } from '../../../../lib/post-progress';
import { fmt } from '../../../../lib/v2-format';
import type { V2Creator, V2Post } from '../../../../lib/v2-posts';
import { color, radius } from '../../../../theme/v2';
import { Avatar, Icon, Press } from '../../../v2';
import { PostFrame } from '../posts/PostFrame';

const COLS = 3;
const GAP = 2;
/** Tile height over width. */
export const RATIO = 4 / 3;

/** Who made a post, on its frame: their photo (or letter) and first name. */
export function CreatorTag({ creator, max, style }: { creator: V2Creator; max: number; style?: StyleProp<ViewStyle> }) {
  const first = creator.name.trim().split(/\s+/)[0] || 'Creator';
  return (
    <View style={[{ maxWidth: max, height: 22, paddingLeft: 2, paddingRight: 7, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.5)', flexDirection: 'row', alignItems: 'center', gap: 4 }, style]}>
      <Avatar name={creator.name} photo={creator.photo} tone={creator.tone} size={18} ring={false} />
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '700', color: color.white }}>
        {first}
      </Text>
    </View>
  );
}

/** `creator` tags the tile with who made it, for grids that mix creators. */
/** The grid's tile, skipped on a render that changes nothing about it. `onPost` must be stable. */
export const GridTile = memo(function GridTile({ p, width, corner, creator, onPost }: { p: V2Post; width: number; corner?: number; creator?: V2Creator; onPost: (id: string) => void }) {
  return <PostTile p={p} width={width} corner={corner} creator={creator} onPress={() => onPost(p.id)} />;
});

/** `tag` sits in the top left corner in place of the creator (the creator's own grid tags the company). */
export function PostTile({ p, width, onPress, corner = 0, creator, tag, label }: { p: V2Post; width: number; onPress: () => void; corner?: number; creator?: V2Creator; tag?: ReactNode; /** Said in the pill in place of the views or the state. */ label?: string }) {
  const live = p.state === 'Posted' && !label;
  const views = viewCount(p.views, combinedStatus(p.viewStatus), fmt);
  return (
    <Press accessibilityRole="button" accessibilityLabel={p.title} onPress={onPress} style={{ width }}>
      <PostFrame post={p} width={width} height={Math.round(width * RATIO)} radius={corner} />
      {creator ? <CreatorTag creator={creator} max={width - 12} style={{ position: 'absolute', left: 6, top: 6 }} /> : null}
      {tag ? <View pointerEvents="none" style={{ position: 'absolute', left: 6, top: 6 }}>{tag}</View> : null}
      <View
        style={{
          position: 'absolute',
          left: 6,
          bottom: 6,
          height: 20,
          paddingLeft: live ? 3 : 7,
          paddingRight: 7,
          borderRadius: radius.pill,
          backgroundColor: 'rgba(0,0,0,0.5)',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 1,
        }}
      >
        {live ? <Icon name="play_arrow" size={15} color={color.white} /> : null}
        <Text
          numberOfLines={1}
          style={{
            fontSize: 12,
            lineHeight: 16,
            fontWeight: '700',
            color: color.white,
            fontVariant: ['tabular-nums'],
          }}
        >
          {label ?? (live ? views : p.state === 'Changes requested' ? 'Changes' : postLabel(p))}
        </Text>
      </View>
    </Press>
  );
}

export function PostGrid({
  posts,
  onPost,
  empty,
  bottomInset,
  refreshControl,
  tagFor,
}: {
  posts: V2Post[];
  onPost: (p: V2Post) => void;
  empty: string;
  bottomInset: number;
  refreshControl?: ReactElement<RefreshControlProps>;
  /** A mark for the top left corner of a tile; nothing when absent. */
  tagFor?: (p: V2Post) => ReactNode;
}) {
  const { width: screen } = useWindowDimensions();
  const tile = Math.floor((screen - GAP * (COLS - 1)) / COLS);
  return (
    <FlatList
      data={posts}
      keyExtractor={(p) => p.id}
      numColumns={COLS}
      refreshControl={refreshControl}
      showsVerticalScrollIndicator={false}
      columnWrapperStyle={{ gap: GAP }}
      contentContainerStyle={{ gap: GAP, paddingBottom: bottomInset }}
      renderItem={({ item }) => <PostTile p={item} width={tile} onPress={() => onPost(item)} tag={tagFor?.(item)} />}
      ListEmptyComponent={
        <Text
          style={{
            paddingVertical: 40,
            textAlign: 'center',
            fontSize: 15,
            lineHeight: 20,
            fontWeight: '600',
            color: color.grey4,
          }}
        >
          {empty}
        </Text>
      }
    />
  );
}
