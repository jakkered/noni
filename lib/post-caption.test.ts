import { describe, expect, it, vi } from 'vitest';

import { captionPages, knownCaption, prewarmPostCaption, savePostCaption, writePostCaption } from './post-caption';

const { invoke, update } = vi.hoisted(() => ({ invoke: vi.fn(), update: vi.fn() }));
vi.mock('./supabase', () => ({
  supabase: {
    functions: { invoke },
    from: () => ({
      update: (body: unknown) => ({ eq: () => ({ eq: () => update(body) }) }),
    }),
  },
}));

describe('Post caption', () => {
  it('shares prewriting with Send and keeps a creator edit over a late response', async () => {
    const response = Promise.withResolvers<unknown>();
    invoke.mockReturnValueOnce(response.promise);
    update.mockResolvedValueOnce({ error: null });
    prewarmPostCaption('one', { said: 'Hello' });
    const pending = writePostCaption('one');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('post-caption', expect.objectContaining({ body: expect.objectContaining({ said: 'Hello' }) }));
    await savePostCaption('one', 'company', 'Edited');
    response.resolve({ data: { caption: 'Generated' }, error: null });
    expect(await pending).toBe('Edited');
    prewarmPostCaption('one');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(knownCaption('one')).toBe('Edited');
  });

  it('serializes rapid edits by post, deduplicates Send and recovers after failure', async () => {
    const slow = Promise.withResolvers<unknown>();
    update.mockReset().mockReturnValueOnce(slow.promise).mockResolvedValue({ error: null });
    const old = savePostCaption('two', 'company', 'Older');
    const latest = savePostCaption('two', 'company', 'Newer #tag');
    expect(savePostCaption('two', 'company', 'Newer #tag')).toBe(latest);
    expect(knownCaption('two')).toBe('Newer #tag');
    expect(update).toHaveBeenCalledTimes(1);
    slow.resolve({ error: new Error('offline') });
    await expect(old).rejects.toThrow('offline');
    await latest;
    expect(update).toHaveBeenLastCalledWith({ caption: 'Newer #tag' });
    expect(knownCaption('two')).toBe('Newer #tag');
    await savePostCaption('two', 'company', '  ');
    expect(knownCaption('two')).toBe('');
    expect(update).toHaveBeenLastCalledWith({ caption: null });
  });

  it('pages long captions without losing characters, spaces or deliberate breaks', () => {
    for (const body of ['', 'A short caption', 'word '.repeat(100), 'a\nb\nc\nd\ne\nf', '𐐒'.repeat(300)]) {
      const pages = captionPages(body, 315);
      expect(pages.map((p) => p.text).join('')).toBe(body);
      expect(pages.length > 1).toBe(body.length > 160 || body.includes('\n'));
      for (const { start, text } of pages) {
        expect(body.slice(start, start + text.length)).toBe(text);
        expect(text.isWellFormed()).toBe(true);
      }
    }
  });
});
