// The slideshow maker: a guided slideshow brief (slides and words already
// there), an outline (the creator's own slides), or `new` for a post from
// scratch. It submits as a slideshow edit document so the words are baked
// onto every slide. `post` continues a post already started.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { clearSlidesDraft, loadSlidesDraft, saveSlidesDraft, slidesForSubmit } from '../../../components/creator/v2/slides/model';
import { CreatorSlides } from '../../../components/creator/v2/slides/CreatorSlides';
import { Button, Icon, Press } from '../../../components/v2';
import { useAuth } from '../../../lib/auth';
import { useLibStore } from '../../../lib/brief-library-api';
import { useCompanyNiche } from '../../../lib/company-copy-api';
import { useCreatorBrief } from '../../../lib/post-variant-api';
import { ensureCreatorPost, findOpenCreatorPost, getOpenCreatorPost, startCreatorPost } from '../../../lib/creator-posts-api';
import { writePostCaption } from '../../../lib/post-caption';
import { submitSlideshow } from '../../../lib/submissions';
import type { Assignment } from '../../../lib/tasks';
import { creatorById, useV2Data } from '../../../lib/v2-posts';
import { color, text } from '../../../theme/v2';

export default function SlidesRoute() {
  const { id, post, fresh } = useLocalSearchParams<{ id: string; post?: string; fresh?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const companyId = profile?.active_company_id;
  const load = useLibStore((s) => s.load);
  const loaded = useLibStore((s) => s.loaded);
  // The slides open with this creator's own order and wording.
  const { brief, ready } = useCreatorBrief(id);
  const creators = useV2Data((s) => s.creators);
  const { photoLine } = useCompanyNiche();

  useEffect(() => {
    if (companyId) void load(companyId);
  }, [companyId, load]);

  // Use format (fresh=1) is a new slideshow every time. The one in progress keeps its slides under its own post, where
  // Drafts opens it; a post opened from Drafts reads them from there.
  const isFresh = fresh === '1' && !post && !!id && id !== 'new';
  const meId = profile?.id;
  const [draftKey, setDraftKey] = useState<string | undefined | null>(isFresh || post ? null : undefined);
  const prepared = useRef(false);
  const started = useRef<Promise<Assignment> | null>(null);
  useEffect(() => {
    if (prepared.current || draftKey !== null || !companyId || !meId || !id) return;
    prepared.current = true;
    void (async () => {
      if (post) {
        setDraftKey((await loadSlidesDraft(`post:${post}`).catch(() => null)) ? `post:${post}` : undefined);
        return;
      }
      const old = await loadSlidesDraft(id).catch(() => null);
      if (old?.length) {
        const open = await findOpenCreatorPost(companyId, meId, id).catch(() => null);
        if (open && !(await loadSlidesDraft(`post:${open.id}`).catch(() => null))) await saveSlidesDraft(`post:${open.id}`, old);
        clearSlidesDraft(id);
      }
      setDraftKey(undefined);
    })();
  }, [draftKey, companyId, meId, id, post]);

  const scratch = id === 'new';
  if ((!brief && !scratch) || !profile || !companyId || !ready || draftKey === null) {
    const missing = loaded && !!profile && !brief;
    return (
      <View style={{ flex: 1, backgroundColor: color.ink, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
        {missing ? (
          <Animated.View entering={FadeIn.duration(200)} style={{ alignItems: 'center', gap: 12, alignSelf: 'stretch' }}>
            <Icon name="photo_library" size={40} color={color.grey3} />
            <Text style={[text.card, { color: color.white, textAlign: 'center' }]}>This brief is no longer available</Text>
            <Text style={[text.body, { color: color.grey3, textAlign: 'center' }]}>Your team may have removed it. Pick another brief to make a slideshow.</Text>
            <View style={{ flexDirection: 'row', alignSelf: 'stretch', marginTop: 8 }}>
              <Button variant="quiet" label="Close" onPress={() => router.back()} />
            </View>
          </Animated.View>
        ) : (
          <>
            <ActivityIndicator color={color.white} />
            {/* The first open of a new slideshow waits for this creator's own wording of the slides. */}
            {brief && !ready ? <Text style={[text.body, { marginTop: 14, color: color.grey3, textAlign: 'center' }]}>Writing your slides</Text> : null}
          </>
        )}
        {missing ? null : (
          <Press accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} hitSlop={10} style={{ position: 'absolute', top: insets.top + 8, left: 16, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' }}>
            <Icon name="close" size={22} color={color.white} />
          </Press>
        )}
      </View>
    );
  }
  const me = creatorById(creators, profile.id);
  const firstWords = (slides: { text: string }[]) => slides.map((s) => s.text.trim()).find(Boolean)?.slice(0, 80);
  // One post per visit: the caption is written for it before the photos upload to it.
  const ensure = (title: string) => {
    // Creating a free slideshow twice would leave the edited caption on a different assignment.
    started.current ??= (async () => {
      const resumed = post ? await getOpenCreatorPost(companyId, profile.id, post) : null;
      if (resumed) return resumed;
      const params = { companyId, creatorId: profile.id, title, format: 'photo_carousel' as const, libraryBriefId: brief?.id ?? null };
      return isFresh ? startCreatorPost(params) : ensureCreatorPost(params);
    })().catch((e: unknown) => {
      started.current = null;
      throw e;
    });
    return started.current;
  };
  return (
    <CreatorSlides
      brief={brief ?? null}
      draftKey={draftKey}
      handle={me?.handle ?? undefined}
      companyId={companyId}
      photoLine={photoLine}
      onClose={() => router.back()}
      ensurePost={() => ensure(brief?.title ?? 'Slideshow')}
      onSubmit={async (slides, onProgress, caption) => {
        const assignment = await ensure(brief?.title ?? firstWords(slides) ?? 'Slideshow');
        await submitSlideshow({ assignment, companyId, creatorId: profile.id, slides: slidesForSubmit(slides), onProgress, caption });
        // The send sheet has usually written it already; this covers a post sent before it came back.
        if (!caption && !assignment.caption) void writePostCaption(assignment.id, { hints: { onScreen: slides.map((s) => s.text).filter(Boolean) } }).catch(() => undefined);
        void useV2Data.getState().load(companyId, true);
      }}
      onSent={() => router.dismissTo('/(creator)/(tabs)')}
    />
  );
}
