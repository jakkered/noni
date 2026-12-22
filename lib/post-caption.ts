/**
 * A post's caption. Every post gets its own from the post-caption function:
 * written from what the post says, different from every other creator's,
 * never an ad. The app asks for one when a post is ready to send, lets the
 * creator ask for another or type their own, and the server checks it again
 * before anything is published.
 */
import type { EditDocument } from './edit-document';
import { supabase } from './supabase';

export type CaptionHints = { onScreen?: string[]; said?: string };

const runs = new Map<string, Promise<string>>();
const saves = new Map<string, { text: string; done: Promise<void> }>();
/** The last caption each post was given, so the send sheet opens with it already there. */
const known = new Map<string, string>();

export function knownCaption(assignmentId: string): string {
  return saves.get(assignmentId)?.text ?? known.get(assignmentId) ?? '';
}

/**
 * Asks for the post's caption ahead of time (the editor opening), so it is written by the time the creator sends.
 * Does nothing when one is already known or on its way. Never throws.
 */
export function prewarmPostCaption(assignmentId: string, hints?: CaptionHints): void {
  if (!assignmentId || knownCaption(assignmentId) || runs.has(`${assignmentId}:get`)) return;
  void writePostCaption(assignmentId, { hints }).catch(() => undefined);
}

/** How many hashtags a caption may carry. */
export const MAX_TAGS = 8;

/** Keep long copy and deliberate line breaks in the send sheet. Offsets are into the original untrimmed field. */
export function captionPages(body: string, width: number): { start: number; text: string }[] {
  const pages: { start: number; text: string }[] = [];
  const columns = Math.max(12, Math.floor(width / 8));
  let start = 0;
  let used = 0;
  let rows = 1;
  let at = 0;
  for (const token of body.match(/[^\s]+|\s/gu) ?? []) {
    const letters = Array.from(token);
    if (used && used + letters.length > columns && token.trim()) {
      rows++;
      used = 0;
    }
    for (const char of letters) {
      if (used >= columns) {
        rows++;
        used = 0;
      }
      if (rows > 4) {
        pages.push({ start, text: body.slice(start, at) });
        start = at;
        rows = 1;
      }
      if (char === '\n') { rows++; used = 0; }
      else used++;
      at += char.length;
    }
  }
  pages.push({ start, text: body.slice(start) });
  return pages;
}

/** One hashtag without its "#": lower case letters, digits and underscores, or '' when nothing is left. */
export function cleanTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 30);
}

/** A caption as the words and its hashtags (without "#"), in order, each once. */
export function splitCaption(caption: string): { body: string; tags: string[] } {
  const tags: string[] = [];
  for (const m of caption.match(/#[\p{L}\p{N}_]+/gu) ?? []) {
    const t = cleanTag(m);
    if (t && !tags.includes(t)) tags.push(t);
  }
  return { body: caption.replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim(), tags };
}

/** The caption as it is posted: the words, then the hashtags. */
export function joinCaption(body: string, tags: string[]): string {
  return [body.trim(), tags.map((t) => `#${t}`).join(' ')].filter(Boolean).join(' ');
}

/**
 * The post's caption: the one it has, or a new one. `again` always writes a
 * new one. Throws with a line to show when none could be written.
 */
export function writePostCaption(assignmentId: string, opts: { again?: boolean; hints?: CaptionHints } = {}): Promise<string> {
  const key = `${assignmentId}:${opts.again ? 'again' : 'get'}`;
  const hit = runs.get(key);
  if (hit) return hit;
  const before = knownCaption(assignmentId);
  const run = supabase.functions
    .invoke<{ caption?: string; error?: string }>('post-caption', {
      body: { assignment_id: assignmentId, again: opts.again === true, on_screen: opts.hints?.onScreen ?? [], said: opts.hints?.said ?? '' },
      timeout: 70_000,
    })
    .then(async ({ data, error }) => {
      const caption = typeof data?.caption === 'string' ? data.caption.trim() : '';
      if (!error && caption) {
        const latest = knownCaption(assignmentId);
        if (latest !== before) return latest;
        known.set(assignmentId, caption);
        return caption;
      }
      // A refused call carries the server's line in its body, not in data.
      const ctx = (error as { context?: { json?: () => Promise<unknown> } } | null)?.context;
      const body = typeof ctx?.json === 'function' ? ((await ctx.json().catch(() => null)) as { error?: unknown } | null) : null;
      const said = typeof body?.error === 'string' ? body.error : typeof data?.error === 'string' ? data.error : '';
      throw new Error(said && said !== 'not found' && said !== 'unauthorized' ? said : 'Could not write a caption. Try again.');
    })
    .finally(() => runs.delete(key));
  runs.set(key, run);
  return run;
}

/** Keep blur, quick tag changes and Send in order. Identical overlapping writes share one request. */
export function savePostCaption(assignmentId: string, companyId: string, caption: string): Promise<void> {
  const text = caption.trim();
  const pending = saves.get(assignmentId);
  if (pending?.text === text) return pending.done;
  const save = async () => {
    if (pending) await pending.done.catch(() => undefined);
    const { error } = await supabase.from('assignments').update({ caption: text || null }).eq('id', assignmentId).eq('company_id', companyId);
    if (error) throw error;
    if (text) known.set(assignmentId, text);
    else known.delete(assignmentId);
  };
  const done = save().finally(() => {
    if (saves.get(assignmentId)?.done === done) saves.delete(assignmentId);
  });
  saves.set(assignmentId, { text, done });
  return done;
}

/** What a post in the editor says, for the caption writer: the words on screen and the lines the creator reads. */
export function captionHints(doc: EditDocument | null | undefined, scripts?: Record<string, string> | null): CaptionHints {
  const onScreen: string[] = [];
  if (doc?.format === 'video') for (const o of doc.overlays) if (o.kind === 'text' && o.text.trim()) onScreen.push(o.text.trim());
  if (doc?.format === 'slideshow') for (const s of doc.slides) for (const b of s.boxes) if (b.text.trim()) onScreen.push(b.text.trim());
  const said = Object.values(scripts ?? {}).map((t) => t.trim()).filter(Boolean).join(' ');
  return { onScreen: onScreen.slice(0, 20), said: said.slice(0, 2000) };
}
