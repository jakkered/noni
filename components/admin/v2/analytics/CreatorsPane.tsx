// Creators pane (ANALYTICS.md 1b): one ranked card per creator, sorted by the
// picked number, which sits at the right. Most viewed first to start. Only the
// list scrolls.
import { useMemo, useRef, useState, type ReactElement } from 'react';
import { ScrollView, StyleSheet, Text, View, type RefreshControlProps, type ScrollViewInstance } from 'react-native';
import { useScrollToTop } from 'expo-router';

import { fmt } from '../../../../lib/v2-format';
import type { V2Creator } from '../../../../lib/v2-posts';
import { color, radius, shadow, text } from '../../../../theme/v2';
import { warmingLabel } from '../../../../lib/setup';
import { Avatar, Chip, Icon, Label, Press, Seg } from '../../../v2';
import { CreatorsButton } from './CreatorsButton';

type Sort = 'views' | 'posts';

/** The number a sort ranks by, and how it reads at the right of a card. */
const STAT: Record<Sort, { label: string; of: (c: V2Creator) => number; show: (c: V2Creator) => string; unit: (c: V2Creator) => string }> = {
  views: { label: 'Views', of: (c) => c.views, show: (c) => fmt(c.views), unit: () => 'views' },
  posts: { label: 'Posts', of: (c) => c.posts, show: (c) => fmt(c.posts), unit: (c) => (c.posts === 1 ? 'post' : 'posts') },
};

export function CreatorsPane({ creators, onCreator, onManage, bottomInset, refreshControl }: { creators: V2Creator[]; onCreator: (id: string) => void; /** Pushes the roster, where Invite lives. */ onManage?: () => void; bottomInset: number; refreshControl?: ReactElement<RefreshControlProps> }) {
  const [sort, setSort] = useState<Sort>('views');
  const sorts = (['views', 'posts'] as const).map((key) => ({ key, label: STAT[key].label }));
  const stat = STAT[sort];
  const ranked = useMemo(() => creators.slice().sort((a, b) => STAT[sort].of(b) - STAT[sort].of(a) || b.views - a.views), [creators, sort]);
  const ref = useRef<ScrollViewInstance>(null);
  useScrollToTop(ref);
  return (
    <ScrollView ref={ref} refreshControl={refreshControl} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: bottomInset + 24 }}>
      {onManage ? (
        <View style={{ paddingTop: 2, paddingBottom: 8 }}>
          <CreatorsButton creators={creators} onPress={onManage} />
        </View>
      ) : null}
      {ranked.length === 0 ? (
        <View style={{ alignItems: 'center', paddingVertical: 32, gap: 6 }}>
          <Text style={text.row}>No creators yet</Text>
        </View>
      ) : null}
      {ranked.length > 1 ? (
        <>
          <Label style={{ marginTop: 2, marginBottom: 8, paddingHorizontal: 2 }}>Sort by</Label>
          <Seg options={sorts} value={sort} onChange={setSort} style={{ marginBottom: 12 }} />
        </>
      ) : null}
      {ranked.map((c, i) => (
        <Press key={c.id} accessibilityRole="button" onPress={() => onCreator(c.id)} style={styles.card}>
          <Text style={[styles.rank, { color: i === 0 ? color.blue : color.grey3 }]}>{i + 1}</Text>
          <Avatar name={c.name} photo={c.photo} tone={c.tone} size={40} ring={false} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontSize: 16, lineHeight: 20, fontWeight: '700', color: color.ink }}>
              {c.name}
            </Text>
            {c.warmupEndsAt ? (
              // Inside the 48 hour warm up: that is the news, not their numbers.
              <Chip small tone="amber" icon="local_fire_department" label={warmingLabel(c.warmupEndsAt)} style={{ alignSelf: 'flex-start', marginTop: 4 }} />
            ) : (
              <Text numberOfLines={1} style={text.meta}>
                {sort === 'posts' ? `${fmt(c.views)} views` : `${c.posts} ${c.posts === 1 ? 'post' : 'posts'}`}
              </Text>
            )}
          </View>
          {c.warmupEndsAt ? null : (
            <View style={{ alignItems: 'flex-end', gap: 1 }}>
              <Text style={{ fontSize: 16, lineHeight: 20, fontWeight: '700', letterSpacing: -0.2, color: color.ink }}>{stat.show(c)}</Text>
              <Text style={{ fontSize: 12, lineHeight: 14, fontWeight: '500', color: color.grey4 }}>{stat.unit(c)}</Text>
            </View>
          )}
          <Icon name="chevron_right" size={20} color={color.grey3} />
        </Press>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76, paddingVertical: 14, paddingLeft: 12, paddingRight: 10, marginBottom: 10, borderRadius: radius.card, backgroundColor: color.card, ...shadow.card },
  rank: { width: 16, textAlign: 'center', fontSize: 13, lineHeight: 16, fontWeight: '700' },
});
