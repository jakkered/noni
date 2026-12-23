// One push a person, against an in-memory stand-in for the database and Expo. No network.
//   cd supabase/functions && DENO_NO_PACKAGE_JSON=1 deno test _shared/push_test.ts
import { expect } from 'jsr:@std/expect@1';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { checkPushReceipts, currentTokens, type PushMessage, sendPush, sendPushWithPrefs } from './push.ts';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** The few query calls push.ts makes, run on plain arrays. */
function fakeAdmin(tables: Tables): SupabaseClient {
  const from = (name: string) => {
    const rows = () => (tables[name] ??= []);
    const tests: ((r: Row) => boolean)[] = [];
    let act: 'select' | 'delete' | 'update' = 'select';
    let patch: Row = {};
    const q = {
      insert: (add: Row[]) => {
        rows().push(...add.map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r })));
        return Promise.resolve({ error: null });
      },
      select: () => q,
      delete: () => ((act = 'delete'), q),
      update: (p: Row) => ((act = 'update'), (patch = p), q),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      is: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
      not: (c: string, _op: string, v: unknown) => (tests.push((r) => r[c] !== v), q),
      lt: (c: string, v: string) => (tests.push((r) => String(r[c]) < v), q),
      lte: (c: string, v: string) => (tests.push((r) => String(r[c]) <= v), q),
      order: () => q,
      limit: () => q,
      then: (done: (v: { data: Row[]; error: null }) => unknown) => {
        const hit = rows().filter((r) => tests.every((t) => t(r)));
        if (act === 'delete') tables[name] = rows().filter((r) => !hit.includes(r));
        if (act === 'update') for (const r of hit) Object.assign(r, patch);
        return Promise.resolve({ data: hit, error: null }).then(done);
      },
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

/** Runs `body` with Expo answering `reply`; returns every token pushed to. */
async function withExpo(reply: (url: string, sent: Row[]) => unknown, body: () => Promise<void>): Promise<string[]> {
  const real = globalThis.fetch;
  const to: string[] = [];
  globalThis.fetch = ((url: string, init: RequestInit) => {
    const sent = JSON.parse(String(init.body));
    if (Array.isArray(sent)) to.push(...sent.map((m: Row) => String(m.to)));
    return Promise.resolve(Response.json(reply(url, sent)));
  }) as typeof fetch;
  try {
    await body();
  } finally {
    globalThis.fetch = real;
  }
  return to;
}

const taken = (_url: string, sent: Row[]) => ({ data: sent.map((_, i) => ({ status: 'ok', id: `t${i}` })) });
const message: PushMessage = {
  title: 'Post today',
  body: 'Two left',
  data: { event: 'daily_posts', company_id: 'c1', deep_link: 'noni://creator/c1/home' },
};
/** One person with an older app still on file. */
const twoApps = (): Tables => ({
  profiles: [{ id: 'p1', expo_push_token: 'new', notification_prefs: null }],
  push_tokens: [{ token: 'old', profile_id: 'p1' }, { token: 'new', profile_id: 'p1' }],
});

Deno.test('a person with two apps on file is pushed once, on the last one opened', async () => {
  const t = twoApps();
  const to = await withExpo(taken, async () => {
    expect(await sendPushWithPrefs(fakeAdmin(t), [{ profileId: 'p1', token: 'new' }], message)).toBe(1);
  });
  expect(to).toEqual(['new']);
  expect(t.notifications.length).toBe(1);
  expect(t.push_tickets.map((r) => r.token)).toEqual(['new']);
});

Deno.test('a person listed twice, or a token on two people, rings once', async () => {
  const to = await withExpo(taken, async () => {
    await sendPush(fakeAdmin({}), [
      { profileId: 'p1', token: 'a' },
      { profileId: 'p1', token: 'a' },
      { profileId: 'p2', token: 'a' },
      { profileId: 'p3', token: 'b' },
    ], message);
  });
  expect(to).toEqual(['a', 'b']);
  expect(currentTokens(['a', null, '', undefined, 'a', 'b'])).toEqual(['a', 'b']);
});

Deno.test('no token, or the category off: a feed row and no push', async () => {
  const t = twoApps();
  t.profiles[0].notification_prefs = { reminders: false };
  const to = await withExpo(taken, async () => {
    await sendPush(fakeAdmin(t), [{ profileId: 'p1', token: null }], message);
    await sendPushWithPrefs(fakeAdmin(t), [{ profileId: 'p1', token: 'new' }], message);
  });
  expect(to).toEqual([]);
  expect(t.notifications.length).toBe(2);
});

Deno.test('a dead current token is cleared, with no fall back to the older app', async () => {
  const t = twoApps();
  const dead = () => ({ data: [{ status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }] });
  const to = await withExpo(dead, async () => {
    await sendPush(fakeAdmin(t), [{ profileId: 'p1', token: 'new' }], message);
  });
  expect(to).toEqual(['new']);
  expect(t.profiles[0].expo_push_token).toBeNull();
  expect(t.push_tokens.map((r) => r.token)).toEqual(['old']);
});

Deno.test('a late receipt for an old token leaves the current one', async () => {
  const t = twoApps();
  t.push_tickets = [{ id: 'k1', ticket_id: 'x1', token: 'old', checked_at: null, created_at: new Date(Date.now() - 600_000).toISOString() }];
  await withExpo(() => ({ data: { x1: { status: 'error', details: { error: 'DeviceNotRegistered' } } } }), async () => {
    expect(await checkPushReceipts(fakeAdmin(t))).toEqual({ delivered: 0, failed: 1 });
  });
  expect(t.profiles[0].expo_push_token).toBe('new');
  expect(t.push_tokens.map((r) => r.token)).toEqual(['new']);
});
