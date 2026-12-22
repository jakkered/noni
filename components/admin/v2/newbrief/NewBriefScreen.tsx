import { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { logBriefEdit } from '../../../../lib/brief-ai';
import { writeBriefCaption } from '../../../../lib/brief-caption';
import { clearDraft, loadDraft, saveDraft, WIZ_V, type WizardState } from '../../../../lib/brief-drafts';
import { useLibStore } from '../../../../lib/brief-library-api';
import { briefWord, emptyGuided, outlineLine, outlineNotesWithCta, outlineParts, emptyLongText, newClip, outlineTwinId, uid, type Brief, type BriefKind, type BriefType, type GuidedState, type LongTextState } from '../../../../lib/brief-library';
import { useKeyboardHeight } from '../../../../lib/keyboard';
import { color, radius, shadow, text } from '../../../../theme/v2';
import { postsForBrief, useV2Data } from '../../../../lib/v2-posts';
import { Button, Icon, Press, SwipeTabs, TabPane, TextButton, UnderlineTabs, type IconName } from '../../../v2';
import { BriefPostsPanel } from '../posts/BriefPostsPanel';
import { LongTextView, OutlineView, TemplateView } from './BriefViews';
import { toast } from '../../../v2/Toast';
import { Celebration } from './Celebration';
import { GuidedForm, type AiState } from './GuidedForm';
import { LongTextForm } from './LongTextForm';
import { OptionCards, type OptionDef } from './OptionCards';
import { CreateSources } from '../importbrief/UploadBriefButton';
import { AddLinkSheet } from '../referencebrief/AddLinkSheet';
import { OutlineForm } from './OutlineForm';
import { StepDots } from './StepDots';
import { TemplateEditor } from './TemplateEditor';

type Step = { key: 'type' | 'kind'; title: string; options: OptionDef[] } | { key: 'compose' };

const STEPS: Step[] = [
  {
    key: 'type',
    title: 'Post type',
    options: [
      { label: 'Talking Head', icon: 'record_voice_over' },
      { label: 'Long Text', icon: 'subject' },
      { label: 'Slideshow', icon: 'photo_library' },
      { label: 'Greenscreen', icon: 'wallpaper' },
    ],
  },
  {
    key: 'kind',
    title: 'Which format?',
    options: [
      { label: 'Guided', icon: 'format_list_numbered' as IconName },
      { label: 'Outline', icon: 'segment' },
    ],
  },
  { key: 'compose' },
];

/** What each format is, in the owner's words, shown full screen before a manager's first one. */
const KIND_INTRO: Record<BriefKind, { title: string; body: string }> = {
  Guided: {
    title: "What's a guided post?",
    body: 'Guided posts are templates your creators record clip by clip. You write the text on screen and a short teleprompter script for each clip, and your creators just film it!',
  },
  Outline: {
    title: "What's an outline post?",
    body: 'Outline posts are where your creators have much more freedom. You set a post title with some notes, and your creators film it however they want!',
  },
};

/** A small picture of the format: three numbered clips with their text on screen, or a card with a title and notes. */
function KindArt({ kind }: { kind: BriefKind }) {
  if (kind === 'Guided') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 32 }}>
        {[1, 2, 3].map((n) => (
          <View key={n} style={{ width: 72, height: 128, borderRadius: 14, backgroundColor: n === 2 ? color.blue : color.blueTint, alignItems: 'center', paddingTop: 22, transform: [{ translateY: n === 2 ? -8 : 0 }] }}>
            <View style={{ width: 44, height: 12, borderRadius: radius.pill, backgroundColor: color.white }} />
            <View style={{ position: 'absolute', bottom: 10, width: 24, height: 24, borderRadius: radius.pill, backgroundColor: color.white, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, lineHeight: 16, fontWeight: '800', color: color.blueDeep }}>{n}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={{ width: 220, padding: 18, borderRadius: radius.card, backgroundColor: color.card, gap: 10, marginBottom: 32, ...shadow.card }}>
      <View style={{ width: '62%', height: 14, borderRadius: radius.pill, backgroundColor: color.blue }} />
      <View style={{ width: '100%', height: 9, borderRadius: radius.pill, backgroundColor: color.grey2, marginTop: 4 }} />
      <View style={{ width: '88%', height: 9, borderRadius: radius.pill, backgroundColor: color.grey2 }} />
      <View style={{ width: '54%', height: 9, borderRadius: radius.pill, backgroundColor: color.grey2 }} />
    </View>
  );
}

export interface NewBriefScreenProps {
  /** `new` for a post from the Create button (its draft survives closing); a saved brief's id to edit it. */
  slot: string;
  /** The format is already chosen: the format step is skipped and Long Text, which has none, is not offered. */
  startKind?: BriefKind;
  /** Briefs tab root to land on after the celebration. */
  briefsHref: string;
  /** Route prefix for a post made from this brief, `<prefix>/<postId>`. */
  postHref: string;
  userId?: string | null;
  /** Brand library for the editor's Image tool. */
  companyId?: string;
}

/** The brief a saved template or outline reopens as. */
function fromBrief(b: Brief): Pick<WizardState, 'g' | 'lt'> {
  if (b.type === 'Long Text' && b.kind === 'Guided') {
    return { lt: b.lt || { title: b.title, notes: b.notes || '', onScreen: b.clips?.[0]?.onScreen || b.title, doc: b.clips?.[0]?.doc || null } };
  }
  if (b.kind !== 'Guided') return {};
  return {
    // The caption is written onto the post after it is saved, so the post's own is the one to keep.
    g: (b.g ? { ...b.g, caption: b.g.caption || b.caption || '' } : null) || {
      ...emptyGuided(),
      title: b.title,
      notes: b.notes || '',
      link: b.link || '',
      audio: b.audio || { mode: 'creator', track: null },
      fullGreen: b.clips && b.clips.length ? b.clips.every((c) => c.green) : true,
      gs: b.clips?.[0]?.gs || null,
      clips: (b.clips || []).map((c) => newClip(c.text || '', { onScreen: c.onScreen || '', cta: !!c.cta, green: !!c.green, gs: c.gs || null, doc: c.doc || null })),
    },
  };
}

/** A guided post opened to edit shows the CTA its outline already carries. */
function withTwinCta(parts: Pick<WizardState, 'g' | 'lt'>, b: Brief): Pick<WizardState, 'g' | 'lt'> {
  if (!parts.g || /\S/.test(parts.g.outlineCta ?? '')) return parts;
  const twin = useLibStore.getState().briefs.find((x) => x.id === outlineTwinId(b.id));
  const cta = twin ? outlineParts(twin.notes).cta : '';
  return cta ? { ...parts, g: { ...parts.g, outlineCta: cta } } : parts;
}

/** A draft worth coming back to: something was written. Picks alone are not, so a new post starts at step 1. */
function draftOk(d: WizardState | null): d is WizardState {
  if (!d) return false;
  if (d.g) return /\S/.test(d.g.title) || d.g.clips.some((c) => /\S/.test(c.text));
  if (d.lt) return /\S/.test(d.lt.title);
  return /\S/.test(d.title || '');
}

/** Create a post (type, format, compose) or edit a saved brief. Drafts persist per slot. */
export function NewBriefScreen({ slot, startKind, briefsHref, postHref, userId = null, companyId = '' }: NewBriefScreenProps) {
  const router = useRouter();
  // Add link opens here, over Create. Once a run is started the sheet closes first and only then does Create
  // leave for Briefs: closing this screen and opening a sheet in the same moment crashed the app.
  const [linking, setLinking] = useState(false);
  const linkStarted = useRef(false);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const existing = useLibStore((s) => s.briefs.find((b) => b.id === slot));
  const saveBrief = useLibStore((s) => s.saveBrief);
  const removeBrief = useLibStore((s) => s.removeBrief);
  const setJustMade = useLibStore((s) => s.setJustMade);
  // A post with its format fixed keeps its own draft, so it never opens or writes over the Create button's.
  const fixedKind = existing ? undefined : startKind;
  const key = `${existing ? 'edit.' : ''}${slot}${fixedKind ? `.${fixedKind}` : ''}`;
  const posts = useV2Data((s) => s.posts);
  const madeCount = existing ? postsForBrief(posts, existing).length : 0;

  const [st, setSt] = useState<WizardState | null>(null);
  const [editMode, setEditMode] = useState(!existing);
  const [page, setPage] = useState<'brief' | 'posts'>('brief');
  const [editor, setEditor] = useState<{ clip: string | null } | null>(null);
  const [gai, setGai] = useState<AiState | null>(null);
  const [party, setParty] = useState<{ id: string; twin: boolean } | null>(null);
  const [arm, setArm] = useState(false);
  const [saving, setSaving] = useState(false);
  // Bumped when Save is pressed with no CTA: the form opens on it.
  /** What this format is, before step 1 of a post whose format is fixed. */
  const [intro, setIntro] = useState(false);
  // The library is otherwise loaded by the Briefs tab only. Opened from the setup list before that tab
  // was ever visited, it had no company and every save was refused.
  useEffect(() => {
    if (companyId && useLibStore.getState().companyId !== companyId) void useLibStore.getState().load(companyId);
  }, [companyId]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const advancing = useRef(false);
  useEffect(() => {
    const list = timers.current;
    return () => list.forEach(clearTimeout);
  }, []);

  // Restore the draft for this slot, or open the saved brief on its compose step.
  useEffect(() => {
    let live = true;
    void loadDraft(key).then((d) => {
      if (!live) return;
      const ex = useLibStore.getState().briefs.find((b) => b.id === slot);
      // A saved brief always opens as saved; only a new post resumes its draft, and only one with writing in it.
      const init: WizardState = !ex && draftOk(d)
        ? d
        : ex
          ? { v: WIZ_V, step: 2, type: ex.type, kind: ex.type === 'Long Text' && ex.kind === 'Guided' ? 'Long Text' : ex.kind, title: ex.title, ...(ex.kind === 'Outline' ? outlineParts(ex.notes) : { notes: ex.notes }), link: ex.link || '', tags: ex.tags || [], music: !!ex.audio && ex.audio.mode !== 'none', g: null, lt: null, ...withTwinCta(fromBrief(ex), ex) }
          : { v: WIZ_V, step: 0, ...(fixedKind ? { kind: fixedKind } : {}) };
      // Unfinished writing goes straight back to where it was.
      setIntro(!!fixedKind && init.step === 0);
      setSt(ex ? { ...init, step: 2, type: ex.type, kind: ex.type === 'Long Text' && ex.kind === 'Guided' ? 'Long Text' : ex.kind, editingExisting: true } : init);
    });
    return () => {
      live = false;
    };
  }, [key, slot, fixedKind]);

  // Persist on every change, debounced a little. A saved brief only drafts while editing.
  useEffect(() => {
    if (!st || (existing && !editMode)) return;
    const t = setTimeout(() => saveDraft(key, st), 150);
    return () => clearTimeout(t);
  }, [st, key, existing, editMode]);

  const patch = (p: Partial<WizardState>) => setSt((x) => (x ? { ...x, ...p } : x));

  if (!st) return <View style={{ flex: 1, backgroundColor: color.bg }} />;

  if (intro && fixedKind) {
    const about = KIND_INTRO[fixedKind];
    return (
      <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top }}>
        <View style={{ height: 52, justifyContent: 'center', paddingLeft: 4 }}>
          <Press accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={26} color={color.ink} />
          </Press>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 28, paddingBottom: 40 }}>
          <KindArt kind={fixedKind} />
          <Text style={[text.title, { textAlign: 'center' }]}>{about.title}</Text>
          <Text style={{ marginTop: 14, fontSize: 18, lineHeight: 26, fontWeight: '500', textAlign: 'center', color: color.grey4 }}>{about.body}</Text>
        </View>
        <View style={{ flexDirection: 'row', paddingHorizontal: 20, paddingBottom: Math.max(insets.bottom, 20) }}>
          <Button label="Get started" onPress={() => setIntro(false)} />
        </View>
      </View>
    );
  }

  const step = STEPS[st.step];
  const compose = step.key === 'compose';
  const guided = compose && st.kind === 'Guided';
  const isLong = compose && st.kind === 'Long Text';
  const type = (st.type ?? 'Talking Head') as BriefType;
  const g: GuidedState = st.g ?? emptyGuided();
  const lt: LongTextState = st.lt ?? emptyLongText();
  // A Long Text is only ever guided: it has no format to pick.
  const dots = fixedKind || st.type === 'Long Text' ? [0, 2] : [0, 1, 2];
  const val = compose
    ? guided
      ? /\S/.test(g.title) && g.clips.some((c) => /\S/.test(c.text) || /\S/.test(c.onScreen) || !!c.doc?.texts.some((t) => /\S/.test(t.text)))
      : isLong
        ? /\S/.test(lt.title) && /\S/.test(lt.onScreen)
        : /\S/.test(st.title || '')
    : !!st[step.key as 'type' | 'kind'];

  const next = () =>
    setSt((x) => {
      if (!x) return x;
      // A guided Long Text has a form of its own (one clip, its text), and a Long Text is always guided:
      // the format step is skipped for it. One saved as an outline before that still opens as an outline.
      const kindOf = (k: WizardState['kind']) => (x.type === 'Long Text' && k === 'Guided' ? 'Long Text' : k);
      if (x.step === 0 && x.type === 'Long Text' && !fixedKind) return { ...x, kind: 'Long Text', step: 2 };
      if (x.step === 0 && fixedKind) return { ...x, kind: kindOf(fixedKind), step: 2 };
      if (x.step === 1) return { ...x, kind: kindOf(x.kind), step: 2 };
      return { ...x, step: Math.min(2, x.step + 1) as WizardState['step'] };
    });
  const pick = (v: string) => {
    if (step.key === 'compose' || advancing.current) return;
    const k = step.key;
    advancing.current = true;
    setSt((x) => (x ? { ...x, [k]: v as BriefType & BriefKind } : x));
    timers.current.push(
      setTimeout(() => {
        advancing.current = false;
        next();
      }, 340),
    );
  };
  const back = () => {
    if (st.step === 0 || existing) {
      router.back();
      return;
    }
    setSt((x) => (x ? { ...x, step: (x.step === 2 && (fixedKind || x.type === 'Long Text') ? 0 : x.step - 1) as WizardState['step'] } : x));
  };

  const celebrate = (id: string, twin: boolean) => {
    if (existing) {
      router.back();
      return;
    }
    setParty({ id, twin });
    timers.current.push(
      setTimeout(() => {
        setJustMade(twin ? [id, outlineTwinId(id)] : [id]);
        try {
          router.dismissAll();
        } catch {
          // already at the root
        }
        // Made from the onboarding list: back to it, where the step now shows done.
        router.navigate((fixedKind ? '/(admin)/(tabs)' : briefsHref) as Href);
      }, 2300),
    );
  };

  /** What the manager kept and changed of an AI fill teaches the next one. */
  const learn = (id: string) => {
    if (guided) {
      logBriefEdit({
        libraryBriefId: id,
        type,
        ai: g.ai,
        angle: g.angle,
        saved: { title: g.title.trim(), clips: g.clips.map((c) => ({ say: c.text, onScreen: c.onScreen, cta: c.cta })), caption: g.caption, tags: g.tags },
      });
    } else if (isLong) {
      logBriefEdit({ libraryBriefId: id, type: 'Long Text', ai: lt.ai, saved: { title: lt.title.trim(), clips: [{ say: '', onScreen: lt.onScreen, cta: false }], caption: '', tags: [] } });
    }
  };

  /** Waits for the server; a failed save stays queued on this device and offers a retry. */
  const afterSave = async (synced: Promise<string | null>, id: string, twin: boolean) => {
    // Save changes closes at once: the change is already in the list on this phone, and the server gets it behind
    // the screen. One that does not get through stays queued and is sent again on its own.
    if (existing) {
      learn(id);
      clearDraft(key);
      router.back();
      void synced.then((err) => {
        if (err) toast.error("Couldn't save to your team yet. It's kept on this phone.");
      });
      return;
    }
    setSaving(true);
    const err = await synced;
    setSaving(false);
    if (err) {
      toast.error("Couldn't save to your team yet. It's kept on this phone.", { label: 'Retry', onPress: () => void finish() });
      return;
    }
    learn(id);
    clearDraft(key);
    celebrate(id, twin);
  };

  const finish = async () => {
    if (saving) return;
    // The keyboard would sit over the result of the save.
    Keyboard.dismiss();
    const by = { userId, name: 'You' };
    const id = existing ? existing.id : slot === 'new' ? uid() : slot;
    if (guided) {
      // Nothing is asked for the outline saved beside it: it is the post's notes, and it keeps a CTA it already has.
      const phrase = (g.phrase || g.title).trim();
      const notes = (g.notes || '').trim() || [`Search: ${phrase}`].concat(g.clips.map((c, i) => `${type === 'Long Text' ? 'Clip' : i === 0 ? 'Hook' : `Clip ${i}`}: ${c.text}`)).filter(Boolean).join('\n');
      const { synced } = saveBrief(
        {
          id,
          type,
          kind: 'Guided',
          title: g.title.trim(),
          notes,
          outlineNotes: outlineLine(g.title, g.outlineNote),
          outlineCta: (g.outlineCta ?? '').trim() || undefined,
          link: g.link || '',
          g,
          audio: g.audio,
          caption: g.caption,
          tags: g.tags,
          clips: g.clips.map((c) => ({ ...c, green: type === 'Greenscreen' && (g.fullGreen || c.green), gs: type === 'Greenscreen' ? (g.fullGreen ? g.gs : c.gs) : null })),
        },
        by,
      );
      // No caption yet: it is written from the post once the post is with the team. Nobody types one.
      if (!/\S/.test(g.caption || '')) void synced.then((err) => (err ? undefined : writeBriefCaption(id)));
      await afterSave(synced, id, true);
      return;
    }
    if (isLong) {
      const { synced } = saveBrief({ id, type: 'Long Text', kind: 'Guided', noTwin: true, title: lt.title.trim(), notes: lt.notes || '', lt, clips: [newClip(lt.notes || '', { onScreen: lt.onScreen, doc: null })] }, by);
      await afterSave(synced, id, false);
      return;
    }
    // The music line is shown from audio.mode; strip any copy an older save appended to the notes.
    const written = (st.notes || '').replace(/\n?Music: pick a sound that fits and add it on Instagram and TikTok\./g, '').trim();
    const notes = outlineNotesWithCta(written, st.cta);
    const { synced } = saveBrief(
      {
        id,
        type,
        kind: (st.kind ?? 'Outline') as BriefKind,
        title: (st.title || '').trim(),
        notes,
        audio: { mode: st.music ? 'creator' : 'none', track: null },
        link: (st.link || '').trim(),
        tags: st.tags || [],
        // A Long Text outline is still the 6 second clip: one empty clip, the creator writes the text.
        ...(type === 'Long Text' ? { clips: [newClip('', { onScreen: '', doc: null })] } : {}),
      },
      by,
    );
    await afterSave(synced, id, false);
  };

  const del = () => {
    if (!existing) return;
    if (!arm) {
      setArm(true);
      timers.current.push(setTimeout(() => setArm(false), 2500));
      return;
    }
    const { synced } = removeBrief(existing.id);
    clearDraft(key);
    router.back();
    void synced.then((err) => {
      if (err) toast.error("Deleted on this phone. We'll remove it for your team when you're back online.");
    });
  };

  const word = existing ? briefWord(existing) : '';
  const busy = !!gai;
  const viewing = !!existing && !editMode;
  const showPosts = viewing && page === 'posts';
  const updateG = (fn: (cur: GuidedState) => GuidedState) => setSt((x) => (x ? { ...x, g: fn(x.g ?? emptyGuided()) } : x));
  const setLt = (p: Partial<LongTextState>) => setSt((x) => (x ? { ...x, lt: { ...(x.lt ?? emptyLongText()), ...p } } : x));
  const startEdit = () => {
    setEditMode(true);
  };
  /** The template in the creator's editor, playhead on the tapped clip. */
  const openEditor = (clipId: string | null) => {
    setEditor({ clip: clipId });
  };

  return (
    <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: insets.top, paddingBottom: keyboard }}>
      <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingLeft: 4, paddingRight: 8 }}>
        <Press accessibilityRole="button" accessibilityLabel={st.step === 0 || existing ? 'Close' : 'Back'} onPress={back} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={st.step === 0 || existing ? 'close' : 'chevron_left'} size={st.step === 0 || existing ? 26 : 32} color={color.ink} />
        </Press>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          {existing ? <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '700', color: color.ink }}>{viewing ? '' : word}</Text> : <StepDots steps={dots} step={st.step} />}
        </View>
        {existing && compose && viewing ? (
          <TextButton label="Edit" onPress={startEdit} />
        ) : existing && compose ? (
          <Press
            accessibilityRole="button"
            accessibilityLabel="Delete"
            onPress={del}
            style={{ height: 36, minWidth: 44, paddingHorizontal: arm ? 14 : 0, borderRadius: radius.pill, backgroundColor: arm ? color.amber : 'transparent', alignItems: 'center', justifyContent: 'center' }}
          >
            {arm ? <Text style={{ fontSize: 14, fontWeight: '700', color: color.white }}>Delete?</Text> : <Icon name="delete" size={22} color={color.amber} />}
          </Press>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </View>

      {viewing ? (
        <View style={{ paddingHorizontal: 20, marginBottom: 14 }}>
          <UnderlineTabs items={[{ key: 'brief' as const, label: word }, { key: 'posts' as const, label: 'Posts', count: madeCount }]} value={page} onChange={setPage} />
        </View>
      ) : null}

      <SwipeTabs keys={['brief', 'posts'] as const} value={page} onChange={setPage} enabled={viewing} style={{ flex: 1 }}>
      {showPosts && existing ? (
        <TabPane k="posts">
          <BriefPostsPanel brief={existing} onOpen={(p) => router.push(`${postHref}/${p.id}` as Href)} />
        </TabPane>
      ) : viewing ? (
        <TabPane k="brief">
          {guided ? (
            <TemplateView g={g} type={type} onOpenClip={openEditor} />
          ) : isLong ? (
            <LongTextView
              lt={lt}
              onChange={(p) => {
                setLt(p);
                setEditMode(true);
              }}
            />
          ) : (
            <OutlineView title={st.title || ''} link={st.link || ''} music={!!st.music} notes={st.notes || ''} cta={st.cta || ''} tags={st.tags || []} />
          )}
        </TabPane>
      ) : compose ? (
        <TabPane k="compose">
          {guided ? (
            <GuidedForm g={g} type={type} update={updateG} ai={gai} setAi={setGai} editingExisting={!!st.editingExisting} onOpenClip={openEditor} />
          ) : isLong ? (
            <LongTextForm lt={lt} set={setLt} ai={gai} setAi={setGai} editingExisting={!!st.editingExisting} />
          ) : (
            <OutlineForm
              st={{ title: st.title || '', notes: st.notes || '', cta: st.cta || '', tags: st.tags || [] }}
              set={(p) => patch(p)}
              editingExisting={!!st.editingExisting}
            />
          )}
        </TabPane>
      ) : (
        <TabPane k={`step${st.step}`}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: 8, paddingHorizontal: 20, paddingBottom: 24 }}>
            {/* From the Create button: a post can also come in from a link or from the company's own brief. */}
            {st.step === 0 && !existing && !fixedKind ? (
              <View style={{ marginBottom: 22 }}>
                <CreateSources onLink={() => setLinking(true)} onUpload={() => router.replace('/(admin)/import-brief' as Href)} />
              </View>
            ) : null}
            <Text style={[text.meta, { fontWeight: '600' }]}>
              Step {st.step + 1} of {dots.length}
            </Text>
            <Text style={[text.title, { marginTop: 6, marginBottom: 20 }]}>{step.title}</Text>
            <OptionCards options={step.options} value={step.key === 'kind' && st.kind === 'Long Text' ? 'Guided' : st[step.key]} onPick={pick} grid={step.options.length > 2} />
          </ScrollView>
        </TabPane>
      )}
      </SwipeTabs>

      {compose && !showPosts ? (
        <View style={{ flexDirection: 'row', paddingTop: 12, paddingHorizontal: 20, paddingBottom: keyboard ? 12 : Math.max(insets.bottom, 20) + 14, backgroundColor: color.card, ...shadow.footer }}>
          {viewing ? (
            guided ? (
              <Button label="Open template" onPress={() => openEditor(g.clips[0]?.id ?? null)} />
            ) : (
              <Button variant="secondary" label="Edit" onPress={startEdit} />
            )
          ) : (
            <Button disabled={!val || busy || saving} onPress={() => void finish()} label={saving ? 'Saving…' : existing ? 'Save changes' : guided || isLong ? 'Save post' : 'Save outline'} />
          )}
        </View>
      ) : null}

      {editor ? (
        <TemplateEditor
          g={g}
          type={type}
          startClipId={editor.clip}
          ownerId={slot}
          companyId={companyId}
          onChange={(fn) => {
            updateG(fn);
            setEditMode(true);
          }}
          onClose={() => setEditor(null)}
        />
      ) : null}

      {party ? <Celebration twin={party.twin} title={fixedKind ? `First ${fixedKind.toLowerCase()} post made!` : undefined} sub={fixedKind ? '' : undefined} /> : null}

      <AddLinkSheet
        open={linking}
        onClose={() => setLinking(false)}
        userId={userId}
        onStarted={() => {
          linkStarted.current = true;
          setLinking(false);
        }}
        onGone={() => {
          if (!linkStarted.current) return;
          linkStarted.current = false;
          try {
            router.dismissAll();
          } catch {
            // already at the root
          }
          // The run shows as a row on Briefs.
          router.navigate(briefsHref as Href);
        }}
      />
    </View>
  );
}

