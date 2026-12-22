// The creator's editor after Record (and after a library upload): the reel
// editor over the studio document saved for this creator-started assignment,
// background uploads, autosave. Next opens the send step: name the post,
// watch the clips finish uploading, then it goes to review.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useRouter } from 'expo-router';

import { useAuth } from '../../../../lib/auth';
import { appliedEdit, applyEditPlan, autoFeatures, autoLibraryMedia, logEditPlanDelta, outputWords, readAutoEdit, requestEditPlan, timelineTakes, undoEditPlan } from '../../../../lib/auto-edit';
import { useTakeCaptions } from '../../../../lib/caption-status';
import { renameCreatorPost } from '../../../../lib/creator-posts-api';
import { listLibraryFeatures, listLibraryMediaRows } from '../../../../lib/library-api';
import { blockRanges } from '../../../../lib/edit-document';
import { forgetDraft, warmDraft } from '../../../../lib/draft-warm';
import { clearDraft } from '../../../../lib/recording-drafts';
import { flushProjectSave, onVideo, saveProjectNow, useProjectAutosave, useStudioStore } from '../../../../lib/studio-store';
import { useStudioUploads } from '../../../../lib/studio-uploads';
import { captionHints, prewarmPostCaption } from '../../../../lib/post-caption';
import { submitProject } from '../../../../lib/submissions';
import { getAssignment, type AssignmentWithBrief } from '../../../../lib/tasks-api';
import { useV2Data } from '../../../../lib/v2-posts';
import { color, editor, text } from '../../../../theme/v2';
import { Button, Icon, Sheet } from '../../../v2';
import { toast } from '../../../v2/Toast';
import { TikTokSoundCard } from '../../../admin/v2/audio/TikTokSoundCard';
import type { PostAudio } from '../../../../lib/brief-library';
import { ReelEditor } from '../../briefs/reel/ReelEditor';
import { SentOverlay } from '../SentOverlay';
import { AutoEditCard } from './AutoEditCard';
import { clearRecordDraft, loadEditHandoff, saveEditHandoff, type EditHandoff } from './model';
import { missingTarget } from './send';
import { SendSheet, type SendPhase } from './SendSheet';
import { CaptionCard } from '../CaptionCard';

type LoadState = 'loading' | 'ready' | 'missing' | 'error';

/** A first guess at a name: the first line of the script, trimmed to a few words. */
function suggestName(scripts: Record<string, string>): string {
  const first = Object.values(scripts).find((s) => s.trim())?.trim() ?? '';
  if (!first) return '';
  const line = first.split(/[\n.!?]/)[0].trim();
  const words = line.split(/\s+/).slice(0, 7).join(' ');
  return words.length < line.length ? words : line;
}

/** A save or send still running after this long may be put away; it finishes on its own. */
const SLOW_MS = 30_000;

export function EditorScreen({ assignmentId, fromCamera = false }: { assignmentId: string; /** Opened on top of the camera: Back returns to the clips. */ fromCamera?: boolean }) {
  const router = useRouter();
  const { profile } = useAuth();
  const companyId = profile?.active_company_id ?? null;
  const creatorId = profile?.id ?? null;
  const scope = useMemo(() => (companyId && creatorId ? { companyId, creatorId, assignmentId } : null), [companyId, creatorId, assignmentId]);
  const doc = useStudioStore((s) => (s.ownerId === assignmentId && s.document?.format === 'video' ? s.document : null));
  const load = useStudioStore((s) => s.load);
  const [state, setState] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const [assignment, setAssignment] = useState<AssignmentWithBrief | null>(null);
  const known = assignment;
  const [handoff, setHandoff] = useState<EditHandoff | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [name, setName] = useState('');
  const [phase, setPhase] = useState<SendPhase>('idle');
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [uploadTotal, setUploadTotal] = useState(0);
  /** The sound on the sent post; the TikTok copy and search sheet shows before leaving. */
  const [tiktok, setTiktok] = useState<PostAudio | null>(null);
  /** Auto edit: the call is running; the sheet with what it did is open, and whether it just ran. */
  const [editing, setEditing] = useState(false);
  const [editSheet, setEditSheet] = useState<'closed' | 'fresh' | 'again'>('closed');
  const [slow, setSlow] = useState(false);
  /** One send at a time, whatever the sheet is doing. */
  const sending = useRef(false);
  /** The caption as the send sheet shows it, typed or written; null until the sheet has one. */
  const captionText = useRef<string | null>(null);
  useProjectAutosave(scope);
  const uploads = useStudioUploads(scope);
  const captionTools = useTakeCaptions(assignmentId, doc, uploads);
  const hintsNow = useCallback(() => {
    const current = useStudioStore.getState().document;
    const hints = captionHints(current, handoff?.scripts);
    if (current?.format === 'video' && !hints.said) hints.said = outputWords(current).map((w) => w.w).join(' ').slice(0, 2000);
    return hints;
  }, [handoff]);
  // Free videos often have no script or overlays. Use the first transcript instead of writing from a blank post.
  const needsCaption = !!doc && !!assignment && !assignment.caption;
  const hasWords = !!doc?.autoEdit;
  useEffect(() => {
    if (!needsCaption) return;
    const hints = hintsNow();
    if (hints.said || hints.onScreen?.length || captionTools.status !== 'getting' || sendOpen) prewarmPostCaption(assignmentId, hints);
  }, [needsCaption, assignmentId, hintsNow, hasWords, captionTools.status, sendOpen]);

  useEffect(() => {
    if (!scope) return;
    let live = true;
    void (async () => {
      try {
        // Straight from the camera: the clips are in the store and the hand-off is on the phone, so the editor is up at once
        // and the post's own row is read behind it.
        const held = useStudioStore.getState();
        const fresh = held.ownerId === assignmentId && held.document?.format === 'video' ? await loadEditHandoff(assignmentId) : null;
        if (!live) return;
        if (fresh) {
          setHandoff(fresh);
          setName(fresh.title || suggestName(fresh.scripts));
          setState('ready');
          const row = await getAssignment(scope.companyId, assignmentId);
          if (!live) return;
          if (!row) setState('missing');
          else setAssignment(row);
          return;
        }
        // The row and the saved edit are the ones Home read ahead when it has; otherwise they are read now.
        const warm = warmDraft(scope.companyId, assignmentId);
        const [h, project, a] = await Promise.all([loadEditHandoff(assignmentId), warm.project, warm.assignment]);
        if (!live) return;
        if (!a) {
          setState('missing');
          return;
        }
        setAssignment(a);
        const serverTitle = a.briefs?.title?.trim() ?? '';
        const creatorStarted = a.briefs?.created_by === scope.creatorId;
        const base: EditHandoff = h ?? { title: creatorStarted && serverTitle === 'New post' ? '' : serverTitle, scripts: {}, draftKey: null };
        setHandoff(base);
        setName(base.title || (creatorStarted && serverTitle !== 'New post' ? serverTitle : '') || suggestName(base.scripts));
        const store = useStudioStore.getState();
        const inStore = store.ownerId === assignmentId && store.document?.format === 'video';
        if (!inStore) {
          if (project?.document.format === 'video') load(project.document, assignmentId);
          else {
            setState('missing');
            return;
          }
        }
        setState('ready');
      } catch {
        if (live) setState('error');
      }
    })();
    return () => {
      live = false;
      // The editor may have changed the draft: the next open reads it again.
      forgetDraft(assignmentId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, companyId, creatorId, load, attempt]);

  const done = useCallback(() => {
    setSent(true);
    setTimeout(() => {
      // Cleared on the way out so the editor stays on screen under the Sent moment.
      useStudioStore.setState({ ownerId: null, document: null, dirty: false, past: [], future: [] });
      router.dismissTo('/(creator)/(tabs)');
    }, 1500);
  }, [router]);

  const finishSend = useCallback(async () => {
    if (!scope || sending.current) return;
    const current = useStudioStore.getState().document;
    if (!current || current.format !== 'video' || current.blocks.length === 0) {
      setPhase('idle');
      setSendError('Add a clip first');
      return;
    }
    sending.current = true;
    try {
      setPhase('saving');
      // Send tapped before the post's row had loaded behind the editor: read it now.
      const assignment = known ?? (await getAssignment(scope.companyId, assignmentId));
      if (!assignment) throw new Error('This post is gone');
      const creatorStarted = assignment.briefs?.created_by === scope.creatorId;
      const title = name.trim();
      const [pid] = await Promise.all([
        saveProjectNow(scope),
        creatorStarted && title && title !== assignment.briefs?.title ? renameCreatorPost(assignmentId, title) : undefined,
      ]);
      setPhase('sending');
      const fresh = (await getAssignment(scope.companyId, assignmentId)) ?? assignment;
      // Include any transcripts that finished during the save without adding a wait for speech.
      const held = useStudioStore.getState();
      const document = held.ownerId === assignmentId && held.document?.format === 'video' && held.document.blocks === current.blocks ? held.document : current;
      const typed = captionText.current?.trim();
      await submitProject({ assignment: fresh, companyId: scope.companyId, creatorId: scope.creatorId, projectId: pid, document, caption: typed !== fresh.caption ? typed : undefined });
      if (!typed && !fresh.caption) prewarmPostCaption(assignmentId, hintsNow());
      // What the creator changed after the edit plan teaches the planner.
      logEditPlanDelta(assignmentId, current);
      await clearDraft(scope.companyId, assignmentId).catch(() => undefined);
      if (handoff?.draftKey) clearRecordDraft(handoff.draftKey);
      void useV2Data.getState().load(scope.companyId, true);
      setSendOpen(false);
      setPhase('idle');
      if (current.audio) {
        setTimeout(() => setTiktok(current.audio ?? null), 340);
        return;
      }
      done();
    } catch (e) {
      setPhase('idle');
      setSendOpen(true);
      setSendError(e instanceof Error ? `Not sent. ${e.message}` : 'Not sent. Try again.');
    } finally {
      sending.current = false;
    }
  }, [scope, known, name, assignmentId, handoff, done, hintsNow]);

  const runAutoEdit = useCallback(async () => {
    if (!scope) return;
    const current = useStudioStore.getState().document;
    if (!current || current.format !== 'video') return;
    const takes = timelineTakes(current);
    if (takes.length === 0) return;
    const heard = readAutoEdit(current)?.words ?? {};
    if (takes.some((t) => !t.storagePath && !(t.id in heard))) {
      if (uploads.failed > 0) uploads.retry();
      toast.show('Clips still uploading');
      return;
    }
    setEditing(true);
    useStudioStore.getState().setPlaying(false);
    try {
      // What the edit may show: the product's features, then the company's own recordings and screenshots that no feature holds.
      const [feats, rows] = await Promise.all([listLibraryFeatures(scope.companyId).catch(() => []), listLibraryMediaRows(scope.companyId).catch(() => [])]);
      const fromFeatures = autoFeatures(feats);
      const features = fromFeatures.concat(autoLibraryMedia(rows).filter((m) => !fromFeatures.some((f) => f.path === m.path))).slice(0, 12);
      const latest = useStudioStore.getState();
      if (latest.ownerId !== assignmentId || latest.document?.format !== 'video') return;
      const reply = await requestEditPlan({ assignmentId, doc: latest.document, takes, features });
      const store = useStudioStore.getState();
      if (store.ownerId !== assignmentId) return;
      store.commit(
        onVideo((d) =>
          applyEditPlan(d, reply.plan, takes, {
            media: reply.media,
            replaceOverlayIds: reply.replaceOverlayIds,
            soundTrack: reply.soundTrack,
            words: reply.takes,
            unheard: reply.unheard,
            fallbackReason: reply.fallbackReason,
            runId: reply.runId,
          }),
        ),
      );
      store.select(null);
      store.setPlayhead(0);
      setEditSheet('fresh');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Auto edit failed');
    } finally {
      setEditing(false);
    }
  }, [scope, assignmentId, uploads]);

  const undoAutoEdit = () => {
    useStudioStore.getState().commit(onVideo(undoEditPlan));
    useStudioStore.getState().select(null);
    useStudioStore.getState().setPlayhead(0);
    setEditSheet('closed');
    toast.show('Edit undone');
  };

  /** A clip or picture this phone has lost: say which, and select it so it can be seen and removed. */
  const blockOnMissing = useCallback((): boolean => {
    const store = useStudioStore.getState();
    const current = store.document;
    if (uploads.missing.length === 0 || !current || current.format !== 'video') return false;
    const target = missingTarget(current, uploads.missing);
    if (!target) return false;
    if (target.blockId) {
      store.select({ kind: 'block', blockId: target.blockId, cellIndex: 0 });
      const range = blockRanges(current).find((r) => r.block.id === target.blockId);
      if (range) store.setPlayhead(range.startMs);
    } else if (target.overlayId) {
      const overlay = current.overlays.find((o) => o.id === target.overlayId);
      store.select({ kind: 'overlay', overlayId: target.overlayId });
      if (overlay) store.setPlayhead(overlay.startMs);
    }
    setPhase('idle');
    setSendError(`${target.label} is not on this phone. Delete it or record it again.`);
    return true;
  }, [uploads.missing]);

  // Uploading: wait for every clip to land, then save and send.
  useEffect(() => {
    if (phase !== 'uploading') return;
    if (uploads.failed > 0) return;
    if (uploads.missing.length > 0) {
      // A file vanished while we waited: this can never finish on its own.
      const t = setTimeout(() => blockOnMissing(), 0);
      return () => clearTimeout(t);
    }
    if (uploads.pending > 0) return;
    const t = setTimeout(() => void finishSend(), 0);
    return () => clearTimeout(t);
  }, [phase, uploads.pending, uploads.failed, uploads.missing.length, finishSend, blockOnMissing]);

  // A save or send that drags on can be put away; it still finishes.
  useEffect(() => {
    if (phase !== 'saving' && phase !== 'sending') return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [phase]);

  const send = () => {
    if (phase !== 'idle' || sending.current) return;
    setSendError(null);
    if (blockOnMissing()) return;
    setUploadTotal(uploads.pending + uploads.failed);
    if (uploads.failed > 0) uploads.retry();
    setPhase('uploading');
  };

  // Script edits ride in the hand-off, so they are there next time the editor opens.
  useEffect(() => {
    if (!handoff || state !== 'ready') return;
    const t = setTimeout(() => void saveEditHandoff(assignmentId, handoff), 600);
    return () => clearTimeout(t);
  }, [handoff, assignmentId, state]);

  if (state !== 'ready' || !scope || !doc || !handoff) {
    const missing = state === 'missing';
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: editor.black, alignItems: 'center', justifyContent: 'center', padding: 32 }]}>
        {state === 'missing' || state === 'error' ? (
          <Animated.View entering={FadeIn.duration(200)} style={{ alignItems: 'center', gap: 16, width: '100%' }}>
            <Icon name={missing ? 'movie' : 'cloud_off'} size={40} color={color.grey3} />
            <Text style={[text.card, { color: color.white, textAlign: 'center' }]}>{missing ? 'No clips yet' : 'Could not open'}</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch' }}>
              <Button variant="quiet" label="Close" onPress={() => router.back()} />
              {missing ? (
                <Button icon="videocam" label="Record" onPress={() => router.replace({ pathname: '/(creator)/capture', params: { mode: 'free', post: assignmentId } })} />
              ) : (
                <Button
                  icon="refresh"
                  label="Try again"
                  onPress={() => {
                    setState('loading');
                    setAttempt((n) => n + 1);
                  }}
                />
              )}
            </View>
          </Animated.View>
        ) : (
          <ActivityIndicator color={color.white} />
        )}
      </View>
    );
  }
  const applied = appliedEdit(doc);
  // Auto edit cuts new blocks from the takes; a take's script follows it onto them.
  const scripts = { ...handoff.scripts };
  if (applied) {
    const byTake = new Map<string, string>();
    for (const b of applied.before.blocks) {
      const said = handoff.scripts[b.id];
      const takeId = b.cells[0]?.assetId;
      if (said && takeId && !byTake.has(takeId)) byTake.set(takeId, said);
    }
    for (const b of doc.blocks) {
      const said = byTake.get(b.cells[0]?.assetId ?? '');
      if (said && scripts[b.id] === undefined) scripts[b.id] = said;
    }
  }

  const creatorStarted = assignment?.briefs?.created_by === scope.creatorId;
  return (
    <View style={{ flex: 1, backgroundColor: editor.black }}>
      <ReelEditor
        doc={doc}
        items={[]}
        companyId={scope.companyId}
        cuts={0}
        place="any"
        status={name.trim() || handoff.title || 'New post'}
        onBack={() => {
          // Say where the draft went only once it is really there.
          const kept = doc.blocks.length > 0;
          void flushProjectSave(scope).then((ok) => {
            // Back to the clips is not leaving the post: nothing to say unless the save failed.
            if (ok && kept && !fromCamera) toast.show('Draft saved to Home');
            else if (!ok) toast.error('Draft not saved', { label: 'Retry', onPress: () => void flushProjectSave(scope).then((again) => (again ? toast.show('Draft saved to Home') : toast.error('Draft not saved'))) });
          });
          router.back();
        }}
        onNext={() => {
          setSendError(null);
          setSendOpen(true);
        }}
        onSaveDraft={() => {
          // Home only once the draft is really saved; a failed save stays here with a retry.
          const save = () =>
            void flushProjectSave(scope).then((ok) => {
              if (!ok) {
                toast.error('Draft not saved', { label: 'Retry', onPress: save });
                return;
              }
              toast.show('Draft saved');
              router.dismissTo('/(creator)/(tabs)');
            });
          save();
        }}
        onAddClip={() => router.push({ pathname: '/(creator)/capture', params: { mode: 'free', post: assignmentId, add: '1' } })}
        // The tools are Text, Image, Captions and Auto edit: no Script and no Sound here.
        soundMode="none"
        talkingHead={!!handoff.talkingHead}
        onAi={() => {
          if (editing) return;
          if (applied) setEditSheet('again');
          else void runAutoEdit();
        }}
        aiLabel="Auto edit"
        stageSlot={
          editing || (editSheet !== 'closed' && applied) ? (
            <AutoEditCard
              running={editing}
              lines={editing ? null : (applied?.plan.summary ?? null)}
              fresh={editSheet !== 'again'}
              trimmedOnly={!editing && applied?.plan.ai === false}
              onUndo={undoAutoEdit}
              onAgain={() => {
                setEditSheet('closed');
                void runAutoEdit();
              }}
              onDone={() => setEditSheet('closed')}
            />
          ) : undefined
        }
        captionTools={captionTools}
        missing={uploads.missing}
      />
      <SendSheet
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        nameable={creatorStarted && !assignment?.library_brief_id}
        name={name}
        onName={setName}
        phase={phase}
        uploaded={Math.max(0, uploadTotal - uploads.pending - uploads.failed)}
        total={uploadTotal}
        failed={phase === 'uploading' ? uploads.failed : 0}
        error={sendError}
        onSend={send}
        onRetryUploads={() => uploads.retry()}
        onStop={() => setPhase('idle')}
        slow={slow}
        caption={
          sendOpen ? (
            <CaptionCard
              assignmentId={assignmentId}
              companyId={scope.companyId}
              caption={assignment?.caption}
              onChange={(v) => setAssignment((a) => (a ? { ...a, caption: v || null } : a))}
              editable
              auto
              hints={hintsNow}
              onText={(v) => {
                captionText.current = v;
              }}
            />
          ) : null
        }
      />
      <Sheet open={tiktok !== null} onClose={() => undefined} title="Add the sound on TikTok">
        {tiktok ? (
          <TikTokSoundCard
            audio={tiktok}
            onDone={() => {
              setTiktok(null);
              done();
            }}
          />
        ) : null}
      </Sheet>
      {sent ? <SentOverlay assignmentId={assignmentId} /> : null}
    </View>
  );
}
