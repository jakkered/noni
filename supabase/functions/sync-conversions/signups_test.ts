import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { signupCounts } from './signups.ts';

Deno.test('only a complete snapshot can replace signup history, including a valid empty history', () => {
  const row = { day: '2026-12-22', count: 10 };
  assertEquals(signupCounts([{ counts: [row] }]), [row]);
  assertThrows(() => signupCounts([{ counts: [row, row] }]));
  assertEquals(signupCounts([{ counts: [{ ...row, code: 'ignored' }] }]), [row]);
  assertEquals(signupCounts({ result: [{ counts: [] }] }), []);
  for (const bad of [null, {}, [], { result: [] }, [{ counts: [row, {}] }], [{ counts: [{ ...row, count: -1 }] }]]) {
    assertThrows(() => signupCounts(bad));
  }
});
