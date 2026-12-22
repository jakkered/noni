// Render path for studio submissions: submissions.edit_document (see
// editDocument.ts) describes the post from source assets to final frame, so
// the stitch is one Upload-Post ffmpeg job built from its blocks instead of
// the brief_segments cut. Overlays, subtitles and slides then go through the
// same overlay stages and slide bake as the legacy path.
//
// The stitched cut is kept as `{company}/{target}/{v}-{cut}-edited.mp4`, where
// {cut} names the clips, trims and levels it was made from. A render of the
// same cut (a resumed job, a word or a picture changed in review) finds that
// file and starts at the overlays; a changed cut never finds an old one.
//
// A manager can save again while a render runs. The newer render takes the
// submission over, and the older one stops at its next step without storing
// or saying anything (`Superseded`).

import {
  AUDIO_CODEC,
  AUDIO_CONFORM,
  compositeSignature,
  CONFORM_1080x1920,
  conformFilter,
  gainFilters,
  inputPlaceholder,
  instagramSlidePath,
  LOUDNORM,
  mapWithConcurrency,
  notifyReadyForReview,
  OVERLAY_WAIT_MS,
  parseStageJobId,
  parseWords,
  renderInstagramSlide,
  renderOverlaysWithFfmpeg,
  renderSlideWithFfmpeg,
  runFfmpegJob,
  signBriefAssets,
  shortKey,
  signVideoUrls,
  slideFrame,
  stillExtension,
  stageJobId,
  storageObjectExists,
  uploadPostKey,
  VIDEO_CODEC,
  VIDEO_QUALITY_INTERMEDIATE,
  type AdminClient,
  type AssembleResult,
  type OverlayHandoff,
  type SlideTextBox,
  type SubmissionRow,
} from './assemble.ts';
import {
  assetById,
  DEFAULT_SUBTITLE_Y,
  blockDurationMs,
  documentDurationMs,
  MAX_CROP_SCALE,
  type BlockLayout,
  type Clip,
  type EditCrop,
  type EditDocument,
  type MediaAsset,
  type OverlayBox,
  type Slide,
  type SlideCrop,
  type SlideImage,
  type SlidePlacement,
  type SlideshowDocument,
  type VideoDocument,
} from './editDocument.ts';
import {
  DEFAULT_TEXT_OVERLAY,
  SUBTITLE_MAX_CHARS,
  timelineHasOverlays,
  type RenderTimeline,
  type SegmentBox,
  type TimelineImage,
  type TimelineText,
} from './renderTimeline.ts';
import { buildOverlayGraph, slideCommand, videoQuality } from './ffmpegOverlay.ts';
import { boxesForFrame, instagramCropFor } from './slideInstagram.ts';
import { fontUrl } from './renderAdapter.ts';
import { subtitleLines, transcribeClip, type SubtitleLine, type TranscriptWord } from './cues.ts';

export type DocumentAssemblyContext = {
  admin: AdminClient;
  /** assignment id or task id; keys the storage folder like every upload. */
  targetId: string;
  companyId: string;
  handoff?: OverlayHandoff;
  /** render_claimed_at as this run stamped it; a different stamp means a newer run owns the submission. */
  claimedAt?: string;
};

/** A newer edit of the same submission is being rendered. Not a failure. */
export class Superseded extends Error {
  constructor() {
    super('a newer edit took this render over');
  }
}

/** Throws Superseded once the submission belongs to another run. */
function claimGuard(ctx: DocumentAssemblyContext, submissionId: string): () => Promise<void> {
  return async () => {
    if (!ctx.claimedAt) return;
    const { data, error } = await ctx.admin
      .from('submissions')
      .select('id')
      .eq('id', submissionId)
      .eq('render_status', 'rendering')
      .eq('render_claimed_at', ctx.claimedAt)
      .maybeSingle();
    // A read that failed says nothing about who owns it: the run goes on.
    if (!error && !data) throw new Superseded();
  };
}

/** Names a cut by everything the stitch is made from: the files, their trims, speeds, crops, sound and the gain. */
export function documentCutKey(doc: VideoDocument): string {
  return shortKey(
    JSON.stringify([
      doc.gain,
      doc.blocks.map((b) => [
        b.layout,
        b.cells.map((c) => [
          assetById(doc, c.assetId)?.storagePath ?? c.assetId,
          c.inMs,
          c.outMs,
          c.speed,
          c.muted,
          c.crop ? [c.crop.scale, c.crop.x, c.crop.y] : null,
        ]),
      ]),
    ]),
  );
}

const FRAME_WIDTH = 1080;
const FRAME_HEIGHT = 1920;
const OUTPUT_FPS = 30;
const TRANSCRIBE_CONCURRENCY = 3;

type Rect = { width: number; height: number };

/** Pixel size of one cell of a block on the 1080x1920 frame. */
export function cellRect(layout: BlockLayout): Rect {
  if (layout === 'split_v') return { width: FRAME_WIDTH, height: FRAME_HEIGHT / 2 };
  if (layout === 'split_h') return { width: FRAME_WIDTH / 2, height: FRAME_HEIGHT };
  return { width: FRAME_WIDTH, height: FRAME_HEIGHT };
}

function sec(ms: number): string {
  return (ms / 1000).toFixed(3);
}

function even(n: number): number {
  const rounded = Math.round(n);
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

/**
 * Aspect-fill a source into the cell, then the creator's crop: zoom about
 * the cell centre by `scale` and pan by (x, y) cell fractions, the same
 * transform CompositionBuilder.swift applies on the phone (content moves by
 * +x, so the visible window moves by -x).
 */
export function cellFitFilters(rect: Rect, crop: EditCrop | null): string {
  const { width, height } = rect;
  const scale = crop ? Math.min(MAX_CROP_SCALE, Math.max(1, crop.scale)) : 1;
  if (!crop || scale === 1) {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`;
  }
  const maxOffset = (scale - 1) / 2;
  const panX = Math.round(Math.min(maxOffset, Math.max(-maxOffset, crop.x)) * width);
  const panY = Math.round(Math.min(maxOffset, Math.max(-maxOffset, crop.y)) * height);
  const sign = (n: number): string => (n < 0 ? `+${-n}` : `-${n}`);
  return (
    `scale=${even(width * scale)}:${even(height * scale)}:force_original_aspect_ratio=increase,` +
    `crop=${width}:${height}:(iw-${width})/2${sign(panX)}:(ih-${height})/2${sign(panY)}`
  );
}

/** atempo only takes 0.5..2 per instance; 3x chains two. */
export function atempoChain(speed: number): string {
  if (speed === 1) return '';
  const steps: number[] = [];
  let remaining = speed;
  while (remaining > 2) {
    steps.push(2);
    remaining /= 2;
  }
  steps.push(remaining);
  return steps.map((s) => `,atempo=${s}`).join('');
}

export type GraphInput = {
  assetId: string;
  kind: MediaAsset['kind'];
  /** Longest a still is shown anywhere in the document, for its `-loop 1 -t`. */
  holdMs: number;
};

export type DocumentGraph = {
  /** One per distinct asset the blocks reference, in first-use order. */
  inputs: GraphInput[];
  /** filter_complex_script contents, chains joined with `;`. */
  filterGraph: string;
  /** `-i` flags for every input, placeholders indexed over inputs + the graph file. */
  inputFlags: string;
};

function cellSourceEndMs(cell: Clip, blockMs: number): number {
  return Math.min(cell.outMs, cell.inMs + Math.round(blockMs * cell.speed));
}

/**
 * The whole stitch as one filtergraph: every block's cells trimmed, sped up,
 * fitted and cropped to their rect, stacked for splits, audio mixed, blocks
 * concatenated, then the frame conform, loudnorm, gain and limiter.
 */
export function buildDocumentGraph(doc: VideoDocument): DocumentGraph {
  const inputs: GraphInput[] = [];
  const indexByAsset = new Map<string, number>();
  for (const block of doc.blocks) {
    const blockMs = blockDurationMs(block);
    for (const cell of block.cells) {
      const asset = assetById(doc, cell.assetId);
      if (!asset) throw new Error(`block ${block.id} references missing asset ${cell.assetId}`);
      const existing = indexByAsset.get(asset.id);
      if (existing === undefined) {
        indexByAsset.set(asset.id, inputs.length);
        inputs.push({ assetId: asset.id, kind: asset.kind, holdMs: blockMs });
      } else {
        inputs[existing].holdMs = Math.max(inputs[existing].holdMs, blockMs);
      }
    }
  }

  const chains: string[] = [];
  const pairs: string[] = [];
  doc.blocks.forEach((block, b) => {
    const blockMs = blockDurationMs(block);
    const rect = cellRect(block.layout);
    const videoLabels: string[] = [];
    const audioLabels: string[] = [];
    block.cells.forEach((cell, c) => {
      const asset = assetById(doc, cell.assetId)!;
      const index = indexByAsset.get(asset.id)!;
      const label = `${b}_${c}`;
      const fit = `${cellFitFilters(rect, cell.crop)},setsar=1,format=yuv420p`;
      if (asset.kind === 'image') {
        chains.push(
          `[${index}:v]fps=${OUTPUT_FPS},trim=duration=${sec(blockMs)},setpts=PTS-STARTPTS,${fit}[v${label}]`,
        );
      } else {
        const endMs = cellSourceEndMs(cell, blockMs);
        const setpts = cell.speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${cell.speed}`;
        chains.push(
          `[${index}:v]trim=start=${sec(cell.inMs)}:end=${sec(endMs)},${setpts},fps=${OUTPUT_FPS},${fit}[v${label}]`,
        );
        if (!cell.muted) {
          chains.push(
            `[${index}:a]atrim=start=${sec(cell.inMs)}:end=${sec(endMs)},asetpts=PTS-STARTPTS` +
              `${atempoChain(cell.speed)},${AUDIO_CONFORM}[a${label}]`,
          );
          audioLabels.push(`[a${label}]`);
        }
      }
      videoLabels.push(`[v${label}]`);
    });

    let videoOut = videoLabels[0];
    if (videoLabels.length === 2) {
      const stack = block.layout === 'split_h' ? 'hstack' : 'vstack';
      chains.push(`${videoLabels.join('')}${stack}=inputs=2:shortest=1[v${b}]`);
      videoOut = `[v${b}]`;
    }

    let audioOut: string;
    if (audioLabels.length === 0) {
      chains.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000:duration=${sec(blockMs)},${AUDIO_CONFORM}[a${b}]`,
      );
      audioOut = `[a${b}]`;
    } else if (audioLabels.length === 1) {
      audioOut = audioLabels[0];
    } else {
      chains.push(`${audioLabels.join('')}amix=inputs=2:duration=shortest:normalize=0[a${b}]`);
      audioOut = `[a${b}]`;
    }
    pairs.push(`${videoOut}${audioOut}`);
  });

  chains.push(
    `${pairs.join('')}concat=n=${doc.blocks.length}:v=1:a=1[cv][ca]`,
    `[cv]fps=${OUTPUT_FPS},${CONFORM_1080x1920}[outv]`,
    `[ca]${LOUDNORM}${gainFilters(doc.gain)}[outa]`,
  );

  const total = inputs.length;
  const inputFlags = inputs
    .map((input, i) =>
      input.kind === 'image'
        ? `-loop 1 -t ${sec(input.holdMs)} -i ${inputPlaceholder(i, total)}`
        : `-i ${inputPlaceholder(i, total)}`,
    )
    .join(' ');

  return { inputs, filterGraph: chains.join(';'), inputFlags };
}

/** full_command for the document stitch; {graph} is filled by runFfmpegJob. */
export function documentStitchCommand(inputFlags: string, durationMs?: number | null): string {
  return (
    `ffmpeg -y -hide_banner ${inputFlags} -filter_complex {graph} ` +
    `-map "[outv]" -map "[outa]" ${VIDEO_CODEC.replace(VIDEO_QUALITY_INTERMEDIATE, videoQuality(durationMs, 'intermediate'))} ${AUDIO_CODEC} -shortest {output}`
  );
}

function storagePathOf(doc: EditDocument, assetId: string): string {
  const asset = assetById(doc, assetId);
  if (!asset?.storagePath) throw new Error(`asset ${assetId} has not been uploaded`);
  return asset.storagePath;
}

// ---- Subtitles ----

/**
 * Words of every source clip moved onto the output clock: each unmuted video
 * cell contributes the words inside its trimmed range, shifted to its block
 * start and divided by its speed.
 */
export function outputWords(doc: VideoDocument, wordsByAsset: Map<string, TranscriptWord[]>): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  let cursor = 0;
  for (const block of doc.blocks) {
    const blockMs = blockDurationMs(block);
    for (const cell of block.cells) {
      if (cell.muted) continue;
      const words = wordsByAsset.get(cell.assetId);
      if (!words) continue;
      const sourceEnd = cell.inMs + blockMs * cell.speed;
      for (const word of words) {
        // A word belongs to the side of a cut its middle is on, so a split through a word never shows it twice.
        const mid = (word.s + word.e) / 2;
        if (mid < cell.inMs || mid >= sourceEnd) continue;
        const s = cursor + Math.max(0, (word.s - cell.inMs) / cell.speed);
        const e = cursor + Math.min(blockMs, (word.e - cell.inMs) / cell.speed);
        out.push({ w: word.w, s: Math.round(s), e: Math.round(e) });
      }
    }
    cursor += blockMs;
  }
  return out.sort((a, b) => a.s - b.s);
}

export function documentSubtitleLines(
  doc: VideoDocument,
  wordsByAsset: Map<string, TranscriptWord[]>,
): SubtitleLine[] {
  const words = outputWords(doc, wordsByAsset);
  if (words.length === 0) return [];
  return subtitleLines(words, [[0, documentDurationMs(doc)]], 0, SUBTITLE_MAX_CHARS);
}

/** Video assets that play with sound somewhere in the document, in first-use order. */
function audibleAssetIds(doc: VideoDocument): string[] {
  const ids: string[] = [];
  for (const block of doc.blocks) {
    for (const cell of block.cells) {
      if (cell.muted || ids.includes(cell.assetId)) continue;
      if (assetById(doc, cell.assetId)?.kind === 'video') ids.push(cell.assetId);
    }
  }
  return ids;
}

/** `{ clips: [{ slot_index, asset_id, words }] }` from an earlier invocation, for the assets it covers. */
function storedAssetWords(raw: unknown, assetIds: string[]): Map<string, TranscriptWord[]> {
  const byAsset = new Map<string, TranscriptWord[]>();
  if (typeof raw !== 'object' || raw === null) return byAsset;
  const clips: unknown = (raw as { clips?: unknown }).clips;
  if (!Array.isArray(clips)) return byAsset;
  for (const clip of clips as unknown[]) {
    if (typeof clip !== 'object' || clip === null) continue;
    const { asset_id, words } = clip as { asset_id?: unknown; words?: unknown };
    const parsed = parseWords(words);
    if (typeof asset_id === 'string' && parsed && assetIds.includes(asset_id)) byAsset.set(asset_id, parsed);
  }
  return byAsset;
}

/**
 * Words the creator's phone already heard and previewed (document.autoEdit.words,
 * `[word, startMs, endMs]` per asset), with any word changed in the editor
 * since. The render burns these first, so the captions in the post are the
 * ones on the editor's screen; only assets missing here are looked up in the
 * stored transcript or transcribed.
 */
function previewedWords(raw: unknown, assetIds: string[]): Map<string, TranscriptWord[]> {
  const out = new Map<string, TranscriptWord[]>();
  const auto: unknown = typeof raw === 'object' && raw !== null ? (raw as { autoEdit?: unknown }).autoEdit : null;
  const words: unknown = typeof auto === 'object' && auto !== null ? (auto as { words?: unknown }).words : null;
  if (typeof words !== 'object' || words === null) return out;
  for (const id of assetIds) {
    const list: unknown = (words as Record<string, unknown>)[id];
    if (!Array.isArray(list)) continue;
    const parsed: TranscriptWord[] = [];
    for (const item of list as unknown[]) {
      if (!Array.isArray(item)) continue;
      const [w, s, e] = item as unknown[];
      if (typeof w === 'string' && typeof s === 'number' && typeof e === 'number' && e >= s) parsed.push({ w, s, e });
    }
    if (parsed.length === list.length) out.set(id, parsed);
  }
  return out;
}

/** The editor's corrections, including a cleared line, take precedence over an earlier render. */
export function captionSources(document: unknown, transcript: unknown, assetIds: string[]) {
  const stored = storedAssetWords(transcript, assetIds);
  const words = previewedWords(document, assetIds);
  let changed = assetIds.some((id) => !stored.has(id));
  for (const id of assetIds) {
    const previous = stored.get(id);
    if (!previous) continue;
    const edited = words.get(id);
    if (!edited) words.set(id, previous);
    else if (JSON.stringify(edited) !== JSON.stringify(previous)) changed = true;
  }
  return { words, changed, missing: assetIds.filter((id) => !words.has(id)) };
}

async function transcribeAssets(params: {
  admin: AdminClient;
  doc: VideoDocument;
  assetIds: string[];
  keyterms: string[];
}): Promise<{ words: Map<string, TranscriptWord[]>; failed: boolean }> {
  const { admin, doc, assetIds, keyterms } = params;
  const byAsset = new Map<string, TranscriptWord[]>();
  let failed = false;
  if (assetIds.length === 0) return { words: byAsset, failed };
  const apiKey = Deno.env.get('DEEPGRAM_API_KEY');
  if (!apiKey) {
    console.warn('transcription skipped: DEEPGRAM_API_KEY is not set');
    for (const id of assetIds) byAsset.set(id, []);
    return { words: byAsset, failed: true };
  }
  const paths = assetIds.map((id) => storagePathOf(doc, id));
  const urls = await signVideoUrls(admin, paths);
  const results = await mapWithConcurrency(urls, TRANSCRIBE_CONCURRENCY, async (url, i) => {
    // One more try before giving up: a timeout on a long take is usually gone the second time.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await transcribeClip({ url, apiKey, keyterms });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`transcription failed for ${paths[i]} (try ${attempt + 1}): ${message}`);
      }
    }
    failed = true;
    return [];
  });
  assetIds.forEach((id, i) => byAsset.set(id, results[i]));
  return { words: byAsset, failed };
}

// ---- Timeline ----

function overlayBoxToSegmentBox(box: OverlayBox): SegmentBox {
  return {
    text: box.text,
    x: box.x,
    y: box.y,
    size: box.size,
    color: box.color,
    bg: box.bg,
    ...(box.width !== undefined ? { width: box.width } : {}),
  };
}

/** A slide's text box for the bake, keeping its per word colors. */
export function slideBoxToBakeBox(box: OverlayBox): SlideTextBox {
  const out: SlideTextBox = overlayBoxToSegmentBox(box);
  if (box.spans?.length) out.spans = box.spans.map((sp) => ({ ...sp }));
  return out;
}

/**
 * RenderTimeline for the overlay stages: one clip per block, every text and
 * picture overlay at the document's own absolute window (the drawtext chain
 * and the composite graph both gate on start_ms/duration_ms), subtitles from
 * the document's setting.
 */
export function buildDocumentTimeline(
  doc: VideoDocument,
  subtitles: SubtitleLine[] | null,
): RenderTimeline {
  const texts: TimelineText[] = [];
  const images: TimelineImage[] = [];
  for (const overlay of doc.overlays) {
    const window = { start_ms: overlay.startMs, duration_ms: Math.max(0, overlay.endMs - overlay.startMs) };
    const enter = overlay.enter ? { enter: overlay.enter } : {};
    if (overlay.kind === 'image') {
      images.push({
        screenshot_path: storagePathOf(doc, overlay.assetId),
        ...window,
        ...enter,
        ...(overlay.sourceOffsetMs ? { source_offset_ms: overlay.sourceOffsetMs } : {}),
        x: overlay.x,
        y: overlay.y,
        width: overlay.width,
        ...(overlay.crop ? { crop: overlay.crop } : {}),
      });
      continue;
    }
    texts.push({
      text: overlay.text,
      ...window,
      ...enter,
      y: overlay.y,
      box: {
        x: overlay.x,
        size: overlay.size,
        color: overlay.color,
        bg: overlay.bg,
        ...(overlay.width !== undefined ? { width: overlay.width } : {}),
      },
    });
  }
  return {
    width: FRAME_WIDTH,
    height: FRAME_HEIGHT,
    text_overlay: DEFAULT_TEXT_OVERLAY,
    subtitles: doc.subtitles.enabled && (subtitles === null || subtitles.length > 0),
    subtitles_y: doc.subtitles.y,
    ...(subtitles ? { subtitle_lines: subtitles } : {}),
    clips: doc.blocks.map((block, i) => ({ slot_index: i, duration_ms: blockDurationMs(block) })),
    texts,
    images,
  };
}

// ---- Video ----

async function companyName(admin: AdminClient, companyId: string): Promise<string | null> {
  const { data } = await admin.from('companies').select('name').eq('id', companyId).maybeSingle();
  const name: unknown = data?.name;
  return typeof name === 'string' ? name : null;
}

export async function assembleDocumentVideo(
  ctx: DocumentAssemblyContext,
  submission: SubmissionRow,
  doc: VideoDocument,
): Promise<AssembleResult> {
  const { admin, targetId, companyId, handoff } = ctx;
  if (doc.blocks.length === 0) throw new Error('edit document has no blocks');
  const apiKey = uploadPostKey();
  const version = submission.version ?? 1;
  const guard = claimGuard(ctx, submission.id);
  const cutKey = documentCutKey(doc);
  const folder = `${companyId}/${targetId}`;
  const editedPath = `${folder}/${version}-${cutKey}-edited.mp4`;
  // This very cut was stitched before (an earlier hop, or an edit that left the clips alone): start at the overlays.
  const stitched = await storageObjectExists(admin, 'videos', editedPath);
  let videoPath = editedPath;
  let overlayWarning: string | null = null;

  if (!stitched) {
    const graph = buildDocumentGraph(doc);
    // A picture in a cell may be a brand library file (an Auto edit split with a product still): it is signed
    // from the bucket it lives in, the way overlay pictures are. Recorded clips always come from videos.
    const files: string[] = [];
    for (const input of graph.inputs) {
      const path = storagePathOf(doc, input.assetId);
      const [url] = input.kind === 'image' ? await signBriefAssets(admin, [path]) : await signVideoUrls(admin, [path]);
      files.push(url);
    }
    await runFfmpegJob({
      admin,
      apiKey,
      files,
      fullCommand: documentStitchCommand(graph.inputFlags, documentDurationMs(doc)),
      outputPath: editedPath,
      label: 'stitch-document',
      filterGraph: graph.filterGraph,
      guard,
    });
  }

  // Subtitles come from the source clips: each audible asset is transcribed
  // once and its words are moved through the block trims and speeds onto the
  // output clock. The transcript is stored so a resumed or re-rendered pass
  // never asks Deepgram again.
  let subtitles: SubtitleLine[] | null = null;
  if (doc.subtitles.enabled) {
    const assetIds = audibleAssetIds(doc);
    const { words: wordsByAsset, missing, changed } = captionSources(submission.edit_document, submission.transcript, assetIds);
    let failed = false;
    if (missing.length) {
      const fresh = await transcribeAssets({
        admin,
        doc,
        assetIds: missing,
        keyterms: [await companyName(admin, companyId)].filter((n): n is string => n !== null),
      });
      for (const [id, words] of fresh.words) wordsByAsset.set(id, words);
      failed = fresh.failed;
    }
    // A transcript with a failed clip in it is not kept: the next render asks again instead of reusing the hole.
    if (changed && !failed) {
      await admin
        .from('submissions')
        .update({
          transcript: {
            clips: assetIds.map((id, i) => ({ slot_index: i, asset_id: id, words: wordsByAsset.get(id) ?? [] })),
          },
        })
        .eq('id', submission.id);
    }
    const lines = documentSubtitleLines(doc, wordsByAsset);
    // Absence means auto transcription can still try. An explicit empty result must stay empty.
    subtitles = failed && !lines.length ? null : lines;
  }

  const timeline = buildDocumentTimeline(doc, subtitles);
  await guard();
  await admin.from('submissions').update({ render_timeline: timeline }).eq('id', submission.id);
  if (!timelineHasOverlays(timeline)) {
    await admin.from('submissions').update({ video_path: videoPath, overlay_render_id: null }).eq('id', submission.id);
    return { videoPath, overlayWarning };
  }

  if (!stitched && handoff && (await handoff())) {
    console.log(`overlays for ${submission.id} handed to a new invocation`);
    return { videoPath, overlayWarning, deferred: true };
  }
  console.log(`rendering overlays for ${submission.id}`);
  const resume = parseStageJobId(submission.overlay_render_id ?? null);
  const clearJobId = () =>
    admin.from('submissions').update({ overlay_render_id: null }).eq('id', submission.id);
  let result: Awaited<ReturnType<typeof renderOverlaysWithFfmpeg>>;
  try {
    result = await renderOverlaysWithFfmpeg({
      admin,
      timeline,
      videoPath,
      outputPath: `${folder}/${version}-rendered.mp4`,
      resume,
      deadline: Date.now() + OVERLAY_WAIT_MS,
      previousTimeline: null,
      cutKey,
      guard,
      onJobCreated: async (stage, jobId) => {
        await guard();
        await admin
          .from('submissions')
          .update({ overlay_render_id: stageJobId(stage, jobId) })
          .eq('id', submission.id);
      },
    });
  } catch (error) {
    if (!(error instanceof Superseded)) await clearJobId();
    throw error;
  }
  if (!result) {
    await guard();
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
  await dropOldCuts(admin, folder, version, [
    `${version}-${cutKey}-edited.mp4`,
    `${version}-${shortKey(cutKey + compositeSignature(timeline))}-composited.mp4`,
  ]);
  return { videoPath, overlayWarning };
}

/** Stitched and composited files of cuts this submission no longer uses. Housekeeping: it never fails a render. */
async function dropOldCuts(admin: AdminClient, folder: string, version: number, keep: string[]): Promise<void> {
  try {
    const { data } = await admin.storage.from('videos').list(folder, { search: `${version}-`, limit: 200 });
    const old = (data ?? [])
      .map((f) => f.name)
      .filter((name) => new RegExp(`^${version}-(.*-)?(edited|composited)\\.mp4$`).test(name) && !keep.includes(name))
      .map((name) => `${folder}/${name}`);
    if (old.length > 0) await admin.storage.from('videos').remove(old);
  } catch (e) {
    console.warn(`old cuts of ${folder} were left: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---- Slideshow ----

/** ffmpeg crop of a source rectangle in source pixels; null when the crop is empty. */
export function slideCropFilter(crop: SlideCrop | null): string | null {
  if (!crop) return null;
  const width = Math.round(crop.width);
  const height = Math.round(crop.height);
  if (width <= 0 || height <= 0) return null;
  return `crop=${width}:${height}:${Math.max(0, Math.round(crop.x))}:${Math.max(0, Math.round(crop.y))}`;
}

/** Same anchor renderSlideWithFfmpeg puts first so a still bills one second. */
const QUOTA_ANCHOR_FILE = 'quota-anchor.mp4';

type PlacedImage = SlidePlacement & { path: string; crop?: SlideImage['crop'] };

/** Clip files the slide bake cannot lay on a still (the legacy path skips them with isVideoFile). */
const VIDEO_PATH = /\.(mp4|mov|m4v|webm|m3u8)(\?|#|$)/i;

/**
 * Storage path the slide bake can sign. A storage path goes as it is (signed
 * from brief-assets, or from videos for an asset path); an https URL (a
 * library screenshot, a sticker) is copied once into the submission folder
 * under an asset path so overlayImageBucket reads it from videos.
 */
async function bakeablePath(
  admin: AdminClient,
  src: string,
  folder: string,
  key: string,
  cache: Map<string, Promise<string>>,
): Promise<string> {
  if (!/^https?:\/\//i.test(src)) return src;
  const hit = cache.get(src);
  if (hit) return hit;
  const job = (async () => {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`could not fetch slide picture ${key}: ${res.status}`);
    const type = res.headers.get('content-type') ?? 'image/png';
    if (!/^image\//i.test(type)) throw new Error(`slide picture ${key} is ${type}, not a still image`);
    const ext = /jpe?g/i.test(type) ? 'jpg' : /webp/i.test(type) ? 'webp' : 'png';
    const path = `${folder}/asset-${key}.${ext}`;
    const { error } = await admin.storage
      .from('videos')
      .upload(path, new Uint8Array(await res.arrayBuffer()), { contentType: type, upsert: true });
    if (error) throw new Error(`could not store slide picture ${key}: ${error.message}`);
    return path;
  })();
  cache.set(src, job);
  return job;
}

/**
 * One composite job laying every picture (stickers first, the inset on top)
 * over the conformed photo, no text. renderSlideWithFfmpeg takes a single
 * inset, so a slide with more pictures, or pictures and no text, goes here.
 */
async function compositeSlideImages(params: {
  admin: AdminClient;
  photoPath: string;
  images: PlacedImage[];
  outputPath: string;
  label: string;
  frame: { width: number; height: number };
  preFilters?: string[];
}): Promise<void> {
  const { admin, photoPath, images, outputPath, label, frame } = params;
  const timeline: RenderTimeline = {
    width: frame.width,
    height: frame.height,
    text_overlay: DEFAULT_TEXT_OVERLAY,
    subtitles: false,
    subtitles_y: DEFAULT_SUBTITLE_Y,
    clips: [],
    texts: [],
    images: images.map((img) => ({
      screenshot_path: img.path,
      start_ms: 0,
      duration_ms: 1000,
      x: img.x,
      y: img.y,
      width: img.width,
      ...(img.crop ? { crop: img.crop } : {}),
    })),
  };
  const conform = [...(params.preFilters ?? []), conformFilter(frame.width, frame.height)].join(',');
  const imageUrls = await signBriefAssets(admin, images.map((img) => img.path));
  const [photoUrl] = await signVideoUrls(admin, [photoPath]);
  await runFfmpegJob({
    admin,
    apiKey: uploadPostKey(),
    files: [fontUrl(QUOTA_ANCHOR_FILE), photoUrl, ...imageUrls],
    filterGraph: buildOverlayGraph({
      timeline,
      images: images.map((_img, i) => ({ index: 2 + i, isVideo: false })),
      ass: '',
      baseFilters: conform,
      baseInput: 1,
    }),
    fullCommand: slideCommand({ inputCount: 2 + imageUrls.length, extension: stillExtension(outputPath) }),
    outputPath,
    outputExtension: stillExtension(outputPath),
    label: `${label} pictures`,
  });
}

/**
 * Bake one document slide: text boxes, the feature inset and the manager's
 * stickers. A lone inset with text goes through renderSlideWithFfmpeg the
 * way the legacy path bakes it; anything else composites the pictures first
 * and then burns the text onto that.
 */
async function bakeDocumentSlide(params: {
  admin: AdminClient;
  photoPath: string;
  boxes: SlideTextBox[];
  images: PlacedImage[];
  outputPath: string;
  label: string;
  frame: { width: number; height: number };
  preFilters?: string[];
}): Promise<void> {
  const { admin, photoPath, boxes, images, outputPath, label, frame } = params;
  const pre = params.preFilters?.length ? { preFilters: params.preFilters } : {};
  if (images.length === 0) {
    await renderSlideWithFfmpeg({ admin, photoPath, boxes, outputPath, label, frame, ...pre });
    return;
  }
  if (images.length === 1 && boxes.length > 0) {
    await renderSlideWithFfmpeg({ admin, photoPath, boxes, inset: images[0], outputPath, label, frame, ...pre });
    return;
  }
  if (boxes.length === 0) {
    await compositeSlideImages({ admin, photoPath, images, outputPath, label, frame, ...pre });
    return;
  }
  const composited = `${outputPath}.pictures.png`;
  try {
    await compositeSlideImages({ admin, photoPath, images, outputPath: composited, label, frame, ...pre });
    await renderSlideWithFfmpeg({ admin, photoPath: composited, boxes, outputPath, label, frame });
  } finally {
    await admin.storage.from('videos').remove([composited]);
  }
}

/** The slide's pictures for one copy, stickers under the inset, with bakeable paths. */
async function slidePictures(
  admin: AdminClient,
  slide: Slide,
  instagram: boolean,
  folder: string,
  cache: Map<string, Promise<string>>,
): Promise<PlacedImage[]> {
  const list: { img: SlideImage; key: string }[] = [
    ...(slide.pics ?? []).map((img, k) => ({ img, key: `${slide.id}-pic${k}` })),
    ...(slide.inset ? [{ img: slide.inset, key: `${slide.id}-inset` }] : []),
  ];
  const out: PlacedImage[] = [];
  for (const { img, key } of list) {
    const place = instagram && img.ig ? img.ig : { x: img.x, y: img.y, width: img.width };
    // One dead screenshot or sticker must not fail the whole post: the slide
    // bakes without that picture and the log says which one.
    try {
      if (VIDEO_PATH.test(img.path)) throw new Error('a video, not a still image');
      const path = await bakeablePath(admin, img.path, folder, key, cache);
      await signBriefAssets(admin, [path]);
      out.push({ path, ...place, ...(img.crop ? { crop: img.crop } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`slide ${slide.id}: skipping picture ${key} (${img.path}): ${message}`);
    }
  }
  return out;
}

export async function assembleDocumentSlideshow(
  ctx: DocumentAssemblyContext,
  submission: SubmissionRow,
  doc: SlideshowDocument,
): Promise<AssembleResult> {
  const { admin, targetId, companyId } = ctx;
  if (doc.slides.length === 0) throw new Error('edit document has no slides');
  const version = submission.version ?? 1;
  const frame = slideFrame(doc.aspect);
  const letterboxForInstagram = frame.height === 1920;
  const folder = `${companyId}/${targetId}`;
  const pictureCache = new Map<string, Promise<string>>();
  const guard = claimGuard(ctx, submission.id);

  // Two at a time: each slide is up to two Upload-Post jobs plus its
  // Instagram copy, and the API rate limits creation, polling and downloads.
  const finalPaths = await mapWithConcurrency(doc.slides, 2, async (slide, i) => {
    await guard();
    const photoPath = storagePathOf(doc, slide.assetId);
    const boxes = slide.boxes.map(slideBoxToBakeBox);
    const outPath = `${folder}/${version}-slide-${i + 1}-final.jpg`;
    const crop = slideCropFilter(slide.crop);
    await bakeDocumentSlide({
      admin,
      photoPath,
      boxes,
      images: await slidePictures(admin, slide, false, folder, pictureCache),
      outputPath: outPath,
      label: `slide ${i + 1}`,
      frame,
      ...(crop ? { preFilters: [crop] } : {}),
    });
    if (letterboxForInstagram) {
      const igFrame = slideFrame('4:5');
      const asset = doc.assets.find((a) => a.id === slide.assetId);
      const igCrop = slideCropFilter(
        instagramCropFor({
          crop: slide.crop,
          instagramCrop: slide.instagramCrop,
          source: asset?.width && asset?.height ? { width: asset.width, height: asset.height } : null,
          aspect: igFrame.width / igFrame.height,
        }),
      );
      if (igCrop) {
        // Text the creator placed for Instagram posts where they put it; the
        // 9:16 boxes are laid out again for the shorter frame.
        const igBoxes = slide.instagramBoxes
          ? slide.instagramBoxes.map(slideBoxToBakeBox)
          : boxesForFrame(boxes, igFrame);
        await bakeDocumentSlide({
          admin,
          photoPath,
          boxes: igBoxes,
          images: await slidePictures(admin, slide, true, folder, pictureCache),
          outputPath: instagramSlidePath(outPath),
          label: `slide ${i + 1} instagram`,
          frame: igFrame,
          preFilters: [igCrop],
        });
      } else {
        await renderInstagramSlide(admin, outPath, `slide ${i + 1} instagram`);
      }
    }
    return outPath;
  });

  await guard();
  await admin
    .from('submissions')
    .update({ segment_paths: finalPaths, video_path: finalPaths[0] })
    .eq('id', submission.id);
  return { videoPath: finalPaths[0], overlayWarning: null, slidePaths: finalPaths };
}

// ---- Entry ----

/**
 * Document counterpart of assembleSubmission: routes on the document format,
 * flips render_status to ready (or failed + render_error) and notifies the
 * managers once the edit is watchable.
 */
export async function assembleDocumentSubmission(
  ctx: DocumentAssemblyContext,
  submission: SubmissionRow,
  doc: EditDocument,
): Promise<AssembleResult> {
  const { admin } = ctx;
  try {
    const result =
      doc.format === 'slideshow'
        ? await assembleDocumentSlideshow(ctx, submission, doc)
        : await assembleDocumentVideo(ctx, submission, doc);
    if (result.deferred) return result;
    // Only the run that still owns the submission says it is ready.
    let finish = admin
      .from('submissions')
      .update({ render_status: 'ready', render_error: null })
      .eq('id', submission.id);
    if (ctx.claimedAt) finish = finish.eq('render_status', 'rendering').eq('render_claimed_at', ctx.claimedAt);
    const { data: done } = await finish.select('id').maybeSingle();
    if (!done) return { ...result, deferred: true };
    await notifyReadyForReview(admin, submission.id);
    return result;
  } catch (error) {
    if (error instanceof Superseded) {
      console.log(`render of ${submission.id} stopped: ${error.message}`);
      return { videoPath: submission.video_path ?? '', overlayWarning: null, deferred: true };
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`assemble document ${submission.id} failed: ${message}`);
    let fail = admin
      .from('submissions')
      .update({ render_status: 'failed', render_error: message })
      .eq('id', submission.id);
    if (ctx.claimedAt) fail = fail.eq('render_status', 'rendering').eq('render_claimed_at', ctx.claimedAt);
    await fail;
    throw error;
  }
}
