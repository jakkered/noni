import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../modules/video-editor', () => ({ isVideoEditorAvailable: () => false, speechBounds: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000000' }));

import { addTake, outputWords, readAutoEdit, writeWords } from './auto-edit';
import { editableLines, lineNear, setLineText, withTranscript } from './caption-edit';
import { emptyVideoDocument, splitBlockAt, type MediaAsset, type VideoDocument } from './edit-document';

const take = (id: string): MediaAsset => ({ id, kind: 'video', localUri: null, storagePath: `c/a/asset-${id}.mp4`, durationMs: 4000, width: 1080, height: 1920 });
const base = (): VideoDocument => {
  const doc = addTake(addTake(emptyVideoDocument(), take('t1')), take('t2'));
  return writeWords({ ...doc, subtitles: { enabled: true, y: 0.7 } }, {
    t1: [['Open', 100, 300], ['up', 300, 500], ['with', 500, 700], ['Inkbond.', 700, 1300]],
    t2: [['It', 200, 400], ['works.', 400, 900]],
  });
};
const texts = (doc: VideoDocument) => editableLines(doc).map((l) => l.text);

describe('caption lines', () => {
  it('lists the lines as the render breaks them', () => {
    expect(texts(base())).toEqual(['Open up with Inkbond.', 'It works.']);
    expect(editableLines({ ...base(), subtitles: { enabled: false, y: 0.7 } })).toEqual([]);
  });

  it('a fixed word keeps the time of the one it replaces', () => {
    const doc = base();
    const next = setLineText(doc, editableLines(doc)[0], 'Open up with Inkbound.');
    expect(readAutoEdit(next)?.words.t1).toEqual([['Open', 100, 300], ['up', 300, 500], ['with', 500, 700], ['Inkbound.', 700, 1300]]);
    expect(readAutoEdit(next)?.words.t2).toEqual(readAutoEdit(doc)?.words.t2);
  });

  it('more or fewer words share the time of what they replace, and the rest stays put', () => {
    const doc = base();
    const more = readAutoEdit(setLineText(doc, editableLines(doc)[0], 'Open up with the Inkbound app.'))!.words.t1;
    expect(more.map((w) => w[0])).toEqual(['Open', 'up', 'with', 'the', 'Inkbound', 'app.']);
    expect(more[3][1]).toBe(700);
    expect(more[5][2]).toBe(1300);
    for (let i = 1; i < more.length; i++) expect(more[i][1]).toBeGreaterThanOrEqual(more[i - 1][2]);
    const fewer = readAutoEdit(setLineText(doc, editableLines(doc)[0], 'Open Inkbond.'))!.words.t1;
    expect(fewer).toEqual([['Open', 100, 300], ['Inkbond.', 700, 1300]]);
    const added = readAutoEdit(setLineText(doc, editableLines(doc)[1], 'It works. Really'))!.words.t2;
    expect(added.map((w) => w[0])).toEqual(['It', 'works.', 'Really']);
    expect(added[2][2]).toBe(900);
    const front = readAutoEdit(setLineText(doc, editableLines(doc)[1], 'Yes It works.'))!.words.t2;
    expect(front.map((w) => w[0])).toEqual(['Yes', 'It', 'works.']);
    expect(front[0][1]).toBe(200);
  });

  it('an emptied line goes, and an untouched one changes nothing', () => {
    const doc = base();
    expect(texts(setLineText(doc, editableLines(doc)[0], '  '))).toEqual(['It works.']);
    expect(setLineText(doc, editableLines(doc)[0], ' Open  up with Inkbond. ')).toBe(doc);
  });

  it('a line over two takes is changed in both', () => {
    const doc = writeWords(base(), { t1: [['so', 3500, 3900]], t2: [['good', 100, 400]] });
    expect(texts(doc)).toEqual(['so good']);
    const next = setLineText(doc, editableLines(doc)[0], 'very nice');
    expect(readAutoEdit(next)?.words).toEqual({ t1: [['very', 3500, 3900]], t2: [['nice', 100, 400]] });
    expect(outputWords(setLineText(doc, editableLines(doc)[0], 'so very good')).map((w) => w.w)).toEqual(['so', 'very', 'good']);
    expect(outputWords(setLineText(doc, editableLines(doc)[0], 'all of it changed')).map((w) => w.w)).toEqual(['all', 'of', 'it', 'changed']);
  });

  it('works through a split clip', () => {
    const doc = splitBlockAt(base(), 600);
    const at = editableLines(doc);
    expect(at.map((l) => l.text).join(' ')).toBe('Open up with Inkbond. It works.');
    expect(texts(setLineText(doc, at[0], 'Open up with Inkbound.')).join(' ')).toContain('Inkbound.');
  });

  it('finds the line at the playhead, else the next, else the last', () => {
    const lines = editableLines(base());
    expect(lineNear(lines, 0)?.text).toBe('Open up with Inkbond.');
    expect(lineNear(lines, 2500)?.text).toBe('It works.');
    expect(lineNear(lines, 99999)?.text).toBe('It works.');
    expect(lineNear([], 0)).toBeNull();
  });
});

describe('withTranscript', () => {
  it('fills takes with no words and never writes over a fixed caption', () => {
    const doc = writeWords({ ...addTake(addTake(emptyVideoDocument(), take('t1')), take('t2')) }, { t1: [['Fixed', 0, 400]] });
    const next = withTranscript(doc, { clips: [{ asset_id: 't1', words: [{ w: 'Heard', s: 0, e: 400 }] }, { asset_id: 't2', words: [{ w: 'There', s: 0, e: 300 }] }, { asset_id: 'gone', words: [] }] });
    expect(readAutoEdit(next)?.words).toEqual({ t1: [['Fixed', 0, 400]], t2: [['There', 0, 300]] });
    expect(withTranscript(doc, null)).toBe(doc);
  });
});
