import { classicWidth } from './classic-metrics';
import type { OverlayCrop } from './edit-document';
/**
 * The v2 Briefs library model (BRIEFS.md section 6). A Brief is anything the
 * campaign manager saves for creators: a Guided template (clips, sound,
 * notes) or an Outline (title and notes). Posts match a brief by title until
 * the creator flows write `briefId`.
 */

export type BriefKind = 'Guided' | 'Outline';
export type BriefType = 'Talking Head' | 'Long Text' | 'Slideshow' | 'Greenscreen';
export const BRIEF_TYPES: readonly BriefType[] = ['Talking Head', 'Long Text', 'Slideshow', 'Greenscreen'];

export type AudioMode = 'none' | 'pick' | 'creator' | null;
export type AudioTrack = {
  id: string;
  title: string;
  artist: string;
  dur: number;
  cover?: string | null;
  /** Instagram audio id when the track came from the Audio API; attached at Reel publish. */
  igAudioId?: string | null;
  /** A file the editor can play and mix; null when only the platform can attach it. */
  url?: string | null;
  previewUrl?: string | null;
};
/** A sound on a post: the track, where it starts in seconds and the mix (0 to 100). */
export type PostAudio = { track: AudioTrack; start: number; vol: number; voice: number };
export type BriefAudio = { mode: AudioMode; track: AudioTrack | null };

/** Green screen media behind the creator. `dur` in seconds for video, 0 for an image. */
export type GsMedia = { src: string; label?: string; kind: 'image' | 'video'; dur: number; /** A recording's still, for frames. */ poster?: string | null };

export type StTextStyle = 'none' | 'outline' | 'inv-outline' | 'bg' | 'inv-bg';
/** On-screen text positioned in percent of the 9:16 frame; size in px at a 300 wide frame. */
export type StText = {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  size: number;
  font: number;
  color: string;
  align: 'left' | 'center' | 'right';
  style: StTextStyle;
  spans: { start: number; end: number; color?: string; style?: StTextStyle }[];
};
export type StOverlay = {
  id: string;
  src: string;
  label: string;
  x: number;
  y: number;
  w: number;
  /** A screen recording plays; its poster stands in on frames. Absent means a picture. */
  kind?: 'image' | 'video';
  poster?: string | null;
  dur?: number;
  /** The part of the file that shows, when it was cropped: fractions of its width and height. Absent means all of it. */
  crop?: OverlayCrop | null;
};
export type ClipDoc = { texts: StText[]; overlays: StOverlay[] };

export type BriefClip = {
  id: string;
  /** Teleprompter: what the creator says. */
  text: string;
  onScreen: string;
  cta: boolean;
  green: boolean;
  gs: GsMedia | null;
  doc: ClipDoc | null;
  /** Direction for the creator from Fill in with AI: framing and what to show. */
  shot?: string;
};

/** An opening Fill in with AI offered for clip 1. */
export type BriefHook = { say: string; onScreen: string; visual: string; archetype: string };

/** The plan as Fill in with AI returned it, kept to compare with what gets saved. */
export type BriefAiDraft = { title: string; clips: { say: string; onScreen: string; cta: boolean }[]; caption: string; tags: string[] };

/** What Fill in with AI returned beyond the fields it filled. */
export type BriefAi = {
  hooks: BriefHook[];
  warnings: string[];
  /** Set when the reference link was not read in full. */
  referenceNote: string | null;
  questions: string[];
  draft: BriefAiDraft | null;
};

export type GuidedState = {
  title: string;
  link: string;
  /** The views the video at `link` had when this post was made from it. Shown on it under Winning formats. */
  refViews?: number;
  linkNotes: string;
  phrase: string;
  notes: string;
  fullGreen: boolean;
  gs: GsMedia | null;
  caption: string;
  tags: string[];
  clips: BriefClip[];
  audio: BriefAudio;
  filled?: boolean;
  /** The one line its Outline twin carries, e.g. "Video on your 5 biggest tips for highlight videos". */
  outlineNote?: string;
  /** What the Outline twin tells creators to end on: the one direction they must follow. The manager writes it (owner, 2026-12-08). */
  outlineCta?: string;
  /** One sentence from Fill in with AI: who it is for, the pain and the turn. */
  angle?: string;
  ai?: BriefAi | null;
};

export type LongTextState = { title: string; linkNotes?: string; onScreen: string; notes: string; doc: ClipDoc | null; ai?: BriefAi | null };

/**
 * What may differ between two creators' versions of a guided post: the clips
 * that may trade places and light rewordings per on-screen text, keyed
 * `<clip id>/<text id>` (`<clip id>/_` for a clip with no text document).
 * `for` is the fingerprint of the clips it was written from.
 */
export type ClipPool = { for: string; at?: string; pending?: boolean; /** The words on screen were reworded too (a slideshow). */ screen?: boolean; movable: string[]; texts: Record<string, string[]>; /** The fingerprint of the scripts its `/say` rewordings were written from. */ sayFor?: string; /** Each `/say` key's line as it read when its rewordings were written. */ sayFrom?: Record<string, string> };

export type Brief = {
  id: string;
  type: BriefType;
  kind: BriefKind;
  title: string;
  notes: string;
  link: string;
  /** Display name of who saved it. */
  by: string;
  /** Saved at, ms. */
  ts: number;
  audio: BriefAudio | null;
  clips: BriefClip[] | null;
  g: GuidedState | null;
  lt: LongTextState | null;
  /** The guided brief this outline twin was saved with. */
  from: string | null;
  caption: string;
  tags: string[];
  /** Long Text: the copies creators film under, and the text they were written from. Written by the server only. */
  variants?: { for: string; texts: string[] } | null;
  /** Guided clips: the order and wording pool creators' versions are drawn from. Written by the server only. */
  clipVariants?: ClipPool | null;
  /** Posts made from it, when the backend counts them. */
  uses?: number;
};

export const TYPE_META: Record<BriefType, { icon: 'record_voice_over' | 'subject' | 'photo_library' | 'wallpaper'; tone: 'blue' | 'purple' | 'pink' | 'green' }> = {
  'Talking Head': { icon: 'record_voice_over', tone: 'blue' },
  'Long Text': { icon: 'subject', tone: 'purple' },
  Slideshow: { icon: 'photo_library', tone: 'pink' },
  Greenscreen: { icon: 'wallpaper', tone: 'green' },
};

let seq = 0;
export function uid(): string {
  seq += 1;
  return `${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** The Outline twin's notes: one plain line saying what video to make, never the script. */
export function outlineLine(title: string, note?: string): string {
  const n = (note ?? '').trim();
  if (n) return n;
  const t = title.trim();
  return t ? `Video on ${t.charAt(0).toLowerCase()}${t.slice(1)}` : '';
}

/** An Outline twin's notes: its one line, then the call to action on a line of its own. A CTA line from before is replaced. */
export function outlineNotesWithCta(notes: string, cta?: string | null): string {
  const base = notes.replace(/\n?CTA: .*$/m, '').trimEnd();
  const c = (cta ?? '').trim();
  return c ? `${base}${base ? '\n' : ''}CTA: ${c}` : base;
}

/** An outline's notes and its call to action, which is kept as the `CTA: ` line of the notes. */
export function outlineParts(notes: string): { notes: string; cta: string } {
  const lines = (notes || '').split('\n');
  const at = lines.findIndex((l) => l.startsWith('CTA: '));
  if (at < 0) return { notes: (notes || '').trim(), cta: '' };
  return { notes: lines.filter((_, i) => i !== at).join('\n').trim(), cta: lines[at].slice(5).trim() };
}

export function newClip(text = '', o: Partial<BriefClip> = {}): BriefClip {
  return { id: uid(), text, cta: false, green: true, gs: null, onScreen: '', doc: null, ...o };
}

export function emptyGuided(): GuidedState {
  return { title: '', link: '', linkNotes: '', phrase: '', notes: '', fullGreen: true, gs: null, caption: '', tags: [], clips: [newClip('')], audio: { mode: null, track: null } };
}

export function emptyLongText(): LongTextState {
  return { title: '', onScreen: '', notes: '', doc: null };
}

/** Default on-screen text: TikTok classic, centred, 60% wide, 17% from the top. */
export function stText(text: string, o: Partial<StText> = {}): StText {
  return { id: uid(), text, x: 50, y: 17, w: 60, size: 26, font: 0, color: '#FFFFFF', align: 'center', style: 'outline', spans: [], ...o };
}

/**
 * Where default words sit when nobody has placed them: wide enough that a title breaks into a few even lines and
 * never one word a line, smaller when it is long, and low enough that its top edge clears the feed's top bar. Sizes
 * are on the 300 wide frame every text is drawn from.
 */
export function labelBox(label: string): Pick<StText, 'w' | 'size' | 'y'> {
  const w = 88;
  const lines = label.split('\n').map((l) => l.trim());
  const letters = label.replace(/[^A-Za-z]/g, '');
  const caps = letters.length > 0 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6;
  /** Letters a line holds at a size: the classic face runs about 0.62 of its size a capital, 0.52 otherwise. */
  const room = (size: number) => Math.max(1, Math.floor((3 * w) / (size * (caps ? 0.62 : 0.52))));
  const linesAt = (size: number) => lines.reduce((n, line) => n + Math.max(1, Math.ceil(line.length / room(size))), 0);
  const longest = Math.max(...lines.map((l) => l.length));
  // Lines the writer broke stay whole, each on one line; one run of words takes three lines at most.
  const fits = (size: number) => (lines.length > 1 ? longest <= room(size) : linesAt(size) <= 3);
  const size = [26, 24, 22, 20, 18, 16].find(fits) ?? 16;
  // Texts are centred on y; the frame is 533 tall and the bar ends 15% down.
  const tall = ((linesAt(size) * size * 1.25) / 533) * 100;
  return { w, size, y: Math.round(Math.max(17, 16 + tall / 2)) };
}

const SIZES = [26, 24, 22, 20, 18, 16] as const;
const capsRun = (t: string) => {
  const letters = t.replace(/[^A-Za-z]/g, '');
  return letters.length > 1 && !/[a-z]/.test(letters);
};

/**
 * The lines a writer meant, from words whose breaks may be an accident. Words copied from a video carry the breaks
 * of the screen they were read off ("3. REACH OUT TO / SCHOOLS (as many / possible)"), and a rewording keeps them
 * even when its words no longer fit them. A break is kept when it ends a thought (the line before ends a sentence
 * or a bracket) or starts one (a bracket, a number, a capital after small letters); a break in the middle of a run
 * of words is dropped. An aside in brackets at the end of a line gets a line to itself, as it is typed on TikTok.
 */
export function meantLines(label: string): string[] {
  const out: string[] = [];
  for (const raw of label.split('\n')) {
    const line = raw.replace(/[ \t]+/g, ' ').trim();
    if (!line) continue;
    const prev = out[out.length - 1];
    const runsOn = prev !== undefined && !/[.!?:)\]]$/.test(prev) && (/^[a-z'"\u2018\u201c]/.test(line) || (capsRun(prev) && /^[A-Z]/.test(line) && capsRun(line.split(' ')[0] + 'A')));
    if (runsOn) out[out.length - 1] = `${prev} ${line}`;
    else out.push(line);
  }
  return out.flatMap((line) => {
    const aside = /^(.*\S) (\([^()]+\))$/.exec(line);
    return aside && /[A-Za-z]{2}/.test(aside[1]) ? [aside[1], aside[2]] : [line];
  });
}

/** One run of words on `n` lines of even width (the least uneven split), none wider than `room`; null when it cannot be done. */
function evenLines(words: string[], n: number, room: number): string[] | null {
  const wide = (a: number, b: number) => classicWidth(words.slice(a, b).join(' '));
  // best[k][i]: the lowest sum of squared line widths for the first i words on k lines.
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(words.length + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(words.length + 1).fill(-1));
  best[0][0] = 0;
  for (let k = 1; k <= n; k++) {
    for (let i = k; i <= words.length; i++) {
      for (let j = k - 1; j < i; j++) {
        const l = wide(j, i);
        if (l > room || best[k - 1][j] === Infinity) continue;
        const cost = best[k - 1][j] + l * l;
        if (cost < best[k][i]) {
          best[k][i] = cost;
          cut[k][i] = j;
        }
      }
    }
  }
  if (best[n][words.length] === Infinity) return null;
  const lines: string[] = [];
  for (let k = n, i = words.length; k > 0; k--) {
    const j = cut[k][i];
    lines.unshift(words.slice(j, i).join(' '));
    i = j;
  }
  return lines;
}

/**
 * Words nobody has placed, set the way they would be typed on TikTok: the lines the writer meant (meantLines), each
 * broken into even lines that fit the box by the face's real letter widths (classicWidth), at the largest size that
 * keeps the whole text short: four lines at a size of 20 or more, else five. The breaks are written into the text,
 * so the phone, the render and the post all break it at the same words.
 */
export function fitLabel(label: string): Pick<StText, 'text' | 'w' | 'size' | 'y'> {
  const w = 88;
  const paras = meantLines(label);
  // The box on the 300 wide frame every text is drawn from, less a hair for the stroke, in multiples of the size.
  const room = (size: number) => (3 * w * 0.97) / size;
  const set = (size: number) =>
    paras.flatMap((para) => {
      const words = para.split(' ');
      for (let n = Math.max(1, Math.ceil(classicWidth(para) / room(size))); n <= words.length; n++) {
        const lines = evenLines(words, n, room(size));
        if (lines) return lines;
      }
      // A word wider than the box: left to wrap where it must.
      return [para];
    });
  const size = SIZES.find((sz) => sz >= 20 && set(sz).length <= 4) ?? SIZES.find((sz) => set(sz).length <= 5) ?? 16;
  const lines = set(size);
  // Texts are centred on y; the frame is 533 tall and the bar ends 15% down.
  const tall = ((lines.length * size * 1.1) / 533) * 100;
  return { text: lines.join('\n'), w, size, y: Math.round(Math.max(17, 16 + tall / 2)) };
}

/** On-screen label from a spoken line: first clause, at most six words, no trailing punctuation. */
export function shortLabel(t: string): string {
  if (!t) return '';
  const first = t.split(/[.!?]/)[0].split(/,|:| but | and /i)[0].trim();
  return first.split(/\s+/).slice(0, 6).join(' ').replace(/[.,;:!?]+$/, '');
}

/** How tall a text block draws, in percent of the frame, by the same count of letters labelBox sizes with. */
function textTall(t: Pick<StText, 'text' | 'size' | 'w'>): number {
  const letters = t.text.replace(/[^A-Za-z]/g, '');
  const caps = letters.length > 0 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6;
  const room = Math.max(1, Math.floor((3 * t.w) / (t.size * (caps ? 0.62 : 0.52))));
  const lines = t.text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.trim().length / room)), 0);
  return ((lines * t.size * 1.25) / 533) * 100;
}

/** Words and a picture nobody has moved: the spots a new clip or slide is written with. */
const unplacedText = (t: StText) => t.x === 50 && t.y === 17 && t.w === 60 && t.size === 26;
const unplacedPic = (o: StOverlay) => o.x === 50 && o.y === 56 && o.w === 62 && !o.crop;
/** A phone screenshot is about this many times taller than wide; the frame is 16:9, so a picture w% wide is w * PIC_TALL % tall. */
const PIC_TALL = (19.5 / 9) * (9 / 16);

/**
 * A clip's words and pictures where they are drawn. Anything a person placed stays put. Words still on the written
 * default are set as they would be typed on TikTok (fitLabel), and a picture still on its default sits under the words, as large as
 * the room down to the feed's caption allows, so the two never lie over each other.
 */
function laidOut(c: BriefClip): ClipDoc {
  if (!c.doc || !c.doc.texts.length) {
    const label = c.doc ? '' : c.onScreen || shortLabel(c.text);
    return { texts: label ? [stText(label, { id: `${c.id}-t`, ...fitLabel(label) })] : [], overlays: c.doc ? c.doc.overlays : [] };
  }
  // 46 was the old default, a little left of centre: default placed text is centred.
  // Coloured words are counted by letter, so a text with any keeps its own breaks and only gets its box.
  const texts = c.doc.texts.map((t) => (unplacedText(t) ? { ...t, ...(t.spans.length ? labelBox(t.text) : fitLabel(t.text)) } : t.x === 46 && t.align === 'center' ? { ...t, x: 50 } : t));
  let overlays = c.doc.overlays;
  if (texts.length === 1 && overlays.length === 1 && unplacedPic(overlays[0])) {
    const top = texts[0].y + textTall(texts[0]) / 2 + 3;
    const room = Math.max(20, 86 - top);
    const w = Math.round(Math.max(28, Math.min(62, room / PIC_TALL)));
    overlays = [{ ...overlays[0], w, y: Math.round(top + Math.min(room, w * PIC_TALL) / 2) }];
  }
  return { texts, overlays };
}

/** A clip with its placed words and pictures laid out (see laidOut); a clip with nothing placed is returned as it is. */
export function placedClip(c: BriefClip): BriefClip {
  return c.doc ? { ...c, doc: laidOut(c) } : c;
}

/** The texts drawn on a clip tile: its doc, else one default text from onScreen or the script. */
export function clipTexts(c: BriefClip): StText[] {
  return laidOut(c).texts;
}

export function clipOverlays(c: BriefClip): StOverlay[] {
  return laidOut(c).overlays;
}

/** Estimated seconds a clip runs: words / 2.6, at least 2; slideshows 3, long text 6. */
export function clipSeconds(c: BriefClip, type: BriefType): number {
  if (type === 'Long Text') return 6;
  if (type === 'Slideshow') return 3;
  const n = c.text.trim() ? c.text.trim().split(/\s+/).length : 0;
  return Math.max(2, Math.round(n / 2.6));
}

/** "Hook", "Clip 1", "Slide 2", "The clip". */
export function clipLabel(i: number, type: BriefType): string {
  if (type === 'Long Text') return 'The clip';
  if (type === 'Slideshow') return `Slide ${i + 1}`;
  return i === 0 ? 'Hook' : `Clip ${i}`;
}

/** "Template", "Long Text" or "Outline": the word the viewer uses for a brief. */
export function briefWord(b: Pick<Brief, 'kind' | 'type'>): string {
  if (b.kind === 'Outline') return 'Outline';
  return b.type === 'Long Text' ? 'Long Text' : 'Template';
}

export const outlineTwinId = (id: string) => `${id}-o`;

/** Haystack for search: title, notes, type and author. */
export function briefHay(b: Brief): string {
  return `${b.title} ${b.notes} ${b.type} ${b.by}`.toLowerCase();
}
