// Admin Create data layer: briefs and campaign_briefs CRUD plus publish.
// Everything is company_id scoped by RLS; writes are admin-only by policy.
// Assignment status never changes here; that stays in lib/tasks-api.ts.

import {
  runTier1Checks,
  type PostTypeShape,
  type ReviewCheck,
  type TalkingPoint,
} from '../supabase/functions/_shared/validateBrief';
import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import type { MediaKind } from './media-library-api';
import {
  parseOverlayBoxes,
  serializeOverlayBoxes,
  type OverlayBox,
  type OverlayTextStyle,
} from './overlay-boxes';
import { activeCompanyId } from './active-company';
import { supabase } from './supabase';
import type { Database, Json } from './types';


/** The `{ error }` message an edge function returned with a non-2xx status, else the transport message. */
async function edgeError(error: unknown): Promise<Error> {
  try {
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const j = (await ctx.clone().json()) as { error?: string };
      if (j?.error) return new Error(j.error);
    }
  } catch {
    // fall through to the transport message
  }
  return error instanceof Error ? error : new Error(String(error));
}

export type { PostTypeShape, ReviewCheck, TalkingPoint };

export type Brief = Database['public']['Tables']['briefs']['Row'];
export type Campaign = Database['public']['Tables']['campaigns']['Row'];
export type CampaignBrief = Database['public']['Tables']['campaign_briefs']['Row'];
export type PostType = Database['public']['Tables']['post_types']['Row'];
export type BriefSegment = Database['public']['Tables']['brief_segments']['Row'];

export type BriefFormat = 'video' | 'photo_carousel';

/** How on-screen text is drawn: rounded box, outlined letters, or plain. */
export type TextOverlayMode = 'box' | 'outline' | 'plain';

/**
 * Admin-configured on-screen text for the whole post. Burned in by the
 * render pass and previewed live on the record screen. accent_color is
 * the box fill in box mode and the outline color in outline mode.
 */
export type TextOverlay = {
  enabled: boolean;
  mode: TextOverlayMode;
  text_color: string;
  accent_color: string;
  /** Post-wide box style; null means theme when the company has a color, else classic. */
  text_style: OverlayTextStyle | null;
};

export const DEFAULT_TEXT_OVERLAY: TextOverlay = {
  enabled: true,
  mode: 'box',
  text_color: '#B73B6B',
  accent_color: '#F9C9DC',
  text_style: null,
};

export function resolveTextStyle(
  overlay: TextOverlay,
  themeColor: string | null,
): OverlayTextStyle {
  return overlay.text_style ?? (themeColor ? 'theme' : 'classic');
}

/** Reads the text_overlay jsonb column back into a typed config. */
export function parseTextOverlay(value: Json | null | undefined): TextOverlay {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return DEFAULT_TEXT_OVERLAY;
  }
  const raw = value as Record<string, Json | undefined>;
  const mode = raw.mode;
  return {
    enabled: raw.enabled !== false,
    mode:
      mode === 'box' || mode === 'outline' || mode === 'plain'
        ? mode
        : DEFAULT_TEXT_OVERLAY.mode,
    text_color:
      typeof raw.text_color === 'string'
        ? raw.text_color
        : DEFAULT_TEXT_OVERLAY.text_color,
    accent_color:
      typeof raw.accent_color === 'string'
        ? raw.accent_color
        : DEFAULT_TEXT_OVERLAY.accent_color,
    text_style:
      raw.text_style === 'classic' || raw.text_style === 'theme' ? raw.text_style : null,
  };
}

/** Feature screenshot the AI tied to a talking point, index aligned with talking_points. */
export type PointMedia = {
  feature_id: string | null;
  screenshot_url: string | null;
  shape: 'phone' | 'laptop' | null;
  /** Labeled media library pick; wins over the feature screenshot when set. */
  library_path: string | null;
  library_kind: MediaKind | null;
};

/** Reads point_media off any generator response; older responses omit it. */
export function parsePointMedia(value: unknown): (PointMedia | null)[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry): PointMedia | null => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const raw = entry as Record<string, unknown>;
    const featureId = typeof raw.feature_id === 'string' ? raw.feature_id : null;
    const libraryPath = typeof raw.library_path === 'string' ? raw.library_path : null;
    if (!featureId && !libraryPath) return null;
    return {
      feature_id: featureId,
      screenshot_url: typeof raw.screenshot_url === 'string' ? raw.screenshot_url : null,
      shape: raw.shape === 'phone' || raw.shape === 'laptop' ? raw.shape : null,
      library_path: libraryPath,
      library_kind:
        raw.library_kind === 'screenshot' || raw.library_kind === 'recording'
          ? raw.library_kind
          : null,
    };
  });
}

export type BriefDraft = {
  title: string;
  format: BriefFormat;
  hook_options: string[];
  talking_points: TalkingPoint[];
  point_media: (PointMedia | null)[];
  hashtags: string[];
  search_phrase: string | null;
  point_count: number | null;
  target_words: number;
  script: string | null;
  caption: string;
  why_it_works: string;
  cta: string | null;
  post_type_id: string | null;
  overlay_labels: (string | null)[];
  generation_id: string | null;
  warnings: string[];
  example_url: string;
  example_transcript: string | null;
};

export type BriefInput = {
  title: string;
  format: BriefFormat;
  hook: string | null;
  hook_options: string[];
  talking_points: TalkingPoint[];
  hashtags: string[];
  search_phrase: string | null;
  point_count: number | null;
  target_words: number;
  script: string | null;
  caption: string | null;
  why_it_works: string | null;
  cta: string | null;
  post_type_id: string | null;
  kill_reason: string | null;
  generation_id: string | null;
  example_url: string | null;
  example_transcript: string | null;
  text_overlay?: TextOverlay;
  /** Burn auto-transcribed two-line captions onto the rendered reel. */
  subtitles?: boolean;
};

export type BriefWithType = Brief & { post_types: PostType | null };
export type CampaignBriefItem = CampaignBrief & { briefs: BriefWithType };

export const PLACEHOLDER_BRIEF_TITLE = 'Untitled post';

/** Stamped rows carry the placeholder title, so fall through to the phrase or hook. */
export function briefDisplayTitle(
  brief: Pick<Brief, 'title' | 'search_phrase' | 'hook'>,
): string {
  const title = brief.title.trim();
  return (
    (title !== PLACEHOLDER_BRIEF_TITLE ? title : '') ||
    brief.search_phrase?.trim() ||
    brief.hook?.trim() ||
    PLACEHOLDER_BRIEF_TITLE
  );
}

/** Reads the talking_points jsonb column back into typed points. */
export function parseTalkingPoints(value: Json): TalkingPoint[] {
  if (!Array.isArray(value)) return [];
  const points: TalkingPoint[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const raw = entry as Record<string, unknown>;
    points.push({
      id: typeof raw.id === 'string' ? raw.id : String(points.length + 1),
      text: typeof raw.text === 'string' ? raw.text : null,
      is_product: raw.is_product === true,
      edited_by_admin: raw.edited_by_admin === true,
      claim_id: typeof raw.claim_id === 'string' ? raw.claim_id : null,
      script: raw.script === true,
    });
  }
  return points;
}

/** Reads the hook_options jsonb column back into strings. */
export function parseHookOptions(value: Json): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

export type SearchQuery = Database['public']['Tables']['search_queries']['Row'];

export type GeneratePostResult =
  | { kind: 'draft'; draft: BriefDraft }
  | { kind: 'kill'; kill_reason: string; generation_id: string | null };

type RawDraftResponse = Partial<Omit<BriefDraft, 'point_media'>> & {
  point_media?: unknown;
  error?: string;
  kill_reason?: string;
};

/**
 * Fill a post through the deployed ingest-brief function. Exactly one of
 * query, url or featureId. A kill is a first-class outcome, never an
 * exception: the caller persists kill_reason on the brief so the slot
 * renders empty with the reason. Nothing is saved here.
 */
export async function generatePost(params: {
  query?: string;
  url?: string;
  featureId?: string;
  /** A media_library id; the post is written about what that media shows. */
  mediaId?: string;
  /** A post_types.key, or "auto" to let the model pick the kind from the source. */
  postTypeKey?: string;
  /** Lane the model picks within when postTypeKey is "auto". */
  family?: BriefFormat;
  context?: string;
}): Promise<GeneratePostResult> {
  const body: Record<string, string> = {};
  if (params.query?.trim()) body.query = params.query.trim();
  if (params.url?.trim()) body.url = params.url.trim();
  if (params.featureId) body.feature_id = params.featureId;
  if (params.mediaId) body.media_id = params.mediaId;
  if (params.postTypeKey) body.post_type = params.postTypeKey;
  if (params.family) body.family = params.family;
  if (params.context?.trim()) body.context = params.context.trim();
  const { data, error } = await supabase.functions.invoke('ingest-brief', {
    body,
  });
  if (error) throw error;
  return toDraftResult(data as RawDraftResponse, params.url ?? '');
}

/** Shared by every generator: ingest-brief and the format port. */
function toDraftResult(
  raw: RawDraftResponse,
  fallbackExampleUrl: string,
): GeneratePostResult {
  if (raw.error) throw new Error(raw.error);
  if (raw.kill_reason) {
    return {
      kind: 'kill',
      kill_reason: raw.kill_reason,
      generation_id: raw.generation_id ?? null,
    };
  }
  if (!raw.title) throw new Error('Draft came back incomplete');
  const format: BriefFormat =
    raw.format === 'photo_carousel' ? 'photo_carousel' : 'video';
  return {
    kind: 'draft',
    draft: {
      title: raw.title,
      format,
      hook_options: raw.hook_options ?? [],
      talking_points: raw.talking_points ?? [],
      point_media: parsePointMedia(raw.point_media),
      hashtags: raw.hashtags ?? [],
      search_phrase: raw.search_phrase ?? null,
      point_count: raw.point_count ?? null,
      target_words: raw.target_words ?? 380,
      script: raw.script ?? null,
      caption: raw.caption ?? '',
      why_it_works: raw.why_it_works ?? '',
      cta: raw.cta ?? null,
      post_type_id: raw.post_type_id ?? null,
      overlay_labels: raw.overlay_labels ?? [],
      generation_id: raw.generation_id ?? null,
      warnings: raw.warnings ?? [],
      example_url: raw.example_url ?? fallbackExampleUrl,
      example_transcript: raw.example_transcript ?? null,
    },
  };
}

/**
 * Ports a finished post into the other family (video <-> slideshow). The
 * source post is never touched: the draft comes back for the caller to write
 * into a different, empty slot.
 */
export async function portPost(params: {
  briefId: string;
  targetPostTypeKey: string;
}): Promise<GeneratePostResult> {
  const { data, error } = await supabase.functions.invoke('brief-assist', {
    body: {
      action: 'port_format',
      brief_id: params.briefId,
      target_post_type: params.targetPostTypeKey,
    },
  });
  if (error) throw error;
  return toDraftResult(data as RawDraftResponse, '');
}

// ---------------------------------------------------------------------------
// brief-assist: per-field regeneration and segment derivation

export type RegenField =
  | 'search_phrase'
  | 'talking_points'
  | 'talking_point'
  | 'hook'
  | 'caption'
  | 'title';

/** The editor's current state, sent as context. Nothing is saved. */
export type RegenDraftPayload = {
  title: string;
  search_phrase: string | null;
  format: BriefFormat;
  point_count: number;
  target_words: number;
  /** The hook the manager chose or typed; the AI keeps it when told to. */
  hook: string | null;
  hook_options: string[];
  talking_points: TalkingPoint[];
  cta: string | null;
  caption: string;
  hashtags: string[];
  why_it_works: string;
  script: string | null;
};

export type RegenResult =
  | { kind: 'kill'; kill_reason: string }
  | { kind: 'search_phrase'; search_phrase: string | null; warnings: string[] }
  | {
      kind: 'talking_points';
      talking_points: TalkingPoint[];
      point_media: (PointMedia | null)[];
      cta: string | null;
      point_count: number | null;
      script: string | null;
      target_words: number | null;
      overlay_labels: (string | null)[];
      hook_may_be_stale: boolean;
      warnings: string[];
    }
  | {
      kind: 'talking_point';
      talking_point: TalkingPoint;
      /** Media for the regenerated point alone, or null. */
      point_media: PointMedia | null;
      overlay_label: string | null;
      /** New plug sentence when the regenerated point is the plug point. */
      cta: string | null;
      index: number;
      hook_may_be_stale: boolean;
      warnings: string[];
    }
  | { kind: 'hook'; hook_options: string[]; warnings: string[] }
  | { kind: 'caption'; caption: string; hashtags: string[]; warnings: string[] }
  | { kind: 'title'; title: string; warnings: string[] };

export async function assistRegenerateField(params: {
  field: RegenField;
  draft: RegenDraftPayload;
  postTypeKey?: string;
  index?: number;
}): Promise<RegenResult> {
  const { data, error } = await supabase.functions.invoke('brief-assist', {
    body: {
      action: 'regenerate_field',
      field: params.field,
      draft: params.draft,
      post_type: params.postTypeKey,
      index: params.index,
    },
  });
  if (error) throw error;
  return parseRegenResult(data as Record<string, unknown>, params.field, params.index);
}

/** Shared by the Regenerate buttons and targeted chat revise. */
function parseRegenResult(
  raw: Record<string, unknown> & { error?: string },
  field: RegenField,
  index?: number,
): RegenResult {
  if (raw.error) throw new Error(raw.error);
  if (typeof raw.kill_reason === 'string') {
    return { kind: 'kill', kill_reason: raw.kill_reason };
  }
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter((w): w is string => typeof w === 'string')
    : [];
  switch (field) {
    case 'search_phrase':
      return {
        kind: 'search_phrase',
        search_phrase:
          typeof raw.search_phrase === 'string' ? raw.search_phrase : null,
        warnings,
      };
    case 'title':
      return {
        kind: 'title',
        title: typeof raw.title === 'string' ? raw.title : '',
        warnings,
      };
    case 'talking_points':
      return {
        kind: 'talking_points',
        talking_points: parseTalkingPoints(raw.talking_points as Json),
        point_media: parsePointMedia(raw.point_media),
        cta: typeof raw.cta === 'string' ? raw.cta : null,
        point_count:
          typeof raw.point_count === 'number' ? raw.point_count : null,
        script: typeof raw.script === 'string' ? raw.script : null,
        target_words:
          typeof raw.target_words === 'number' ? raw.target_words : null,
        overlay_labels: Array.isArray(raw.overlay_labels)
          ? raw.overlay_labels.map((l) => (typeof l === 'string' ? l : null))
          : [],
        hook_may_be_stale: raw.hook_may_be_stale === true,
        warnings,
      };
    case 'talking_point': {
      const point = parseTalkingPoints([raw.talking_point] as Json)[0];
      if (!point) throw new Error('Regeneration came back empty');
      return {
        kind: 'talking_point',
        talking_point: point,
        point_media: parsePointMedia(raw.point_media)[0] ?? null,
        overlay_label:
          typeof raw.overlay_label === 'string' ? raw.overlay_label : null,
        cta: typeof raw.cta === 'string' ? raw.cta : null,
        index: typeof raw.index === 'number' ? raw.index : index ?? 0,
        hook_may_be_stale: raw.hook_may_be_stale === true,
        warnings,
      };
    }
    case 'hook':
      return {
        kind: 'hook',
        hook_options: parseHookOptions(raw.hook_options as Json),
        warnings,
      };
    case 'caption':
      return {
        kind: 'caption',
        caption: typeof raw.caption === 'string' ? raw.caption : '',
        hashtags: Array.isArray(raw.hashtags)
          ? raw.hashtags.filter((h): h is string => typeof h === 'string')
          : [],
        warnings,
      };
  }
}

export type ReviseTurn = { role: 'manager' | 'ai'; text: string };

export type ReviseResult =
  | {
      kind: 'draft';
      draft: BriefDraft;
      hook: string | null;
      revisionNote: string;
      /** Human labels of what moved, like "hook" or "point 1". */
      changed: string[];
    }
  /** Targeted feedback: one part changed, applied like a Regenerate button. */
  | { kind: 'field'; result: RegenResult; revisionNote: string; changed: string[] }
  /** The manager asked for the previous version back; the editor restores its own snapshot. */
  | { kind: 'undo'; revisionNote: string }
  /** Everything was locked; nothing was generated. */
  | { kind: 'none'; revisionNote: string }
  | { kind: 'kill'; kill_reason: string };

export interface ReviseParams {
  draft: RegenDraftPayload;
  feedback: string;
  postTypeKey?: string;
  history?: ReviseTurn[];
  exampleTranscript?: string | null;
}

export interface ReviseStreamHandlers {
  /** Real pipeline step from the server, shown as a status line. */
  onStage?: (label: string) => void;
  /** A slice of the AI's note, appended live. */
  onNote?: (delta: string) => void;
  signal?: AbortSignal;
}

type RawReviseResponse = RawDraftResponse & {
  revision_note?: string;
  hook?: string | null;
  scope?: string;
  field?: RegenField;
  index?: number;
  changed?: unknown;
};

function reviseBody(params: ReviseParams): Record<string, unknown> {
  return {
    action: 'revise',
    draft: params.draft,
    feedback: params.feedback,
    post_type: params.postTypeKey,
    history: params.history,
    example_transcript: params.exampleTranscript ?? null,
  };
}

/** Shared by the one shot and streamed revise paths. */
function parseReviseResponse(
  raw: RawReviseResponse,
  exampleTranscript: string | null | undefined,
): ReviseResult {
  const changed = Array.isArray(raw.changed)
    ? raw.changed.filter((c): c is string => typeof c === 'string')
    : [];
  if (raw.scope === 'undo') return { kind: 'undo', revisionNote: raw.revision_note ?? '' };
  if (raw.scope === 'none') return { kind: 'none', revisionNote: raw.revision_note ?? '' };
  if (raw.scope === 'field' && raw.field) {
    const result = parseRegenResult(
      raw as unknown as Record<string, unknown>,
      raw.field,
      raw.index,
    );
    if (result.kind === 'kill') return { kind: 'kill', kill_reason: result.kill_reason };
    return { kind: 'field', result, revisionNote: raw.revision_note ?? '', changed };
  }
  const result = toDraftResult(raw, '');
  if (result.kind === 'kill') {
    return { kind: 'kill', kill_reason: result.kill_reason };
  }
  return {
    kind: 'draft',
    draft: {
      ...result.draft,
      example_transcript: result.draft.example_transcript ?? exampleTranscript ?? null,
    },
    hook: typeof raw.hook === 'string' && raw.hook.trim() ? raw.hook : null,
    revisionNote: raw.revision_note ?? '',
    changed,
  };
}

/**
 * Rewrites the whole draft against plain feedback from the manager. Each
 * turn revises from the draft passed in, so callers send the latest editor
 * state. Nothing is saved.
 */
export async function assistRevise(params: ReviseParams): Promise<ReviseResult> {
  const { data, error } = await supabase.functions.invoke('brief-assist', {
    body: reviseBody(params),
  });
  if (error) throw error;
  return parseReviseResponse(data as RawReviseResponse, params.exampleTranscript);
}

/** One parsed `event:` block from a text/event-stream body. */
interface SseEvent {
  event: string;
  data: string;
}

function parseSseBlock(block: string): SseEvent | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return null;
  return { event, data: data.join('\n') };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Same call as assistRevise, but over Server Sent Events so the sheet can
 * type the AI's note live and show the real pipeline stage. Falls back to a
 * plain JSON body when the function build does not stream yet.
 */
export async function assistReviseStream(
  params: ReviseParams,
  handlers: ReviseStreamHandlers = {},
): Promise<ReviseResult> {
  const baseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!baseUrl || !anonKey) throw new Error('Supabase is not configured');
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('You are signed out');

  const doFetch = (Platform.OS === 'web' ? fetch.bind(globalThis) : expoFetch) as typeof fetch;
  const response = await doFetch(`${baseUrl}/functions/v1/brief-assist`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(reviseBody(params)),
    signal: handlers.signal,
  });

  if (!response.ok) {
    const text = await response.text();
    const json = parseJsonObject(text);
    const message = json && typeof json.error === 'string' ? json.error : `Request failed (${response.status})`;
    throw new Error(message);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream') || !response.body) {
    const raw = parseJsonObject(await response.text());
    if (!raw) throw new Error('Unexpected response from the server');
    return parseReviseResponse(raw as RawReviseResponse, params.exampleTranscript);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const state: { result: ReviseResult | null } = { result: null };

  const dispatch = (block: string) => {
    const sse = parseSseBlock(block);
    if (!sse) return;
    const data = parseJsonObject(sse.data);
    switch (sse.event) {
      case 'stage':
        if (data && typeof data.label === 'string') handlers.onStage?.(data.label);
        return;
      case 'note':
        if (data && typeof data.delta === 'string') handlers.onNote?.(data.delta);
        return;
      case 'result':
        if (!data) throw new Error('Unexpected response from the server');
        state.result = parseReviseResponse(data as RawReviseResponse, params.exampleTranscript);
        return;
      case 'error':
        throw new Error(
          data && typeof data.message === 'string' ? data.message : 'Something went wrong',
        );
      default:
        return;
    }
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        dispatch(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally {
    reader.releaseLock();
  }

  if (!state.result) throw new Error('The server closed the stream before finishing');
  return state.result;
}

/**
 * Derive or re-derive brief_segments for a SAVED brief through the
 * sync_brief_segments RPC. Call after createBrief/save and after any edit
 * that changes points, hook, or type. Surviving rows keep their
 * overlay_text, show_on_screen and screenshot_url; never push those
 * through this call.
 */
export async function assistDeriveSegments(
  briefId: string,
  overlayLabels?: (string | null)[],
): Promise<BriefSegment[]> {
  const { data, error } = await supabase.functions.invoke('brief-assist', {
    body: {
      action: 'derive_segments',
      brief_id: briefId,
      overlay_labels: overlayLabels,
    },
  });
  if (error) throw error;
  const raw = data as { error?: string; segments?: BriefSegment[] };
  if (raw.error) throw new Error(raw.error);
  return raw.segments ?? [];
}

// ---------------------------------------------------------------------------
// brief_segments: direct reads and render-field writes (admin RLS)

/** One creator's placement on top of the brief's template segment. */
export type AssignmentSegmentEdit =
  Database['public']['Tables']['assignment_segment_edits']['Row'];

export type AssignmentSegmentPatch = Partial<
  Pick<
    AssignmentSegmentEdit,
    | 'overlay_style'
    | 'overlay_text'
    | 'text_y'
    | 'show_on_screen'
    | 'screenshot_x'
    | 'screenshot_y'
    | 'screenshot_width'
  >
>;

/** The template with one assignment's edits laid over it (mirrors segment_for_assignment). */
export function applySegmentEdit(segment: BriefSegment, edit: AssignmentSegmentEdit): BriefSegment {
  const next = { ...segment };
  if (edit.overlay_style !== null) {
    next.overlay_style = edit.overlay_style;
    next.overlay_text = edit.overlay_text;
    next.text_y = edit.text_y;
    next.show_on_screen = edit.show_on_screen ?? segment.show_on_screen;
  }
  next.screenshot_x = edit.screenshot_x ?? segment.screenshot_x;
  next.screenshot_y = edit.screenshot_y ?? segment.screenshot_y;
  next.screenshot_width = edit.screenshot_width ?? segment.screenshot_width;
  return next;
}

/**
 * The brief's segments. With an assignment id, each segment carries that
 * creator's own text and picture placement instead of the shared template.
 */
export async function listBriefSegments(
  briefId: string,
  assignmentId?: string,
): Promise<BriefSegment[]> {
  const { data, error } = await supabase
    .from('brief_segments')
    .select('*')
    .eq('brief_id', briefId)
    .order('slot_index', { ascending: true });
  if (error) throw error;
  const rows = data ?? [];
  if (assignmentId === undefined || rows.length === 0) return rows;
  const { data: edits, error: editsError } = await supabase
    .from('assignment_segment_edits')
    .select('*')
    .eq('assignment_id', assignmentId);
  if (editsError) throw editsError;
  const bySegment = new Map((edits ?? []).map((e) => [e.segment_id, e] as const));
  return rows.map((row) => {
    const edit = bySegment.get(row.id);
    return edit === undefined ? row : applySegmentEdit(row, edit);
  });
}

/** Manager places text or the inset on one creator's post only (admin RLS). */
export async function upsertAssignmentSegmentEdit(params: {
  assignmentId: string;
  segmentId: string;
  companyId: string;
  patch: AssignmentSegmentPatch;
}): Promise<void> {
  const { assignmentId, segmentId, companyId, patch } = params;
  const { error } = await supabase.from('assignment_segment_edits').upsert(
    {
      assignment_id: assignmentId,
      segment_id: segmentId,
      company_id: companyId,
      ...patch,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'assignment_id,segment_id' },
  );
  if (error) throw error;
}

/**
 * Overlay toggles and screenshots are direct row updates, never the RPC.
 * The RPC preserves these fields on surviving rows across re-derives.
 */
export async function updateBriefSegment(
  id: string,
  patch: {
    overlay_text?: string | null;
    show_on_screen?: boolean;
    screenshot_url?: string | null;
    text_y?: number | null;
    screenshot_x?: number | null;
    screenshot_y?: number | null;
    screenshot_width?: number | null;
    layout?: 'standard' | 'green_screen';
    overlay_style?: NonNullable<Json>;
    talking_point_index?: number | null;
  },
): Promise<void> {
  const { error } = await supabase
    .from('brief_segments')
    .update(patch)
    .eq('id', id);
  if (error) throw error;
}

/** Drops the segments of points the editor removed, before re-deriving. */
export async function deleteBriefSegments(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase.from('brief_segments').delete().in('id', ids);
  if (error) throw error;
}

/**
 * Creator side: nudge where a text box or the screenshot sits on a clip or
 * slide. Position only; the RPC refuses everything else.
 */
export async function creatorPlaceSegment(params: {
  segmentId: string;
  box?: { id: string; x: number; y: number };
  screenshot?: { x: number; y: number; width?: number };
}): Promise<void> {
  const { error } = await supabase.rpc('creator_place_segment', {
    p_segment_id: params.segmentId,
    p_box_id: params.box?.id,
    p_box_x: params.box?.x,
    p_box_y: params.box?.y,
    p_screenshot_x: params.screenshot?.x,
    p_screenshot_y: params.screenshot?.y,
    p_screenshot_width: params.screenshot?.width,
  });
  if (error) throw error;
}

/**
 * Creator side: replace the whole text box set of a clip or slide on their
 * own assignment (add, edit words, resize, recolour, remove). The RPC clamps
 * and validates every box.
 */
export async function creatorEditSegmentBoxes(params: {
  segmentId: string;
  boxes: OverlayBox[];
}): Promise<void> {
  const { error } = await supabase.rpc('creator_edit_segment_boxes', {
    p_segment_id: params.segmentId,
    p_boxes: params.boxes.map((b) => ({
      id: b.id,
      text: b.text,
      color: b.color,
      bg: b.bg,
      size: b.size,
      x: b.x,
      y: b.y,
      width: b.width ?? null,
    })),
  });
  if (error) throw error;
}

/** Creator side: drop a slide from their own slideshow; later slides shift up. */
export async function creatorRemoveSlide(segmentId: string): Promise<void> {
  const { error } = await supabase.rpc('creator_remove_slide', { p_segment_id: segmentId });
  if (error) throw error;
}

/** Default centre of the burned-in subtitle block, as a fraction of frame height. */
export const DEFAULT_SUBTITLES_Y = 0.7;

/** Creator side: move the subtitle block up or down. Position only. */
export async function creatorPlaceSubtitles(params: {
  briefId: string;
  y: number;
}): Promise<void> {
  const { error } = await supabase.rpc('creator_place_subtitles', {
    p_brief_id: params.briefId,
    p_y: params.y,
  });
  if (error) throw error;
}

/** The same segment with one text box moved; text, look and size untouched. */
export function segmentWithBoxMoved(
  segment: BriefSegment,
  boxId: string,
  x: number,
  y: number,
): BriefSegment {
  const boxes = parseOverlayBoxes(segment.overlay_style, {
    text: segment.overlay_text,
    textY: segment.text_y,
  }).map((b) => (b.id === boxId ? { ...b, x, y } : b));
  const next = serializeOverlayBoxes(boxes);
  return { ...segment, overlay_style: next.overlay_style, text_y: next.text_y };
}

/**
 * Creator side: recolor one text box on a clip or slide. Color and bg only;
 * the RPC refuses everything else.
 */
export async function creatorStyleSegmentBox(params: {
  segmentId: string;
  boxId: string;
  color: string;
  bg: boolean;
}): Promise<void> {
  const { error } = await supabase.rpc('creator_style_segment_box', {
    p_segment_id: params.segmentId,
    p_box_id: params.boxId,
    p_color: params.color,
    p_bg: params.bg,
  });
  if (error) throw error;
}

/**
 * Creator side: one text look for the whole post. Recolors every text box
 * on every clip or slide of the brief. Color and bg only.
 */
export async function creatorStyleBriefBoxes(params: {
  briefId: string;
  color: string;
  bg: boolean;
}): Promise<void> {
  const { error } = await supabase.rpc('creator_style_brief_boxes', {
    p_brief_id: params.briefId,
    p_color: params.color,
    p_bg: params.bg,
  });
  if (error) throw error;
}

/** The same segment with every text box restyled; text, size and position untouched. */
export function segmentWithBoxesStyled(
  segment: BriefSegment,
  color: string,
  bg: boolean,
): BriefSegment {
  const boxes = parseOverlayBoxes(segment.overlay_style, {
    text: segment.overlay_text,
    textY: segment.text_y,
  });
  if (boxes.length === 0) return segment;
  const next = serializeOverlayBoxes(boxes.map((b) => ({ ...b, color, bg })));
  return { ...segment, overlay_style: next.overlay_style, text_y: next.text_y };
}

/** Uploads to the private brief-assets bucket; returns the storage path. */
export async function uploadSegmentScreenshot(params: {
  companyId: string;
  briefId: string;
  segmentId: string;
  localUri: string;
}): Promise<string> {
  const response = await fetch(params.localUri);
  if (!response.ok) throw new Error('Could not read the image');
  const blob = await response.blob();
  const path = `${params.companyId}/${params.briefId}/${params.segmentId}.jpg`;
  const { error } = await supabase.storage
    .from('brief-assets')
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return path;
}

export async function signedScreenshotUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('brief-assets')
    .createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

// ---------------------------------------------------------------------------
// Noni screenshot library

/** One feature's video-ready screenshots from the Company Brain library. */
export type NoniLibraryGroup = {
  featureId: string;
  name: string;
  /** One line plain-English description of the feature. */
  sentence: string | null;
  /** AI virality rank, 1 is strongest. */
  rank: number | null;
  shots: {
    id: string;
    /** Public URL in the product-features bucket; uploadable as-is. */
    url: string;
    shape: 'phone' | 'laptop';
    source: 'upload' | 'noni';
  }[];
};

/**
 * The company's screenshot library, grouped per feature and ordered by the
 * AI virality rank. Admins fill this on the web Company Brain page; managers
 * attach these shots to brief clips without leaving the editor.
 */
export async function listNoniLibrary(companyId: string): Promise<NoniLibraryGroup[]> {
  const [featuresRes, shotsRes] = await Promise.all([
    supabase
      .from('brain_features')
      .select('id, name, sentence, rank')
      .eq('company_id', companyId)
      .order('rank', { ascending: true }),
    supabase
      .from('feature_screenshots')
      .select('id, feature_id, path, shape, source')
      .eq('company_id', companyId)
      .order('sort_order', { ascending: true }),
  ]);
  if (featuresRes.error) throw featuresRes.error;
  if (shotsRes.error) throw shotsRes.error;

  const groups = new Map<string, NoniLibraryGroup>();
  for (const feature of featuresRes.data ?? []) {
    groups.set(feature.id, {
      featureId: feature.id,
      name: feature.name?.trim() || 'New feature',
      sentence: feature.sentence?.trim() || null,
      rank: feature.rank,
      shots: [],
    });
  }
  for (const shot of shotsRes.data ?? []) {
    const group = groups.get(shot.feature_id);
    if (!group) continue;
    const { data } = supabase.storage.from('product-features').getPublicUrl(shot.path);
    group.shots.push({
      id: shot.id,
      url: data.publicUrl,
      shape: shot.shape === 'laptop' ? 'laptop' : 'phone',
      source: shot.source === 'noni' ? 'noni' : 'upload',
    });
  }
  return [...groups.values()].filter((g) => g.shots.length > 0);
}

/** Features a manager can start a post from: those with screenshots, by rank. */
export const listFeatureOptions = listNoniLibrary;

// ---------------------------------------------------------------------------
// post types and row states

/** All eight seeded types, sorted for pickers and setup screens. */
export async function listPostTypes(): Promise<PostType[]> {
  const companyId = await activeCompanyId();
  if (!companyId) return [];
  const { data, error } = await supabase
    .from('post_types')
    .select('*')
    .eq('company_id', companyId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export type BriefRowState = 'empty' | 'partial' | 'filled' | 'complete';

/**
 * Agent 1's four-state derivation, from the briefs row alone. A killed
 * slot is state 'empty' and the row renders kill_reason. Types with
 * requires_plug false (replay_bait) do not require a cta to count as
 * filled.
 */
export function briefRowState(
  brief: Brief,
  postType: Pick<
    PostType,
    'min_points' | 'max_points' | 'requires_plug' | 'family'
  > | null,
): BriefRowState {
  if (brief.reviewed_at) return 'complete';
  const points = parseTalkingPoints(brief.talking_points);
  // Slideshows carry no spoken script, so hook and CTA never gate them.
  const isSlideshow =
    (postType?.family ?? brief.format) === 'photo_carousel';
  const hasHook = Boolean(brief.hook?.trim());
  const hasCta = Boolean(brief.cta?.trim());
  const hasCaption = Boolean(brief.caption?.trim());
  const hashtagsOk = brief.hashtags.length >= 3 && brief.hashtags.length <= 5;
  const pointsOk = postType
    ? points.length >= postType.min_points && points.length <= postType.max_points
    : points.length > 0;
  const hookOk = isSlideshow || hasHook;
  const ctaOk =
    isSlideshow || (postType && !postType.requires_plug ? true : hasCta);
  if (hookOk && ctaOk && hasCaption && hashtagsOk && pointsOk) return 'filled';
  if (
    hasHook ||
    hasCta ||
    hasCaption ||
    brief.hashtags.length > 0 ||
    points.length > 0
  ) {
    return 'partial';
  }
  return 'empty';
}

/** Lowest used_count first so the long tail gets covered. */
export async function listSearchQueries(): Promise<SearchQuery[]> {
  const { data, error } = await supabase
    .from('search_queries')
    .select('*')
    .order('used_count', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

/** Bump after the admin saves the draft brief from this query. */
export async function markSearchQueryUsed(id: string): Promise<void> {
  const { data, error: readError } = await supabase
    .from('search_queries')
    .select('used_count')
    .eq('id', id)
    .single();
  if (readError) throw readError;
  const { error } = await supabase
    .from('search_queries')
    .update({
      used_count: (data?.used_count ?? 0) + 1,
      last_used_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) throw error;
}

/**
 * Pre-stamped rows carry the phrase, not the query id. Bump when a fill
 * from that phrase succeeds; a stamp alone never counts as a use. No-op
 * when the phrase is not in the bank (hand-typed phrases).
 */
export async function markSearchQueryUsedByText(query: string): Promise<void> {
  const q = query.trim();
  if (!q) return;
  const { data, error } = await supabase
    .from('search_queries')
    .select('id')
    .eq('query', q)
    .maybeSingle();
  if (error || !data) return;
  await markSearchQueryUsed(data.id).catch(() => undefined);
}

export async function createBrief(params: {
  companyId: string;
  createdBy: string;
  input: BriefInput;
}): Promise<Brief> {
  const { data, error } = await supabase
    .from('briefs')
    .insert({
      company_id: params.companyId,
      created_by: params.createdBy,
      title: params.input.title,
      format: params.input.format,
      hook: params.input.hook,
      hook_options: params.input.hook_options,
      talking_points: params.input.talking_points,
      hashtags: params.input.hashtags,
      search_phrase: params.input.search_phrase,
      point_count: params.input.point_count,
      target_words: params.input.target_words,
      script: params.input.script,
      caption: params.input.caption,
      why_it_works: params.input.why_it_works,
      cta: params.input.cta,
      post_type_id: params.input.post_type_id,
      kill_reason: params.input.kill_reason,
      generation_id: params.input.generation_id,
      example_url: params.input.example_url,
      example_transcript: params.input.example_transcript,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function getBrief(id: string): Promise<BriefWithType | null> {
  const { data, error } = await supabase
    .from('briefs')
    .select('*, post_types(*)')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data as BriefWithType | null;
}

export async function updateBrief(
  id: string,
  patch: Partial<BriefInput>,
): Promise<void> {
  const { error } = await supabase.from('briefs').update(patch).eq('id', id);
  if (error) throw error;
}

/**
 * "Delete" from the editor: the row stays in its week slot but drops every
 * field back to a blank, unreviewed post, and its clips go with it.
 */
export async function clearBrief(id: string): Promise<void> {
  const { error: segError } = await supabase
    .from('brief_segments')
    .delete()
    .eq('brief_id', id);
  if (segError) throw segError;
  const { error } = await supabase
    .from('briefs')
    .update({
      title: 'Untitled post',
      hook: null,
      hook_options: [],
      talking_points: [],
      hashtags: [],
      search_phrase: null,
      point_count: null,
      script: null,
      caption: null,
      why_it_works: null,
      cta: null,
      subtitles: false,
      subtitles_y: DEFAULT_SUBTITLES_Y,
      kill_reason: null,
      generation_id: null,
      example_url: null,
      example_transcript: null,
      reviewed_at: null,
    })
    .eq('id', id);
  if (error) throw error;
}

/** Briefs are never deleted; the backlog is the moat. */
export async function archiveBrief(id: string): Promise<void> {
  const { error } = await supabase
    .from('briefs')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function createCampaign(params: {
  companyId: string;
  name: string;
  dropDate: string;
}): Promise<Campaign> {
  const { data, error } = await supabase
    .from('campaigns')
    .insert({
      company_id: params.companyId,
      name: params.name,
      drop_date: params.dropDate,
      status: 'draft',
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/** Campaigns that already carry stamped rows. */
async function stampedCampaignIds(
  campaignIds: string[],
): Promise<Set<string>> {
  const stamped = new Set<string>();
  if (campaignIds.length === 0) return stamped;
  const { data, error } = await supabase
    .from('campaign_briefs')
    .select('campaign_id')
    .in('campaign_id', campaignIds);
  if (error) throw error;
  for (const row of data ?? []) stamped.add(row.campaign_id);
  return stamped;
}

/**
 * Week setup output: the campaign with its lane targets plus one stamped
 * brief per slot, videos first, then slideshows. Rows carry a format and
 * nothing else; the kind of post is chosen in the editor, so no
 * post_type_id or search phrase is written here.
 */
export async function createWeek(params: {
  companyId: string;
  createdBy: string;
  name: string;
  dropDate: string;
  videosPerDay: number;
  slideshowsPerDay: number;
}): Promise<Campaign> {
  const videoTarget = params.videosPerDay * BRIEF_WEEK_DAYS;
  const slideshowTarget = params.slideshowsPerDay * BRIEF_WEEK_DAYS;
  const { data: existing, error: existingError } = await supabase
    .from('campaigns')
    .select('*')
    .eq('company_id', params.companyId)
    .eq('drop_date', params.dropDate)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) {
    const already = await stampedCampaignIds([existing.id]);
    if (already.has(existing.id)) return existing;
  }

  // Drop empty leftover drafts so Start week never stacks two cards on the
  // same Sunday (happened when an old campaign had no stamped posts).
  const { data: draftCamps, error: draftError } = await supabase
    .from('campaigns')
    .select('id')
    .eq('company_id', params.companyId)
    .eq('status', 'draft');
  if (draftError) throw draftError;
  const draftIds = (draftCamps ?? []).map((d) => d.id);
  const stampedDrafts = await stampedCampaignIds(draftIds);
  for (const draft of draftCamps ?? []) {
    if (stampedDrafts.has(draft.id)) continue;
    const { error: unlinkError } = await supabase
      .from('campaign_briefs')
      .delete()
      .eq('campaign_id', draft.id);
    if (unlinkError) throw unlinkError;
    const { error: deleteError } = await supabase
      .from('campaigns')
      .delete()
      .eq('id', draft.id);
    if (deleteError) throw deleteError;
  }

  const { data: campaign, error: campaignError } = await supabase
    .from('campaigns')
    .insert({
      company_id: params.companyId,
      name: params.name,
      drop_date: params.dropDate,
      status: 'draft',
      video_target: videoTarget,
      slideshow_target: slideshowTarget,
      type_split: {},
    })
    .select('*')
    .single();
  if (campaignError) throw campaignError;

  const formats: BriefFormat[] = [
    ...Array.from({ length: videoTarget }, (): BriefFormat => 'video'),
    ...Array.from({ length: slideshowTarget }, (): BriefFormat => 'photo_carousel'),
  ];

  const { data: briefs, error: briefsError } = await supabase
    .from('briefs')
    .insert(
      formats.map((format) => ({
        company_id: params.companyId,
        created_by: params.createdBy,
        title: 'Untitled post',
        format,
      })),
    )
    .select('id');
  if (briefsError) throw briefsError;

  const { error: linkError } = await supabase.from('campaign_briefs').insert(
    (briefs ?? []).map((brief, i) => ({
      campaign_id: campaign.id,
      brief_id: brief.id,
      company_id: params.companyId,
      position: i,
    })),
  );
  if (linkError) throw linkError;
  return campaign;
}

export async function getLatestCampaign(): Promise<Campaign | null> {
  const { data, error } = await supabase
    .from('campaigns')
    .select('*')
    .not('drop_date', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function listCampaigns(): Promise<Campaign[]> {
  const companyId = await activeCompanyId();
  if (!companyId) return [];
  const { data, error } = await supabase
    .from('campaigns')
    .select('*')
    .eq('company_id', companyId)
    .not('drop_date', 'is', null)
    .order('drop_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  const all = data ?? [];
  if (all.length === 0) return [];
  // Hide leftover drafts that never got week-setup stamps (same drop date
  // doubles that look like two Week cards).
  const stampedIds = await stampedCampaignIds(all.map((c) => c.id));
  return all.filter(
    (c) => c.status === 'published' || stampedIds.has(c.id),
  );
}

/** Stale drafts publish on real dates: the drop date moves to publish day. */
export async function updateCampaignDropDate(
  id: string,
  dropDate: string,
): Promise<void> {
  const { error } = await supabase
    .from('campaigns')
    .update({ drop_date: dropDate })
    .eq('id', id);
  if (error) throw error;
}

/** Draft-week target edits. Counts only; stamped rows and the split stay. */
export async function updateCampaignTargets(
  id: string,
  targets: { video_target: number; slideshow_target: number },
): Promise<void> {
  const { error } = await supabase
    .from('campaigns')
    .update(targets)
    .eq('id', id);
  if (error) throw error;
}

export async function getCampaign(id: string): Promise<Campaign | null> {
  const { data, error } = await supabase
    .from('campaigns')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export type BriefSendAssignment = {
  id: string;
  creatorName: string;
  status: string;
};

/** How far a brief has travelled once it went out to creators. */
export type BriefSendState = {
  creators: number;
  posted: number;
  assignments: BriefSendAssignment[];
};

/** Per brief: which creators hold it this week and how many have posted. */
export async function listCampaignSendStates(
  campaignId: string,
): Promise<Map<string, BriefSendState>> {
  const { data, error } = await supabase
    .from('assignments')
    .select('id, brief_id, status, profiles:creator_id ( full_name )')
    .eq('campaign_id', campaignId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  type Row = {
    id: string;
    brief_id: string;
    status: string;
    profiles: { full_name: string | null } | null;
  };
  const byBrief = new Map<string, BriefSendState>();
  for (const row of (data ?? []) as unknown as Row[]) {
    const entry = byBrief.get(row.brief_id) ?? { creators: 0, posted: 0, assignments: [] };
    entry.creators += 1;
    if (row.status === 'posted') entry.posted += 1;
    entry.assignments.push({
      id: row.id,
      creatorName: row.profiles?.full_name ?? 'Creator',
      status: row.status,
    });
    byBrief.set(row.brief_id, entry);
  }
  return byBrief;
}

export async function listCampaignBriefs(
  campaignId: string,
): Promise<CampaignBriefItem[]> {
  const { data, error } = await supabase
    .from('campaign_briefs')
    .select('*, briefs(*, post_types(*))')
    .eq('campaign_id', campaignId)
    .order('position', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as CampaignBriefItem[];
}

/**
 * The slot a generated post should land in: an untouched row in the target
 * lane, exact post type first so the week's type split stays honest. Null
 * when the lane is full, and the caller creates a row instead.
 */
export async function findEmptySlot(params: {
  campaignId: string;
  family: BriefFormat;
  postTypeId?: string | null;
}): Promise<CampaignBriefItem | null> {
  const items = await listCampaignBriefs(params.campaignId);
  const open = items.filter((item) => {
    const type = item.briefs.post_types;
    const family = (type?.family ?? item.briefs.format) as BriefFormat;
    return (
      family === params.family &&
      briefRowState(item.briefs, type) === 'empty' &&
      !item.briefs.kill_reason
    );
  });
  if (params.postTypeId) {
    const exact = open.find(
      (item) => item.briefs.post_type_id === params.postTypeId,
    );
    if (exact) return exact;
  }
  return open[0] ?? null;
}

export async function addBriefToCampaign(params: {
  campaignId: string;
  briefId: string;
  companyId: string;
}): Promise<void> {
  const { count, error: countError } = await supabase
    .from('campaign_briefs')
    .select('brief_id', { count: 'exact', head: true })
    .eq('campaign_id', params.campaignId);
  if (countError) throw countError;
  const { error } = await supabase.from('campaign_briefs').insert({
    campaign_id: params.campaignId,
    brief_id: params.briefId,
    company_id: params.companyId,
    position: count ?? 0,
  });
  if (error) throw error;
}

export async function removeBriefFromCampaign(
  campaignId: string,
  briefId: string,
): Promise<void> {
  const { error } = await supabase
    .from('campaign_briefs')
    .delete()
    .eq('campaign_id', campaignId)
    .eq('brief_id', briefId);
  if (error) throw error;
}

export async function reorderCampaignBriefs(
  campaignId: string,
  orderedBriefIds: string[],
): Promise<void> {
  for (let i = 0; i < orderedBriefIds.length; i += 1) {
    const { error } = await supabase
      .from('campaign_briefs')
      .update({ position: i })
      .eq('campaign_id', campaignId)
      .eq('brief_id', orderedBriefIds[i]);
    if (error) throw error;
  }
}

/**
 * The backlog: briefs not attached to a published campaign (and not already
 * in the campaign being edited), never archived.
 */
export async function listBacklogBriefs(
  excludeCampaignId?: string,
): Promise<Brief[]> {
  const [{ data: links, error: linksError }, { data: briefs, error: briefsError }] =
    await Promise.all([
      supabase
        .from('campaign_briefs')
        .select('brief_id, campaign_id, campaigns!inner(status)'),
      supabase
        .from('briefs')
        .select('*')
        .is('archived_at', null)
        .is('library_item_id', null)
        .order('created_at', { ascending: false }),
    ]);
  if (linksError) throw linksError;
  if (briefsError) throw briefsError;

  const taken = new Set<string>();
  for (const link of links ?? []) {
    const campaign = Array.isArray(link.campaigns)
      ? link.campaigns[0]
      : link.campaigns;
    if (campaign?.status === 'published' || link.campaign_id === excludeCampaignId) {
      taken.add(link.brief_id);
    }
  }
  return (briefs ?? []).filter((b) => !taken.has(b.id));
}

export type PublishResult = {
  creators: number;
  assignments_written: number;
  notified: number;
  /** True when the push is deferred to Sunday 8PM EST via notify-scheduled. */
  scheduled: boolean;
  notify_at: string | null;
};

export type PublishDayPlan = {
  /** YYYY-MM-DD the day posts. */
  date: string;
  /** Brief ids in slot order; every creator gets this exact layout. */
  briefIds: string[];
};

/**
 * Day planner publish: only the picked days go out, every creator gets the
 * same layout, and creators are notified right away. Call again later to add
 * more days to the same campaign.
 */
export async function publishCampaignDays(
  campaignId: string,
  days: PublishDayPlan[],
): Promise<PublishResult> {
  const { data, error } = await supabase.functions.invoke('publish-campaign', {
    body: {
      campaign_id: campaignId,
      days: days.map((d) => ({ date: d.date, brief_ids: d.briefIds })),
    },
  });
  if (error) throw await edgeError(error);
  const result = data as Partial<PublishResult> & { error?: string };
  if (result.error) throw new Error(result.error);
  return {
    creators: result.creators ?? 0,
    assignments_written: result.assignments_written ?? 0,
    notified: result.notified ?? 0,
    scheduled: result.scheduled === true,
    notify_at: result.notify_at ?? null,
  };
}

export type PublishedDays = {
  /** Brief ids that already reached creators, any day. */
  briefIds: Set<string>;
  /** Dates (YYYY-MM-DD) that already have assignments. */
  dates: Set<string>;
};

/** What already went out for a campaign, so the day planner can lock it. */
export async function listPublishedCampaignDays(
  campaignId: string,
): Promise<PublishedDays> {
  const { data, error } = await supabase
    .from('assignments')
    .select('brief_id, scheduled_date')
    .eq('campaign_id', campaignId);
  if (error) throw error;
  const briefIds = new Set<string>();
  const dates = new Set<string>();
  for (const row of data ?? []) {
    briefIds.add(row.brief_id);
    if (row.scheduled_date) dates.add(row.scheduled_date);
  }
  return { briefIds, dates };
}

/** Publishes through the deployed publish-campaign function (shuffle + RPC).
 * With onlyReady, only reviewed briefs go out. A startDate schedules the
 * plan from that day and notifies creators immediately. */
export async function publishCampaign(
  campaignId: string,
  options?: { onlyReady?: boolean; startDate?: string },
): Promise<PublishResult> {
  const { data, error } = await supabase.functions.invoke('publish-campaign', {
    body: {
      campaign_id: campaignId,
      ...(options?.onlyReady ? { only_ready: true } : {}),
      ...(options?.startDate ? { start_date: options.startDate } : {}),
    },
  });
  if (error) throw await edgeError(error);
  const result = data as Partial<PublishResult> & { error?: string };
  if (result.error) throw new Error(result.error);
  return {
    creators: result.creators ?? 0,
    assignments_written: result.assignments_written ?? 0,
    notified: result.notified ?? 0,
    scheduled: result.scheduled === true,
    notify_at: result.notify_at ?? null,
  };
}

// ---------------------------------------------------------------------------
// AI review (Agent 4). The admin hits Review in the post editor: brief-review
// runs Tier 1 (deterministic) + Tier 2 (one structural call) + Tier 3 (spoken
// or written) against the editor's current draft and returns checks, scores
// and the Tier 3 verdict. Review never blocks and never edits; the editor
// applies accepted suggestions itself and logs everything on confirm.

/**
 * Client-side Tier 1 re-run at confirm time, so overrides are logged against
 * what is still fired after edits, not against the stale review response.
 */
export function runClientTier1(
  draft: RegenDraftPayload,
  ctx: {
    hashtagBank: string[];
    approvedClaimIds: string[];
    postType: PostTypeShape | null;
  },
): ReviewCheck[] {
  return runTier1Checks(draft, ctx);
}

/** Approved product_features ids, for the client-side plug traceability check. */
export async function listApprovedClaimIds(): Promise<string[]> {
  const { data, error } = await supabase
    .from('product_features')
    .select('id')
    .eq('approved', true);
  if (error) throw error;
  return (data ?? []).map((r) => r.id);
}

/** Rewritten generated lines feed the tenant ban list; generation avoids them. */
export async function appendBannedPhrases(
  companyId: string,
  phrases: string[],
): Promise<void> {
  const cleaned = phrases.map((p) => p.trim()).filter(Boolean);
  if (cleaned.length === 0) return;
  const { data, error } = await supabase
    .from('brand_profiles')
    .select('id, banned_phrases')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const existing = data.banned_phrases ?? [];
  const merged = [...existing, ...cleaned.filter((p) => !existing.includes(p))];
  if (merged.length === existing.length) return;
  const { error: writeError } = await supabase
    .from('brand_profiles')
    .update({ banned_phrases: merged })
    .eq('id', data.id);
  if (writeError) throw writeError;
}

/** The admin approved the post; reviewed_at alone flips the row to complete. */
export async function markBriefComplete(briefId: string): Promise<void> {
  const { error } = await supabase
    .from('briefs')
    .update({
      reviewed_at: new Date().toISOString(),
      review_result: { checks: [] } as unknown as Json,
    })
    .eq('id', briefId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Briefs week list (Agent 5). One Next week card plus finished weeks, with
// the per-week aggregates for the stat pill row. A week runs Monday through
// Sunday of its drop week; a week is fully planned before it starts, so the
// list never shows a live-incomplete state.

export type BriefWeekStatus = 'next' | 'current' | 'done';

/** Every brief runs seven days from its chosen start day. */
export const BRIEF_WEEK_DAYS = 7;

function briefWeekStart(dropDate: string): Date {
  return new Date(`${dropDate}T00:00:00`);
}

function briefWeekAddDays(d: Date, n: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
}

function briefWeekIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** "Aug 17 to 23", or "Jul 27 to Aug 2" across a month boundary. */
export function briefWeekRangeLabel(dropDate: string): string {
  const start = briefWeekStart(dropDate);
  const end = briefWeekAddDays(start, BRIEF_WEEK_DAYS - 1);
  const startMonth = start.toLocaleDateString(undefined, { month: 'short' });
  if (start.getMonth() === end.getMonth()) {
    return `${startMonth} ${start.getDate()} to ${end.getDate()}`;
  }
  const endMonth = end.toLocaleDateString(undefined, { month: 'short' });
  return `${startMonth} ${start.getDate()} to ${endMonth} ${end.getDate()}`;
}

/** Weekday the week ends on: "Sat" or "Saturday". */
export function briefWeekEndsWeekday(dropDate: string, form: 'short' | 'long'): string {
  const end = briefWeekAddDays(briefWeekStart(dropDate), BRIEF_WEEK_DAYS - 1);
  return end.toLocaleDateString(undefined, { weekday: form });
}

/** "opens Monday", from the brief's chosen start day. */
export function briefWeekOpensLabel(dropDate: string): string {
  const weekday = briefWeekStart(dropDate).toLocaleDateString(undefined, {
    weekday: 'long',
  });
  return `opens ${weekday}`;
}

/**
 * Where a campaign week sits relative to today. Drafts are always the next
 * week: a week is fully planned before it starts, so a live week is never
 * incomplete.
 */
export function briefWeekStatus(
  campaign: Pick<Campaign, 'status' | 'drop_date'>,
): { status: BriefWeekStatus; dayOfWeek: number | null } {
  if (campaign.status !== 'published' || campaign.drop_date === null) {
    return { status: 'next', dayOfWeek: null };
  }
  const start = briefWeekStart(campaign.drop_date);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - start.getTime()) / 86400000);
  if (diff < 0) return { status: 'next', dayOfWeek: null };
  if (diff < BRIEF_WEEK_DAYS) return { status: 'current', dayOfWeek: diff + 1 };
  return { status: 'done', dayOfWeek: null };
}

export type BriefWeekStats = {
  creators: number;
  /** Whole-roster earnings per elapsed day, in cents. */
  earnCentsPerDay: number;
  viewsPerDay: number;
  /** Posts posted per creator per elapsed day. */
  postsPerCreatorPerDay: number;
  /** Week totals for archive cards. */
  salesCents: number;
  posts: number;
  views: number;
};

export type BriefWeekSummary = {
  campaign: Campaign;
  /** 1-based, oldest week is 1. */
  weekNumber: number;
  status: BriefWeekStatus;
  /** 1 to 7 while the week is live. */
  dayOfWeek: number | null;
  videoDone: number;
  videoTarget: number;
  slideshowDone: number;
  slideshowTarget: number;
  /** Stamped rows in the week; zero means week setup never ran. */
  rowCount: number;
  /** Present on every non-next week, zeros until data lands. */
  stats: BriefWeekStats | null;
};

type WeekMetricSnapshot = { views: number | null; fetched_at: string | null };

function weekLatestViews(rows: WeekMetricSnapshot[]): number {
  let views = 0;
  let latest = -Infinity;
  for (const row of rows) {
    if (row.fetched_at === null) continue;
    const t = new Date(row.fetched_at).getTime();
    if (t > latest) {
      latest = t;
      views = row.views ?? 0;
    }
  }
  return views;
}

function emptyWeekStats(): BriefWeekStats {
  return {
    creators: 0,
    earnCentsPerDay: 0,
    viewsPerDay: 0,
    postsPerCreatorPerDay: 0,
    salesCents: 0,
    posts: 0,
    views: 0,
  };
}

async function fetchBriefWeekStats(
  campaigns: Campaign[],
  statuses: Map<string, { status: BriefWeekStatus; dayOfWeek: number | null }>,
): Promise<Map<string, BriefWeekStats>> {
  const result = new Map<string, BriefWeekStats>();
  const ranges = campaigns.flatMap((c) => {
    if (c.drop_date === null) return [];
    const start = briefWeekStart(c.drop_date);
    return [
      {
        id: c.id,
        start: briefWeekIso(start),
        end: briefWeekIso(briefWeekAddDays(start, BRIEF_WEEK_DAYS - 1)),
      },
    ];
  });
  if (ranges.length === 0) return result;

  const ids = ranges.map((r) => r.id);
  const companyId = campaigns[0].company_id;
  const minDay = ranges.reduce((m, r) => (r.start < m ? r.start : m), ranges[0].start);
  const maxDay = ranges.reduce((m, r) => (r.end > m ? r.end : m), ranges[0].end);

  const [assignmentsRes, postsRes, conversionsRes, revenueRes] = await Promise.all([
    supabase
      .from('assignments')
      .select('id, campaign_id, creator_id')
      .in('campaign_id', ids),
    supabase
      .from('posts')
      .select(
        'posted_at, post_metrics ( views, fetched_at ), assignments!inner ( campaign_id )',
      )
      .in('assignments.campaign_id', ids)
      .not('posted_at', 'is', null)
      .neq('status', 'failed'),
    supabase
      .from('conversion_daily')
      .select('day, sales_cents')
      .eq('company_id', companyId)
      .is('creator_id', null)
      .gte('day', minDay)
      .lte('day', maxDay),
    supabase
      .from('revenue_events')
      .select('amount_cents, occurred_at')
      .eq('company_id', companyId)
      .gte('occurred_at', `${minDay}T00:00:00`)
      .lte('occurred_at', `${maxDay}T23:59:59`),
  ]);
  if (assignmentsRes.error) throw assignmentsRes.error;
  if (postsRes.error) throw postsRes.error;
  if (conversionsRes.error) throw conversionsRes.error;
  if (revenueRes.error) throw revenueRes.error;

  const creatorsByCampaign = new Map<string, Set<string>>();
  for (const a of assignmentsRes.data ?? []) {
    if (a.campaign_id === null) continue;
    const set = creatorsByCampaign.get(a.campaign_id) ?? new Set<string>();
    set.add(a.creator_id);
    creatorsByCampaign.set(a.campaign_id, set);
  }

  type WeekPostRow = {
    posted_at: string | null;
    post_metrics: WeekMetricSnapshot[];
    assignments: { campaign_id: string | null } | null;
  };
  const postTotals = new Map<string, { posted: number; views: number }>();
  for (const post of (postsRes.data ?? []) as unknown as WeekPostRow[]) {
    const campaignId = post.assignments?.campaign_id;
    if (!campaignId) continue;
    const entry = postTotals.get(campaignId) ?? { posted: 0, views: 0 };
    entry.posted += 1;
    entry.views += weekLatestViews(post.post_metrics);
    postTotals.set(campaignId, entry);
  }

  // Same revenue rule as analytics: conversion_daily once synced, else
  // Noni's own link-attributed revenue_events.
  const revenueByDay = new Map<string, number>();
  const conversions = conversionsRes.data ?? [];
  if (conversions.length > 0) {
    for (const row of conversions) {
      revenueByDay.set(row.day, (revenueByDay.get(row.day) ?? 0) + (row.sales_cents ?? 0));
    }
  } else {
    for (const event of revenueRes.data ?? []) {
      if (event.occurred_at === null) continue;
      const day = briefWeekIso(new Date(event.occurred_at));
      revenueByDay.set(day, (revenueByDay.get(day) ?? 0) + (event.amount_cents ?? 0));
    }
  }

  for (const range of ranges) {
    const days = statuses.get(range.id)?.dayOfWeek ?? 7;
    const creators = creatorsByCampaign.get(range.id)?.size ?? 0;
    const totals = postTotals.get(range.id) ?? { posted: 0, views: 0 };
    let revenueCents = 0;
    for (const [day, cents] of revenueByDay) {
      if (day >= range.start && day <= range.end) revenueCents += cents;
    }
    result.set(range.id, {
      creators,
      earnCentsPerDay: revenueCents / days,
      viewsPerDay: totals.views / days,
      postsPerCreatorPerDay: creators > 0 ? totals.posted / days / creators : 0,
      salesCents: revenueCents,
      posts: totals.posted,
      views: totals.views,
    });
  }
  return result;
}

/** The Briefs list: every stamped or published week, newest first. */
export async function listBriefWeeks(): Promise<BriefWeekSummary[]> {
  const campaigns = await listCampaigns();
  if (campaigns.length === 0) return [];
  const ids = campaigns.map((c) => c.id);

  const numberById = new Map<string, number>();
  [...campaigns]
    .sort((a, b) => ((a.drop_date ?? '') < (b.drop_date ?? '') ? -1 : 1))
    .forEach((c, i) => numberById.set(c.id, i + 1));

  // Lane progress: reviewed or intentionally killed rows count as done.
  const { data: laneLinks, error: laneError } = await supabase
    .from('campaign_briefs')
    .select(
      'campaign_id, briefs!inner ( format, reviewed_at, kill_reason, post_types ( family ) )',
    )
    .in('campaign_id', ids);
  if (laneError) throw laneError;
  type LaneLink = {
    campaign_id: string;
    briefs: {
      format: string;
      reviewed_at: string | null;
      kill_reason: string | null;
      post_types: { family: string } | null;
    } | null;
  };
  const laneDone = new Map<string, { video: number; slideshow: number }>();
  const rowCounts = new Map<string, number>();
  for (const link of (laneLinks ?? []) as unknown as LaneLink[]) {
    rowCounts.set(link.campaign_id, (rowCounts.get(link.campaign_id) ?? 0) + 1);
    const b = link.briefs;
    if (!b || (b.reviewed_at === null && b.kill_reason === null)) continue;
    const family = b.post_types?.family ?? b.format;
    const entry = laneDone.get(link.campaign_id) ?? { video: 0, slideshow: 0 };
    if (family === 'photo_carousel') entry.slideshow += 1;
    else entry.video += 1;
    laneDone.set(link.campaign_id, entry);
  }

  const statuses = new Map(
    campaigns.map((c) => [c.id, briefWeekStatus(c)] as const),
  );
  const statsById = await fetchBriefWeekStats(
    campaigns.filter((c) => statuses.get(c.id)?.status !== 'next'),
    statuses,
  );

  return campaigns.map((campaign) => {
    const where = statuses.get(campaign.id) ?? {
      status: 'next' as const,
      dayOfWeek: null,
    };
    const done = laneDone.get(campaign.id) ?? { video: 0, slideshow: 0 };
    return {
      campaign,
      weekNumber: numberById.get(campaign.id) ?? campaigns.length,
      status: where.status,
      dayOfWeek: where.dayOfWeek,
      videoDone: done.video,
      videoTarget: campaign.video_target ?? 20,
      slideshowDone: done.slideshow,
      slideshowTarget: campaign.slideshow_target ?? 10,
      rowCount: rowCounts.get(campaign.id) ?? 0,
      stats:
        where.status === 'next'
          ? null
          : (statsById.get(campaign.id) ?? emptyWeekStats()),
    };
  });
}

export type WeekPostItem = {
  postId: string;
  assignmentId: string | null;
  title: string;
  creatorName: string;
  format: BriefFormat;
  /** e.g. "Jul 24". */
  when: string;
  /** Posted calendar day YYYY-MM-DD. */
  postedDay: string;
  views: number;
  salesCents: number;
};

/** Posts made from a published week, newest first, for the week summary. */
export async function listWeekPosts(campaignId: string): Promise<WeekPostItem[]> {
  const { data, error } = await supabase
    .from('posts')
    .select(
      `id, posted_at,
       post_metrics ( views, fetched_at ),
       assignments!inner ( id, campaign_id, task_id, company_id, briefs:brief_id ( title, format ), profiles:creator_id ( full_name ) )`,
    )
    .eq('assignments.campaign_id', campaignId)
    .not('posted_at', 'is', null)
    .neq('status', 'failed')
    .order('posted_at', { ascending: false });
  if (error) throw error;
  type Row = {
    id: string;
    posted_at: string | null;
    post_metrics: WeekMetricSnapshot[];
    assignments: {
      id: string;
      task_id: string | null;
      company_id: string;
      briefs: { title: string | null; format: string | null } | null;
      profiles: { full_name: string | null } | null;
    } | null;
  };
  const rows = (data ?? []) as unknown as Row[];
  const companyId = rows[0]?.assignments?.company_id;
  const salesByAssignment = new Map<string, number>();
  const salesByTask = new Map<string, number>();
  if (companyId) {
    const { data: events, error: eventsError } = await supabase
      .from('revenue_events')
      .select('amount_cents, attribution_links(task_id, assignment_id)')
      .eq('company_id', companyId);
    if (eventsError) throw eventsError;
    for (const row of events ?? []) {
      const link = Array.isArray(row.attribution_links)
        ? row.attribution_links[0]
        : row.attribution_links;
      const cents = row.amount_cents ?? 0;
      if (link?.assignment_id) {
        salesByAssignment.set(
          link.assignment_id,
          (salesByAssignment.get(link.assignment_id) ?? 0) + cents,
        );
      } else if (link?.task_id) {
        salesByTask.set(link.task_id, (salesByTask.get(link.task_id) ?? 0) + cents);
      }
    }
  }
  return rows.map((row) => {
    const postedAt = row.posted_at;
    const postedDay =
      postedAt === null ? '' : briefWeekIso(new Date(postedAt));
    const assignmentId = row.assignments?.id ?? null;
    const taskId = row.assignments?.task_id ?? null;
    const salesCents =
      (assignmentId ? salesByAssignment.get(assignmentId) ?? 0 : 0) +
      (taskId ? salesByTask.get(taskId) ?? 0 : 0);
    return {
      postId: row.id,
      assignmentId,
      title: row.assignments?.briefs?.title ?? 'Post',
      creatorName: row.assignments?.profiles?.full_name ?? 'Creator',
      format:
        row.assignments?.briefs?.format === 'photo_carousel'
          ? 'photo_carousel'
          : 'video',
      when:
        postedAt === null
          ? ''
          : new Date(postedAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            }),
      postedDay,
      views: weekLatestViews(row.post_metrics),
      salesCents,
    };
  });
}

export type CampaignManager = {
  id: string;
  name: string;
};

/** Campaign managers and the company admin on this account. */
export async function listCampaignManagers(
  companyId: string,
): Promise<CampaignManager[]> {
  const { data, error } = await supabase
    .from('company_roster')
    .select('id, full_name')
    .eq('company_id', companyId)
    .in('member_role', ['campaign_manager', 'company_admin'])
    .order('full_name');
  if (error) throw error;
  return (data ?? []).map((p) => ({
    id: p.id ?? '',
    name: p.full_name?.trim() || 'Manager',
  }));
}

// ---------------------------------------------------------------------------
// Briefs redesign (slideshow and reel): kinds, slides, story, freestyle.
// The week is still a campaigns row and a slot is a stamped campaign_briefs
// row; these helpers read and write the new briefs columns from migration 117.
// DB format stays 'video' | 'photo_carousel'; the UI speaks 'reel' | 'slideshow'.

export type BriefMediaFormat = 'slideshow' | 'reel';
export type BriefKind = 'handheld' | 'story' | 'open';
export type BriefStatus = 'draft' | 'ready' | 'archived';
export type SlideRole = 'cover' | 'point' | 'cta';

/** Text box position as fractions of the slide: center x, center y, width. */
export type SlideBox = { x: number; y: number; w: number };

export type SlideTextStyle = {
  size?: number;
  align?: 'left' | 'center' | 'right';
  /** outline = outlined letters, box = solid box, soft = translucent box. */
  bg?: 'none' | 'box' | 'outline' | 'soft';
  /** Letter color. */
  color?: string;
  /** Box fill when bg is box; the letter color picks a readable ink by default. */
  bgColor?: string;
  font?: string;
};

/** An extra text box on a slide, beyond the main one. */
/** A styled run inside one text box (SSCanvas spans): chars [start, end) get this color. */
export type TextSpan = { start: number; end: number; color?: string };
export type SlideExtra = { id: string; text: string; box: SlideBox; tstyle?: SlideTextStyle; spans?: TextSpan[] };
/** A photo sticker on a slide: storage path or URL plus its box (w is width as a fraction). */
export type SlidePic = { id: string; src: string; box: SlideBox };

export type BriefSlide = {
  role: SlideRole;
  /** On-screen text. For reels this is the point label. */
  text: string;
  /** Shot direction for slideshows; the "say" line for reels. */
  shot: string;
  /** Library feature whose screenshot sits on the slide, usually the CTA. */
  inset_feature_id: string | null;
  box?: SlideBox;
  inset_box?: SlideBox;
  box_ig?: SlideBox;
  inset_box_ig?: SlideBox;
  /** Per word color on the main text box. */
  spans?: TextSpan[];
  tstyle?: SlideTextStyle;
  extras?: SlideExtra[];
  pics?: SlidePic[];
  /** CTA slide only: where every creator's CTA goes (after_hook, end) or any, where the creator places it. */
  place?: CtaPlacement;
};

/**
 * Where the CTA lands: locked right after the hook (cover), locked at the
 * very end, or any, where each creator places it.
 */
export type CtaPlacement = 'after_hook' | 'end' | 'any';

export function isCtaPlacement(v: unknown): v is CtaPlacement {
  return v === 'after_hook' || v === 'end' || v === 'any';
}

/**
 * The CTA placement of a brief: the CTA slide's place, else the Story
 * setting saved before slides carried it, else any (the creator places it).
 */
export function ctaPlaceOf(brief: { slides: Pick<BriefSlide, 'role' | 'place'>[]; story?: Pick<StorySettings, 'ctaAt'> | null }): CtaPlacement {
  return brief.slides.find((s) => s.role === 'cta')?.place ?? brief.story?.ctaAt ?? 'any';
}
export type StorySettings = { theme: string; beats: string[]; min: number; max: number; ctaAt?: CtaPlacement };
export type MustHave = { id: string; label: string; on: boolean };
export type OpenSettings = { prompt: string; must: MustHave[]; min?: number; max?: number };

export type WeekBrief = {
  id: string;
  companyId: string;
  format: BriefMediaFormat;
  kind: BriefKind;
  postTypeId: string | null;
  postTypeKey: string | null;
  postTypeName: string | null;
  title: string;
  caption: string;
  searchTerm: string;
  hashtags: string[];
  slides: BriefSlide[];
  story: StorySettings | null;
  open: OpenSettings | null;
  cta: { text: string; featureId: string | null };
  creatorNote: string | null;
  status: BriefStatus;
};

/** One numbered slot in a week lane. brief is null while the slot is empty. */
export type WeekSlot = {
  index: number;
  briefId: string;
  format: BriefMediaFormat;
  brief: WeekBrief | null;
};

export type WeekLanes = {
  campaign: Campaign;
  slideshow: WeekSlot[];
  reel: WeekSlot[];
};

export function toMediaFormat(format: string): BriefMediaFormat {
  return format === 'photo_carousel' ? 'slideshow' : 'reel';
}

export function toBriefFormat(format: BriefMediaFormat): BriefFormat {
  return format === 'slideshow' ? 'photo_carousel' : 'video';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseBox(value: unknown): SlideBox | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, w } = value;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number') return undefined;
  return { x, y, w };
}

function parseTextStyle(value: unknown): SlideTextStyle | undefined {
  if (!isRecord(value)) return undefined;
  const out: SlideTextStyle = {};
  if (typeof value.size === 'number') out.size = value.size;
  if (value.align === 'left' || value.align === 'center' || value.align === 'right') out.align = value.align;
  if (value.bg === 'none' || value.bg === 'box' || value.bg === 'outline' || value.bg === 'soft') out.bg = value.bg;
  if (typeof value.color === 'string') out.color = value.color;
  if (typeof value.bgColor === 'string') out.bgColor = value.bgColor;
  if (typeof value.font === 'string') out.font = value.font;
  return out;
}

/** Pure: valid, in range color spans only. */
export function parseSpans(value: unknown, length: number): TextSpan[] {
  if (!Array.isArray(value)) return [];
  const out: TextSpan[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.start !== 'number' || typeof raw.end !== 'number') continue;
    const start = Math.max(0, Math.floor(raw.start));
    const end = Math.min(length, Math.floor(raw.end));
    if (end <= start) continue;
    const span: TextSpan = { start, end };
    if (typeof raw.color === 'string') span.color = raw.color;
    out.push(span);
  }
  return out;
}

function parseExtras(value: unknown): SlideExtra[] {
  if (!Array.isArray(value)) return [];
  const out: SlideExtra[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') continue;
    const box = parseBox(raw.box);
    if (!box) continue;
    const extra: SlideExtra = { id: raw.id, text: raw.text, box };
    const tstyle = parseTextStyle(raw.tstyle);
    if (tstyle) extra.tstyle = tstyle;
    const spans = parseSpans(raw.spans, raw.text.length);
    if (spans.length) extra.spans = spans;
    out.push(extra);
  }
  return out;
}

function parsePics(value: unknown): SlidePic[] {
  if (!Array.isArray(value)) return [];
  const out: SlidePic[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.src !== 'string') continue;
    const box = parseBox(raw.box);
    if (!box) continue;
    out.push({ id: raw.id, src: raw.src, box });
  }
  return out;
}

export function parseSlides(json: Json | null | undefined): BriefSlide[] {
  if (!Array.isArray(json)) return [];
  const out: BriefSlide[] = [];
  for (const raw of json) {
    if (!isRecord(raw)) continue;
    const role = raw.role === 'cover' || raw.role === 'point' || raw.role === 'cta' ? raw.role : null;
    if (!role) continue;
    const slide: BriefSlide = {
      role,
      text: typeof raw.text === 'string' ? raw.text : '',
      shot: typeof raw.shot === 'string' ? raw.shot : '',
      inset_feature_id: typeof raw.inset_feature_id === 'string' ? raw.inset_feature_id : null,
    };
    const box = parseBox(raw.box);
    const insetBox = parseBox(raw.inset_box);
    const boxIg = parseBox(raw.box_ig);
    const insetBoxIg = parseBox(raw.inset_box_ig);
    const tstyle = parseTextStyle(raw.tstyle);
    const extras = parseExtras(raw.extras);
    const pics = parsePics(raw.pics);
    if (extras.length) slide.extras = extras;
    if (pics.length) slide.pics = pics;
    if (box) slide.box = box;
    if (insetBox) slide.inset_box = insetBox;
    if (boxIg) slide.box_ig = boxIg;
    if (insetBoxIg) slide.inset_box_ig = insetBoxIg;
    if (tstyle) slide.tstyle = tstyle;
    const spans = parseSpans(raw.spans, slide.text.length);
    if (spans.length) slide.spans = spans;
    if (role === 'cta' && isCtaPlacement(raw.place)) slide.place = raw.place;
    out.push(slide);
  }
  return out;
}

export function parseStory(json: Json | null | undefined): StorySettings | null {
  if (!isRecord(json)) return null;
  const beats = Array.isArray(json.beats)
    ? json.beats.filter((b): b is string => typeof b === 'string')
    : [];
  return {
    theme: typeof json.theme === 'string' ? json.theme : '',
    beats,
    min: typeof json.min === 'number' ? json.min : 2,
    max: typeof json.max === 'number' ? json.max : 10,
    ...(isCtaPlacement(json.ctaAt) ? { ctaAt: json.ctaAt } : {}),
  };
}

export function parseOpen(json: Json | null | undefined): OpenSettings | null {
  if (!isRecord(json)) return null;
  const must: MustHave[] = [];
  if (Array.isArray(json.must)) {
    for (const raw of json.must) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.label !== 'string') continue;
      must.push({ id: raw.id, label: raw.label, on: raw.on === true });
    }
  }
  const out: OpenSettings = { prompt: typeof json.prompt === 'string' ? json.prompt : '', must };
  if (typeof json.min === 'number') out.min = json.min;
  if (typeof json.max === 'number') out.max = json.max;
  return out;
}

function parseStatus(value: string | null | undefined): BriefStatus {
  return value === 'ready' || value === 'archived' ? value : 'draft';
}

function parseKind(value: string | null | undefined): BriefKind | null {
  return value === 'handheld' || value === 'story' || value === 'open' ? value : null;
}

/** Pure: a briefs row (with its post type) to the redesign shape, or null while the slot is empty. */
export function weekBriefFromRow(row: BriefWithType): WeekBrief | null {
  const kind = parseKind(row.kind);
  if (!kind) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    format: toMediaFormat(row.format),
    kind,
    postTypeId: row.post_type_id,
    postTypeKey: row.post_types?.key ?? null,
    postTypeName: row.post_types?.label ?? null,
    title: row.title === PLACEHOLDER_BRIEF_TITLE ? '' : row.title,
    caption: row.caption ?? '',
    searchTerm: row.search_phrase ?? '',
    hashtags: row.hashtags ?? [],
    slides: parseSlides(row.slides),
    story: parseStory(row.story),
    open: parseOpen(row.open),
    cta: { text: row.cta ?? '', featureId: row.cta_feature_id },
    creatorNote: row.creator_note,
    status: parseStatus(row.status),
  };
}

/** Pure: the stamped rows of a week split into two numbered lanes. */
export function weekLanesFromItems(campaign: Campaign, items: CampaignBriefItem[]): WeekLanes {
  const lanes: WeekLanes = { campaign, slideshow: [], reel: [] };
  for (const item of items) {
    if (item.briefs.archived_at) continue;
    const format = toMediaFormat(item.briefs.format);
    const lane = lanes[format];
    lane.push({
      index: lane.length,
      briefId: item.briefs.id,
      format,
      brief: weekBriefFromRow(item.briefs),
    });
  }
  return lanes;
}

export async function listWeekLanes(campaignId: string): Promise<WeekLanes> {
  const [campaign, items] = await Promise.all([getCampaign(campaignId), listCampaignBriefs(campaignId)]);
  if (!campaign) throw new Error('Week not found');
  return weekLanesFromItems(campaign, items);
}

export async function listWeekSlots(campaignId: string, format: BriefMediaFormat): Promise<WeekSlot[]> {
  const lanes = await listWeekLanes(campaignId);
  return lanes[format];
}

/** "Week 2" style number: weeks since the company's first week, 1 based. */
export async function weekNumber(campaign: Campaign): Promise<number> {
  const { count, error } = await supabase
    .from('campaigns')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', campaign.company_id)
    .not('drop_date', 'is', null)
    .lte('drop_date', campaign.drop_date ?? '9999-12-31');
  if (error) throw error;
  return Math.max(1, count ?? 1);
}

/** Structurally matches PostTypeCopy in lib/brief-copy.ts. */
export type PostTypeSpec = {
  key: string;
  name: string;
  format: BriefMediaFormat;
  minPoints: number;
  maxPoints: number;
  clipStructure: 'hook_points_outro' | 'single_clip' | 'slide_per_point';
};

/** The company's post_types row for a key, created from the spec when missing. */
export async function resolvePostTypeId(companyId: string, spec: PostTypeSpec): Promise<string> {
  const { data: existing, error } = await supabase
    .from('post_types')
    .select('id')
    .eq('company_id', companyId)
    .eq('key', spec.key)
    .maybeSingle();
  if (error) throw error;
  if (existing) return existing.id;
  const { data: created, error: insertError } = await supabase
    .from('post_types')
    .insert({
      company_id: companyId,
      key: spec.key,
      label: spec.name,
      family: toBriefFormat(spec.format),
      min_points: spec.minPoints,
      max_points: spec.maxPoints,
      clip_structure: spec.clipStructure,
      requires_plug: spec.clipStructure !== 'single_clip',
      requires_credential: false,
      sort_order: 100,
    })
    .select('id')
    .single();
  if (insertError) throw insertError;
  return created.id;
}

export type WeekBriefInput = {
  kind: BriefKind;
  postTypeId: string | null;
  title: string;
  caption: string;
  searchTerm: string;
  hashtags: string[];
  slides: BriefSlide[];
  story: StorySettings | null;
  open: OpenSettings | null;
  cta: { text: string; featureId: string | null };
  creatorNote: string | null;
};

function slidesToJson(slides: BriefSlide[]): Json[] {
  return slides.map((s) => {
    const out: Record<string, Json> = {
      role: s.role,
      text: s.text,
      shot: s.shot,
      inset_feature_id: s.inset_feature_id,
    };
    if (s.box) out.box = s.box;
    if (s.inset_box) out.inset_box = s.inset_box;
    if (s.box_ig) out.box_ig = s.box_ig;
    if (s.inset_box_ig) out.inset_box_ig = s.inset_box_ig;
    if (s.tstyle) out.tstyle = { ...s.tstyle } as Json;
    if (s.spans?.length) out.spans = s.spans.map((sp) => ({ ...sp }) as Json);
    if (s.extras?.length) out.extras = s.extras.map((e) => ({ ...e }) as Json);
    if (s.pics?.length) out.pics = s.pics.map((p) => ({ ...p }) as Json);
    if (s.role === 'cta' && s.place) out.place = s.place;
    return out;
  });
}

function weekBriefPatch(input: WeekBriefInput, status: BriefStatus) {
  return {
    // Publishing (week-plan and publish-campaign) treats reviewed_at as "complete".
    reviewed_at: status === 'ready' ? new Date().toISOString() : null,
    kind: input.kind,
    post_type_id: input.postTypeId,
    title: input.title.trim() || PLACEHOLDER_BRIEF_TITLE,
    caption: input.caption || null,
    search_phrase: input.searchTerm || null,
    hashtags: input.hashtags,
    slides: slidesToJson(input.slides),
    story: input.story ? ({ ...input.story } as Json) : null,
    open: input.open ? ({ prompt: input.open.prompt, must: input.open.must, min: input.open.min ?? null, max: input.open.max ?? null } as Json) : null,
    cta: input.cta.text || null,
    cta_feature_id: input.cta.featureId,
    creator_note: input.creatorNote,
    status,
  };
}

/** Save the editor state into the slot's brief row, keeping it a draft. */
export async function saveWeekBrief(briefId: string, input: WeekBriefInput): Promise<void> {
  const { error } = await supabase.from('briefs').update(weekBriefPatch(input, 'draft')).eq('id', briefId);
  if (error) throw error;
}

/** "Add to week": save and mark the brief ready so the slot shows as filled. */
export async function addBriefToWeek(briefId: string, input: WeekBriefInput): Promise<void> {
  const { error } = await supabase.from('briefs').update(weekBriefPatch(input, 'ready')).eq('id', briefId);
  if (error) throw error;
}

/** Empty a slot again: the row stays in the week with every redesign field cleared. */
export async function clearWeekSlot(briefId: string): Promise<void> {
  const { error } = await supabase
    .from('briefs')
    .update({
      kind: null,
      post_type_id: null,
      title: PLACEHOLDER_BRIEF_TITLE,
      caption: null,
      search_phrase: null,
      hashtags: [],
      slides: [],
      story: null,
      open: null,
      cta: null,
      cta_feature_id: null,
      creator_note: null,
      reviewed_at: null,
      status: 'draft',
    })
    .eq('id', briefId);
  if (error) throw error;
}

export async function getWeekBrief(briefId: string): Promise<WeekBrief | null> {
  const row = await getBrief(briefId);
  return row ? weekBriefFromRow(row) : null;
}

/** A creator's assignment with its brief in the redesign shape. */
export type CreatorBriefItem = {
  assignmentId: string;
  scheduledDate: string;
  slotIndex: number;
  status: Database['public']['Tables']['assignments']['Row']['status'];
  brief: WeekBrief;
};

type AssignmentWithTypedBrief = Database['public']['Tables']['assignments']['Row'] & {
  briefs: BriefWithType;
};

/** Pure: keep only assignments whose brief has a kind, oldest slot first. */
/**
 * Pure: this creator's own wording of the slides (assignments.slides_variant,
 * written by vary-copy at publish) laid over the brief, so no two accounts
 * post the same on-screen text. Missing or mismatched variants keep the brief.
 */
export function applySlidesVariant(brief: WeekBrief, variant: unknown): WeekBrief {
  if (!Array.isArray(variant) || variant.length !== brief.slides.length) return brief;
  const slides = brief.slides.map((s, i) => {
    const v: unknown = variant[i];
    const text = v && typeof v === 'object' ? (v as { text?: unknown }).text : null;
    return typeof text === 'string' && text.trim() ? { ...s, text } : s;
  });
  const cover = slides.find((s) => s.role === 'cover');
  const cta = slides.find((s) => s.role === 'cta');
  return {
    ...brief,
    slides,
    // Story and Long text read the cover from the title.
    title: brief.kind === 'story' && cover?.text ? cover.text : brief.title,
    cta: cta ? { ...brief.cta, text: cta.text } : brief.cta,
  };
}

export function creatorBriefItems(rows: AssignmentWithTypedBrief[]): CreatorBriefItem[] {
  const out: CreatorBriefItem[] = [];
  for (const row of rows) {
    const base = weekBriefFromRow(row.briefs);
    if (!base) continue;
    const brief = applySlidesVariant(base, (row as { slides_variant?: unknown }).slides_variant);
    out.push({
      assignmentId: row.id,
      scheduledDate: row.scheduled_date,
      slotIndex: row.slot_index,
      status: row.status,
      brief,
    });
  }
  return out.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.slotIndex - b.slotIndex);
}

/** The creator's briefs for one day (YYYY-MM-DD in America/New_York). */
export async function listCreatorBriefsForDay(params: {
  companyId: string;
  creatorId: string;
  day: string;
}): Promise<CreatorBriefItem[]> {
  const { data, error } = await supabase
    .from('assignments')
    .select('*, briefs:brief_id (*, post_types(*))')
    .eq('company_id', params.companyId)
    .eq('creator_id', params.creatorId)
    .eq('scheduled_date', params.day)
    .order('slot_index', { ascending: true });
  if (error) throw error;
  return creatorBriefItems((data ?? []) as unknown as AssignmentWithTypedBrief[]);
}

export async function getCreatorBriefItem(params: {
  companyId: string;
  assignmentId: string;
}): Promise<CreatorBriefItem | null> {
  const { data, error } = await supabase
    .from('assignments')
    .select('*, briefs:brief_id (*, post_types(*))')
    .eq('company_id', params.companyId)
    .eq('id', params.assignmentId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return creatorBriefItems([data as unknown as AssignmentWithTypedBrief])[0] ?? null;
}
