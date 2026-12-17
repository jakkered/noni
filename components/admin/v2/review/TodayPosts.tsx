// Every post for today across the team, on Review under what still waits: going out at its time, live, or not posted.
// Approving a post takes it out of the queue, and this is where it goes (owner 2026-12-17: they "just disappeared").
import { Text, View, useWindowDimensions } from 'react-native';

import { postLabel } from '../../../../lib/post-progress';
import type { V2Creator, V2Post } from '../../../../lib/v2-posts';
import { color, text } from '../../../../theme/v2';
import { PostTile } from '../creator/PostGrid';

const COLS = 3;
const GAP = 8;
const SIDE = 20;

export function TodayPosts({ posts, creators, onPost }: { posts: V2Post[]; creators: V2Creator[]; onPost: (p: V2Post) => void }) {
  const { width: screen } = useWindowDimensions();
  const tile = Math.floor((screen - SIDE * 2 - GAP * (COLS - 1)) / COLS);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={text.card}>Today</Text>
        <Text style={[text.meta, { color: color.grey4 }]}>{`${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {posts.map((p) => (
          <PostTile key={p.id} p={p} width={tile} corner={12} creator={creators.find((c) => c.id === p.creatorId)} label={postLabel(p)} onPress={() => onPost(p)} />
        ))}
      </View>
    </View>
  );
}
