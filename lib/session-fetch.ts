// A signed in phone never asks as a stranger. When a token refresh fails (the
// app was asleep, the network was changing), supabase-js remembers the failure
// for a minute and, with no token to hand, sends every request with the public
// key. The server then answers "permission denied" or an empty list, and
// screens read that as no connection or nothing there. Here such a request
// gets the session back first; if it cannot, it fails as a request that did
// not go through, never as an empty answer.

/** 'out': nobody is signed in, so the public key is right. 'failed': signed in, but no token could be had. */
export type Recovered = { token: string } | 'out' | 'failed';

/** A failed recovery answers everyone for this long, so a screen that retries at once cannot hammer the sign-in server. */
export const FAILED_HOLD_MS = 2_000;

const GUARDED = ['/rest/v1/', '/storage/v1/', '/functions/v1/'];

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function withSession(base: typeof fetch, publicKey: string, recover: () => Promise<Recovered>): typeof fetch {
  let running: Promise<Recovered> | null = null;
  let failedAt = 0;
  const once = (): Promise<Recovered> => {
    if (running) return running;
    const wait = failedAt ? FAILED_HOLD_MS - (Date.now() - failedAt) : 0;
    running = (async () => {
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const got = await recover().catch((): Recovered => 'failed');
      failedAt = got === 'failed' ? Date.now() : 0;
      return got;
    })().finally(() => {
      running = null;
    });
    return running;
  };

  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = urlOf(input);
    const headers = new Headers(init?.headers);
    if (!GUARDED.some((p) => url.includes(p)) || headers.get('Authorization') !== `Bearer ${publicKey}`) return base(input, init);
    const got = await once();
    if (got === 'out') return base(input, init);
    if (got === 'failed') throw new Error('Could not reach Noni. Try again.');
    headers.set('Authorization', `Bearer ${got.token}`);
    return base(input, { ...init, headers });
  }) as typeof fetch;
}
