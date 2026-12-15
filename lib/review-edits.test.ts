import { describe, expect, it, vi } from 'vitest';

import type { EditDocument } from './edit-document';
import { keptEdit, retryEdit, saveEdit, settleEdit } from './review-edits';

const doc = (n: number) => ({ n }) as unknown as EditDocument;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('edits saved behind the screen', () => {
  it('is on this phone at once and approval waits for it to land', async () => {
    let land = () => {};
    const order: string[] = [];
    saveEdit('a', doc(1), () => new Promise<void>((r) => (land = r)).then(() => void order.push('saved')), vi.fn());
    expect(keptEdit('a')).toEqual(doc(1));
    const approve = settleEdit('a').then(() => order.push('approved'));
    await tick();
    expect(order).toEqual([]);
    land();
    await approve;
    expect(order).toEqual(['saved', 'approved']);
  });

  it('saved again while saving: one at a time, and the last one is what is written', async () => {
    const written: number[] = [];
    const lands: (() => void)[] = [];
    const job = (n: number) => () => new Promise<void>((r) => lands.push(() => (written.push(n), r())));
    saveEdit('b', doc(1), job(1), vi.fn());
    saveEdit('b', doc(2), job(2), vi.fn());
    saveEdit('b', doc(3), job(3), vi.fn());
    expect(lands).toHaveLength(1);
    lands[0]();
    await tick();
    expect(lands).toHaveLength(2);
    lands[1]();
    await settleEdit('b');
    expect(written).toEqual([1, 3]);
    expect(keptEdit('b')).toEqual(doc(3));
  });

  it('a failed save is said once, keeps the edit, and a retry lands it', async () => {
    const fail = vi.fn();
    let ok = false;
    saveEdit('c', doc(1), async () => {
      if (!ok) throw new Error('offline');
    }, fail);
    await tick();
    expect(fail).toHaveBeenCalledTimes(1);
    expect(keptEdit('c')).toEqual(doc(1));
    await expect(settleEdit('c')).rejects.toThrow('offline');
    ok = true;
    retryEdit('c', fail);
    await settleEdit('c');
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it('a post nobody edited has nothing to wait for', async () => {
    await settleEdit('none');
    expect(keptEdit('none')).toBeNull();
    expect(keptEdit(undefined)).toBeNull();
  });
});
