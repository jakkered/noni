import { describe, expect, it, vi } from 'vitest';

import { withSession, type Recovered } from './session-fetch';

const REST = 'https://x.supabase.co/rest/v1/assignments?select=*';
const init = (token: string) => ({ headers: new Headers({ Authorization: `Bearer ${token}`, apikey: 'anon' }) });
const setup = (got: Recovered) => {
  const base = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('[]'));
  const recover = vi.fn(async () => got);
  return { base, recover, run: withSession(base as unknown as typeof fetch, 'anon', recover) };
};
const sent = (base: ReturnType<typeof setup>['base'], i = 0) => new Headers(base.mock.calls[i]?.[1]?.headers).get('Authorization');

describe('withSession', () => {
  it('leaves a signed in request alone', async () => {
    const t = setup('failed');
    await t.run(REST, init('mine'));
    expect(sent(t.base)).toBe('Bearer mine');
    expect(t.recover).not.toHaveBeenCalled();
  });
  it('gets the session back before asking', async () => {
    const t = setup({ token: 'mine' });
    await t.run(REST, init('anon'));
    expect(sent(t.base)).toBe('Bearer mine');
  });
  it('keeps the public key when nobody is signed in', async () => {
    const t = setup('out');
    await t.run(REST, init('anon'));
    expect(sent(t.base)).toBe('Bearer anon');
  });
  it('fails rather than ask as a stranger', async () => {
    const t = setup('failed');
    await expect(t.run(REST, init('anon'))).rejects.toThrow('Could not reach Noni');
    expect(t.base).not.toHaveBeenCalled();
  });
  it('recovers once for requests made together', async () => {
    const t = setup({ token: 'mine' });
    await Promise.all([t.run(REST, init('anon')), t.run(REST, init('anon')), t.run(REST, init('anon'))]);
    expect(t.recover).toHaveBeenCalledTimes(1);
    expect(t.base).toHaveBeenCalledTimes(3);
  });
  it('never touches the sign-in server', async () => {
    const t = setup('failed');
    await t.run('https://x.supabase.co/auth/v1/token', init('anon'));
    expect(t.base).toHaveBeenCalledTimes(1);
  });
});
