// Dev only: the manager's Creators pane with sample creators, one inside the 48 hour warm up.
import { View } from 'react-native';

import { CreatorsPane } from '../../components/admin/v2/analytics/CreatorsPane';
import type { V2Creator } from '../../lib/v2-posts';
import { color } from '../../theme/v2';

const base = { handle: null, photo: null, earnedCents: 0 } as const;
const CREATORS: V2Creator[] = [
  { ...base, id: '1', name: 'Maya Reyes', tone: 'blue', posts: 14, views: 251_000 },
  { ...base, id: '2', name: 'Jordan Ellis', tone: 'purple', posts: 9, views: 88_400 },
  { ...base, id: '3', name: 'Elan Romo', tone: 'green', posts: 0, views: 0, warmupEndsAt: new Date(Date.now() + 31 * 3600_000).toISOString() },
];

export default function Preview() {
  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 40 }}>
      <CreatorsPane creators={CREATORS} onCreator={() => undefined} bottomInset={0} />
    </View>
  );
}
