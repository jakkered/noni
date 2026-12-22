import { describe, expect, it, vi } from 'vitest';

import { guidedOf, importSaveInput } from './brief-import';
import { followPost, startPost, writeReference } from './reference-brief';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { functions: { invoke } } }));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: vi.fn() }));
vi.mock('expo-file-system', () => ({ File: class {} }));
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const link = 'https://www.instagram.com/reel/Example123/';
const note = 'Show the follow up email.';
const title = 'Emailing a coach';
const clips = [{ say: 'Open Inkbound.', onScreen: 'Open Inkbound', cta: false }];

describe('reference notes', () => {
  it('sends the note and restores it before reporting a failed read', async () => {
    invoke.mockResolvedValueOnce({ data: { id: 'job' } });
    const id = await startPost(link, '  ' + note + '  ');
    expect(invoke).toHaveBeenCalledWith('reference-post', expect.objectContaining({ body: { url: link, note } }));
    invoke.mockResolvedValueOnce({ data: { status: 'failed', url: link, note, error: 'Limit reached', can_use_caption: true } });
    const onLink = vi.fn();
    await expect(followPost(id, { onLink })).rejects.toMatchObject({ message: 'Limit reached', canUseCaption: true });
    expect(onLink).toHaveBeenCalledWith(link, note);
  });

  it('only requests a caption draft by choice and requires confirmation from the writer', async () => {
    invoke.mockResolvedValueOnce({ data: { title, clips } });
    await expect(writeReference(link, note, true)).rejects.toThrow("Couldn't read the caption");
    expect(invoke).toHaveBeenLastCalledWith('brief-fill', expect.objectContaining({
      body: { mode: 'guided', type: 'auto', link, linkNotes: note, captionOnly: true },
    }));
    invoke.mockResolvedValueOnce({ data: { title, clips, caption_only: true } });
    expect((await writeReference(link, note, true)).type).toBe('Talking Head');
    invoke.mockResolvedValueOnce({ data: { title, clips } });
    await writeReference(link, note);
    expect(invoke).toHaveBeenLastCalledWith('brief-fill', expect.objectContaining({
      body: { mode: 'guided', type: 'auto', link, linkNotes: note },
    }));
  });

  it.each(['Talking Head', 'Long Text', 'Slideshow', 'Greenscreen'])('saves the link and note on %s', async (type) => {
    invoke.mockResolvedValueOnce({ data: { status: 'ready', url: link, note, result: { type, title, clips } } });
    let restored = '';
    const post = await followPost('job', { onLink: (_, text) => { restored = text; } });
    const saved = importSaveInput(post, 'id', { ...guidedOf(post), linkNotes: restored });
    expect(saved.link).toBe(link);
    expect((type === 'Long Text' ? saved.lt : saved.g)?.linkNotes).toBe(note);
  });
});
