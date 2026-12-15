// A manager's edits of sent posts, saved behind the screen. Save closes the
// editor at once and the post plays the edit from this phone; writing it and
// asking for the finished video again happen here, whatever screen is up.
// Saves of one post run one after the other and only the newest is written.
// Approving waits for them (settleEdit), so the video that goes out is always
// made from the last edit.
import type { EditDocument } from './edit-document';

type Slot = {
  doc: EditDocument;
  /** The newest save not yet written; null once the server holds it. */
  job: (() => Promise<void>) | null;
  running: Promise<void> | null;
  failed: Error | null;
  /** When the last save landed. */
  savedAt: number;
};

const slots = new Map<string, Slot>();

/** A post read from the server just after a save may still be the old one; the edit here stands in for this long. */
const FRESH_MS = 60_000;

async function drain(slot: Slot): Promise<void> {
  while (slot.job) {
    const job = slot.job;
    try {
      await job();
    } catch (e) {
      slot.failed = e instanceof Error ? e : new Error('Could not save');
      // A newer save is waiting: it carries this one's changes too.
      if (slot.job !== job) continue;
      throw slot.failed;
    }
    slot.failed = null;
    slot.savedAt = Date.now();
    if (slot.job === job) slot.job = null;
  }
}

function run(slot: Slot): Promise<void> {
  if (!slot.running) {
    slot.running = drain(slot).finally(() => {
      slot.running = null;
    });
  }
  return slot.running;
}

/** Keeps an edit and starts saving it. `onFail` is told once when it could not be saved; the edit stays here for a retry. */
export function saveEdit(submissionId: string, doc: EditDocument, job: () => Promise<void>, onFail: (why: Error) => void): void {
  const slot = slots.get(submissionId) ?? { doc, job: null, running: null, failed: null, savedAt: 0 };
  slot.doc = doc;
  slot.job = job;
  slots.set(submissionId, slot);
  // A run already going picks this one up, and whoever started it hears of a failure.
  if (slot.running) return;
  run(slot).catch(onFail);
}

/** Tries a save that failed once more. */
export function retryEdit(submissionId: string, onFail: (why: Error) => void): void {
  const slot = slots.get(submissionId);
  if (slot?.job) run(slot).catch(onFail);
}

/** The edit made on this phone that the server may not show yet, or null. */
export function keptEdit(submissionId: string | null | undefined): EditDocument | null {
  const slot = submissionId ? slots.get(submissionId) : undefined;
  if (!slot) return null;
  return slot.job || Date.now() - slot.savedAt < FRESH_MS ? slot.doc : null;
}

/** An edit of this post is on its way to the server, so what the server says of the post is old news. */
export function savingEdit(submissionId: string): boolean {
  return !!slots.get(submissionId)?.job;
}

/** Resolves once the server holds the last edit. A save that failed is tried again first; it throws when that fails too. */
export async function settleEdit(submissionId: string): Promise<void> {
  const slot = slots.get(submissionId);
  if (!slot?.job) return;
  await run(slot).catch(() => run(slot));
}
