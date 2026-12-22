// Fill in with AI for the v2 Create flow: a guided post (hook and points or
// slides, on-screen text, shot direction, caption, hashtags, search phrase),
// an outline (title and notes) or title ideas. The writing is done by the
// brief engine (_shared/ai/briefEngine.ts) from the company brain; this file
// is auth, the request body and the response the app reads.
import { adminClient, authenticate, handleCors, jsonResponse, streamJsonResponse } from '../_shared/wp8.ts';
import { readInstagramCaption } from '../_shared/instagramCaption.ts';
import { aiCompany } from '../_shared/ai/spend.ts';
import { askBrief, tidyAnswers, writeBrief } from '../_shared/ai/briefEngine.ts';
import type { BriefMode, BriefType } from '../_shared/ai/contracts.ts';

type Body = {
  mode?: BriefMode | 'questions';
  answers?: unknown;
  /** 'auto' with a link: the reference post decides the kind of brief. */
  type?: BriefType | 'auto';
  title?: string;
  link?: string;
  linkNotes?: string;
  captionOnly?: boolean;
  notes?: string;
  typed?: string;
  company_id?: string;
};

const MODES: BriefMode[] = ['guided', 'outline', 'titles', 'long_text'];
const TYPES: BriefType[] = ['Talking Head', 'Long Text', 'Slideshow', 'Greenscreen'];
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined);

Deno.serve(async (req) => {
  const pre = handleCors(req);
  if (pre) return pre;
  const admin = adminClient();
  const caller = await authenticate(req, admin);
  if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
  const body = ((await req.json().catch(() => null)) ?? {}) as Body;
  // Noni's own quality runs come in with the cron secret and name the company.
  const companyId = caller.kind === 'cron' ? (text(body.company_id, 36) ?? null) : caller.companyId;
  if (caller.kind === 'user' && caller.role !== 'campaign_manager') return jsonResponse({ error: 'forbidden' }, 403);
  if (!companyId) return jsonResponse({ error: 'no active company' }, 400);
  aiCompany(companyId);

  const mode: BriefMode = MODES.includes(body.mode as BriefMode) ? (body.mode as BriefMode) : 'guided';
  const type: BriefType = TYPES.includes(body.type as BriefType) ? (body.type as BriefType) : 'Talking Head';

  // The questions the manager taps through before the brief is written: one
  // fast call, answered as plain JSON.
  if (body.mode === 'questions') {
    const asked = await askBrief(admin, { companyId, type, title: text(body.title, 300), notes: text(body.notes, 2000) });
    return jsonResponse(asked);
  }

  // A guided brief runs several model steps and can pass a minute. The app's
  // native fetch drops a connection that is silent for 60 s on iOS, so the
  // response trickles whitespace until the brief is ready. Failures come back
  // in the body as { error }, which the client already throws on.
  return streamJsonResponse(async () => {
    // Only an explicit manual choice. Never let caption metadata stand in for video analysis.
    const captionOnly = body.captionOnly === true && mode === 'guided' && caller.kind === 'user';
    const caption = captionOnly ? await readInstagramCaption(text(body.link, 600) ?? '') : null;
    if (captionOnly && !caption) return { error: "Couldn't read the caption." };
    const result = await writeBrief(admin, {
      companyId,
      mode,
      type: !captionOnly && body.type === 'auto' && text(body.link, 600)?.trim() ? 'auto' : type,
      referenceCaption: caption ?? undefined,
      title: text(body.title, 300),
      link: text(body.link, 600),
      linkNotes: text(body.linkNotes, 1000),
      // A pasted link with nothing else asked: that post, as it is, with this company's plug.
      copy: !captionOnly && body.type === 'auto' && !!text(body.link, 600)?.trim() && !text(body.title, 300)?.trim(),
      notes: text(body.notes, 2000),
      typed: text(body.typed, 300),
      answers: tidyAnswers(body.answers),
      userId: caller.kind === 'user' ? (caller.userId ?? null) : null,
    });
    if ('titles' in result) return { titles: result.titles };

    // The engine always writes. What it would have liked to know is queued
    // for Noni's team and never shown to the manager.
    if (mode === 'outline') {
      return ({
        title: result.title,
        notes: result.notes,
        phrase: result.phrase,
        angle: result.angle,
        hooks: result.hooks,
        kill_reason: null,
        questions: [],
        reference_note: result.reference_note ?? null,
        type: result.type ?? type,
      });
    }
    return ({
      title: result.title,
      phrase: result.phrase,
      // say, onScreen and cta are what the app reads today; shot,
      // demo_moment_id and claim_ids are new.
      clips: result.clips,
      caption: result.caption,
      tags: result.tags,
      outline_note: result.outline_note ?? '',
      angle: result.angle,
      hooks: result.hooks,
      kill_reason: null,
      questions: [],
      reference_note: result.reference_note ?? null,
      warnings: result.warnings ?? [],
      caption_only: captionOnly,
      type: result.type ?? type,
    });
  });
});
