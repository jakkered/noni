// A creator's slideshow, start to send, on one editor. A guided brief opens
// straight on its slides: the words are already in place and each empty slide
// has Add image with the company's one line on what pictures to use; one trip
// to the camera roll fills them all, in order. With no template (an outline or a post from scratch) the photos
// picked become the slides and more can be added. Next opens the caption,
// then Review shows the post as the feed will, and Send is there.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { labelBox, uid, type Brief, type ClipDoc } from '../../../../lib/brief-library';
import { slideOnScreen } from '../../../../lib/brief-template-slides';
import { prewarmPostCaption, type CaptionHints } from '../../../../lib/post-caption';
import { color, editor, text } from '../../../../theme/v2';
import { pickFromLibrary } from '../../briefs/slides/photo-picker';
import { Button, Sheet, tap } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { useAuth } from '../../../../lib/auth';
import { addUsedPhotos, loadUsedPhotos, sizedPhoto } from '../../../../lib/slide-photos';
import type { PickedPhoto } from '../../../../lib/submissions';
import { PhotoSheet } from './PhotoSheet';
import { RollPicker, rollAccess } from './RollPicker';
import { ReviewSlides } from './ReviewSlides';
import { CaptionCard } from '../CaptionCard';
import { SentOverlay } from '../SentOverlay';
import { SlideshowEditor } from '../slideshow/SlideshowEditor';
import type { EdSlide } from '../slideshow/SlideView';
import { clearSlidesDraft, loadSlidesDraft, saveSlidesDraft, slideDoc, slidesFromBrief, type Slide } from './model';

/** Most photos one post holds, the same as TikTok. */
const MAX_SLIDES = 35;

export interface CreatorSlidesProps {
  /** The brief being made; absent for a post from scratch. */
  brief?: Brief | null;
  handle?: string;
  companyId?: string;
  onClose: () => void;
  /** The post the caption belongs to, made the first time Next is tapped. */
  ensurePost?: () => Promise<{ id: string; caption?: string | null }>;
  /** Uploads the slides (photos, crops, words) as a slideshow submission. Resolves when the server has it. */
  onSubmit: (slides: Slide[], onProgress: (done: number, total: number) => void, caption?: string) => Promise<void>;
  /** After the Sent moment. */
  onSent: () => void;
  /** Where this post's slides are kept on the phone; the brief's own place when absent. */
  draftKey?: string;
  /** What pictures to use, said under Add image on every empty slide: the company's one line. */
  photoLine?: string | null;
}

/** A row the brief writes by itself from the script: the slides already say it. */
const AUTO_ROW = /^(search|hook|clip \d+)\s*:/i;
/** The team's own note for a slideshow, without the script rows. */
function teamNotes(brief: Brief, guided: boolean): string {
  const lines = brief.notes.split('\n').map((l) => l.trim());
  return (guided ? lines.filter((l) => !AUTO_ROW.test(l)) : lines).join('\n').trim();
}
const words = (t: string) => t.replace(/\s+/g, ' ').trim();
/**
 * A draft from before words were set by fitLabel holds them in the old box, broken where the source broke them.
 * Words the creator has not touched (the same words, still in that old box) take today's setting; their photo, crop
 * and anything they did edit stay.
 */
function resetText(draft: Slide, fresh: Slide | undefined): Slide {
  if (!draft.doc || !fresh?.doc) return draft;
  let changed = false;
  const texts = draft.doc.texts.map((t) => {
    const now = fresh.doc?.texts.find((f) => f.id === t.id);
    if (!now || now.text === t.text || t.spans.length || words(now.text) !== words(t.text) || t.w !== 88 || t.size !== labelBox(t.text).size) return t;
    changed = true;
    return { ...t, text: now.text, w: now.w, size: now.size, x: now.x, y: now.y };
  });
  return changed ? { ...draft, doc: { ...draft.doc, texts }, text: slideOnScreen({ ...draft.doc, texts }) } : draft;
}

/** A photo on a slide, or a picture the creator laid on one (the template's own pictures are not theirs). */
const hasPicture = (slides: Slide[], template: Set<string>) => slides.some((s) => !!s.photo || slideDoc(s).overlays.some((o) => !template.has(o.id)));

const toEd = (s: Slide, hint?: string): EdSlide => ({ id: s.id, doc: slideDoc(s), photo: s.photo?.uri ?? null, crop: s.crop, aspect: s.photo?.source ? s.photo.source.width / s.photo.source.height : null, hint });

export function CreatorSlides({ brief, handle, companyId, onClose, ensurePost, onSubmit, onSent, draftKey: ownKey, photoLine }: CreatorSlidesProps) {
  const guided = !!brief && brief.kind === 'Guided' && (brief.clips ?? []).length > 0;
  const draftKey = ownKey ?? brief?.id ?? 'free';
  const [slides, setSlides] = useState<Slide[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [briefOpen, setBriefOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  /** The last look at the post, after the caption and before it is sent. */
  const [reviewOpen, setReviewOpen] = useState(false);
  const [post, setPost] = useState<{ id: string; caption?: string | null } | null>(null);
  const captionText = useRef<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const slidesRef = useRef<Slide[]>([]);
  /** The slide whose photo was just added, so the editor opens its crop. */
  const [cropNow, setCropNow] = useState<{ id: string; n: number } | null>(null);
  const cropSeq = useRef(0);
  const framed = (id: string) => setCropNow({ id, n: ++cropSeq.current });

  // Photos used on slideshows before, on this phone: Add image opens them beside the camera roll.
  const meId = useAuth().profile?.id ?? null;
  const [used, setUsed] = useState<PickedPhoto[]>([]);
  useEffect(() => {
    if (!meId) return;
    let live = true;
    void loadUsedPhotos(meId).then((list) => live && setUsed(list));
    return () => {
      live = false;
    };
  }, [meId]);
  const [sheet, setSheet] = useState<{ limit: number; done: (photos: PickedPhoto[]) => void } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [roll, setRoll] = useState<{ limit: number; done: (photos: PickedPhoto[]) => void } | null>(null);
  /** Up to `limit` photos: from the camera roll, or one used before. Empty when nothing was chosen. */
  const choose = useCallback(
    async (limit: number): Promise<PickedPhoto[]> => {
      const fromRoll = async () => {
        // The camera roll inside the app, numbered in the order picked; the phone's own picker when it cannot be read.
        const photos = (await rollAccess())
          ? await new Promise<PickedPhoto[]>((resolve) => setRoll({ limit, done: resolve }))
          : await pickFromLibrary(limit);
        setRoll(null);
        if (photos.length && meId) void addUsedPhotos(meId, photos).then(setUsed);
        return photos;
      };
      const how = await new Promise<PickedPhoto[] | 'roll'>((resolve) => {
        setSheet({ limit, done: (photos) => resolve(photos) });
        rollRef.current = () => resolve('roll');
        setSheetOpen(true);
      });
      setSheetOpen(false);
      if (how !== 'roll') return how;
      // The phone's picker cannot come up while the sheet is still going down.
      await new Promise((r) => setTimeout(r, 380));
      return fromRoll();
    },
    [meId],
  );
  const rollRef = useRef<() => void>(() => undefined);

  const templatePics = useRef<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    void loadSlidesDraft(draftKey).then((d) => {
      if (!live) return;
      const fresh = brief && guided ? slidesFromBrief(brief) : [];
      templatePics.current = new Set(fresh.flatMap((f) => slideDoc(f).overlays.map((o) => o.id)));
      // A draft keeps its photos, crops and edits; a template that changed length starts over.
      const kept = d && (!guided || d.length === fresh.length) ? d : null;
      const start = kept ? (guided ? kept.map((sl, k) => resetText(sl, fresh[k])) : kept) : fresh;
      slidesRef.current = start;
      setSlides(start);
    });
    return () => {
      live = false;
    };
  }, [brief, guided, draftKey]);

  // The post is made when the slideshow gets its first picture, not at Next: Drafts lists posts, so a slideshow left
  // half done before Next had nowhere to be found again. Words alone make no draft (owner 2026-12-11): a draft is
  // always a picture. From then on every change is kept as it is made, so closing or swiping out loses nothing.
  const ensureRef = useRef(ensurePost);
  useEffect(() => {
    ensureRef.current = ensurePost;
  }, [ensurePost]);
  const asked = useRef(false);
  const postRef = useRef<string | null>(null);
  const commit = useCallback(
    (fn: (ss: Slide[]) => Slide[]) => {
      const next = fn(slidesRef.current);
      slidesRef.current = next;
      setSlides(next);
      saveSlidesDraft(draftKey, next);
      // Kept under the post too, so Drafts shows this slideshow's own first photo.
      if (postRef.current) saveSlidesDraft(`post:${postRef.current}`, next);
      if (!asked.current && ensureRef.current && hasPicture(next, templatePics.current)) {
        asked.current = true;
        void ensureRef.current().then(
          (made) => {
            postRef.current = made.id;
            saveSlidesDraft(`post:${made.id}`, slidesRef.current);
            setPost(made);
          },
          () => {
            asked.current = false;
          },
        );
      }
    },
    [draftKey],
  );
  const patch = useCallback((id: string, p: Partial<Slide>) => commit((ss) => ss.map((s) => (s.id === id ? { ...s, ...p } : s))), [commit]);

  /**
   * One trip to the camera roll. On a template the photos fill the empty slides in order, starting at the one
   * in view (or replace just that one when it already has a photo); with no template each photo is a new slide.
   */
  const pick = useCallback(
    async (id: string | null, append = false) => {
      if (picking) return;
      setPicking(true);
      try {
        const ss = slidesRef.current;
        if (!guided && (append || !ss.length || !id)) {
          const room = MAX_SLIDES - ss.length;
          if (room <= 0) return;
          const photos = await choose(room);
          if (!photos.length) return;
          commit((cur) => cur.concat(photos.map((photo) => ({ id: uid(), photo, text: '', doc: null, crop: null }))));
          setIdx(ss.length);
          return;
        }
        const at = Math.max(0, ss.findIndex((s) => s.id === id));
        const target = ss[at];
        if (target?.photo) {
          const [photo] = await choose(1);
          if (photo) {
            patch(target.id, { photo, crop: null });
            framed(target.id);
          }
          return;
        }
        const order = ss.slice(at).concat(ss.slice(0, at)).filter((s) => !s.photo);
        const photos = await choose(order.length);
        if (!photos.length) return;
        const byId = new Map(photos.map((photo, k) => [order[k].id, photo]));
        commit((cur) => cur.map((s) => (byId.has(s.id) ? { ...s, photo: byId.get(s.id) ?? null, crop: null } : s)));
        // The slide in view is framed first; the others keep the middle of their photo until they are opened.
        if (target && byId.has(target.id)) framed(target.id);
      } catch (e) {
        toast.error(e instanceof Error && /permission|denied|access/i.test(e.message) ? 'Allow photo access in Settings to add photos.' : 'Could not open your photos. Try again.');
      } finally {
        setPicking(false);
      }
    },
    [choose, commit, guided, patch, picking],
  );

  // From scratch there is nothing to read first: the camera roll opens straight away.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !slides || brief || slides.length) return;
    opened.current = true;
    void pick(null);
  }, [slides, brief, pick]);

  const captionHints = useCallback((): CaptionHints => ({ onScreen: slidesRef.current.map((s) => s.text).filter(Boolean) }), []);
  // The caption is written as soon as there is a post to write it for (the first change to a slide), so it is
  // waiting in the send sheet instead of being written while the creator watches.
  const postId = post?.id;
  const hasCaption = !!(post?.caption ?? '').trim();
  useEffect(() => {
    if (postId && !hasCaption) prewarmPostCaption(postId, captionHints());
  }, [postId, hasCaption, captionHints]);

  if (!slides) return <View style={{ flex: 1, backgroundColor: editor.black }} />;

  const notes = brief ? teamNotes(brief, guided) : '';
  // The same line on every slide: a slide's own shot note read as a subtitle and was often wrong for the creator.
  const eds = slides.map((s) => toEd(s, photoLine ?? undefined));
  const n = slides.length;
  const filled = slides.filter((s) => s.photo).length;
  const ready = n > 0 && filled === n;

  const next = () => {
    if (!ready) {
      const empty = slides.find((s) => !s.photo);
      if (empty) {
        setIdx(slides.indexOf(empty));
        void pick(empty.id);
      } else void pick(null);
      return;
    }
    setSendOpen(true);
    if (!post && ensurePost) void ensurePost().then(setPost).catch(() => undefined);
  };

  const send = async () => {
    if (sending) return;
    tap();
    setSending(true);
    setProgress(null);
    try {
      await onSubmit(slidesRef.current, (done, total) => setProgress({ done, total }), captionText.current);
      clearSlidesDraft(draftKey);
      if (postRef.current) clearSlidesDraft(`post:${postRef.current}`);
      setSendOpen(false);
      setReviewOpen(false);
      setSent(true);
      setTimeout(onSent, 1500);
    } catch (e) {
      toast.error(e instanceof Error ? `Could not send. ${e.message}` : 'Could not send. Try again.');
    } finally {
      setSending(false);
      setProgress(null);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: editor.black }}>
      <SlideshowEditor
        slides={eds}
        index={idx}
        onIndex={setIdx}
        onDoc={(id, doc: ClipDoc) => patch(id, { doc, text: slideOnScreen(doc) })}
        onBack={onClose}
        backIcon="close"
        handle={handle}
        // Photos are added on the slides themselves (Add image in the middle of each); the button is only ever Next.
        primary={ready ? { label: 'Next', onPress: next, disabled: picking } : null}
        onPhoto={(id) => void pick(id || null)}
        onCrop={(id, crop) => patch(id, { crop })}
        cropNow={cropNow}
        onAdd={guided || n === 0 || n >= MAX_SLIDES ? undefined : () => void pick(null, true)}
        onDelete={
          guided
            ? undefined
            : (id) => {
                commit((ss) => ss.filter((s) => s.id !== id));
                setIdx((k) => Math.max(0, Math.min(k, slidesRef.current.length - 1)));
              }
        }
        onBrief={brief && notes && n > 0 ? () => setBriefOpen(true) : undefined}
        empty={
          brief ? (
            <View style={{ alignItems: 'center', gap: 8 }}>
              <Text numberOfLines={3} style={{ textAlign: 'center', fontSize: 20, lineHeight: 25, fontWeight: '800', letterSpacing: -0.2, color: editor.white }}>
                {brief.title}
              </Text>
              {notes ? (
                <Text numberOfLines={7} style={{ textAlign: 'center', fontSize: 15, lineHeight: 21, color: editor.w70 }}>
                  {notes}
                </Text>
              ) : null}
            </View>
          ) : undefined
        }
      >
        {brief ? (
          <Sheet open={briefOpen} onClose={() => setBriefOpen(false)} title={brief.title}>
            <Text style={[text.body, { color: color.ink }]}>{notes}</Text>
          </Sheet>
        ) : null}
        <Sheet
          open={sendOpen}
          fixed
          onClose={() => setSendOpen(false)}
          footer={
            <Button
              label="Review"
              onPress={() => {
                const latest = captionText.current;
                if (latest !== undefined) setPost((p) => p && { ...p, caption: latest });
                setSendOpen(false);
                setReviewOpen(true);
              }}
            />
          }
        >
          {post && companyId ? (
            <CaptionCard assignmentId={post.id} companyId={companyId} caption={post.caption} onText={(v) => { captionText.current = v; }} onChange={(v) => setPost((p) => (p ? { ...p, caption: v || null } : p))} editable auto hints={captionHints} />
          ) : ensurePost ? (
            <View style={{ height: 96, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color={color.grey4} />
            </View>
          ) : null}
        </Sheet>
        <RollPicker open={roll !== null} limit={roll?.limit ?? 1} onClose={() => roll?.done([])} onDone={(photos) => roll?.done(photos)} />
        <PhotoSheet
          open={sheetOpen}
          used={used}
          onClose={() => sheet?.done([])}
          onRoll={() => rollRef.current()}
          onPick={(p) => {
            // Its own copy of the crop: the same photo on two slides is framed on each by itself.
            void sizedPhoto(p).then((ready) => {
              sheet?.done([{ ...ready }]);
              if (meId) void addUsedPhotos(meId, [ready]).then(setUsed);
            });
          }}
        />
      </SlideshowEditor>
      {reviewOpen ? (
        <ReviewSlides
          slides={eds}
          handle={handle}
          caption={(post?.caption ?? '').trim()}
          sending={sending}
          sendLabel={sending ? (progress && progress.done < progress.total ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : 'Sending') : 'Send for review'}
          onBack={() => setReviewOpen(false)}
          onSend={() => void send()}
        />
      ) : null}
      {sent ? <SentOverlay assignmentId={post?.id ?? null} /> : null}
    </View>
  );
}
