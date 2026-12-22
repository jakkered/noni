import { useCallback, useEffect, useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';

import { ReferenceVideos } from '../../components/admin/v2/setup/ReferenceVideos';
import { Button, Sheet } from '../../components/v2';
import { toast } from '../../components/v2/Toast';
import { useAuth } from '../../lib/auth';
import { FORMAT_PICKS, REFERENCE_VIDEOS, isFormatLink } from '../../lib/inspiration';
import { loadOrMakeListing, saveListingFormats } from '../../lib/marketplace-api';
import { useReferencePosts } from '../../lib/reference-auto';
import { markReferencesSaved } from '../../lib/setup';
import { resolveVideoLink } from '../../lib/video-thumb';
import { color, radius } from '../../theme/v2';

const VIDEO = /^https:\/\/((www|vm|vt|m)\.)?(tiktok|instagram)\.com\//i;

/** The company's five reference videos, a step of the manager's setup. Each paste saves on the spot. */
export default function ReferenceVideosRoute() {
  const router = useRouter();
  const { profile } = useAuth();
  const companyId = profile?.active_company_id ?? null;
  const meId = profile?.id ?? null;
  // The campaign's pinned formats: the links are the reference videos, the rest are posts of its own and stay as they are.
  const [listing, setListing] = useState<{ id: string; formats: string[] } | null>(null);
  const [working, setWorking] = useState<number | null>(null);
  // A pasted link waits here while the manager says what to change, if anything.
  const [adding, setAdding] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // Each video becomes a guided post on its own; a new link starts its run at once.
  useReferencePosts(companyId, meId, listing?.formats.length ?? 0);

  useEffect(() => {
    if (!companyId) return;
    let live = true;
    void loadOrMakeListing(companyId)
      .then((l) => {
        if (live) setListing({ id: l.id, formats: (l.post_formats ?? []).filter(Boolean) });
      })
      .catch((e: unknown) => toast.error(e instanceof Error ? e.message : 'Could not open this. Try again.'));
    return () => {
      live = false;
    };
  }, [companyId]);

  const links = listing ? listing.formats.filter(isFormatLink).slice(0, REFERENCE_VIDEOS) : null;

  const save = useCallback(
    async (nextLinks: string[], reference?: { url: string; note: string }) => {
      if (!listing) return false;
      const posts = listing.formats.filter((f) => !isFormatLink(f));
      try {
        const saved = await saveListingFormats(listing.id, [...nextLinks, ...posts].slice(0, FORMAT_PICKS), reference);
        setListing({ id: listing.id, formats: saved.filter(Boolean) });
        // The step is this manager's from here: it stays on their list, ticked.
        if (nextLinks.length >= REFERENCE_VIDEOS && meId && companyId) void markReferencesSaved(meId, companyId).catch(() => undefined);
        return true;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'That did not save. Try again.');
        return false;
      }
    },
    [listing, meId, companyId],
  );

  const paste = async (at: number, text: string) => {
    if (!links || working !== null) return;
    if (!text) return toast.error('Copy a video link first');
    setWorking(at);
    const link = await resolveVideoLink(text).catch(() => null);
    if (!link || !VIDEO.test(link)) {
      setWorking(null);
      return toast.error('That is not a TikTok or Instagram video');
    }
    if (links.includes(link)) {
      setWorking(null);
      return toast.error('That video is already here');
    }
    setWorking(null);
    setNote('');
    setAdding(link);
  };

  const add = async () => {
    if (!links || !adding || !companyId) return;
    const link = adding;
    setAdding(null);
    setWorking(links.length);
    const saved = await save([...links, link], { url: link, note });
    if (!saved) setAdding(link);
    setWorking(null);
  };

  return (
    <>
    <ReferenceVideos
      links={links}
      working={working}
      onPaste={(at, text) => void paste(at, text)}
      onRemove={(at) => links && void save(links.filter((_, i) => i !== at))}
      onOpen={(url) => void Linking.openURL(url).catch(() => toast.error('Could not open the video'))}
      onDone={() => router.back()}
      onBack={() => router.back()}
    />
    <Sheet open={adding !== null} onClose={() => setAdding(null)} title="Add video" footer={<Button label="Add" onPress={() => void add()} />}>
      <View style={{ gap: 10 }}>
        <Text numberOfLines={1} style={{ fontSize: 14, lineHeight: 19, fontWeight: '600', color: color.grey4 }}>
          {(adding ?? '').replace(/^https?:\/\/(www\.)?/, '')}
        </Text>
        <View style={{ height: 96, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: color.grey1, borderRadius: radius.card }}>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="What to change (optional)"
            placeholderTextColor={color.grey3}
            accessibilityLabel="What to change"
            multiline
            maxLength={600}
            textAlignVertical="top"
            style={{ flex: 1, padding: 0, fontSize: 16, lineHeight: 22, color: color.ink }}
          />
        </View>
      </View>
    </Sheet>
    </>
  );
}
