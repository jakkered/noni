// Add link: the manager pastes a TikTok or Instagram post and Noni rebuilds it
// for their company. Three views on one screen:
//
//   add      the link, and a line saying what to change (optional)
//   making   the post is watched, the kind of post it is shows the moment it
//            is known, then the new post is written. All of it runs on the
//            server: the manager can close this, or the app, and a push says
//            when the post is ready. The Briefs tab opens it again.
//   review   the template it will be saved as, with the same view and editor
//            as a post made in Create
//
// Nobody picks a post type: the post decides it.
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useRouter, type Href } from 'expo-router';
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { guidedOf, importSaveInput, type WrittenPost } from '../../../../lib/brief-import';
import { useLibStore } from '../../../../lib/brief-library-api';
import { outlineTwinId, uid, type GuidedState } from '../../../../lib/brief-library';
import { registerPushToken, setWatchedPost } from '../../../../lib/notifications';
import { ReferencePostFailure, compactCount, dismissPost, followPost, linkLabel, socialLink, startPost, writeReference, type ReadPhase, type ReferenceRead } from '../../../../lib/reference-brief';
import { color, radius, shadow, space, text } from '../../../../theme/v2';
import { Button, Footer, Icon, InstagramFill, InstagramMark, Press, PushHeader, Sheet, TextButton, TikTokMark } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { TypeTile } from '../briefs/TypeTile';
import { AiNote } from '../newbrief/AiNote';
import { ReferenceReview } from './ReferenceReview';
import { Celebration } from '../newbrief/Celebration';
import { TemplateEditor } from '../newbrief/TemplateEditor';

/** The server calls, swappable so the dev preview can run the flow without a session. */
export type ReferenceApi = { start: typeof startPost; follow: typeof followPost; write: typeof writeReference; dismiss: typeof dismissPost };
const REAL_API: ReferenceApi = { start: startPost, follow: followPost, write: writeReference, dismiss: dismissPost };

export interface ReferenceBriefScreenProps {
  companyId: string;
  userId: string | null;
  briefsHref: string;
  /** A run started earlier (from its push, or its row on the Briefs tab): the screen opens on it. */
  jobId?: string | null;
  api?: ReferenceApi;
}

type Stage = 'add' | 'making' | 'review';

/** What the screen says while the post is read, by what the reader is doing. */
const READING: Record<ReadPhase, string> = {
  reading: 'Opening the post',
  transcribing: 'Listening to it',
  sampling_frames: 'Watching it',
  reading_slides: 'Reading the slides',
  analyzing: 'Breaking it down',
};
/** How far along the bar each step sits; writing takes it from 0.7 to the end. */
const AT: Record<ReadPhase, number> = { reading: 0.12, transcribing: 0.3, sampling_frames: 0.45, reading_slides: 0.4, analyzing: 0.62 };

const WRITE_FAILED = "Couldn't write that post. Try again.";

function readMeta(read: ReferenceRead): string {
  return [
    read.author ? `@${read.author}` : null,
    read.media === 'slideshow' ? (read.slides ? `${read.slides} slides` : null) : read.seconds ? `${read.seconds} seconds` : null,
    read.views ? `${compactCount(read.views)} views` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

export function ReferenceBriefScreen({ companyId, userId, briefsHref, jobId = null, api = REAL_API }: ReferenceBriefScreenProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const saveBrief = useLibStore((s) => s.saveBrief);
  const setJustMade = useLibStore((s) => s.setJustMade);

  const [stage, setStage] = useState<Stage>(jobId ? 'making' : 'add');
  const [link, setLink] = useState('');
  const [note, setNote] = useState('');
  const [linkError, setLinkError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [failed, setFailed] = useState<{ id: string; captionLink: string | null } | null>(null);
  const [captionOnly, setCaptionOnly] = useState(false);
  const [phase, setPhase] = useState<ReadPhase>('reading');
  const [read, setRead] = useState<ReferenceRead | null>(null);
  const [written, setWritten] = useState<WrittenPost | null>(null);
  const [g, setG] = useState<GuidedState | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [editor, setEditor] = useState<{ clip: string | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [party, setParty] = useState(false);
  const [leave, setLeave] = useState(false);

  // One run at a time: a run that was left behind must not land on a newer one.
  const run = useRef(0);
  const stop = useRef<AbortController | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // The run on the server. Leaving this screen stops the looking, never the run.
  const job = useRef<string | null>(null);
  const watch = (id: string | null) => {
    job.current = id;
    setWatchedPost(id);
  };
  const forget = () => {
    if (job.current) void api.dismiss(job.current);
    watch(null);
  };
  useEffect(
    () => () => {
      run.current += 1;
      stop.current?.abort();
      timers.current.forEach(clearTimeout);
      setWatchedPost(null);
    },
    [],
  );

  const url = socialLink(link);
  const canUseCaption = !!url && url === failed?.captionLink;

  const paste = async () => {
    let t = '';
    try {
      t = (await Clipboard.getStringAsync()).trim();
    } catch {
      // nothing readable on the clipboard
    }
    const found = socialLink(t);
    if (found) {
      setLink(found);
      setLinkError(false);
    } else setLinkError(true);
  };

  const land = (post: WrittenPost, changes: string) => {
    setWritten(post);
    setG({ ...guidedOf(post), linkNotes: changes });
    setStage('review');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  /** Looks in on a run until its post is written, then shows it. */
  const follow = async (id: number, started: Promise<string>, changes: string | null) => {
    let said = changes ?? '';
    let address = url;
    try {
      const jobId = await started;
      if (run.current !== id) return;
      // Retire a failed request only after its replacement exists.
      if (failed && failed.id !== jobId) void api.dismiss(failed.id);
      setFailed(null);
      watch(jobId);
      const post = await api.follow(jobId, {
        signal: stop.current?.signal,
        onPhase: (p) => run.current === id && setPhase(p),
        onRead: (seen) => {
          if (run.current !== id) return;
          setRead(seen);
          Haptics.selectionAsync().catch(() => {});
        },
        onLink: (savedLink, noted) => {
          if (run.current !== id) return;
          address = socialLink(savedLink);
          if (changes !== null) return;
          said = noted;
          setLink(savedLink);
          setNote(noted);
        },
      });
      if (run.current !== id) return;
      land(post, said);
    } catch (e) {
      if (run.current !== id) return;
      run.current += 1;
      // Dropped polls do not mean a server job failed. Never delete it on a network error.
      if (job.current && e instanceof ReferencePostFailure) {
        setFailed({ id: job.current, captionLink: e.canUseCaption ? address : null });
      }
      watch(null);
      setProblem(e instanceof Error && e.message && e.message !== 'stopped' ? e.message : "Couldn't read that post. Try again.");
      setStage('add');
    }
  };

  const begin = () => {
    run.current += 1;
    stop.current?.abort();
    stop.current = new AbortController();
    setProblem(null);
    setPhase('reading');
    setRead(null);
    setWritten(null);
    setG(null);
    setStage('making');
    return run.current;
  };

  const start = () => {
    if (!url) {
      setLinkError(true);
      return;
    }
    setCaptionOnly(false);
    const changes = note.trim();
    // The push that says the post is ready needs a token; this asks once.
    if (userId) void registerPushToken(userId);
    void follow(begin(), api.start(url, changes), changes);
  };

  // Opened on a run that is already going (or done).
  const opened = useRef(false);
  useEffect(() => {
    if (!jobId || opened.current) return;
    opened.current = true;
    void follow(begin(), Promise.resolve(jobId), null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  const draftFromCaption = async () => {
    if (!url || !canUseCaption || !failed) return;
    const id = begin();
    setCaptionOnly(true);
    try {
      const post = await api.write(url, note.trim(), true);
      if (run.current !== id) return;
      watch(failed.id);
      land(post, note.trim());
    } catch {
      if (run.current !== id) return;
      setCaptionOnly(false);
      setProblem("Couldn't make a post from this caption.");
      setStage('add');
    }
  };

  /** Another take on the same post: the reading is kept, only the writing runs again. */
  const rewrite = async () => {
    if (!url || rewriting) return;
    run.current += 1;
    const id = run.current;
    setRewriting(true);
    try {
      const post = await api.write(url, note.trim(), captionOnly);
      if (run.current === id) land(post, note.trim());
    } catch {
      if (run.current === id) toast.error(WRITE_FAILED);
    } finally {
      if (run.current === id) setRewriting(false);
    }
  };

  const save = async () => {
    if (saving || !written || !g) return;
    setSaving(true);
    const input = importSaveInput(written, uid(), g);
    const out = saveBrief(input, { userId, name: 'You' });
    const error = await out.synced;
    setSaving(false);
    run.current += 1;
    forget();
    setJustMade([input.id, ...(input.noTwin ? [] : [outlineTwinId(input.id)])]);
    if (error) toast.error("Couldn't save to your team yet. It's kept on this phone.");
    setParty(true);
    timers.current.push(
      setTimeout(() => {
        try {
          router.dismissAll();
        } catch {
          // already at the root
        }
        router.navigate(briefsHref as Href);
      }, 1900),
    );
  };

  const close = () => {
    // A post still being made goes on without this screen.
    if (stage !== 'review') router.back();
    else setLeave(true);
  };

  const overlays = (
    <>
      <Sheet
        open={leave}
        onClose={() => setLeave(false)}
        title="Leave without saving?"
        footer={
          <>
            <Button
              variant="quiet"
              label="Leave"
              onPress={() => {
                forget();
                router.back();
              }}
            />
            <Button label="Stay" onPress={() => setLeave(false)} />
          </>
        }
      >
        {null}
      </Sheet>
      {editor && g && written ? (
        <TemplateEditor g={g} type={written.type} startClipId={editor.clip} ownerId="reference" companyId={companyId} onChange={(fn) => setG((cur) => (cur ? fn(cur) : cur))} onClose={() => setEditor(null)} />
      ) : null}
      {party ? <Celebration twin={written?.type !== 'Long Text'} title="Post saved!" /> : null}
    </>
  );

  if (stage === 'review' && written && g) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
        <PushHeader close onBack={close} center={captionOnly ? <Text style={ROW_TITLE}>From Instagram caption</Text> : <TypeBadge read={read} type={written.type} />} />
        <View style={{ flex: 1, opacity: rewriting ? 0.45 : 1 }} pointerEvents={rewriting ? 'none' : 'auto'}>
          <ReferenceReview g={g} type={written.type} onOpenClip={(clip) => setEditor({ clip })}
            onText={(onScreen) => setG((cur) => cur?.clips[0]
              ? { ...cur, clips: [{ ...cur.clips[0], onScreen, doc: null }] }
              : cur)} />
        </View>
        <Footer>
          <Button variant="quiet" icon="refresh" label={rewriting ? 'Writing' : 'Rewrite'} disabled={rewriting || saving} onPress={() => void rewrite()} />
          <Button icon="check" label={saving ? 'Saving' : 'Save'} disabled={rewriting || saving} onPress={() => void save()} />
        </Footer>
        {overlays}
      </View>
    );
  }

  if (stage === 'making') {
    const title = captionOnly ? 'Writing from caption' : read ? 'Writing your post' : READING[phase];
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
        <PushHeader close onBack={close} />
        <View style={{ paddingHorizontal: space.screen, gap: 12 }}>
          <Animated.Text key={title} entering={FadeIn.duration(220)} style={[text.title, { fontSize: 28, lineHeight: 34 }]}>
            {title}
          </Animated.Text>
          <Progress at={read ? 0.7 : AT[phase]} writing={!!read} />
        </View>
        <View style={{ paddingHorizontal: space.screen, paddingTop: 18 }}>
          <View style={ROW}>
            {/instagram\./.test(url ?? '') ? (
              <InstagramFill radius={TILE_RADIUS} style={TILE}>
                {/* In a View so the mark sits over the fill on the web too. */}
                <View>
                  <InstagramMark size={24} />
                </View>
              </InstagramFill>
            ) : (
              <View style={[TILE, { borderRadius: TILE_RADIUS, backgroundColor: color.grey1 }]}>
                <TikTokMark size={24} brand />
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={ROW_TITLE}>
                {url ? linkLabel(url) : ''}
              </Text>
              {read && readMeta(read) ? (
                <Animated.Text entering={FadeIn.duration(220)} numberOfLines={1} style={[text.meta, { marginTop: 3 }]}>
                  {readMeta(read)}
                </Animated.Text>
              ) : null}
            </View>
            {read ? (
              <Animated.View entering={FadeIn.duration(220)} style={{ width: 44, alignItems: 'center' }}>
                <Icon name="check_circle" size={26} color={color.green} />
              </Animated.View>
            ) : null}
          </View>
          {read ? (
            <Animated.View entering={FadeIn.duration(260)} style={ROW}>
              <View style={{ borderRadius: TILE_RADIUS, overflow: 'hidden' }}>
                <TypeTile type={read.type} size={44} />
              </View>
              <Text numberOfLines={1} style={[ROW_TITLE, { flex: 1 }]}>
                {read.type}
              </Text>
            </Animated.View>
          ) : null}
        </View>
        {overlays}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
      <PushHeader close onBack={close} right={failed ? (
        <TextButton label="Discard" onPress={() => { void api.dismiss(failed.id); router.back(); }} />
      ) : null} />
      <View style={{ flex: 1, paddingHorizontal: space.screen, gap: 12 }}>
        <Text style={[text.title, { marginBottom: 8 }]}>Add a link</Text>

        {problem ? (
          <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(140)}>
            <AiNote icon="error" body={problem} />
          </Animated.View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 64, paddingLeft: 14, paddingRight: 10, backgroundColor: color.card, borderRadius: radius.card, borderWidth: 2, borderColor: linkError ? color.pink : 'transparent', ...shadow.card }}>
          <View style={{ width: 36, height: 36, borderRadius: radius.pill, backgroundColor: url ? color.greenTint : color.blueTint, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={url ? 'check' : 'link'} size={20} weight={url ? 700 : undefined} color={url ? color.green : color.blueDeep} />
          </View>
          <TextInput
            value={link}
            onChangeText={(t) => {
              setLinkError(false);
              // A share message lands as text around the address: keep the address.
              const found = t.length - link.length > 12 ? socialLink(t) : null;
              setLink(found ?? t);
            }}
            placeholder="TikTok or Instagram link"
            placeholderTextColor={color.grey3}
            accessibilityLabel="TikTok or Instagram link"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="next"
            style={{ flex: 1, height: 48, fontSize: 16, color: color.ink }}
          />
          {link.trim() ? (
            <Press accessibilityRole="button" accessibilityLabel="Clear link" onPress={() => { setLink(''); setLinkError(false); }} style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="close" size={20} color={color.grey3} />
            </Press>
          ) : (
            <Button pill variant="secondary" label="Paste" onPress={() => void paste()} />
          )}
        </View>

        <View style={{ minHeight: 132, paddingVertical: 14, paddingHorizontal: 16, backgroundColor: color.card, borderRadius: radius.card, ...shadow.card }}>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="What to change (optional)"
            placeholderTextColor={color.grey3}
            accessibilityLabel="What to change"
            multiline
            maxLength={600}
            textAlignVertical="top"
            style={{ flex: 1, minHeight: 100, padding: 0, fontSize: 16, lineHeight: 22, color: color.ink }}
          />
        </View>
      </View>
      <Footer>
        {canUseCaption ? (
          <>
            <Button label="Retry video" variant="quiet" onPress={start} />
            <Button label="Use caption" onPress={() => void draftFromCaption()} />
          </>
        ) : <Button label="Make post" icon="auto_awesome" disabled={!link.trim()} onPress={start} />}
      </Footer>
      {overlays}
    </KeyboardAvoidingView>
  );
}

const TILE_RADIUS = 12;
const TILE = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
const ROW = { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 12, paddingLeft: 12, paddingRight: 6, marginBottom: 12, borderRadius: radius.card, backgroundColor: color.card, ...shadow.card } as const;
const ROW_TITLE = { fontSize: 16, lineHeight: 20, fontWeight: '600', color: color.ink } as const;

/** The kind of post, in the header of the review: read from the link, never asked. */
function TypeBadge({ read, type }: { read: ReferenceRead | null; type: WrittenPost['type'] }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: color.ink }}>{type}</Text>
      {read?.author ? (
        <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 22, color: color.grey4, maxWidth: 130 }}>
          {`@${read.author}`}
        </Text>
      ) : null}
    </View>
  );
}

/** The bar under the title: moves to each step of the reading, then creeps while the post is written. */
function Progress({ at, writing }: { at: number; writing: boolean }) {
  const p = useSharedValue(0.04);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    // Each step eases toward the next one's mark, so the bar never sits still.
    if (writing) p.set(withTiming(0.96, { duration: 45_000, easing: Easing.out(Easing.cubic) }));
    else p.set(withTiming(at, { duration: 9000, easing: Easing.out(Easing.cubic) }));
  }, [at, writing, p]);
  const bar = useAnimatedStyle(() => ({ width: p.get() * width }));
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: 6, borderRadius: radius.pill, backgroundColor: color.grey2, overflow: 'hidden' }}>
      <Animated.View style={[{ height: 6, borderRadius: radius.pill, backgroundColor: color.blue }, bar]} />
    </View>
  );
}
