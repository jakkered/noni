// Dev only: the manager's Scout screen with no session. It holds no sample
// people: the rows come from the address in ?src (a JSON list of scout_creators
// rows), and ?open opens one of them. ?tab shows the Creators tab's header with
// the way into Scout on it.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { View } from 'react-native';

import { PostsPane } from '../../components/admin/v2/analytics/PostsPane';
import { ScoutScreen } from '../../components/admin/v2/scout/ScoutScreen';
import { color } from '../../theme/v2';
import type { ScoutCreator, ScoutData } from '../../lib/scout';

export default function Preview() {
  const { src, open, phone, tab } = useLocalSearchParams<{ src?: string; open?: string; phone?: string; tab?: string }>();
  const [data, setData] = useState<ScoutData | null>(null);
  useEffect(() => {
    if (!src) return;
    void fetch(src)
      .then((r) => r.json())
      .then((rows: ScoutCreator[]) =>
        setData({ creators: rows, pitch: { company: 'Inkbound AI', handle: { tiktok: 'inkbound.ai', instagram: 'inkbound.ai' }, pay: '$600-1.2k' }, briefs: {}, brief: 'Creators who post about college soccer recruiting' }),
      );
  }, [src]);
  if (tab) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 60 }}>
        <PostsPane posts={[]} creators={[]} onPost={() => undefined} initialMode={tab === 'list' ? 'list' : 'progress'} bottomInset={0} companyId="preview" />
      </View>
    );
  }
  return (
    <ScoutScreen
      open
      onClose={() => undefined}
      data={data}
      sender={{ name: 'Elan', phone: phone ?? '', title: '' }}
      onMove={async () => undefined}
      onSaveDm={() => undefined}
      onSender={async () => undefined}
      companyId="preview"
      initialOpen={open ?? null}
    />
  );
}
