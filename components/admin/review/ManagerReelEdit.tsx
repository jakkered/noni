// A campaign manager opens a creator's video in the editor it was made in, as
// the creator left it: the same clips, cuts, words, pictures and captions. It
// is up at once: clips already read onto this phone play from it and the rest
// stream (lib/clip-cache). Save hands the edit back and closes; it is written
// and the finished video made again behind the screen (saveReelEdit).
import { useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';

import { rerenderSubmission } from '../../../lib/admin-api';
import { documentDurationMs, referencedAssetIds, serializeEditDocument, type MediaAsset, type VideoDocument } from '../../../lib/edit-document';
import { useTakeCaptions } from '../../../lib/caption-status';
import { uploadFileToStorage } from '../../../lib/storage-upload';
import { useStudioStore } from '../../../lib/studio-store';
import { supabase } from '../../../lib/supabase';
import { editor } from '../../../theme/v2';
import { ReelEditor } from '../../creator/briefs/reel/ReelEditor';
import { toast } from '../../v2/Toast';

/** Where a picture or recording added on this phone was stored, by asset id, so saving again never uploads it twice. */
const stored = new Map<string, string>();

/** Everything the edit uses is in storage: files added from this phone go up first, under the names the render looks for. */
async function upload(a: MediaAsset, companyId: string, assignmentId: string): Promise<string> {
  const had = a.storagePath ?? stored.get(a.id);
  if (had) return had;
  if (!a.localUri) throw new Error('A picture on this post is gone from the phone');
  const video = a.kind === 'video';
  const path = `${companyId}/${assignmentId}/asset-${a.id}.${video ? 'mp4' : 'png'}`;
  const uri = video ? a.localUri : (await ImageManipulator.manipulateAsync(a.localUri, [], { format: ImageManipulator.SaveFormat.PNG })).uri;
  await uploadFileToStorage({ bucket: 'videos', path, localUri: uri, contentType: video ? 'video/mp4' : 'image/png', upsert: true });
  stored.set(a.id, path);
  return path;
}

/** Writes an edit on the post and asks for its finished video. The render works out for itself how much has to be made again. */
export async function saveReelEdit(p: { doc: VideoDocument; submissionId: string; companyId: string; assignmentId: string }): Promise<void> {
  const used = referencedAssetIds(p.doc);
  const assets: MediaAsset[] = [];
  for (const a of p.doc.assets) {
    if (!used.has(a.id) && !a.storagePath) continue;
    assets.push({ ...a, localUri: null, storagePath: await upload(a, p.companyId, p.assignmentId) });
  }
  const next: VideoDocument = { ...p.doc, assets };
  // Waiting for its video from this moment, so nothing made from the old edit can go out.
  const { data, error } = await supabase
    .from('submissions')
    .update({
      edit_document: serializeEditDocument(next),
      duration_seconds: Math.max(1, Math.round(documentDurationMs(next) / 1000)),
      render_status: 'queued',
      render_error: null,
      render_claimed_at: new Date().toISOString(),
      overlay_render_id: null,
    })
    .eq('id', p.submissionId)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error('You cannot edit this post');
  // The edit is kept now. A lost request is made once more here; after that the post itself asks again when it is opened or due.
  await rerenderSubmission(p.submissionId).catch(() => rerenderSubmission(p.submissionId).catch(() => undefined));
}

export function ManagerReelEdit({
  doc: opened,
  startMs = 0,
  submissionId,
  companyId,
  assignmentId,
  title,
  onSave,
  onCancel,
}: {
  /** The edit as the screen behind shows it. */
  doc: VideoDocument;
  /** Where the video was when Edit was tapped. */
  startMs?: number;
  submissionId: string;
  companyId: string;
  assignmentId: string;
  title: string;
  /** Save was tapped with something changed: the edit, and where the playhead was. */
  onSave: (doc: VideoDocument, atMs: number) => void;
  onCancel: (atMs: number) => void;
}) {
  const owner = `review:${submissionId}`;
  const doc = useStudioStore((s) => (s.ownerId === owner && s.document?.format === 'video' ? s.document : null));
  const captionTools = useTakeCaptions(assignmentId, doc, undefined, owner);
  const [first] = useState({ opened, startMs });

  // Before the first frame is drawn, so the editor never opens empty.
  useLayoutEffect(() => {
    const store = useStudioStore.getState();
    store.load(first.opened, owner);
    store.setPlayhead(first.startMs);
  }, [first, owner]);

  // Put away with this screen: nothing is left playing, and nothing unsaved is left in the way of what opens next.
  useEffect(
    () => () => {
      const s = useStudioStore.getState();
      if (s.ownerId !== owner) return;
      s.setPlaying(false);
      useStudioStore.setState({ document: null, ownerId: null, dirty: false, past: [], future: [], gestureBase: null, selection: null });
    },
    [owner],
  );

  const save = () => {
    const s = useStudioStore.getState();
    if (s.ownerId !== owner || s.document?.format !== 'video') return;
    // Words that came in by themselves are not an edit: only a step that can be undone is.
    if (s.past.length === 0) return onCancel(s.playheadMs);
    if (s.document.blocks.length === 0) return toast.error('Keep at least one clip');
    onSave(s.document, s.playheadMs);
  };

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 50, backgroundColor: editor.black }]}>
      {doc ? (
        <ReelEditor
          captionTools={captionTools}
          doc={doc}
          items={[]}
          companyId={companyId}
          cuts={0}
          place="any"
          title={title}
          onClose={() => onCancel(useStudioStore.getState().playheadMs)}
          onBack={() => onCancel(useStudioStore.getState().playheadMs)}
          onNext={save}
          onAddClip={() => toast.show('Clips come from the creator')}
        />
      ) : null}
    </View>
  );
}
