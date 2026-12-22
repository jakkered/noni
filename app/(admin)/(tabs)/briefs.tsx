import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { View } from 'react-native';

import { BriefList } from '../../../components/admin/v2/briefs/BriefList';
import { BriefSources } from '../../../components/admin/v2/importbrief/UploadBriefButton';
import { AddLinkSheet } from '../../../components/admin/v2/referencebrief/AddLinkSheet';
import { LinkPosts } from '../../../components/admin/v2/referencebrief/LinkPosts';
import { useAuth } from '../../../lib/auth';
import { useLibStore } from '../../../lib/brief-library-api';
import { useReferencePosts } from '../../../lib/reference-auto';
import { postsForBrief, useV2Data } from '../../../lib/v2-posts';
import { color } from '../../../theme/v2';

/** Briefs tab root: the library of guided templates and outlines. Reloads whenever the tab comes into view. */
export default function BriefsScreen() {
  const { profile, session } = useAuth();
  const router = useRouter();
  const [linking, setLinking] = useState(false);
  const [started, setStarted] = useState(0);
  useReferencePosts(profile?.active_company_id, session?.user.id ?? null);
  const insets = useSafeAreaInsets();
  const companyId = profile?.active_company_id;
  const load = useLibStore((s) => s.load);
  const loaded = useLibStore((s) => s.loaded && s.companyId === companyId);
  const loadData = useV2Data((s) => s.load);
  const posts = useV2Data((s) => s.posts);

  useFocusEffect(
    useCallback(() => {
      if (!companyId) return;
      void load(companyId);
      void loadData(companyId);
    }, [companyId, load, loadData]),
  );

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <BriefSources onLink={() => setLinking(true)} onUpload={() => router.push('/(admin)/import-brief')} />
      <LinkPosts tick={started} onOpen={(p) => router.push({ pathname: p.kind === 'brief' ? '/(admin)/import-brief' : '/(admin)/reference-brief', params: { job: p.id } })} />
      <BriefList
        loading={!loaded}
        empty="No posts yet. Tap + to make your first one and your creators will see it in their Briefs."
        uses={(b) => postsForBrief(posts, b).length}
        views={(b) => postsForBrief(posts, b).reduce((n, p) => n + p.views, 0)}
        onOpen={(b) => router.push({ pathname: '/(admin)/new-brief', params: { slot: b.id } })}
      />
      <AddLinkSheet
        open={linking}
        onClose={() => setLinking(false)}
        userId={session?.user.id ?? null}
        onStarted={() => {
          setLinking(false);
          setStarted((n) => n + 1);
        }}
      />
    </View>
  );
}
