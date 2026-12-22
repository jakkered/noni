// The posting window: posts go out between 10am and 9pm New York time
// (pick_assignment_publish_slot, migration 274). A post sent after 9pm is the
// next posting day's post: the server stamps it so, and this says the same
// thing on the phone before it is sent.
import { addDays, parseDayKey, today } from './v2-format';

const ZONE = 'America/New_York';
export const WINDOW_OPENS = 10;
export const WINDOW_CLOSES = 21;
/** The server gives a post two minutes to get out, so 8:58pm is already too late for today. */
const CLOSE_MINUTE = WINDOW_CLOSES * 60 - 2;

/** New York's calendar day and minute of the day at a moment. Null when this phone cannot tell. */
function inNewYork(at: Date): { key: string; minute: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const minute = Number(get('hour')) * 60 + Number(get('minute'));
    const key = `${get('year')}-${get('month')}-${get('day')}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(key) && Number.isFinite(minute) ? { key, minute } : null;
  } catch {
    return null;
  }
}

/** Whether a post sent now can still go out today. */
export function windowClosed(at = new Date()): boolean {
  const ny = inNewYork(at);
  return !!ny && ny.minute >= CLOSE_MINUTE;
}

/** The first day from `from` that the campaign posts on. */
export function nextPostDay(from: Date, postDays?: readonly number[] | null): Date {
  if (!postDays || postDays.length === 0) return from;
  let day = from;
  for (let i = 0; i < 7 && !postDays.includes(day.getDay()); i++) day = addDays(day, 1);
  return day;
}

/**
 * The day a post sent now is for, as a local midnight: today while the window has not closed, else the next day the
 * campaign posts on. Never before the phone's own today.
 */
export function sendDay(postDays?: readonly number[] | null, at = new Date()): Date {
  const now = new Date(at);
  now.setHours(0, 0, 0, 0);
  const ny = inNewYork(at);
  if (!ny) return now;
  const day = ny.minute >= CLOSE_MINUTE ? nextPostDay(addDays(parseDayKey(ny.key), 1), postDays) : parseDayKey(ny.key);
  return day > now ? day : now;
}

/** "tomorrow", or "on Monday" for a day further off. Null for today. */
export function dayWords(day: Date, now = today()): string | null {
  const days = Math.round((day.getTime() - now.getTime()) / 86_400_000);
  if (days <= 0) return null;
  if (days === 1) return 'tomorrow';
  if (days < 7) return `on ${day.toLocaleDateString('en-US', { weekday: 'long' })}`;
  return `on ${day.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}`;
}

/** "3:23 PM" on this phone's clock. */
export function clockTime(at: Date): string {
  return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** publish-due gives a post this many tries, then keeps it and pushes its managers. */
const PUBLISH_TRIES = 3;

/** An approved post the server gave up on: it will not go out until a manager taps Try again. */
export function didNotPost(a: { status: string; publish_claimed_at?: string | null; publish_attempts?: number | null; post_url?: string | null }): boolean {
  return a.status === 'approved' && !a.post_url && !!a.publish_claimed_at && (a.publish_attempts ?? 0) >= PUBLISH_TRIES;
}
