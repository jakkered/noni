import { Directory, File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import * as MediaLibrary from 'expo-media-library/legacy';
import { createVideoPlayer } from 'expo-video';

import { centeredCrop, cropPixels, type PhotoCrop, type SourceSize } from '../components/creator/slides/photo-crop';
import {
  allAssetsUploaded,
  assetById,
  blockDurationMs,
  documentDurationMs,
  EDIT_DOCUMENT_VERSION,
  newId,
  serializeEditDocument,
  type EditDocument,
  type MediaAsset,
  type Slide as DocSlide,
  type SlideImage,
  type SlideshowDocument,
} from './edit-document';
import type { OverlayBox } from './overlay-boxes';
import { savePostCaption } from './post-caption';
import { saveProject } from './projects-api';
import { uploadFileToStorage } from './storage-upload';
import { supabase } from './supabase';
import { transitionAssignment, transitionTask } from './tasks-api';
import type { Assignment, ContentTask, TaskStatus } from './tasks';
import type { PostAudio } from './brief-library';
import type { Json } from './types';
import type { SubmissionCue } from './video-edit';

async function nextVersion(column: 'task_id' | 'assignment_id', id: string): Promise<number> {
  const { data, error } = await supabase
    .from('submissions')
    .select('version')
    .eq(column, id)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return (data?.version ?? 0) + 1;
}

export type RecordedSegment = {
  uri: string;
  durationMs: number;
};

const PROBE_TIMEOUT_MS = 4_000;

/**
 * Real media duration of a recorded clip. The wall-clock durationMs from the
 * record screen includes camera start latency; overlay timing on the render
 * timeline is absolute, so probe the file itself and fall back to wall clock.
 */
export async function probeDurationMs(uri: string, fallbackMs: number): Promise<number> {
  const player = createVideoPlayer(uri);
  try {
    const seconds = await new Promise<number>((resolve) => {
      if (player.status === 'readyToPlay') {
        resolve(player.duration);
        return;
      }
      const timeout = setTimeout(() => resolve(0), PROBE_TIMEOUT_MS);
      const sub = player.addListener('statusChange', ({ status }) => {
        if (status === 'readyToPlay' || status === 'error') {
          clearTimeout(timeout);
          sub.remove();
          resolve(status === 'readyToPlay' ? player.duration : 0);
        }
      });
    });
    return seconds > 0 ? Math.round(seconds * 1000) : fallbackMs;
  } finally {
    player.release();
  }
}

/**
 * One submission_segments row per clip, slot order matching upload order.
 * brief_segment_id links each clip to its render manifest row when the brief
 * has segments; legacy briefs and content_tasks leave it null.
 */
async function insertSubmissionSegments(params: {
  companyId: string;
  submissionId: string;
  briefId: string | null;
  paths: string[];
  durationsMs: (number | null)[];
}): Promise<void> {
  const { companyId, submissionId, briefId, paths, durationsMs } = params;

  let briefSegmentIds: (string | null)[] = paths.map(() => null);
  if (briefId) {
    const { data, error } = await supabase
      .from('brief_segments')
      .select('id, slot_index')
      .eq('brief_id', briefId)
      .order('slot_index', { ascending: true });
    if (error) throw error;
    briefSegmentIds = paths.map((_p, i) => data?.[i]?.id ?? null);
  }

  const rows = paths.map((path, i) => ({
    company_id: companyId,
    submission_id: submissionId,
    brief_segment_id: briefSegmentIds[i],
    slot_index: i,
    storage_path: path,
    duration_ms: durationsMs[i],
    status: 'submitted',
  }));

  const { error } = await supabase.from('submission_segments').insert(rows);
  if (error) throw error;
}

/**
 * Kick the edit pass (stitch + overlays) for a freshly submitted video so the
 * finished file is ready by the time the admin reviews it. The submit never
 * waits on it: the function claims the job and keeps working after it
 * responds. A failed kick is retried once and logged; the creator cannot
 * write render_status, so a job that still never lands stays 'queued' and the
 * review screen treats a stale 'queued' row as stalled and offers Retry.
 */
function startRender(submissionId: string): void {
  const kick = async (): Promise<void> => {
    const { error } = await supabase.functions.invoke('render-submission', {
      body: { submission_id: submissionId },
    });
    if (error) throw error;
  };
  void kick()
    .catch(async (first: unknown) => {
      console.warn('startRender failed, retrying', submissionId, first);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await kick();
    })
    .catch((error: unknown) => {
      console.error('startRender failed', submissionId, error);
    });
}

export async function uploadClip(localUri: string, path: string): Promise<void> {
  await uploadFileToStorage({
    bucket: 'videos',
    path,
    localUri,
    contentType: 'video/mp4',
  });
}

/**
 * Path for a kept clip uploaded between takes. Same videos bucket and
 * company/assignment folder the submit paths use; the draft prefix and
 * timestamp keep retakes from ever colliding with a versioned submit path.
 */
export function draftClipPath(
  companyId: string,
  assignmentId: string,
  slotIndex: number,
): string {
  return `${companyId}/${assignmentId}/draft-${slotIndex}-${Date.now()}.mp4`;
}

export async function submitRecording(params: {
  task: ContentTask;
  companyId: string;
  creatorId: string;
  segments: RecordedSegment[];
}): Promise<ContentTask> {
  const { task, companyId, creatorId, segments } = params;
  if (segments.length === 0) {
    throw new Error('Nothing recorded yet');
  }
  const version = await nextVersion('task_id', task.id);

  // Single clip keeps the spec path. Multi-segment clips get an ordered
  // suffix; render-submission stitches them into one video right after submit.
  const paths =
    segments.length === 1
      ? [`${companyId}/${task.id}/${version}.mp4`]
      : segments.map((_s, i) => `${companyId}/${task.id}/${version}-${i + 1}.mp4`);

  for (let i = 0; i < segments.length; i++) {
    await uploadClip(segments[i].uri, paths[i]);
  }

  const durationsMs = await Promise.all(
    segments.map((s) => probeDurationMs(s.uri, s.durationMs)),
  );
  const durationSeconds = Math.max(
    1,
    Math.round(durationsMs.reduce((sum, d) => sum + d, 0) / 1000),
  );

  const { data: submission, error: insertError } = await supabase
    .from('submissions')
    .insert({
      task_id: task.id,
      creator_id: creatorId,
      video_path: paths[0],
      segment_paths: paths,
      duration_seconds: durationSeconds,
      version,
    })
    .select('id')
    .single();

  if (insertError) throw insertError;

  await insertSubmissionSegments({
    companyId,
    submissionId: submission.id,
    briefId: null,
    paths,
    durationsMs,
  });

  let current: TaskStatus = task.status;
  let updated = task;

  if (current === 'assigned' || current === 'changes_requested') {
    updated = await transitionTask(task.id, current, 'recorded');
    current = 'recorded';
  }

  if (current === 'recorded') {
    updated = await transitionTask(task.id, 'recorded', 'submitted');
  }

  startRender(submission.id);
  return updated;
}

async function createAssignmentSubmission(params: {
  assignment: Assignment;
  companyId: string;
  creatorId: string;
  version: number;
  paths: string[];
  durationsMs: (number | null)[];
  durationSeconds: number | null;
  format: 'video' | 'photo';
  /** Post level volume multiplier the stitcher applies; null keeps the column default. */
  audioGain: number | null;
  cues?: SubmissionCue[] | null;
  /** Photo posts only: the crop aspect every slide was cut to. */
  slideAspect?: SlideAspect;
  /** Photo posts only: the creator's 4:5 Instagram cut of each slide. */
  instagramPaths?: string[] | null;
  /** Studio posts: the frozen edit document the render builds from. */
  project?: { id: string; document: Json } | null;
  /** The sound on the post (track, start, mix) for review and publish. */
  audio?: PostAudio | null;
}): Promise<Assignment> {
  const {
    assignment,
    companyId,
    creatorId,
    version,
    paths,
    durationsMs,
    durationSeconds,
    audioGain,
    cues,
    slideAspect,
    instagramPaths,
    project,
    audio,
  } = params;

  const { data: submission, error: insertError } = await supabase
    .from('submissions')
    .insert({
      assignment_id: assignment.id,
      creator_id: creatorId,
      video_path: paths[0],
      segment_paths: paths,
      duration_seconds: durationSeconds,
      version,
      ...(audioGain !== null ? { audio_gain: audioGain } : {}),
      ...(cues && cues.length > 0 ? { cues: cues as unknown as Json } : {}),
      ...(slideAspect !== undefined ? { slide_aspect: slideAspect } : {}),
      ...(instagramPaths ? { instagram_segment_paths: instagramPaths } : {}),
      ...(project ? { project_id: project.id, edit_document: project.document } : {}),
      ...(audio ? { audio: audio as unknown as Json } : {}),
      // Both formats go through the edit pass: videos stitch and burn
      // overlays, photos get the admin's text and pictures baked onto each
      // slide so the reviewed file is the posted file.
      render_status: 'queued',
    })
    .select('id')
    .single();

  if (insertError) throw insertError;

  await insertSubmissionSegments({
    companyId,
    submissionId: submission.id,
    briefId: assignment.brief_id,
    paths,
    durationsMs,
  });

  const { error: linkError } = await supabase
    .from('assignments')
    .update({ submission_id: submission.id })
    .eq('id', assignment.id);
  if (linkError) throw linkError;

  let current: TaskStatus = assignment.status;
  let updated = assignment;

  if (current === 'assigned' || current === 'changes_requested') {
    updated = await transitionAssignment(assignment.id, current, 'recorded');
    current = 'recorded';
  }

  if (current === 'recorded') {
    updated = await transitionAssignment(assignment.id, 'recorded', 'submitted');
  }

  startRender(submission.id);
  return updated;
}

/** A kept clip that already lives in the videos bucket (drafted per clip). */
export type UploadedClip = {
  slotIndex: number;
  storagePath: string;
  durationMs: number;
};

/**
 * Submit an assignment recording from clips uploaded clip by clip during the
 * per-clip flow. Nothing is re-uploaded: segment_paths point at the drafted
 * files. Status hops go through transitionAssignment as always.
 */
export async function submitAssignmentClips(params: {
  assignment: Assignment;
  companyId: string;
  creatorId: string;
  clips: UploadedClip[];
  audioGain?: number;
  /** Cue timing the creator saw or set in the editor, ms in the uploaded clips. */
  cues?: SubmissionCue[];
}): Promise<Assignment> {
  const { assignment, companyId, creatorId, audioGain, cues } = params;
  const clips = [...params.clips].sort((a, b) => a.slotIndex - b.slotIndex);
  if (clips.length === 0) {
    throw new Error('Nothing recorded yet');
  }

  const version = await nextVersion('assignment_id', assignment.id);
  const paths = clips.map((c) => c.storagePath);
  const durationsMs = clips.map((c) => c.durationMs);
  const durationSeconds = Math.max(
    1,
    Math.round(durationsMs.reduce((sum, d) => sum + d, 0) / 1000),
  );

  return createAssignmentSubmission({
    assignment,
    companyId,
    creatorId,
    version,
    paths,
    durationsMs,
    durationSeconds,
    format: 'video',
    audioGain: audioGain ?? null,
    cues: cues ?? null,
  });
}

/**
 * Submit a studio project. Every referenced asset must already be in the
 * videos bucket (the studio uploads in the background); the document is
 * frozen onto the submission and render-submission builds the final media
 * from it. segment_paths carries the asset paths in timeline order so older
 * readers (review, storage cleanup) keep working.
 */
export async function submitProject(params: {
  assignment: Assignment;
  companyId: string;
  creatorId: string;
  projectId: string;
  document: EditDocument;
  /** Story and Freestyle creators write their own caption; stored on the assignment. */
  caption?: string;
  hashtags?: string[];
}): Promise<Assignment> {
  const { assignment, companyId, creatorId, projectId, document } = params;
  if (!allAssetsUploaded(document)) {
    throw new Error('Still uploading your clips');
  }
  const version = await nextVersion('assignment_id', assignment.id);
  if (params.caption !== undefined) {
    const tags = (params.hashtags ?? []).map((t) => `#${t.replace(/^#/, '')}`).join(' ');
    const captionText = [params.caption.trim(), tags].filter(Boolean).join(' ');
    await savePostCaption(assignment.id, companyId, captionText);
  }
  const project = { id: projectId, document: serializeEditDocument(document) };

  if (document.format === 'slideshow') {
    if (document.slides.length === 0) throw new Error('Add at least one photo');
    const paths = document.slides.map((s) => assetById(document, s.assetId)?.storagePath ?? '');
    return createAssignmentSubmission({
      assignment,
      companyId,
      creatorId,
      version,
      paths,
      durationsMs: paths.map(() => null),
      durationSeconds: null,
      format: 'photo',
      audioGain: null,
      slideAspect: document.aspect,
      project,
    });
  }

  if (document.blocks.length === 0) throw new Error('Nothing recorded yet');
  const paths: string[] = [];
  const durationsMs: number[] = [];
  for (const block of document.blocks) {
    const path = assetById(document, block.cells[0].assetId)?.storagePath;
    if (!path) throw new Error('Still uploading your clips');
    paths.push(path);
    durationsMs.push(blockDurationMs(block));
  }
  const durationSeconds = Math.max(1, Math.round(documentDurationMs(document) / 1000));
  return createAssignmentSubmission({
    assignment,
    companyId,
    creatorId,
    version,
    paths,
    durationsMs,
    durationSeconds,
    format: 'video',
    audioGain: document.gain,
    project,
    audio: document.audio ?? null,
  });
}

/** Frame aspect every slide of a photo post is cropped to. */
export type SlideAspect = '9:16' | '4:5' | '1:1';

/** Where a slideshow posts. Each platform gets its own crop of every slide. */
export type SlidePlatform = 'tiktok' | 'instagram';

export const SLIDE_PLATFORMS: readonly SlidePlatform[] = ['tiktok', 'instagram'];

/** The frame each platform shows a slide in: TikTok full screen, Instagram 4:5. */
export const PLATFORM_SLIDE_ASPECT: Record<SlidePlatform, SlideAspect> = {
  tiktok: '9:16',
  instagram: '4:5',
};

/** submissions.slide_aspect as stored; rows before the column default to 9:16. */
export function asSlideAspect(value: string | null | undefined): SlideAspect {
  return value === '4:5' || value === '1:1' ? value : '9:16';
}

/** Width over height. */
export const SLIDE_ASPECT_RATIO: Record<SlideAspect, number> = {
  '9:16': 9 / 16,
  '4:5': 4 / 5,
  '1:1': 1,
};

export type PickedPhoto = {
  /** The camera roll original; the stage shows it through `crop`. */
  uri: string;
  mimeType: string | null;
  /** Pixel size of `uri`, needed to cut and refit the crop. */
  source?: SourceSize;
  /** 9:16 window of `uri` that fills the TikTok slide; the whole photo when absent (older drafts). */
  crop?: PhotoCrop;
  /** 4:5 window of `uri` for the Instagram slide; the bake letterboxes the TikTok cut when absent. */
  cropInstagram?: PhotoCrop;
};

/** Crops wider than this are downscaled; 2x the 1080 bake keeps text crisp. */
const MAX_SLIDE_UPLOAD_WIDTH = 2160;
/** The widest a whole photo is uploaded, however narrow the window of it that shows. */
const MAX_SLIDE_SOURCE_WIDTH = 6000;

/** The file that uploads: the framed window cut out of the original. */
async function cutPhoto(photo: PickedPhoto, crop: PhotoCrop | undefined): Promise<PickedPhoto> {
  if (crop === undefined || photo.source === undefined) return photo;
  const rect = cropPixels(crop, photo.source);
  const actions: ImageManipulator.Action[] = [{ crop: rect }];
  if (rect.width > MAX_SLIDE_UPLOAD_WIDTH) {
    actions.push({ resize: { width: MAX_SLIDE_UPLOAD_WIDTH } });
  }
  const result = await ImageManipulator.manipulateAsync(photo.uri, actions, {
    compress: 0.92,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  return { uri: result.uri, mimeType: 'image/jpeg' };
}

function photoExtension(mimeType: string | null): string {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

function photoContentType(mimeType: string | null): string {
  const ext = photoExtension(mimeType);
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return 'image/jpeg';
}

async function uploadPhoto(photo: PickedPhoto, path: string): Promise<void> {
  await uploadFileToStorage({
    bucket: 'videos',
    path,
    localUri: photo.uri,
    contentType: photoContentType(photo.mimeType),
  });
}

/**
 * Static post submit: one photo per slide, in slide order, uploaded to the
 * videos bucket beside the video segments (migration 034 allows image mime
 * types there). segment_paths carry the image paths; post-approved posts
 * them as a photo carousel via Upload-Post's upload_photos endpoint.
 */
export async function submitAssignmentPhotos(params: {
  assignment: Assignment;
  companyId: string;
  creatorId: string;
  photos: PickedPhoto[];
}): Promise<Assignment> {
  const { assignment, companyId, creatorId, photos } = params;
  if (photos.length === 0) {
    throw new Error('No photos picked yet');
  }

  const version = await nextVersion('assignment_id', assignment.id);
  const folder = `${companyId}/${assignment.id}/${version}`;
  const cut = await Promise.all(photos.map((p) => cutPhoto(p, p.crop)));
  const paths = cut.map((p, i) => `${folder}-slide-${i + 1}.${photoExtension(p.mimeType)}`);

  const everyInstagramCrop = photos.every((p) => p.cropInstagram !== undefined);
  const cutInstagram = everyInstagramCrop
    ? await Promise.all(photos.map((p) => cutPhoto(p, p.cropInstagram)))
    : [];
  const instagramPaths = cutInstagram.map(
    (p, i) => `${folder}-slide-${i + 1}-instagram.${photoExtension(p.mimeType)}`,
  );

  for (let i = 0; i < cut.length; i++) {
    await uploadPhoto(cut[i], paths[i]);
  }
  for (let i = 0; i < cutInstagram.length; i++) {
    await uploadPhoto(cutInstagram[i], instagramPaths[i]);
  }

  return createAssignmentSubmission({
    assignment,
    companyId,
    creatorId,
    version,
    paths,
    durationsMs: paths.map(() => null),
    durationSeconds: null,
    format: 'photo',
    audioGain: null,
    slideAspect: PLATFORM_SLIDE_ASPECT.tiktok,
    instagramPaths: instagramPaths.length > 0 ? instagramPaths : null,
  });
}

/** One slide of a creator slideshow: the photo with its crop, the words and the pictures placed on it. */
export type SlideshowSlideInput = {
  photo: PickedPhoto;
  boxes: OverlayBox[];
  /** Pictures on the slide; `path` is a storage path, an https URL or a local file to upload. */
  pics: SlideImage[];
};

function isLocalFile(path: string): boolean {
  return /^(file:|ph:|assets-library:|content:)/.test(path);
}

function pixelRect(crop: PhotoCrop, size: SourceSize): { x: number; y: number; width: number; height: number } {
  const x = Math.max(0, Math.round(crop.x * size.width));
  const y = Math.max(0, Math.round(crop.y * size.height));
  return {
    x,
    y,
    width: Math.max(1, Math.min(size.width - x, Math.round(crop.width * size.width))),
    height: Math.max(1, Math.min(size.height - y, Math.round(crop.height * size.height))),
  };
}

/**
 * Creator slideshow submit with the words on it: each photo uploads once
 * (downscaled, never pre-cut), and the post goes in as a slideshow edit
 * document whose slides carry the 9:16 and 4:5 crops plus the text boxes and
 * pictures the creator checked. The render bakes them onto every slide, so
 * the manager reviews and the platforms receive the slides with their text.
 * `onProgress` reports uploads done out of the total.
 */
export async function submitSlideshow(params: {
  assignment: Assignment;
  companyId: string;
  creatorId: string;
  slides: SlideshowSlideInput[];
  caption?: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<Assignment> {
  const { assignment, companyId, creatorId, slides, onProgress } = params;
  if (slides.length === 0) throw new Error('Add at least one photo');
  const stamp = Date.now();
  const folder = `${companyId}/${assignment.id}/slides`;
  const localPics = slides.reduce((n, s) => n + s.pics.filter((p) => isLocalFile(p.path)).length, 0);
  const total = slides.length + localPics;
  let done = 0;
  const tick = () => {
    done += 1;
    onProgress?.(done, total);
  };
  onProgress?.(0, total);

  const assets: MediaAsset[] = [];
  const docSlides: DocSlide[] = [];
  for (let i = 0; i < slides.length; i++) {
    const { photo, boxes, pics } = slides[i];
    // The part of the photo that is posted has to keep its own pixels: a wide photo framed to a tall slide shows a
    // narrow window of itself, and shrinking the whole photo to the limit left that window under the slide's 1080.
    // So the limit is on the window, and the whole photo is only made smaller when the window stays that wide.
    const shown = Math.min(1, photo.crop?.width ?? 1, photo.cropInstagram?.width ?? 1);
    const limit = Math.min(MAX_SLIDE_SOURCE_WIDTH, Math.ceil(MAX_SLIDE_UPLOAD_WIDTH / Math.max(0.05, shown)));
    const wide = (photo.source?.width ?? 0) > limit;
    const file = await ImageManipulator.manipulateAsync(photo.uri, wide ? [{ resize: { width: limit } }] : [], {
      compress: 0.92,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    const size = { width: file.width, height: file.height };
    const path = `${folder}/${stamp}-${i + 1}.jpg`;
    await uploadFileToStorage({ bucket: 'videos', path, localUri: file.uri, contentType: 'image/jpeg' });
    tick();
    const asset: MediaAsset = { id: newId('a'), kind: 'image', localUri: photo.uri, storagePath: path, durationMs: null, width: size.width, height: size.height };
    assets.push(asset);

    const placed: SlideImage[] = [];
    for (let k = 0; k < pics.length; k++) {
      const pic = pics[k];
      if (!isLocalFile(pic.path)) {
        placed.push(pic);
        continue;
      }
      const picPath = `${folder}/${stamp}-${i + 1}-pic${k + 1}.png`;
      const png = await ImageManipulator.manipulateAsync(pic.path, [], { format: ImageManipulator.SaveFormat.PNG });
      await uploadFileToStorage({ bucket: 'videos', path: picPath, localUri: png.uri, contentType: 'image/png' });
      tick();
      placed.push({ ...pic, path: picPath });
    }

    docSlides.push({
      id: newId('s'),
      assetId: asset.id,
      crop: pixelRect(photo.crop ?? centeredCrop(size, SLIDE_ASPECT_RATIO['9:16']), size),
      instagramCrop: pixelRect(photo.cropInstagram ?? centeredCrop(size, SLIDE_ASPECT_RATIO['4:5']), size),
      boxes,
      ...(placed.length ? { pics: placed } : {}),
    });
  }

  const document: SlideshowDocument = { version: EDIT_DOCUMENT_VERSION, format: 'slideshow', aspect: '9:16', assets, slides: docSlides };
  const projectId = await saveProject({ companyId, creatorId, assignmentId: assignment.id, document });
  return submitProject({ assignment, companyId, creatorId, projectId, document, caption: params.caption });
}

/** The finished files for an assignment: the rendered video, or the baked slides. */
export type FinalMedia = { kind: 'video'; paths: [string] } | { kind: 'slides'; paths: string[] };

export async function getFinalMedia(
  assignment: Assignment,
  isSlideshow: boolean,
): Promise<FinalMedia | null> {
  // Studio submissions keep the untrimmed source files in segment_paths
  // until the render lands, so nothing is handed out before it is ready.
  const columns = 'video_path, segment_paths, render_status, edit_document';
  const { data, error } = assignment.submission_id
    ? await supabase.from('submissions').select(columns).eq('id', assignment.submission_id).maybeSingle()
    : await supabase
        .from('submissions')
        .select(columns)
        .eq('assignment_id', assignment.id)
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (data.edit_document !== null && data.render_status !== 'ready') return null;
  if (isSlideshow) {
    const slides = (data.segment_paths ?? []).filter((p): p is string => typeof p === 'string');
    return slides.length > 0 ? { kind: 'slides', paths: slides } : null;
  }
  return data.video_path ? { kind: 'video', paths: [data.video_path] } : null;
}

/**
 * Download the finished post into the camera roll so the creator can post it
 * by hand. Returns how many files were saved.
 */
export async function saveFinalMediaToPhotos(media: FinalMedia): Promise<number> {
  const permission = await MediaLibrary.requestPermissionsAsync(true);
  if (!permission.granted) throw new Error('Allow photo access in Settings to save this post.');
  const dir = new Directory(Paths.cache, 'noni-downloads');
  if (!dir.exists) dir.create();
  let saved = 0;
  for (const path of media.paths) {
    const { data, error } = await supabase.storage.from('videos').createSignedUrl(path, 3600);
    if (error) throw error;
    const file = new File(dir, path.split('/').pop() ?? `noni-${Date.now()}`);
    if (file.exists) file.delete();
    const downloaded = await File.downloadFileAsync(data.signedUrl, file);
    await MediaLibrary.saveToLibraryAsync(downloaded.uri);
    downloaded.delete();
    saved += 1;
  }
  return saved;
}
