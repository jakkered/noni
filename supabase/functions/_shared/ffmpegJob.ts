// The hosted ffmpeg job runner (Upload-Post) and the videos-bucket helpers it
// needs. Moved out of assemble.ts unchanged so modules that only run a job
// (the reference reader) do not load the whole render stack.

import type { createClient } from 'npm:@supabase/supabase-js@2';

export type AdminClient = ReturnType<typeof createClient>;

export function uploadPostKey(): string {
  const key = Deno.env.get('UPLOAD_POST_API_KEY');
  if (!key) throw new Error('UPLOAD_POST_API_KEY missing');
  return key;
}

export type FfmpegOutputExtension = 'mp4' | 'png' | 'jpg' | 'txt';

export const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
};

export const FFMPEG_JOBS_URL = 'https://api.upload-post.com/api/uploadposts/ffmpeg/jobs';
// Upload-Post workers may pick a job up hours after creation when their queue
// backs up; a 1h signed URL expired mid-queue and failed downloads with a 400.
export const SIGNED_URL_TTL_SECONDS = 6 * 60 * 60;

// Create an FFmpeg job on Upload-Post (docs.upload-post.com/api/ffmpeg-editor),
// poll it to completion and return the result as a byte stream.
// Upload-Post rejects `|` `&` `$` and backticks anywhere in the command. A graph
// of several chains goes inline in a quoted -filter_complex (withGraph): since
// December 2026 it refuses -filter_complex_script, which read the graph from a file.
export const FFMPEG_POLL_MS = 270_000;

/** Where a command carries its graph, and where a graph names its uploaded subtitle script. */
export const GRAPH_SLOT = '{graph}';
export const ASS_SLOT = '{ass}';

/**
 * The command with its graph written inline. `assPlaceholder` is the job input
 * holding the ASS script, for a graph that burns one.
 */
export function withGraph(fullCommand: string, filterGraph: string, assPlaceholder?: string): string {
  const graph = filterGraph
    .replace(/\s*\n\s*/g, '')
    .replaceAll(ASS_SLOT, () => {
      if (!assPlaceholder) throw new Error('the graph burns subtitles but no script was given');
      return assPlaceholder;
    });
  if (graph.includes('"')) throw new Error('a filter graph cannot contain a double quote');
  return fullCommand.replace(GRAPH_SLOT, () => `"${graph}"`);
}

export async function createFfmpegJob(params: {
  apiKey: string;
  files: string[];
  fullCommand: string;
  outputExtension: FfmpegOutputExtension;
  label: string;
}): Promise<string> {
  const { apiKey, files, fullCommand, outputExtension, label } = params;
  if (/[|&$`]/.test(fullCommand)) {
    throw new Error(`ffmpeg ${label} command contains a forbidden character`);
  }

  // Upload-Post rate limits job creation; back off and retry on 429.
  let jobJson: { success?: boolean; job_id?: string; message?: string; error?: string } = {};
  let jobStatus = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const jobRes = await fetch(`${FFMPEG_JOBS_URL}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Apikey ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        files,
        full_command: fullCommand,
        output_extension: outputExtension,
      }),
    });
    jobStatus = jobRes.status;
    jobJson = (await jobRes.json().catch(() => ({}))) as typeof jobJson;
    if (jobRes.ok && jobJson.job_id) break;
    const throttled = jobRes.status === 429 || /too many requests/i.test(jobJson.message ?? '');
    if (!throttled || attempt === 5) break;
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
  if (!jobJson.job_id) {
    throw new Error(
      `ffmpeg ${label} create failed: ${jobJson.message ?? jobJson.error ?? jobStatus}`,
    );
  }
  console.log(`ffmpeg ${label} job created`);
  return jobJson.job_id;
}

/** Polls until finished (true), failed (throws) or the deadline passes (false). */
export async function awaitFfmpegJob(params: {
  apiKey: string;
  jobId: string;
  label: string;
  deadline: number;
}): Promise<boolean> {
  const { apiKey, jobId, label } = params;
  while (Date.now() < params.deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const statusRes = await fetch(`${FFMPEG_JOBS_URL}/${jobId}`, {
      headers: { Authorization: `Apikey ${apiKey}` },
    });
    if (statusRes.status === 429) continue;
    const statusJson = (await statusRes.json().catch(() => ({}))) as {
      status?: string;
      exc_info?: string | null;
      result?: { stderr_tail?: string | null } | null;
    };
    const status = (statusJson.status ?? '').toLowerCase();
    if (status === 'finished' || status === 'done') return true;
    if (status === 'failed' || status === 'error') {
      const detail =
        statusJson.result?.stderr_tail?.trim().split('\n').slice(-3).join(' ') ??
        statusJson.exc_info?.trim().split('\n').pop() ??
        '';
      throw new Error(`ffmpeg ${label} job errored${detail ? `: ${detail}` : ''}`);
    }
  }
  return false;
}

export async function downloadFfmpegJob(params: {
  apiKey: string;
  jobId: string;
  label: string;
}): Promise<ReadableStream<Uint8Array>> {
  const { apiKey, jobId, label } = params;
  // Upload-Post rate limits every endpoint; a slideshow downloads several
  // slides close together, so back off on 429 instead of failing the post.
  for (let attempt = 0; ; attempt++) {
    const download = await fetch(`${FFMPEG_JOBS_URL}/${jobId}/download`, {
      headers: { Authorization: `Apikey ${apiKey}` },
    });
    if (download.ok && download.body) return download.body;
    if (download.status === 429 && attempt < 6) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    throw new Error(`ffmpeg ${label} download failed: ${download.status}`);
  }
}

export async function executeFfmpegJob(params: {
  apiKey: string;
  files: string[];
  fullCommand: string;
  outputExtension: FfmpegOutputExtension;
  label: string;
}): Promise<ReadableStream<Uint8Array>> {
  const { apiKey, label } = params;
  const jobId = await createFfmpegJob(params);
  const done = await awaitFfmpegJob({ apiKey, jobId, label, deadline: Date.now() + FFMPEG_POLL_MS });
  if (!done) throw new Error(`ffmpeg ${label} timed out`);
  return downloadFfmpegJob({ apiKey, jobId, label });
}

// Run an FFmpeg job and store the media result in the videos bucket.
export async function runFfmpegJob(params: {
  admin: AdminClient;
  apiKey: string;
  files: string[];
  fullCommand: string;
  outputPath: string;
  label: string;
  outputExtension?: 'mp4' | 'png' | 'jpg';
  /** Written into the command's {graph}. */
  filterGraph?: string;
  /** The ASS script the graph burns; uploaded for the job as its last input. */
  ass?: string;
  /** Asked once the file is made and before it is stored; throwing leaves what is stored alone. */
  guard?: () => Promise<void>;
}): Promise<void> {
  const { admin, apiKey, outputPath, label } = params;
  const outputExtension = params.outputExtension ?? 'mp4';
  let files = params.files;
  let fullCommand = params.fullCommand;
  let scriptPath: string | null = null;
  if (params.filterGraph) {
    if (params.ass) {
      scriptPath = `${outputPath}.ass`;
      const { error } = await admin.storage
        .from('videos')
        .upload(scriptPath, new TextEncoder().encode(params.ass), {
          contentType: 'video/mp4',
          upsert: true,
        });
      if (error) throw new Error(`could not store ${label} subtitles: ${error.message}`);
      const [scriptUrl] = await signVideoUrls(admin, [scriptPath]);
      files = [...files, scriptUrl];
    }
    fullCommand = withGraph(
      fullCommand,
      params.filterGraph,
      params.ass ? `{input${files.length - 1}}` : undefined,
    );
  }

  try {
    const body = await executeFfmpegJob({ apiKey, files, fullCommand, outputExtension, label });
    if (params.guard) {
      try {
        await params.guard();
      } catch (e) {
        await body.cancel().catch(() => undefined);
        throw e;
      }
    }
    console.log(`ffmpeg ${label} finished, storing ${outputPath}`);
    await streamToVideos({
      path: outputPath,
      contentType: IMAGE_CONTENT_TYPES[outputExtension] ?? 'video/mp4',
      body,
      label,
    });
    console.log(`ffmpeg ${label} stored ${outputPath}`);
  } finally {
    if (scriptPath) await admin.storage.from('videos').remove([scriptPath]);
  }
}

// Pipe a byte stream straight into the videos bucket. The body is handed to
// fetch untouched so the bytes never pass through JS; copying a long render
// chunk by chunk in the isolate exhausts the edge function CPU budget.
export async function streamToVideos(params: {
  path: string;
  contentType: string;
  body: ReadableStream<Uint8Array>;
  label: string;
}): Promise<void> {
  const { path, contentType, body, label } = params;
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/storage/v1/object/videos/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      apikey: key,
      'Content-Type': contentType,
      'x-upsert': 'true',
    },
    body,
  });
  if (!res.ok) throw new Error(`could not store ${label}: upload ${res.status}`);
  console.log(`${label}: stored ${path}`);
}

export async function signVideoUrls(
  admin: AdminClient,
  paths: string[],
): Promise<string[]> {
  const urls: string[] = [];
  for (const path of paths) {
    const { data, error } = await admin.storage
      .from('videos')
      .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) {
      throw new Error(`could not sign ${path}: ${error?.message}`);
    }
    urls.push(data.signedUrl);
  }
  return urls;
}

// Upload-Post names a lone input {input}; several are {input0}, {input1}, ...
export function inputPlaceholder(index: number, total: number): string {
  return total === 1 ? '{input}' : `{input${index}}`;
}
