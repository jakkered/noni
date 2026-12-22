import { hasPhrase } from './briefRules.ts';
import type { BriefType, PlanClip } from './contracts.ts';

/** The current product name and its spoken forms, e.g. "Inkbound AI" and "Inkbound". */
export function productNames(...given: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const raw of given) {
    for (const part of String(raw ?? '').split(/[()/,|]/)) {
      const name = part.trim();
      const short = name.replace(/\s+(ai|app|inc\.?|llc|co\.?|labs?|hq)$/i, '').trim();
      for (const n of [name, short]) {
        if (n.length < 3 || /^(?:the product|the app|unknown)$/i.test(n)) continue;
        if (!out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
      }
    }
  }
  return out;
}

/** Match a name in one channel. Title, caption, directions and discarded speech never count. */
export function mentionsProduct(clips: Pick<PlanClip, 'say' | 'onScreen'>[], type: BriefType, names: string[]): boolean {
  const spoken = type === 'Talking Head' || type === 'Greenscreen';
  return clips.some((c) => names.some((n) => hasPhrase(c.onScreen ?? '', n) || (spoken && hasPhrase(c.say ?? '', n))));
}

export function mentionInstruction(type: BriefType, name: string): string {
  const where = type === 'Long Text' ? 'in the on-screen text, at the turn or in one middle list item'
    : type === 'Slideshow' ? 'in the text of one slide' : 'in one spoken line or its on-screen text';
  return `Name ${name} once ${where}. Connect it to one concrete action the material supports. "The app", a caption or a shot direction alone is insufficient.`;
}

type Copy = { clips: PlanClip[]; title?: string; caption?: string; tags?: string[]; outline_note?: string };

/** Reject invented redemption instructions, without blocking QR or verification steps. */
export function asksForRedemption(text: string): boolean {
  return /\b(?:use|enter|apply|redeem|type in)\s+(?:(?:my|our)\s+code\b|(?:the\s+)?(?:promo|discount|referral|coupon|creator)\s*code\b|code\s+[a-z0-9_-]{3,}\b)|\b(?:my|our)\s+(?:promo\s+|discount\s+)?code\s+(?:is|gets|gives|for)\b/i.test(text);
}

export function hasRedemptionAsk(script: Copy): boolean {
  return [script.title, script.caption, script.outline_note, ...script.clips.flatMap((c) => [c.say, c.onScreen, c.shot])]
    .some((line) => asksForRedemption(line ?? ''));
}

export function excludedName(script: Copy, excluded: string[] = []): string | undefined {
  const fields = [script.title, script.caption, script.outline_note, ...(script.tags ?? []),
    ...script.clips.flatMap((c) => [c.say, c.onScreen, c.shot])];
  return excluded.find((name) => fields.some((field) => hasPhrase(field ?? '', name)));
}

export function requireMention(script: Copy, type: BriefType, names: string[], excluded?: string[]): void {
  if (names.length && !mentionsProduct(script.clips, type, names)) {
    throw new Error(`The script left out ${names[0]}. Try again.`);
  }
  if (hasRedemptionAsk(script)) throw new Error("Remove the unsupported offer and try again.");
  if (excludedName(script, excluded)) throw new Error('The script used an outdated product name. Try again.');
}

/** An outline may be filmed on its own. Keep its instruction separate from the viewer's script. */
export function namedOutline(note: string, title: string, names: string[]): string {
  if (!names.length || names.some((name) => hasPhrase(note, name))) return note;
  const topic = note.trim() || (title ? `Video on ${title}` : '');
  return [topic, `Mention ${names[0]} once.`].filter(Boolean).join('\n');
}

/** A copy must keep the name as written, including a short form of the company name. */
export function losesProductName(master: string, copy: string, name: string): boolean {
  const names = productNames(name);
  if (!names.length && name.trim().length === 2) names.push(name.trim());
  return names.some((n) => hasPhrase(master, n) && !hasPhrase(copy, n));
}
