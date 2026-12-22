// Submission assembly: stitch the creator's clips into one video (Upload-Post
// FFmpeg) and burn brief overlays (Creatomate). Runs right after the creator
// submits (render-submission) so the admin reviews the finished file;
// post-approved keeps a fallback call for legacy submissions that were never
// assembled. submissions.render_status tracks the job:
// queued -> rendering -> ready | failed.

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildRenderTimeline,
  DEFAULT_MEDIA_ASPECT,
  DEFAULT_TEXT_OVERLAY,
  fitInsetClearOfText,
  HEAD_TRIM_MS,
  segmentBoxes,
  textBand,
  timelineHasOverlays,
  type BriefSegmentRow,
  type ClipCut,
  type ClipWords,
  type MediaAspects,
  type TimelineTextOverlay,
} from './renderTimeline.ts';
import { renderGreenScreenClip, awaitRender, startOverlayRender } from './renderAdapter.ts';
import { removeBackground } from './backgroundRemoval.ts';
import { buildOverlayGraph, buildShapeAss, overlayCommand, readFontMetrics, slideCommand, stillEncodeFlags, type FontMetrics } from './ffmpegOverlay.ts';
import { drawableOverlayText, measureOverlayLine, overlayUnits, wrapOverlayLines, type OverlayFont } from './overlayTextMetrics.ts';
import {
  buildDrawtextChain,
  layoutEmojiLine,
  needsCompositePass,
  type EmojiPlacement,
  textImageCommand,
  textVideoCommand,
} from './ffmpegText.ts';
import { classicOutlineColor, fontUrl, isVideoSource, OVERLAY_TEXT_SPEC, overlayTextContrast, SUBTITLE_Y } from './renderAdapter.ts';
import type { RenderTimeline, SegmentBox } from './renderTimeline.ts';
import {
  placeCue,
  speechRangesFromWords,
  transcribeClip,
  type CueContext,
  type SubmissionCue,
  type TranscriptWord,
} from './cues.ts';
import { askClaude } from './wp8.ts';
import {
  type AdminClient,
  awaitFfmpegJob,
  createFfmpegJob,
  downloadFfmpegJob,
  executeFfmpegJob,
  inputPlaceholder,
  runFfmpegJob,
  withGraph,
  SIGNED_URL_TTL_SECONDS,
  signVideoUrls,
  streamToVideos,
  uploadPostKey,
} from './ffmpegJob.ts';

export { type AdminClient, inputPlaceholder, runFfmpegJob, signVideoUrls, streamToVideos, uploadPostKey };


export type SubmissionRow = {
  id: string;
  video_path: string | null;
  segment_paths: string[] | null;
  version: number | null;
  overlay_render_id?: string | null;
  audio_gain?: number | null;
  /** Photo posts: the crop aspect every slide was cut to in the app. */
  slide_aspect?: string | null;
  /** Photo posts: the creator's 4:5 Instagram cut of each slide, in slide order. */
  instagram_segment_paths?: string[] | null;
  /** Manifest stored by the stitch invocation; reused when resuming at overlays. */
  render_timeline?: unknown;
  /** `{ clips: [{ slot_index, words }] }`, ms in each uploaded clip file. */
  transcript?: unknown | null;
  /** SubmissionCue[] for the slots the creator adjusted in the editor. */
  cues?: unknown | null;
  /** Studio edit document (lib/edit-document.ts); non-null routes to documentAssembly. */
  edit_document?: unknown | null;
};




/** One second silent clip in the public render-fonts bucket; see renderSlideWithFfmpeg. */
const QUOTA_ANCHOR_FILE = 'quota-anchor.mp4';
/** overlay_render_id prefix marking an Upload-Post ffmpeg job rather than a Creatomate render. */
const FFMPEG_JOB_PREFIX = 'ffmpeg:';


const fontCache = new Map<string, Uint8Array>();

async function fetchFont(file: string): Promise<Uint8Array> {
  const cached = fontCache.get(file);
  if (cached) return cached;
  const res = await fetch(fontUrl(file));
  if (!res.ok) throw new Error(`could not fetch overlay font ${file}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  fontCache.set(file, bytes);
  return bytes;
}

export async function storageObjectExists(
  admin: AdminClient,
  bucket: string,
  path: string,
): Promise<boolean> {
  const slash = path.lastIndexOf('/');
  const folder = path.slice(0, slash);
  const name = path.slice(slash + 1);
  const { data } = await admin.storage.from(bucket).list(folder, { search: name });
  return (data ?? []).some((f) => f.name === name);
}

async function uploadTextToVideos(
  admin: AdminClient,
  path: string,
  text: string,
  label: string,
): Promise<void> {
  const { error } = await admin.storage
    .from('videos')
    .upload(path, new TextEncoder().encode(text), { contentType: 'video/mp4', upsert: true });
  if (error) throw new Error(`could not store ${label}: ${error.message}`);
}

/** The render_timeline stored by the previous render, if it parses. */
export function parseStoredTimeline(raw: unknown): RenderTimeline | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const t = raw as Partial<RenderTimeline>;
  if (!Array.isArray(t.texts) || !Array.isArray(t.images) || typeof t.width !== 'number') {
    return null;
  }
  return t as RenderTimeline;
}

type OverlayStage = 'composite' | 'text';

/** overlay_render_id for an in-flight Upload-Post job of one overlay stage. */
export function stageJobId(stage: OverlayStage, jobId: string): string {
  return `${FFMPEG_JOB_PREFIX}${stage}:${jobId}`;
}

export function parseStageJobId(stored: string | null): { stage: OverlayStage; jobId: string } | null {
  if (!stored?.startsWith(FFMPEG_JOB_PREFIX)) return null;
  const rest = stored.slice(FFMPEG_JOB_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep < 0) return null;
  const stage = rest.slice(0, sep);
  if (stage !== 'composite' && stage !== 'text') return null;
  return { stage, jobId: rest.slice(sep + 1) };
}

/**
 * Bucket an overlay picture lives in. Studio uploads sit in `videos` as
 * `{company}/{assignment}/asset-{id}.{ext}`; everything else (brief media,
 * the brand library) is in `brief-assets`.
 */
export function overlayImageBucket(path: string): 'videos' | 'brief-assets' {
  return /^[^/]+\/[^/]+\/asset-[^/]+$/.test(path) ? 'videos' : 'brief-assets';
}

/**
 * Signs overlay picture paths in order, each from the bucket it lives in. The
 * name only says which bucket is likely: pictures added in review or on a
 * slide sit in `videos` under names of their own, so the other bucket is
 * asked before a picture is given up on.
 */
export async function signBriefAssets(admin: AdminClient, paths: string[]): Promise<string[]> {
  const urls: string[] = [];
  for (const path of paths) {
    const likely = overlayImageBucket(path);
    let url: string | null = null;
    let why = '';
    for (const bucket of [likely, likely === 'videos' ? 'brief-assets' : 'videos']) {
      const { data, error } = await admin.storage.from(bucket).createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
      if (!error && data?.signedUrl) {
        url = data.signedUrl;
        break;
      }
      why = why || (error?.message ?? 'no link');
    }
    if (!url) throw new Error(`could not sign ${path}: ${why}`);
    urls.push(url);
  }
  return urls;
}

/** How long the rendered video runs: its clips end to end. Null when the timeline does not say. */
function timelineDurationMs(timeline: RenderTimeline): number | null {
  const total = (timeline.clips ?? []).reduce((sum, c) => sum + (Number.isFinite(c.duration_ms) ? c.duration_ms : 0), 0);
  return total > 0 ? total : null;
}

/**
 * Composite stage: pictures, recordings and bubble shapes onto the video
 * through a filter graph file. Returns the created job id.
 */
async function createCompositeJob(params: {
  admin: AdminClient;
  apiKey: string;
  timeline: RenderTimeline;
  videoPath: string;
  assPath: string;
}): Promise<string> {
  const { admin, apiKey, timeline, videoPath, assPath } = params;
  const imageUrls = await signBriefAssets(admin, timeline.images.map((img) => img.screenshot_path));
  const ass = buildShapeAss(timeline);
  const graph = buildOverlayGraph({
    timeline,
    images: timeline.images.map((img, i) => ({
      index: i + 1,
      isVideo: isVideoSource(img.screenshot_path),
    })),
    ass,
  });
  if (ass) await uploadTextToVideos(admin, assPath, ass, 'overlay subtitles');
  const [videoUrl, ...assUrls] = await signVideoUrls(admin, ass ? [videoPath, assPath] : [videoPath]);
  const files = [videoUrl, ...imageUrls, ...assUrls];
  const command = overlayCommand({
    inputCount: 1 + imageUrls.length,
    hasImages: imageUrls.length > 0,
    durationMs: timelineDurationMs(timeline),
    loopInputs: timeline.images.flatMap((img, i) => (isVideoSource(img.screenshot_path) ? [i + 1] : [])),
  });
  const fullCommand = withGraph(command, graph, ass ? `{input${files.length - 1}}` : undefined);
  return createFfmpegJob({ apiKey, files, fullCommand, outputExtension: 'mp4', label: 'composite' });
}

/**
 * Text stage: every title, bubble ink and subtitle line as drawtext with the
 * TikTok Sans TTF passed as a job file. Text files carry lines Upload-Post
 * would reject inline; they are stored under `${outputPath}.textN`.
 */
async function createTextJob(params: {
  admin: AdminClient;
  apiKey: string;
  timeline: RenderTimeline;
  videoPath: string;
  outputPath: string;
  textfilePaths: string[];
}): Promise<string> {
  const { admin, apiKey, timeline, videoPath, outputPath, textfilePaths } = params;
  const font = await fetchFont(OVERLAY_TEXT_SPEC.condensed.file);
  // Files: video, font, text files. Placeholders are indexed over that list.
  const plan = buildDrawtextChain({
    timeline,
    font,
    fontPlaceholder: '{input1}',
    textfilePlaceholder: (i) => `{input${2 + i}}`,
  });
  for (const [i, text] of plan.textfiles.entries()) {
    const path = `${outputPath}.text${i}`;
    await uploadTextToVideos(admin, path, text, `overlay text ${i}`);
    textfilePaths.push(path);
  }
  const [videoUrl, ...textUrls] = await signVideoUrls(admin, [videoPath, ...textfilePaths]);
  const files = [videoUrl, fontUrl(OVERLAY_TEXT_SPEC.condensed.file), ...textUrls];
  return createFfmpegJob({
    apiKey,
    files,
    fullCommand: textVideoCommand({ vf: plan.vf, fps: 30, durationMs: timelineDurationMs(timeline) }),
    outputExtension: 'mp4',
    label: 'text',
  });
}

/**
 * Everything the composite stage draws. Two timelines with the same
 * signature produce the same composited video, so a re-render that only
 * moved text or subtitles reuses the stored one.
 */
/** A short, stable name for a long string (FNV-1a, 64 bit). */
export function shortKey(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(36);
}

export function compositeSignature(timeline: RenderTimeline): string {
  const overlay = timeline.text_overlay ?? DEFAULT_TEXT_OVERLAY;
  const bubbles = timeline.texts
    .filter((t) => (t.box ? t.box.bg : overlay.mode !== 'outline' && overlay.mode !== 'plain'))
    .map((t) => ({ text: t.text, s: t.start_ms, d: t.duration_ms, y: t.y, box: t.box ?? null }));
  return JSON.stringify({
    w: timeline.width,
    h: timeline.height,
    images: timeline.images,
    bubbles,
    accent: overlay.accent_color,
  });
}

// Overlay pass on Upload-Post ffmpeg in up to two jobs: a composite stage
// (pictures, recordings, bubble shapes) when the timeline has any, then the
// text stage. Resolves null when the current job is still running at the
// deadline; the caller hands the wait to a fresh invocation, which resumes on
// the stored stage and job id.
export async function renderOverlaysWithFfmpeg(params: {
  admin: AdminClient;
  timeline: RenderTimeline;
  videoPath: string;
  outputPath: string;
  resume: { stage: OverlayStage; jobId: string } | null;
  deadline: number;
  onJobCreated: (stage: OverlayStage, jobId: string) => Promise<void>;
  /** Timeline of the previous render of this version, when one exists. */
  previousTimeline: RenderTimeline | null;
  /**
   * Names the cut under the pictures. With it the composited cut is kept under
   * a name made of the cut and what lies on it, so it is used again exactly
   * when both are the same and never when either changed.
   */
  cutKey?: string;
  /** Throws when a newer edit took this render over: nothing of it may be stored after that. */
  guard?: () => Promise<void>;
}): Promise<{ path: string; warning: string | null } | null> {
  const { admin, timeline, videoPath, outputPath } = params;
  const apiKey = uploadPostKey();
  const warning =
    timeline.subtitles && !timeline.subtitle_lines
      ? 'subtitles skipped: no transcript lines for this post'
      : null;
  const guard = params.guard ?? (async () => {});
  const compositedPath = outputPath.replace(
    /-rendered\.mp4$/,
    params.cutKey ? `-${shortKey(params.cutKey + compositeSignature(timeline))}-composited.mp4` : '-composited.mp4',
  );
  const assPath = `${compositedPath}.ass`;
  const textfilePaths: string[] = [];
  const composite = needsCompositePass(timeline);
  // The composited cut is kept after a render; when pictures and bubbles are
  // unchanged since then, the text stage runs straight on it.
  const reuseComposite =
    composite &&
    params.resume === null &&
    (params.cutKey !== undefined ||
      (params.previousTimeline !== null &&
        compositeSignature(params.previousTimeline) === compositeSignature(timeline))) &&
    (await storageObjectExists(admin, 'videos', compositedPath));
  if (reuseComposite) console.log(`reusing composited cut ${compositedPath}`);

  let stage: OverlayStage =
    params.resume?.stage ?? (composite && !reuseComposite ? 'composite' : 'text');
  let jobId: string | null = params.resume?.jobId ?? null;

  if (stage === 'composite') {
    if (!jobId) {
      jobId = await createCompositeJob({ admin, apiKey, timeline, videoPath, assPath });
      await params.onJobCreated('composite', jobId);
    }
    let settled = true;
    try {
      const done = await awaitFfmpegJob({ apiKey, jobId, label: 'composite', deadline: params.deadline });
      if (!done) {
        settled = false;
        return null;
      }
      await guard();
      const body = await downloadFfmpegJob({ apiKey, jobId, label: 'composite' });
      await streamToVideos({ path: compositedPath, contentType: 'video/mp4', body, label: 'composite' });
    } finally {
      if (settled) await admin.storage.from('videos').remove([assPath]);
    }
    stage = 'text';
    jobId = null;
  }

  if (!jobId) {
    jobId = await createTextJob({
      admin,
      apiKey,
      timeline,
      videoPath: composite ? compositedPath : videoPath,
      outputPath,
      textfilePaths,
    });
    await params.onJobCreated('text', jobId);
  }
  let settled = true;
  try {
    const done = await awaitFfmpegJob({ apiKey, jobId, label: 'text', deadline: params.deadline });
    if (!done) {
      settled = false;
      return null;
    }
    await guard();
    const body = await downloadFfmpegJob({ apiKey, jobId, label: 'text' });
    await streamToVideos({ path: outputPath, contentType: 'video/mp4', body, label: 'text' });
  } finally {
    if (settled && textfilePaths.length > 0) {
      await admin.storage.from('videos').remove(textfilePaths);
    }
  }
  return { path: outputPath, warning };
}

// ---- Per word colors on slide text ----
//
// A slide box with spans (chars [start, end) in their own color, Instagram
// stories style) cannot be one drawtext per line: drawtext has one color.
// Each wrapped line is laid out here with the same wrap and the same font
// advance table the client uses (overlayTextMetrics), then every colored
// run is its own drawtext at a measured x offset from the line's left edge.
// Boxes without spans keep going through buildDrawtextChain unchanged.

export type BoxSpan = { start: number; end: number; color: string };

/** A slide text box as the bake takes it: a SegmentBox plus optional per word colors. */
export type SlideTextBox = SegmentBox & { spans?: BoxSpan[] };

/** Characters Upload-Post rejects anywhere in full_command (mirror of ffmpegText). */
const SPAN_FORBIDDEN = /[;|&$`]/;

const spanPx = (n: number): string => Number(n.toFixed(2)).toString();

/** Mirror of ffmpegText drawtextColor. */
function spanDrawtextColor(color: string): string {
  const raw = color.replace('#', '').trim();
  if (raw.length === 8) {
    const alpha = parseInt(raw.slice(6, 8), 16) / 255;
    return `0x${raw.slice(0, 6)}@${alpha.toFixed(3)}`;
  }
  return `0x${raw.slice(0, 6)}`;
}

/** Mirror of ffmpegText escapeDrawtextText (shell, graph and option escaping). */
function spanEscape(line: string): string {
  let out = '';
  for (const ch of line) {
    if (ch === '\\') out += '\\\\\\\\\\\\\\\\';
    else if (ch === ':' || ch === "'") out += `\\\\\\\\\\${ch}`;
    else if (ch === '"') out += '\\"';
    else out += `\\${ch}`;
  }
  return out;
}

/**
 * For each wrapped line, the index in text of each of its UTF16 units.
 * Wrapping collapses whitespace runs into one space; a space maps to the
 * first whitespace char it stands for. Mirror of lib/overlay-boxes.
 */
export function wrappedLineIndices(text: string, lines: readonly string[]): number[][] {
  const space = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);
  let k = 0;
  return lines.map((line) => {
    const idx: number[] = [];
    while (k < text.length && space(text[k])) k++;
    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci];
      if (space(ch)) {
        idx.push(Math.min(k, text.length - 1));
        while (k < text.length && space(text[k])) k++;
        continue;
      }
      while (k < text.length && text[k] !== ch) k++;
      idx.push(Math.min(k, text.length - 1));
      k++;
    }
    return idx;
  });
}

/**
 * drawtext filters (and the text files they read) for slide boxes with
 * spans. Placement matches buildDrawtextChain: same wrap widths, line pitch
 * and baseline; each run sits at the line's measured left edge plus the
 * measured width of the line before it.
 */
export function buildSpanDrawtext(params: {
  boxes: SlideTextBox[];
  frame: { width: number; height: number };
  metrics: FontMetrics;
  fontPlaceholder: string;
  /** Placeholder for the i-th text file this call returns. */
  textfilePlaceholder: (index: number) => string;
}): { filters: string[]; textfiles: string[]; emoji: EmojiPlacement[] } {
  const { frame, metrics, fontPlaceholder, textfilePlaceholder } = params;
  const filters: string[] = [];
  const textfiles: string[] = [];
  const emoji: EmojiPlacement[] = [];
  for (const box of params.boxes) {
    if (!box.spans?.length) continue;
    const font: OverlayFont = box.bg ? 'bubble' : 'condensed';
    const fontPx = box.size * frame.width;
    const centreX = box.x * frame.width;
    const wrapWidth = box.width ?? OVERLAY_TEXT_SPEC.maxWidth;
    const lines = box.bg
      ? wrapOverlayLines(box.text, (wrapWidth - 2 * box.size * OVERLAY_TEXT_SPEC.bubble.padX) / box.size, 'bubble')
      : wrapOverlayLines(box.text, wrapWidth / box.size, 'condensed');
    const base = box.bg ? overlayTextContrast(box.color) : box.color;
    const colorAt = (i: number): string => box.spans?.find((sp) => sp.start <= i && sp.end > i)?.color ?? base;
    const indices = wrappedLineIndices(box.text, lines);
    const pitch = fontPx * OVERLAY_TEXT_SPEC[font].lineHeight;
    const firstY = box.y * frame.height - ((lines.length - 1) / 2) * pitch;
    lines.forEach((line, li) => {
      if (line.length === 0) return;
      const left = centreX - (measureOverlayLine(line, font) * fontPx) / 2;
      const centreY = firstY + li * pitch;
      const baseline = centreY + ((metrics.hheaAscender + metrics.hheaDescender) / 2 / metrics.unitsPerEm) * fontPx;
      // Runs of one color; a space joins the run before it.
      const runs: { from: number; to: number; color: string }[] = [];
      for (let ci = 0; ci < line.length; ci++) {
        const last = runs[runs.length - 1];
        const c = /\s/.test(line[ci]) && last ? last.color : colorAt(indices[li][ci] ?? 0);
        if (last && last.color === c) last.to = ci + 1;
        else runs.push({ from: ci, to: ci + 1, color: c });
      }
      for (const run of runs) {
        // The run's letters, in pieces around any emoji in it; the emoji
        // themselves are pictures the composite pass lays in the gaps.
        const laid = layoutEmojiLine({
          line: line.slice(run.from, run.to),
          font,
          fontPx,
          left: left + measureOverlayLine(line.slice(0, run.from), font) * fontPx,
          baseline,
          startMs: 0,
          durationMs: 1000,
        });
        emoji.push(...laid.emoji);
        const stroke = box.bg
          ? ''
          : `:borderw=${Math.max(1, Math.round(fontPx * OVERLAY_TEXT_SPEC.condensed.strokeRatio))}:bordercolor=${spanDrawtextColor(classicOutlineColor(run.color))}`;
        for (const piece of laid.runs) {
          const source = SPAN_FORBIDDEN.test(piece.text)
            ? `textfile=${textfilePlaceholder(textfiles.push(piece.text) - 1)}`
            : `text=${spanEscape(piece.text)}`;
          filters.push(
            `drawtext=fontfile=${fontPlaceholder}:${source}:fontsize=${spanPx(fontPx)}` +
              `:fontcolor=${spanDrawtextColor(run.color)}${stroke}` +
              `:x=${spanPx(piece.x)}:y=${spanPx(baseline)}-ascent:expansion=none`,
          );
        }
      }
    });
  }
  return { filters, textfiles, emoji };
}

// ---- Emoji pictures ----
//
// The render font has no emoji, so the bake lays a picture of each one into
// the room the text leaves for it. The pictures are Google's Noto emoji
// (open licence), fetched once each and kept in the public render-fonts
// bucket under emoji/, where the ffmpeg job reads them like the font.

const EMOJI_SOURCE = 'https://cdn.jsdelivr.net/gh/iamcal/emoji-data@v15.1.2/img-google-136';
/** The most emoji pictures one slide carries; each is an input of the job. */
const MAX_SLIDE_EMOJI = 16;
const emojiUrlCache = new Map<string, string | null>();

/** File names an emoji may be stored under: as typed, then with and without the emoji presentation mark. */
export function emojiFileNames(emoji: string): string[] {
  const points = [...emoji].map((c) => (c.codePointAt(0) ?? 0).toString(16));
  const bare = points.filter((c) => c !== 'fe0f');
  const names = [points.join('-'), bare.join('-')];
  if (bare.length >= 1) names.push([bare[0], 'fe0f', ...bare.slice(1)].join('-'));
  return [...new Set(names)];
}

/** A public URL of the emoji's picture, or null when there is none to draw. */
async function emojiPictureUrl(admin: AdminClient, emoji: string): Promise<string | null> {
  const known = emojiUrlCache.get(emoji);
  if (known !== undefined) return known;
  let found: string | null = null;
  for (const name of emojiFileNames(emoji)) {
    const stored = fontUrl(`emoji/${name}.png`);
    try {
      if ((await fetch(stored, { method: 'HEAD' })).ok) {
        found = stored;
        break;
      }
      const res = await fetch(`${EMOJI_SOURCE}/${name}.png`);
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const { error } = await admin.storage
        .from('render-fonts')
        .upload(`emoji/${name}.png`, bytes, { contentType: 'image/png', upsert: true });
      if (error) throw new Error(error.message);
      found = stored;
      break;
    } catch (e) {
      console.warn('emoji picture', name, e instanceof Error ? e.message : e);
    }
  }
  emojiUrlCache.set(emoji, found);
  return found;
}

/**
 * The boxes as the bake can draw them: characters the font lacks are taken
 * out (they would bake as empty squares), and so is any emoji with no
 * picture. Returns the picture URL of every emoji that stays.
 */
async function drawableSlideBoxes(
  admin: AdminClient,
  boxes: SlideTextBox[],
): Promise<{ boxes: SlideTextBox[]; pictures: Map<string, string> }> {
  const pictures = new Map<string, string>();
  const missing = new Set<string>();
  const wanted = new Set(boxes.flatMap((b) => overlayUnits(b.text).filter((u) => u.emoji).map((u) => u.text)));
  await Promise.all(
    [...wanted].map(async (emoji) => {
      const url = await emojiPictureUrl(admin, emoji);
      if (url) pictures.set(emoji, url);
      else missing.add(emoji);
    }),
  );
  const cleaned = boxes.map((box) => {
    // Per word colors index into the text as typed, so that text is left alone.
    if (box.spans?.length) return box;
    const kept = overlayUnits(box.text)
      .filter((u) => !(u.emoji && missing.has(u.text)))
      .map((u) => u.text)
      .join('');
    return { ...box, text: drawableOverlayText(kept) };
  });
  return { boxes: cleaned, pictures };
}

// Bake one slideshow slide on Upload-Post ffmpeg: the photo conformed to the
// frame, the admin's inset picture and text boxes burnt in, stored in the
// format the output path names (a posted slide is a JPEG; see stillEncodeFlags).
// A slide with an inset or a bubble runs the composite graph first (one job),
// then the drawtext pass (one job); bare text is a single job.
export async function renderSlideWithFfmpeg(params: {
  admin: AdminClient;
  photoPath: string;
  /** Text boxes; a box with spans bakes its words in their own colors. */
  boxes: SlideTextBox[];
  inset?: { path: string; x: number; y: number; width: number; crop?: { x: number; y: number; width: number; height: number } };
  outputPath: string;
  label: string;
  frame: SlideFrame;
  /** Filters run on the photo before the frame conform (a document's source crop). */
  preFilters?: string[];
}): Promise<void> {
  const { admin, photoPath, inset, outputPath, label, frame } = params;
  const { boxes, pictures } = await drawableSlideBoxes(admin, params.boxes);
  const apiKey = uploadPostKey();
  const extension = stillExtension(outputPath);
  const conform = [...(params.preFilters ?? []), conformFilter(frame.width, frame.height)].join(',');
  const timeline: RenderTimeline = {
    width: frame.width,
    height: frame.height,
    text_overlay: DEFAULT_TEXT_OVERLAY,
    subtitles: false,
    subtitles_y: SUBTITLE_Y,
    clips: [],
    texts: boxes.map((box) => ({
      text: box.text,
      start_ms: 0,
      duration_ms: 1000,
      y: box.y,
      box: {
        x: box.x,
        size: box.size,
        color: box.color,
        bg: box.bg,
        ...(box.width !== undefined ? { width: box.width } : {}),
      },
    })),
    images: inset
      ? [
          {
            screenshot_path: inset.path,
            start_ms: 0,
            duration_ms: 1000,
            x: inset.x,
            y: inset.y,
            width: inset.width,
            ...(inset.crop ? { crop: inset.crop } : {}),
          },
        ]
      : [],
  };
  const font = await fetchFont(OVERLAY_TEXT_SPEC.condensed.file);
  const scratch: string[] = [];
  // Upload-Post bills a job by its first input's duration and assumes 60
  // seconds when a still has none; a one second anchor video first makes a
  // slide cost one second of quota instead of a minute.
  const anchorUrl = fontUrl(QUOTA_ANCHOR_FILE);
  // Where every emoji sits is known from the text layout alone, so it is
  // worked out before any job runs: the pictures go on in the composite
  // pass and the letters around them in the text pass.
  const plainTimeline = { ...timeline, texts: timeline.texts.filter((_t, i) => !boxes[i].spans?.length) };
  const fontMetrics = readFontMetrics(font);
  const emoji = [
    ...buildDrawtextChain({ timeline: plainTimeline, font, fontPlaceholder: '', textfilePlaceholder: () => '' }).emoji,
    ...buildSpanDrawtext({ boxes, frame, metrics: fontMetrics, fontPlaceholder: '', textfilePlaceholder: () => '' }).emoji,
  ]
    .filter((e) => pictures.has(e.emoji))
    .slice(0, MAX_SLIDE_EMOJI);
  try {
    let basePath = photoPath;
    let prefix = [conform];
    if (needsCompositePass(timeline) || emoji.length > 0) {
      const compositedPath = `${outputPath}.composited.png`;
      const imageUrls = inset ? await signBriefAssets(admin, [inset.path]) : [];
      const emojiUrls = emoji.map((e) => pictures.get(e.emoji) as string);
      const [photoUrl] = await signVideoUrls(admin, [photoPath]);
      const ass = buildShapeAss(timeline);
      await runFfmpegJob({
        admin,
        apiKey,
        files: [anchorUrl, photoUrl, ...imageUrls, ...emojiUrls],
        filterGraph: buildOverlayGraph({
          timeline,
          images: inset ? [{ index: 2, isVideo: false }] : [],
          ass,
          baseFilters: conform,
          baseInput: 1,
          emoji: emoji.map((e, i) => ({ ...e, index: 2 + imageUrls.length + i })),
        }),
        ass,
        fullCommand: slideCommand({ inputCount: 2 + imageUrls.length + emojiUrls.length }),
        outputPath: compositedPath,
        outputExtension: 'png',
        label: `${label} composite`,
      });
      scratch.push(compositedPath);
      basePath = compositedPath;
      prefix = [];
    }
    const textfilePaths: string[] = [];
    // Boxes with per word colors are drawn run by run (buildSpanDrawtext);
    // the composite pass above still drew every box's bubble shape.
    const plan = buildDrawtextChain({
      timeline: plainTimeline,
      font,
      fontPlaceholder: '{input2}',
      textfilePlaceholder: (i) => `{input${3 + i}}`,
      prefix,
    });
    const spanPlan = buildSpanDrawtext({
      boxes,
      frame,
      metrics: fontMetrics,
      fontPlaceholder: '{input2}',
      textfilePlaceholder: (i) => `{input${3 + plan.textfiles.length + i}}`,
    });
    const vf = [plan.vf, ...spanPlan.filters].filter((f) => f.length > 0).join(',');
    for (const [i, text] of [...plan.textfiles, ...spanPlan.textfiles].entries()) {
      const path = `${outputPath}.text${i}`;
      await uploadTextToVideos(admin, path, text, `${label} text ${i}`);
      textfilePaths.push(path);
      scratch.push(path);
    }
    const [baseUrl, ...textUrls] = await signVideoUrls(admin, [basePath, ...textfilePaths]);
    await runFfmpegJob({
      admin,
      apiKey,
      files: [anchorUrl, baseUrl, fontUrl(OVERLAY_TEXT_SPEC.condensed.file), ...textUrls],
      fullCommand: textImageCommand({ vf, extension }),
      outputPath,
      outputExtension: extension,
      label,
    });
  } finally {
    if (scratch.length > 0) await admin.storage.from('videos').remove(scratch);
  }
}

/** Instagram feed carousels are 4:5 at most; a 9:16 slide gets its own copy. */
export const INSTAGRAM_SLIDE_SUFFIX = '-ig.jpg';
/** Copies baked before slides went out as JPEG. */
const LEGACY_INSTAGRAM_SLIDE_SUFFIX = '-ig.png';

/** Storage path of the 4:5 Instagram copy that sits next to a 9:16 slide. */
export function instagramSlidePath(slidePath: string): string {
  return slidePath.replace(/\.[a-z0-9]+$/i, INSTAGRAM_SLIDE_SUFFIX);
}

/** The still format a slide path asks for: JPEG unless it names a PNG. */
export function stillExtension(path: string): 'png' | 'jpg' {
  return /\.png$/i.test(path) ? 'png' : 'jpg';
}

export type SlideFrame = { width: number; height: number };

/**
 * Output size for a photo post. The app crops every slide to one of these
 * aspects (submissions.slide_aspect); 4:5 and 1:1 post as they are on both
 * platforms, 9:16 keeps the Instagram letterbox copy.
 */
export function slideFrame(aspect: string | null | undefined): SlideFrame {
  if (aspect === '4:5') return { width: 1080, height: 1350 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}

/**
 * Letterboxed copy of a finished 9:16 slide at another aspect: the slide
 * scaled to full height and centred over a blurred, darkened cover copy of
 * itself, so nothing is cropped away and the text stays where the creator
 * put it. Instagram gets 1080x1350. TikTok keeps the 9:16 slide: its photo
 * viewer shows that full width for viewers (the owner's view crops only
 * because of the promo banner TikTok adds under your own posts).
 */
async function renderLetterboxedSlide(params: {
  admin: AdminClient;
  slidePath: string;
  outputPath: string;
  width: number;
  height: number;
  outputExtension: 'png' | 'jpg';
  label: string;
}): Promise<void> {
  const { admin, slidePath, outputPath, width, height, outputExtension, label } = params;
  const [slideUrl] = await signVideoUrls(admin, [slidePath]);
  const graph = [
    '[1:v]split[a][b]',
    `[a]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=40:8,eq=brightness=-0.15[bg]`,
    `[b]scale=-2:${height}[fg]`,
    '[bg][fg]overlay=(W-w)/2:0[outv]',
  ].join(';\n');
  await runFfmpegJob({
    admin,
    apiKey: uploadPostKey(),
    files: [fontUrl(QUOTA_ANCHOR_FILE), slideUrl],
    filterGraph: graph,
    fullCommand:
      'ffmpeg -y -hide_banner -i {input0} -i {input1} -filter_complex {graph} ' +
      `-map "[outv]" -frames:v 1 -update 1${stillEncodeFlags(outputExtension)} {output}`,
    outputPath,
    outputExtension,
    label,
  });
}

export async function renderInstagramSlide(admin: AdminClient, slidePath: string, label: string): Promise<string> {
  const outputPath = instagramSlidePath(slidePath);
  await renderLetterboxedSlide({
    admin,
    slidePath,
    outputPath,
    width: 1080,
    height: 1350,
    outputExtension: 'jpg',
    label,
  });
  return outputPath;
}

/**
 * The 4:5 Instagram copy of every 9:16 slide, rendering any that the bake
 * never produced. Other aspects post as they are. A 9:16 image must never
 * reach the Instagram feed: it lands pillarboxed inside a 4:5 frame.
 */
export async function ensureInstagramSlides(
  admin: AdminClient,
  slidePaths: string[],
  slideAspect: string | null | undefined,
): Promise<string[]> {
  if (slideFrame(slideAspect).height !== 1920) return slidePaths;
  return mapWithConcurrency(slidePaths, 2, async (path, i) => {
    const igPath = instagramSlidePath(path);
    const legacyPath = path.replace(/\.[a-z0-9]+$/i, LEGACY_INSTAGRAM_SLIDE_SUFFIX);
    for (const candidate of [igPath, legacyPath]) {
      const { data } = await admin.storage.from('videos').createSignedUrl(candidate, 60);
      if (data?.signedUrl) return candidate;
    }
    return renderInstagramSlide(admin, path, `slide ${i + 1} instagram`);
  });
}

// Run an FFmpeg job whose {output} is a text file and return its contents.
async function runFfmpegTextJob(params: {
  apiKey: string;
  files: string[];
  fullCommand: string;
  label: string;
}): Promise<string> {
  const body = await executeFfmpegJob({ ...params, outputExtension: 'txt' });
  return await new Response(body).text();
}

export type KeepRange = { startMs: number; endMs: number | null };
/** Speech bounds of one clip; endMs null means the clip end is unknown. */
export type SpeechRanges = { startMs: number; endMs: number | null; keep: KeepRange[] };

type Cut = { startMs: number; endMs: number };

const SILENCE_DETECT = 'silencedetect=n=-30dB:d=0.2';
const SILENCE_MERGE_MS = 150;
// A silence touching the first/last EDGE_WINDOW_MS of the clip is a lead/tail.
const EDGE_WINDOW_MS = 350;
const LEAD_PAD_MS = 120;
const TAIL_PAD_MS = 250;
// Interior silences longer than GAP_TIGHTEN_MS shrink to 2 * GAP_KEEP_MS.
const GAP_TIGHTEN_MS = 1000;
const GAP_KEEP_MS = 175;
const MIN_CLIP_MS = 400;

function parseSilences(text: string, durationMs: number): Cut[] {
  const silences: Cut[] = [];
  let pending: number | null = null;
  for (const line of text.split('\n')) {
    const start = /lavfi\.silence_start=(-?[\d.]+)/.exec(line);
    if (start) {
      pending = Math.max(0, Math.round(parseFloat(start[1]) * 1000));
      continue;
    }
    const end = /lavfi\.silence_end=(-?[\d.]+)/.exec(line);
    if (end && pending !== null) {
      silences.push({ startMs: pending, endMs: Math.round(parseFloat(end[1]) * 1000) });
      pending = null;
    }
  }
  if (pending !== null) silences.push({ startMs: pending, endMs: durationMs });
  return silences;
}

function wholeClip(durationMs: number): SpeechRanges {
  return { startMs: 0, endMs: durationMs, keep: [{ startMs: 0, endMs: durationMs }] };
}

function speechRangesFromSilences(silences: Cut[], durationMs: number): SpeechRanges {
  let startMs = 0;
  let endMs = durationMs;
  const gaps: Cut[] = [];
  // A click or breath splits one pause into two; treat them as one.
  const merged: Cut[] = [];
  for (const s of silences) {
    const last = merged[merged.length - 1];
    if (last && s.startMs - last.endMs < SILENCE_MERGE_MS) last.endMs = s.endMs;
    else merged.push({ ...s });
  }
  for (const s of merged) {
    if (s.startMs <= EDGE_WINDOW_MS) {
      startMs = Math.max(startMs, s.endMs - LEAD_PAD_MS);
    } else if (s.endMs >= durationMs - EDGE_WINDOW_MS) {
      endMs = Math.min(endMs, s.startMs + TAIL_PAD_MS);
    } else if (s.endMs - s.startMs > GAP_TIGHTEN_MS) {
      gaps.push(s);
    }
  }
  startMs = Math.max(0, startMs);
  endMs = Math.min(durationMs, endMs);

  const keep: Cut[] = [];
  let cursor = startMs;
  for (const gap of gaps) {
    const pieceEnd = gap.startMs + GAP_KEEP_MS;
    const nextStart = gap.endMs - GAP_KEEP_MS;
    if (pieceEnd <= cursor || nextStart >= endMs) continue;
    keep.push({ startMs: cursor, endMs: pieceEnd });
    cursor = nextStart;
  }
  keep.push({ startMs: cursor, endMs });

  const total = keep.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
  if (total < MIN_CLIP_MS) return wholeClip(durationMs);
  return { startMs, endMs, keep };
}

// Whole clip, with the legacy 150 ms head trim on clip 0 only.
function legacyRanges(durationMs: number | null, clipIndex: number): SpeechRanges {
  const canTrim = durationMs === null || durationMs > HEAD_TRIM_MS + MIN_CLIP_MS;
  const startMs = clipIndex === 0 && canTrim ? HEAD_TRIM_MS : 0;
  return { startMs, endMs: durationMs, keep: [{ startMs, endMs: durationMs }] };
}

// Find where speech starts and ends in a clip (and long interior pauses) by
// running silencedetect on Upload-Post and reading the metadata dump back.
export async function detectSpeechRanges(params: {
  admin: AdminClient;
  apiKey: string;
  clipPath: string;
  durationMs: number | null;
  clipIndex: number;
}): Promise<SpeechRanges> {
  const { admin, apiKey, clipPath, durationMs, clipIndex } = params;
  if (durationMs === null) {
    console.warn(`silence detect skipped for ${clipPath}: duration unknown`);
    return legacyRanges(null, clipIndex);
  }
  try {
    const [file] = await signVideoUrls(admin, [clipPath]);
    const text = await runFfmpegTextJob({
      apiKey,
      files: [file],
      fullCommand:
        `ffmpeg -y -hide_banner -nostats -i {input} ` +
        `-af ${SILENCE_DETECT},ametadata=mode=print:file={output} -f null -`,
      label: `silence-${clipIndex}`,
    });
    return speechRangesFromSilences(parseSilences(text, durationMs), durationMs);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`silence detect failed for ${clipPath}: ${message}`);
    return legacyRanges(durationMs, clipIndex);
  }
}

function sec(ms: number): string {
  return (ms / 1000).toFixed(3);
}

function trimFilter(name: 'trim' | 'atrim', range: KeepRange): string {
  const end = range.endMs === null ? '' : `:end=${sec(range.endMs)}`;
  return `${name}=start=${sec(range.startMs)}${end}`;
}

// submissions.audio_gain applied after loudnorm; the limiter catches peaks.
export function gainFilters(gain: number): string {
  if (gain === 1) return '';
  return `,volume=${gain.toFixed(2)},alimiter=limit=0.95:attack=5:release=50:level=false`;
}

function resolveAudioGain(raw: number | null | undefined): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 2;
}

function cutsFromRanges(ranges: SpeechRanges[], durationsMs: number[]): ClipCut[] {
  return ranges.map((r, i) => ({
    source_duration_ms: durationsMs[i],
    keep_ms: r.keep.map((k): [number, number] => [k.startMs, k.endMs ?? durationsMs[i]]),
  }));
}

// Cuts written to submissions.render_timeline by the invocation that
// stitched, so a resumed overlay pass times text on the same cut.
function storedClipCuts(raw: unknown, count: number): ClipCut[] | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const clips: unknown = (raw as { clips?: unknown }).clips;
  if (!Array.isArray(clips) || clips.length !== count) return null;
  const cuts: ClipCut[] = [];
  for (const clip of clips as unknown[]) {
    if (typeof clip !== 'object' || clip === null) return null;
    const { keep_ms, source_duration_ms } = clip as {
      keep_ms?: unknown;
      source_duration_ms?: unknown;
    };
    if (typeof source_duration_ms !== 'number' || !Array.isArray(keep_ms)) return null;
    const keep: Array<[number, number]> = [];
    for (const pair of keep_ms as unknown[]) {
      const cells: unknown[] = Array.isArray(pair) ? pair : [];
      const [start, end] = cells;
      if (cells.length !== 2 || typeof start !== 'number' || typeof end !== 'number') {
        return null;
      }
      keep.push([start, end]);
    }
    cuts.push({ source_duration_ms, keep_ms: keep });
  }
  return cuts;
}

// ---- Transcript and overlay cues ----

const TRANSCRIBE_CONCURRENCY = 3;
const CUE_CONCURRENCY = 3;

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function parseWords(raw: unknown): TranscriptWord[] | null {
  if (!Array.isArray(raw)) return null;
  const words: TranscriptWord[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { w, s, e } = item as { w?: unknown; s?: unknown; e?: unknown };
    if (typeof w !== 'string' || typeof s !== 'number' || typeof e !== 'number') return null;
    words.push({ w, s, e });
  }
  return words;
}

// Transcript stored by an earlier invocation; null unless every clip has words.
function storedTranscript(raw: unknown, count: number): ClipWords[] | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const clips: unknown = (raw as { clips?: unknown }).clips;
  if (!Array.isArray(clips)) return null;
  const bySlot = new Map<number, TranscriptWord[]>();
  for (const clip of clips as unknown[]) {
    if (typeof clip !== 'object' || clip === null) return null;
    const { slot_index, words } = clip as { slot_index?: unknown; words?: unknown };
    const parsed = parseWords(words);
    if (typeof slot_index !== 'number' || !parsed) return null;
    bySlot.set(slot_index, parsed);
  }
  const result: ClipWords[] = [];
  for (let i = 0; i < count; i++) {
    const words = bySlot.get(i);
    if (!words || words.length === 0) return null;
    result.push({ slot_index: i, words });
  }
  return result;
}

function optionalMs(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function parseSubmissionCues(raw: unknown): SubmissionCue[] {
  if (!Array.isArray(raw)) return [];
  const cues: SubmissionCue[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const c = item as Record<string, unknown>;
    if (typeof c.slot_index !== 'number') continue;
    cues.push({
      slot_index: c.slot_index,
      text_start_ms: optionalMs(c.text_start_ms),
      text_hold_ms: optionalMs(c.text_hold_ms),
      media_start_ms: optionalMs(c.media_start_ms),
      media_end_ms: optionalMs(c.media_end_ms),
      source: c.source === 'ai' ? 'ai' : 'creator',
    });
  }
  return cues;
}

// Words of four letters or more: the ones Deepgram would otherwise misspell.
function contentWords(text: string | null): string[] {
  if (!text) return [];
  return text.split(/[^\p{L}\p{N}']+/u).filter((w) => w.length >= 4);
}

function transcriptKeyterms(
  productName: string | null,
  segments: BriefSegmentRow[],
): string[] {
  const terms = new Set<string>();
  if (productName) terms.add(productName);
  for (const segment of segments) {
    for (const word of contentWords(segment.overlay_text)) terms.add(word);
  }
  return [...terms];
}

async function transcribeClips(params: {
  admin: AdminClient;
  segmentPaths: string[];
  keyterms: string[];
}): Promise<ClipWords[]> {
  const { admin, segmentPaths, keyterms } = params;
  const apiKey = Deno.env.get('DEEPGRAM_API_KEY');
  if (!apiKey) {
    console.warn('transcription skipped: DEEPGRAM_API_KEY is not set');
    return segmentPaths.map((_p, i) => ({ slot_index: i, words: [] }));
  }
  const urls = await signVideoUrls(admin, segmentPaths);
  return mapWithConcurrency(urls, TRANSCRIBE_CONCURRENCY, async (url, i) => {
    try {
      const words = await transcribeClip({ url, apiKey, keyterms });
      return { slot_index: i, words };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`transcription failed for ${segmentPaths[i]}: ${message}`);
      return { slot_index: i, words: [] };
    }
  });
}

function pathStem(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(/\.[^.]+$/, '');
}

/** Pixel size from a PNG or JPEG header; null for anything else. */
function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

/**
 * Height over width of every still inset, read from its file header so the
 * overlay pass knows how tall it renders. Recordings stay unknown and fall
 * back to a portrait phone, the tallest shape they realistically have.
 */
async function insetAspects(admin: AdminClient, paths: string[]): Promise<MediaAspects> {
  const aspects: MediaAspects = {};
  for (const path of new Set(paths)) {
    if (isVideoFile(path)) continue;
    const { data } = await admin.storage.from('brief-assets').download(path);
    if (!data) continue;
    const dims = imageDimensions(new Uint8Array(await data.arrayBuffer()));
    if (dims && dims.width > 0 && dims.height > 0) aspects[path] = dims.height / dims.width;
  }
  return aspects;
}

function mediaKindFromPath(path: string | null): CueContext['media_kind'] {
  if (!path) return null;
  return isVideoFile(path) ? 'recording' : 'screenshot';
}

type MediaDetails = { title: string | null; description: string | null };

// Titles and explanations the admin gave library media, keyed by file stem
// so a path copied into a brief still matches.
async function loadMediaDetails(
  admin: AdminClient,
  companyId: string,
): Promise<Map<string, MediaDetails>> {
  const { data } = await admin
    .from('media_library')
    .select('path, title, description')
    .eq('company_id', companyId);
  const details = new Map<string, MediaDetails>();
  for (const row of data ?? []) {
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    const description = typeof row.description === 'string' ? row.description.trim() : '';
    if (title.length === 0 && description.length === 0) continue;
    details.set(pathStem(row.path as string), {
      title: title || null,
      description: description || null,
    });
  }
  return details;
}

function talkingPointText(points: unknown, index: number | null | undefined): string | null {
  if (typeof index !== 'number' || !Array.isArray(points)) return null;
  const point: unknown = points[index];
  if (typeof point !== 'object' || point === null) return null;
  const text = (point as { text?: unknown }).text;
  return typeof text === 'string' ? text : null;
}

function segmentNeedsCue(segment: BriefSegmentRow): boolean {
  const hasText = segment.show_on_screen && segmentBoxes(segment).length > 0;
  const hasMedia = segment.screenshot_url !== null && segment.layout !== 'green_screen';
  return hasText || hasMedia;
}

// One cue per slot with an overlay: the creator's when the editor stored one,
// otherwise placed from the transcript.
async function resolveCues(params: {
  admin: AdminClient;
  companyId: string;
  submissionCues: SubmissionCue[];
  briefSegments: BriefSegmentRow[];
  transcripts: ClipWords[];
  durationsMs: number[];
  talkingPoints: unknown;
  productName: string | null;
}): Promise<SubmissionCue[]> {
  const { admin, companyId, submissionCues, briefSegments, transcripts, durationsMs } = params;
  const slots = briefSegments
    .map((segment, i) => ({ segment, i }))
    .filter(({ segment, i }) => i < durationsMs.length && segmentNeedsCue(segment));
  const mediaDetails = slots.some(({ segment }) => segment.screenshot_url)
    ? await loadMediaDetails(admin, companyId)
    : new Map<string, MediaDetails>();
  return mapWithConcurrency(slots, CUE_CONCURRENCY, async ({ segment, i }) => {
    const stored = submissionCues.find((c) => c.slot_index === i);
    if (stored) {
      console.log(`cue slot ${i}: submission (${stored.source})`);
      return stored;
    }
    const media = segment.screenshot_url
      ? mediaDetails.get(pathStem(segment.screenshot_url)) ?? null
      : null;
    const ctx: CueContext = {
      kind: segment.kind,
      label: segment.overlay_text,
      point_text: talkingPointText(params.talkingPoints, segment.talking_point_index),
      media_title: media?.title ?? null,
      media_description: media?.description ?? null,
      media_kind: mediaKindFromPath(segment.screenshot_url),
      product_name: params.productName,
      duration_ms: durationsMs[i],
    };
    const words = transcripts.find((t) => t.slot_index === i)?.words ?? [];
    const cue = await placeCue(words, ctx, askClaude);
    console.log(`cue slot ${i}: placed (${cue.source})`);
    return { ...cue, slot_index: i };
  });
}


// A post is encoded up to three times here (stitch, pictures, text) before the platform encodes it again, and
// every pass at delivery quality cost a little more detail. The passes that feed another pass are now kept close
// to lossless (cq 14) and only the last one, the text pass, is cut to delivery quality (cq 17). Both stay under
// Instagram's 25 Mbps ceiling, because the stitch is what posts when a video has nothing drawn on it.
export const VIDEO_QUALITY_INTERMEDIATE = '-rc vbr -cq 14 -b:v 0 -maxrate 24M -bufsize 48M';
export const VIDEO_QUALITY_FINAL = '-rc vbr -cq 17 -b:v 0 -maxrate 20M -bufsize 40M';
export const VIDEO_CODEC =
  `-c:v h264_nvenc -preset p6 ${VIDEO_QUALITY_INTERMEDIATE} -profile:v high -pix_fmt yuv420p -movflags +faststart`;
// 48 kHz stereo, pinned: loudnorm works at 192 kHz inside and hands back 96 kHz, which Instagram's 48 kHz limit
// rejects and the posting service then re-encodes the whole file to fix.
export const AUDIO_CODEC = '-c:a aac -b:a 192k -ar 48000 -ac 2';
export function conformFilter(width: number, height: number): string {
  return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
}
export const CONFORM_1080x1920 = conformFilter(1080, 1920);


// Conform one clip to fps 30, 1080x1920, 48k stereo AAC. A clip with no
// audio track (muted in the editor) gets silence so the concat never sees a
// missing stream. -shortest ends the silence with the video. Only the
// outer speech bounds are cut here; interior pauses are left alone.
async function normalizeClipPass(params: {
  admin: AdminClient;
  apiKey: string;
  clipPath: string;
  outputPath: string;
  range: SpeechRanges;
  loudnorm: boolean;
  audioGain: number;
}): Promise<void> {
  const { admin, apiKey, clipPath, outputPath, range, loudnorm, audioGain } = params;
  const [file] = await signVideoUrls(admin, [clipPath]);
  const seek =
    `-ss ${sec(range.startMs)} ` +
    (range.endMs === null ? '' : `-t ${sec(range.endMs - range.startMs)} `);
  const fullCommand =
    `ffmpeg -y -hide_banner ${seek}-i {input} ` +
    `-f lavfi -i anullsrc=channel_layout=stereo:sample_rate=48000 ` +
    `-map 0:v -map 0:a? -map 1:a ` +
    `-vf fps=30,${CONFORM_1080x1920} ` +
    `-af ${AUDIO_CONFORM}` +
    `${loudnorm ? `,${LOUDNORM}${gainFilters(audioGain)}` : ''} ` +
    `${VIDEO_CODEC} ${AUDIO_CODEC} -shortest {output}`;

  await runFfmpegJob({
    admin,
    apiKey,
    files: [file],
    fullCommand,
    outputPath,
    label: 'normalize',
  });
}

export const AUDIO_CONFORM = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
export const LOUDNORM = 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000';

// One job: every keep range of every clip is trimmed and conformed (fps 30,
// 1080x1920, 48k stereo) inside the graph, concat joins the pieces in order,
// loudnorm evens the audio and the gain lifts it. Works for N=1.
async function stitchGraphPass(params: {
  admin: AdminClient;
  apiKey: string;
  segmentPaths: string[];
  ranges: SpeechRanges[];
  audioGain: number;
  outputPath: string;
}): Promise<void> {
  const { admin, apiKey, segmentPaths, ranges, audioGain, outputPath } = params;
  const n = segmentPaths.length;
  const files = await signVideoUrls(admin, segmentPaths);
  const inputs = segmentPaths.map((_p, i) => `-i ${inputPlaceholder(i, n + 1)}`).join(' ');
  const pieces: string[] = [];
  const streams: string[] = [];
  ranges.forEach((range, i) => {
    range.keep.forEach((keep, k) => {
      pieces.push(
        `[${i}:v]${trimFilter('trim', keep)},setpts=PTS-STARTPTS,fps=30,${CONFORM_1080x1920}[v${i}_${k}]`,
        `[${i}:a]${trimFilter('atrim', keep)},asetpts=PTS-STARTPTS,${AUDIO_CONFORM}[a${i}_${k}]`,
      );
      streams.push(`[v${i}_${k}][a${i}_${k}]`);
    });
  });
  const filterGraph = [
    ...pieces,
    `${streams.join('')}concat=n=${streams.length}:v=1:a=1[cv][ca]`,
    `[ca]${LOUDNORM}${gainFilters(audioGain)}[outa]`,
  ].join(';');

  await runFfmpegJob({
    admin,
    apiKey,
    files,
    fullCommand:
      `ffmpeg -y -hide_banner ${inputs} -filter_complex {graph} ` +
      `-map "[cv]" -map "[outa]" ${VIDEO_CODEC} ${AUDIO_CODEC} -shortest {output}`,
    outputPath,
    label: 'stitch-edit',
    filterGraph,
  });
}

// Fallback for clips with no audio track (fully muted in the editor): each
// clip is conformed on its own with silence injected, then one concat job
// joins the conformed copies. Costs N+1 jobs, so it only runs when the
// single graph job rejects a missing audio stream.
async function stitchNormalizedPass(params: {
  admin: AdminClient;
  apiKey: string;
  segmentPaths: string[];
  ranges: SpeechRanges[];
  audioGain: number;
  outputPath: string;
  scratchPrefix: string;
}): Promise<void> {
  const { admin, apiKey, segmentPaths, ranges, audioGain, outputPath, scratchPrefix } = params;
  const n = segmentPaths.length;

  if (n === 1) {
    await normalizeClipPass({
      admin,
      apiKey,
      clipPath: segmentPaths[0],
      outputPath,
      range: ranges[0],
      loudnorm: true,
      audioGain,
    });
    return;
  }

  const normalizedPaths = segmentPaths.map((_p, i) => `${scratchPrefix}-norm-${i}.mp4`);
  await Promise.all(
    segmentPaths.map((clipPath, i) =>
      normalizeClipPass({
        admin,
        apiKey,
        clipPath,
        outputPath: normalizedPaths[i],
        range: ranges[i],
        loudnorm: false,
        audioGain,
      }),
    ),
  );

  const files = await signVideoUrls(admin, normalizedPaths);
  const inputs = normalizedPaths.map((_p, i) => `-i ${inputPlaceholder(i, n)}`).join(' ');
  const videoStreams = normalizedPaths.map((_p, i) => `[${i}:v]`).join('');
  const audioStreams = normalizedPaths.map((_p, i) => `[${i}:a]`).join('');
  const fullCommand =
    `ffmpeg -y -hide_banner ${inputs} ` +
    `-filter_complex "${videoStreams}concat=n=${n}:v=1:a=0[cv]" ` +
    `-filter_complex "${audioStreams}concat=n=${n}:v=0:a=1,${LOUDNORM}${gainFilters(audioGain)}[outa]" ` +
    `-map "[cv]" -map "[outa]" ${VIDEO_CODEC} ${AUDIO_CODEC} -shortest {output}`;

  await runFfmpegJob({
    admin,
    apiKey,
    files,
    fullCommand,
    outputPath,
    label: 'stitch-edit',
  });

  await admin.storage.from('videos').remove(normalizedPaths);
}

async function stitchAndEditPass(params: {
  admin: AdminClient;
  apiKey: string;
  segmentPaths: string[];
  ranges: SpeechRanges[];
  audioGain: number;
  outputPath: string;
  scratchPrefix: string;
}): Promise<void> {
  try {
    await stitchGraphPass(params);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/matches no streams/i.test(message)) throw err;
    await stitchNormalizedPass(params);
  }
}

// Chroma key the cutout (creator on solid green) over the screenshot or
// screen recording, full frame. A still loops as an image; a recording loops
// as a stream so a short capture covers the whole clip. Audio maps from the
// raw clip: the matting output is video only.
async function greenScreenComposite(params: {
  admin: AdminClient;
  apiKey: string;
  backgroundUrl: string;
  backgroundIsVideo: boolean;
  greenUrl: string;
  clipUrl: string;
  outputPath: string;
}): Promise<void> {
  const { admin, apiKey, backgroundUrl, backgroundIsVideo, greenUrl, clipUrl, outputPath } =
    params;
  const backgroundInput = backgroundIsVideo
    ? '-stream_loop -1 -i {input0}'
    : '-loop 1 -i {input0}';
  const filterGraph = [
    `[0:v]fps=30,${CONFORM_1080x1920}[bg]`,
    `[1:v]${CONFORM_1080x1920},chromakey=0x00FF00:0.28:0.06[fg]`,
    `[bg][fg]overlay=shortest=1[outv]`,
  ].join(';');

  await runFfmpegJob({
    admin,
    apiKey,
    files: [backgroundUrl, greenUrl, clipUrl],
    fullCommand:
      `ffmpeg -y -hide_banner ${backgroundInput} -i {input1} -i {input2} ` +
      `-filter_complex {graph} ` +
      `-map "[outv]" -map 2:a? ${VIDEO_CODEC} ${AUDIO_CODEC} -shortest {output}`,
    outputPath,
    label: 'green-screen',
    filterGraph,
  });
}

type SegmentClips = { paths: string[]; durationsMs: number[] | null };

// Clips for a submission in slot order, latest attempt per slot, from
// submission_segments. Falls back to null so callers can use the legacy
// submissions.segment_paths array. Durations are null unless every clip has
// one (legacy backfilled rows have none) — overlay timing needs all of them.
async function resolveSegmentClips(
  admin: AdminClient,
  submissionId: string,
): Promise<SegmentClips | null> {
  const { data } = await admin
    .from('submission_segments')
    .select('slot_index, attempt, storage_path, duration_ms')
    .eq('submission_id', submissionId)
    .order('slot_index', { ascending: true })
    .order('attempt', { ascending: false });
  if (!data || data.length === 0) return null;

  const bySlot = new Map<
    number,
    { storage_path: string; duration_ms: number | null }
  >();
  for (const row of data) {
    const slot = row.slot_index as number;
    if (!bySlot.has(slot)) {
      bySlot.set(slot, {
        storage_path: row.storage_path as string,
        duration_ms: (row.duration_ms ?? null) as number | null,
      });
    }
  }
  const slots = [...bySlot.keys()].sort((a, b) => a - b);
  const paths = slots.map((s) => bySlot.get(s)!.storage_path);
  const durations = slots.map((s) => bySlot.get(s)!.duration_ms);
  const durationsMs = durations.every((d): d is number => d !== null)
    ? durations
    : null;
  return { paths, durationsMs };
}

export type AssembleResult = {
  videoPath: string;
  overlayWarning: string | null;
  /** Final slide image paths, photo submissions only. */
  slidePaths?: string[];
  /** True when the overlay pass was handed to a fresh invocation. */
  deferred?: boolean;
};

/**
 * Kicks a fresh invocation to carry on the overlay pass: once after the cut
 * is stored, and again whenever the Creatomate render is still in progress
 * at the wait deadline. Keeps a long edit off a single edge function wall
 * clock. Resolves true when the hand-off was made.
 */
export type OverlayHandoff = () => Promise<boolean>;

// How long one invocation waits on the overlay render before handing the
// wait to the next one. Well inside the 400s edge function wall clock.
export const OVERLAY_WAIT_MS = 240_000;

function isVideoFile(path: string): boolean {
  return /\.(mp4|mov|m4v|webm)$/i.test(path);
}

/**
 * Full edit pass for one submission. Videos: stitch clips, then burn overlays
 * when the brief has them. Photo carousels: bake the admin's text boxes and
 * inset picture onto each slide. Updates submissions as it goes and flips
 * render_status to ready (or failed + render_error on throw).
 */
/**
 * Managers hear about a post once the edit is watchable, not at submit: the
 * push deep links into review, and review shows the finished cut.
 */
export async function notifyReadyForReview(admin: AdminClient, submissionId: string): Promise<void> {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret) return;
  // Once for each take: a manager's own edit renders the post again, and that is nobody's new post.
  const { data } = await admin
    .from('submissions')
    .update({ review_notified_at: new Date().toISOString() })
    .eq('id', submissionId)
    .is('review_notified_at', null)
    .select('assignment_id, task_id')
    .maybeSingle();
  if (data?.assignment_id) {
    // Approved or sent back before the render landed: there is nothing left to review.
    const { data: post } = await admin
      .from('assignments')
      .select('status')
      .eq('id', data.assignment_id as string)
      .maybeSingle();
    if (post && post.status !== 'submitted') return;
  }
  const body = data?.assignment_id
    ? { assignment_id: data.assignment_id as string, event: 'submitted' }
    : data?.task_id
      ? { task_id: data.task_id as string, event: 'submitted' }
      : null;
  if (!body) return;
  await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/notify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
    body: JSON.stringify(body),
  }).catch((e) => console.warn(`notify submitted failed: ${e}`));
}

type SegmentEditRow = {
  segment_id: string;
  overlay_style: unknown;
  overlay_text: string | null;
  text_y: number | null;
  show_on_screen: boolean | null;
  screenshot_x: number | null;
  screenshot_y: number | null;
  screenshot_width: number | null;
};

/**
 * The brief's segments as this assignment sees them: the template with the
 * creator's or manager's own placement laid over it (assignment_segment_edits,
 * same rule as segment_for_assignment in the database).
 */
async function segmentsForAssignment(
  admin: AdminClient,
  rows: (BriefSegmentRow & { id: string })[],
  assignmentId: string,
): Promise<BriefSegmentRow[]> {
  if (rows.length === 0) return rows;
  const { data } = await admin
    .from('assignment_segment_edits')
    .select(
      'segment_id, overlay_style, overlay_text, text_y, show_on_screen, screenshot_x, screenshot_y, screenshot_width',
    )
    .eq('assignment_id', assignmentId);
  const edits = new Map(((data ?? []) as SegmentEditRow[]).map((e) => [e.segment_id, e]));
  return rows.map((row) => {
    const edit = edits.get(row.id);
    if (!edit) return row;
    const next: BriefSegmentRow = { ...row };
    if (edit.overlay_style !== null) {
      next.overlay_style = edit.overlay_style;
      next.overlay_text = edit.overlay_text;
      next.text_y = edit.text_y;
      next.show_on_screen = edit.show_on_screen ?? row.show_on_screen;
    }
    next.screenshot_x = edit.screenshot_x ?? row.screenshot_x;
    next.screenshot_y = edit.screenshot_y ?? row.screenshot_y;
    next.screenshot_width = edit.screenshot_width ?? row.screenshot_width;
    return next;
  });
}

export async function assembleSubmission(params: {
  admin: AdminClient;
  submission: SubmissionRow;
  /** assignment id or task id; keys the storage folder like every upload. */
  targetId: string;
  companyId: string;
  briefId: string | null;
  handoff?: OverlayHandoff;
}): Promise<AssembleResult> {
  const { admin, submission } = params;
  try {
    const isPhoto =
      submission.video_path !== null && !isVideoFile(submission.video_path);
    const result = isPhoto
      ? await runSlideshowAssembly(params)
      : await runAssembly(params);
    if (result.deferred) return result;
    await admin
      .from('submissions')
      .update({ render_status: 'ready', render_error: null })
      .eq('id', submission.id);
    await notifyReadyForReview(admin, submission.id);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`assemble ${submission.id} failed: ${message}`);
    await admin
      .from('submissions')
      .update({ render_status: 'failed', render_error: message })
      .eq('id', submission.id);
    throw error;
  }
}

/** `{v}-slide-{n}-final.{png,jpg}` back to the uploaded `{v}-slide-{n}.{ext}`. */
async function originalSlidePath(admin: AdminClient, path: string): Promise<string> {
  const match = /^(.*\/)(\d+-slide-\d+)-final\.(?:png|jpg)$/.exec(path);
  if (!match) return path;
  const [, folder, stem] = match;
  const { data } = await admin.storage
    .from('videos')
    .list(folder.replace(/\/$/, ''), { search: `${stem}.` });
  const original = data?.find((o: { name: string }) => o.name.startsWith(`${stem}.`));
  return original ? `${folder}${original.name}` : path;
}

/**
 * Photo carousel edit pass: for each submitted photo, bake the matching
 * slide's text boxes and inset picture into a final JPEG at the exact frame
 * size, slides with no overlay included. segment_paths ends up holding
 * the exact files post-approved sends to Upload-Post.
 */
async function runSlideshowAssembly(params: {
  admin: AdminClient;
  submission: SubmissionRow;
  targetId: string;
  companyId: string;
  briefId: string | null;
}): Promise<AssembleResult> {
  const { admin, submission, targetId, companyId, briefId } = params;
  const storedPaths =
    submission.segment_paths && submission.segment_paths.length > 0
      ? submission.segment_paths
      : submission.video_path
        ? [submission.video_path]
        : [];
  if (storedPaths.length === 0) throw new Error('submission has no slides');
  const version = submission.version ?? 1;
  // A re-run after a finished bake sees the -final files; go back to the
  // creator's originals so text is never baked twice.
  const rawPaths = await Promise.all(
    storedPaths.map((p) => originalSlidePath(admin, p)),
  );

  let slideSegments: BriefSegmentRow[] = [];
  if (briefId) {
    const { data: segmentRows } = await admin
      .from('brief_segments')
      .select(
        'id, slot_index, kind, layout, overlay_text, show_on_screen, text_y, overlay_style, screenshot_url, screenshot_x, screenshot_y, screenshot_width',
      )
      .eq('brief_id', briefId)
      .eq('company_id', companyId)
      .eq('kind', 'slide')
      .order('slot_index', { ascending: true });
    // briefId is only set for assignments, whose id keys the storage folder.
    slideSegments = await segmentsForAssignment(
      admin,
      (segmentRows ?? []) as (BriefSegmentRow & { id: string })[],
      targetId,
    );
  }

  let overlayWarning: string | null = null;
  const frame = slideFrame(submission.slide_aspect);
  const letterboxForInstagram = frame.height === 1920;
  const instagramRaw = submission.instagram_segment_paths ?? [];
  // Slides bake two at a time: each is up to two Upload-Post jobs and the
  // API rate limits job creation, polling and downloads alike.
  const finalPaths = await mapWithConcurrency(rawPaths, 2, async (rawPath, i) => {
      const segment = slideSegments[i];
      const igRaw = instagramRaw[i] ?? null;
      const label = `slide ${i + 1} instagram`;
      // Every 9:16 slide gets its 4:5 Instagram copy. The creator's own 4:5
      // cut bakes with the same text when there is one; otherwise the finished
      // 9:16 is letterboxed so it never lands pillarboxed on Instagram.
      const renderInstagram = async (
        finalPath: string,
        boxes: SegmentBox[],
        inset?: { path: string; x: number; y: number; width: number },
      ): Promise<void> => {
        if (!letterboxForInstagram) return;
        if (igRaw) {
          await renderSlideWithFfmpeg({
            admin,
            photoPath: igRaw,
            boxes,
            inset,
            outputPath: instagramSlidePath(finalPath),
            label,
            frame: slideFrame('4:5'),
          });
          return;
        }
        await renderInstagramSlide(admin, finalPath, label);
      };
      // Every slide bakes, text or not: the creator's own cut can be twice
      // the frame, a pixel off 9:16 or a WebP, and one odd file in a set is
      // what makes a carousel crop or letterbox on the platform.
      const boxes = segment?.show_on_screen ? segmentBoxes(segment) : [];
      const insetPath =
        segment?.screenshot_url && !isVideoFile(segment.screenshot_url)
          ? segment.screenshot_url
          : null;

      let inset: { path: string; x: number; y: number; width: number } | undefined;
      if (insetPath) {
        // A saved placement is what the creator and manager saw on the stage;
        // it bakes exactly there. Only an unplaced inset gets moved clear of
        // the text, from the same defaults the app draws (SLIDE_INSET_DEFAULTS).
        const placedByHuman =
          segment != null &&
          segment.screenshot_x !== null &&
          segment.screenshot_y !== null &&
          segment.screenshot_width !== null;
        const stored = {
          x: segment?.screenshot_x ?? 0.5,
          y: segment?.screenshot_y ?? 0.62,
          width: segment?.screenshot_width ?? 0.85,
        };
        if (placedByHuman) {
          inset = { path: insetPath, ...stored };
        } else {
          const aspects = await insetAspects(admin, [insetPath]);
          const placed = fitInsetClearOfText(
            stored,
            aspects[insetPath] ?? DEFAULT_MEDIA_ASPECT,
            boxes.map(textBand),
          );
          inset = { path: insetPath, ...placed };
        }
      }
      const outPath = `${companyId}/${targetId}/${version}-slide-${i + 1}-final.jpg`;
      await renderSlideWithFfmpeg({
        admin,
        photoPath: rawPath,
        boxes,
        inset,
        outputPath: outPath,
        label: `slide ${i + 1}`,
        frame,
      });
      await renderInstagram(outPath, boxes, inset);
      return outPath;
  });

  if (slideSegments.length === 0 && briefId) {
    overlayWarning = 'slides posted without text: this brief has no slide segments';
  }

  await admin
    .from('submissions')
    .update({ segment_paths: finalPaths, video_path: finalPaths[0] })
    .eq('id', submission.id);

  return { videoPath: finalPaths[0], overlayWarning, slidePaths: finalPaths };
}

async function runAssembly(params: {
  admin: AdminClient;
  submission: SubmissionRow;
  targetId: string;
  companyId: string;
  briefId: string | null;
  handoff?: OverlayHandoff;
}): Promise<AssembleResult> {
  const { admin, submission, targetId, companyId, briefId, handoff } = params;
  if (!submission.video_path) {
    throw new Error('submission has no video');
  }
  const apiKey = uploadPostKey();
  const version = submission.version ?? 1;
  const editedPath = `${companyId}/${targetId}/${version}-edited.mp4`;
  // A previous invocation already stitched this version (video_path points
  // at the cut it stored), so resume at the overlay pass.
  const stitched = submission.video_path === editedPath;

  // Clips in slot order: submission_segments when present (new recordings),
  // legacy segment_paths otherwise, the single video_path as last resort.
  const clips = await resolveSegmentClips(admin, submission.id);
  const legacyPaths = submission.segment_paths ?? [];
  const segmentPaths =
    clips?.paths ??
    (legacyPaths.length > 0 ? legacyPaths : [submission.video_path]);
  const durationsMs = clips?.durationsMs ?? null;

  let briefSegments: BriefSegmentRow[] = [];
  let textOverlay: TimelineTextOverlay = DEFAULT_TEXT_OVERLAY;
  let subtitles = false;
  let subtitlesY: number | undefined;
  let talkingPoints: unknown = null;
  if (briefId) {
    const { data: segmentRows } = await admin
      .from('brief_segments')
      .select(
        'id, slot_index, kind, talking_point_index, layout, overlay_text, show_on_screen, text_y, overlay_style, screenshot_url, screenshot_x, screenshot_y, screenshot_width',
      )
      .eq('brief_id', briefId)
      .eq('company_id', companyId)
      .order('slot_index', { ascending: true });
    briefSegments = await segmentsForAssignment(
      admin,
      (segmentRows ?? []) as (BriefSegmentRow & { id: string })[],
      targetId,
    );

    const { data: briefRow } = await admin
      .from('briefs')
      .select('text_overlay, subtitles, subtitles_y, talking_points')
      .eq('id', briefId)
      .maybeSingle();
    talkingPoints = briefRow?.talking_points ?? null;
    subtitles = briefRow?.subtitles === true;
    if (typeof briefRow?.subtitles_y === 'number') {
      subtitlesY = briefRow.subtitles_y;
    }
    const raw = briefRow?.text_overlay as Partial<TimelineTextOverlay> | null;
    if (raw && typeof raw === 'object') {
      textOverlay = {
        enabled: raw.enabled !== false,
        mode: typeof raw.mode === 'string' ? raw.mode : DEFAULT_TEXT_OVERLAY.mode,
        text_color:
          typeof raw.text_color === 'string'
            ? raw.text_color
            : DEFAULT_TEXT_OVERLAY.text_color,
        accent_color:
          typeof raw.accent_color === 'string'
            ? raw.accent_color
            : DEFAULT_TEXT_OVERLAY.accent_color,
      };
    }
  }

  const { data: companyRow } = await admin
    .from('companies')
    .select('name')
    .eq('id', companyId)
    .maybeSingle();
  const productName = typeof companyRow?.name === 'string' ? companyRow.name : null;

  // Word timestamps per clip drive the silence cut, the overlay cues and our
  // own subtitle lines. Measured on the uploaded clips, before any green
  // screen composite replaces them; any retry reuses the stored transcript
  // when it covers every clip (a resubmission is a new row, so it is never
  // stale).
  const storedWords = storedTranscript(submission.transcript, segmentPaths.length);
  const transcripts =
    storedWords ??
    (await transcribeClips({
      admin,
      segmentPaths,
      keyterms: transcriptKeyterms(productName, briefSegments),
    }));
  if (!storedWords) {
    await admin
      .from('submissions')
      .update({ transcript: { clips: transcripts } })
      .eq('id', submission.id);
  }
  const wordsForClip = (i: number): TranscriptWord[] =>
    transcripts.find((t) => t.slot_index === i)?.words ?? [];

  // Green screen pre-pass, TikTok style: the screenshot becomes the full
  // frame background and the creator is cut out over it (Robust Video
  // Matting, then chroma key). Composited into the clip BEFORE stitching so
  // downstream nothing knows the difference. Without a REPLICATE_API_TOKEN
  // the creator stays uncut in a circle bubble instead.
  let overlayWarning: string | null = null;
  const greenScreenSlots = briefSegments.filter(
    (s) => s.layout === 'green_screen' && s.screenshot_url,
  );
  if (greenScreenSlots.length > 0 && !stitched) {
    if (!durationsMs) {
      overlayWarning =
        'green screen skipped: this submission has no per-clip durations';
    } else {
      const replicateToken = Deno.env.get('REPLICATE_API_TOKEN') ?? null;
      for (const segment of greenScreenSlots) {
        const slot = briefSegments.indexOf(segment);
        if (slot < 0 || slot >= segmentPaths.length) continue;
        const [clipUrl] = await signVideoUrls(admin, [segmentPaths[slot]]);
        const { data: signedImg, error: imgError } = await admin.storage
          .from('brief-assets')
          .createSignedUrl(segment.screenshot_url!, SIGNED_URL_TTL_SECONDS);
        if (imgError || !signedImg?.signedUrl) {
          throw new Error(
            `could not sign screenshot ${segment.screenshot_url}: ${imgError?.message}`,
          );
        }
        const compositePath = `${companyId}/${targetId}/${version}-gs-${slot}.mp4`;

        if (replicateToken) {
          const greenUrl = await removeBackground({
            apiToken: replicateToken,
            videoUrl: clipUrl,
          });
          await greenScreenComposite({
            admin,
            apiKey,
            backgroundUrl: signedImg.signedUrl,
            backgroundIsVideo: isVideoFile(segment.screenshot_url!),
            greenUrl,
            clipUrl,
            outputPath: compositePath,
          });
        } else {
          overlayWarning =
            'green screen cutout skipped: REPLICATE_API_TOKEN is not set, used the bubble layout instead';
          const renderKey = Deno.env.get('CREATOMATE_API_KEY');
          if (!renderKey) {
            throw new Error(
              'This brief has green screen segments but neither REPLICATE_API_TOKEN nor CREATOMATE_API_KEY is set in the edge function env.',
            );
          }
          const composite = await renderGreenScreenClip({
            apiKey: renderKey,
            clipUrl,
            imageUrl: signedImg.signedUrl,
            durationMs: durationsMs[slot],
          });
          await streamToVideos({
            path: compositePath,
            contentType: 'video/mp4',
            body: composite,
            label: 'green screen clip',
          });
        }
        segmentPaths[slot] = compositePath;
      }
    }
  }

  // Trim silence, conform every clip, concat, loudnorm, 1080x1920 (see
  // stitchAndEditPass). Detection runs on the paths that get stitched, so a
  // green screen composite is measured rather than its raw clip.
  const audioGain = resolveAudioGain(submission.audio_gain);
  let clipCuts: ClipCut[] | null = stitched
    ? storedClipCuts(submission.render_timeline, segmentPaths.length)
    : null;
  let videoPath = editedPath;
  if (!stitched) {
    // Word timestamps place the cut; silencedetect covers clips without
    // them, one detection job at a time since Upload-Post throttles bursts.
    const ranges: SpeechRanges[] = [];
    for (let i = 0; i < segmentPaths.length; i++) {
      const durationMs = durationsMs?.[i] ?? null;
      const words = wordsForClip(i);
      const fromWords =
        words.length > 0 && durationMs !== null
          ? speechRangesFromWords(words, durationMs)
          : null;
      ranges.push(
        fromWords ??
          (await detectSpeechRanges({
            admin,
            apiKey,
            clipPath: segmentPaths[i],
            durationMs,
            clipIndex: i,
          })),
      );
    }
    clipCuts = durationsMs ? cutsFromRanges(ranges, durationsMs) : null;
    await stitchAndEditPass({
      admin,
      apiKey,
      segmentPaths,
      ranges,
      audioGain,
      outputPath: videoPath,
      scratchPrefix: `${companyId}/${targetId}/${version}`,
    });
    await admin
      .from('submissions')
      .update({ video_path: videoPath })
      .eq('id', submission.id);
  }

  // On-screen text and screenshots from brief_segments, plus subtitles when
  // the campaign manager turned them on, rendered through the adapter.
  // Overlay timing needs every clip's duration; legacy submissions without
  // them go through un-overlaid with a warning instead of guessing.
  // Subtitles are transcribed from the stitched audio so they never need
  // per-clip durations.
  if (briefSegments.length > 0 || subtitles) {
    if (!durationsMs && !subtitles) {
      overlayWarning =
        'overlays skipped: this submission has no per-clip durations';
    } else {
      if (!durationsMs && briefSegments.length > 0) {
        overlayWarning =
          'overlays skipped: this submission has no per-clip durations, subtitles still applied';
      }
      const storedCues = parseSubmissionCues(submission.cues);
      const cues =
        durationsMs && briefSegments.length > 0
          ? await resolveCues({
              admin,
              companyId,
              submissionCues: storedCues,
              briefSegments,
              transcripts,
              durationsMs,
              talkingPoints,
              productName,
            })
          : [];
      // Newly placed cues are stored so a re-render (manager nudging text or
      // subtitles) never asks Claude again.
      if (cues.some((c) => !storedCues.some((s) => s.slot_index === c.slot_index))) {
        await admin.from('submissions').update({ cues }).eq('id', submission.id);
      }
      const mediaAspects = durationsMs
        ? await insetAspects(
            admin,
            briefSegments.flatMap((s) =>
              s.screenshot_url && s.layout !== 'green_screen' ? [s.screenshot_url] : [],
            ),
          )
        : {};
      const timeline = buildRenderTimeline({
        briefSegments: durationsMs ? briefSegments : [],
        durationsMs: durationsMs ?? [],
        clipCuts: durationsMs && clipCuts ? clipCuts : undefined,
        textOverlay,
        subtitles,
        subtitlesY,
        cues,
        words: transcripts,
        mediaAspects,
      });
      await admin
        .from('submissions')
        .update({ render_timeline: timeline })
        .eq('id', submission.id);

      if (timelineHasOverlays(timeline)) {
        if (!stitched && handoff && (await handoff())) {
          console.log(`overlays for ${submission.id} handed to a new invocation`);
          return { videoPath, overlayWarning, deferred: true };
        }
        console.log(`rendering overlays for ${submission.id}`);
        // ffmpeg is the renderer; OVERLAY_RENDERER=creatomate keeps the old path for a comparison run.
        if (Deno.env.get('OVERLAY_RENDERER') !== 'creatomate') {
          const resume = parseStageJobId(submission.overlay_render_id ?? null);
          const clearJobId = () =>
            admin.from('submissions').update({ overlay_render_id: null }).eq('id', submission.id);
          let result: Awaited<ReturnType<typeof renderOverlaysWithFfmpeg>>;
          try {
            result = await renderOverlaysWithFfmpeg({
              admin,
              timeline,
              videoPath,
              outputPath: `${companyId}/${targetId}/${version}-rendered.mp4`,
              resume,
              deadline: Date.now() + OVERLAY_WAIT_MS,
              previousTimeline: parseStoredTimeline(submission.render_timeline),
              onJobCreated: async (stage, jobId) => {
                await admin
                  .from('submissions')
                  .update({ overlay_render_id: stageJobId(stage, jobId) })
                  .eq('id', submission.id);
              },
            });
          } catch (error) {
            await clearJobId();
            throw error;
          }
          if (!result) {
            if (handoff && (await handoff())) {
              console.log(`overlay ffmpeg job still running for ${submission.id}, handed off`);
              return { videoPath, overlayWarning, deferred: true };
            }
            await clearJobId();
            throw new Error('overlay ffmpeg job timed out');
          }
          videoPath = result.path;
          overlayWarning = result.warning ?? overlayWarning;
          await admin
            .from('submissions')
            .update({ video_path: videoPath, overlay_render_id: null })
            .eq('id', submission.id);
          return { videoPath, overlayWarning };
        }
        const renderKey = Deno.env.get('CREATOMATE_API_KEY');
        if (!renderKey) {
          throw new Error(
            'This post has on-screen text, screenshots or subtitles but CREATOMATE_API_KEY is not set in the edge function env.',
          );
        }
        const [videoUrl] = await signVideoUrls(admin, [videoPath]);
        const imageUrls: Record<string, string> = {};
        for (const img of timeline.images) {
          const { data: signedImg, error: imgError } = await admin.storage
            .from('brief-assets')
            .createSignedUrl(img.screenshot_path, SIGNED_URL_TTL_SECONDS);
          if (imgError || !signedImg?.signedUrl) {
            throw new Error(
              `could not sign screenshot ${img.screenshot_path}: ${imgError?.message}`,
            );
          }
          imageUrls[img.screenshot_path] = signedImg.signedUrl;
        }
        // An overlay render that fails fails the edit: a post must never go
        // to review as the plain cut with its text, subtitles and screenshots
        // silently missing. A render still running at the deadline is handed
        // to the next invocation, which resumes on the stored id.
        let rendered: ReadableStream<Uint8Array> | null = null;
        let renderId = submission.overlay_render_id ?? null;
        try {
          if (!renderId) {
            renderId = await startOverlayRender({
              apiKey: renderKey,
              videoUrl,
              timeline,
              imageUrls,
            });
            await admin
              .from('submissions')
              .update({ overlay_render_id: renderId })
              .eq('id', submission.id);
            console.log(`overlay render ${renderId} started for ${submission.id}`);
          }
          rendered = await awaitRender(
            renderKey,
            renderId,
            { width: timeline.width, height: timeline.height },
            Date.now() + OVERLAY_WAIT_MS,
          );
          if (!rendered) {
            if (handoff && (await handoff())) {
              console.log(`overlay render ${renderId} still running, handed to a new invocation`);
              return { videoPath, overlayWarning, deferred: true };
            }
            throw new Error('render timed out');
          }
        } catch (error) {
          await admin
            .from('submissions')
            .update({ overlay_render_id: null })
            .eq('id', submission.id);
          throw error;
        }
        if (rendered) {
          const renderedPath = `${companyId}/${targetId}/${version}-rendered.mp4`;
          await streamToVideos({
            path: renderedPath,
            contentType: 'video/mp4',
            body: rendered,
            label: 'rendered video',
          });
          videoPath = renderedPath;
        }
        await admin
          .from('submissions')
          .update({ video_path: videoPath, overlay_render_id: null })
          .eq('id', submission.id);
      }
    }
  }

  return { videoPath, overlayWarning };
}
