// Brief import with a fake model, and the document reader on real bytes. Run
// from supabase/functions: DENO_NO_PACKAGE_JSON=1 deno test --allow-env _shared/ai/
import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';
import { zipSync } from 'npm:fflate@0.8.2';

import type { AdminClient, GenerateArgs } from './briefEngine.ts';
import { allowedTypes, arrayItemScanner, closeIssue, productNames, type ImportDeps, type ImportGenerate, type ImportPost, ImportUnreadableError, pitchInput, pitchPosts, planUnderstanding, postTarget, readBrief, readUnits, tidyPosts, writeImport } from './briefImport.ts';
import { emptyUnderstanding, mergeReads, type RawRead, type Understanding } from './briefRules.ts';
import type { ReadDoc } from './docText.ts';
import type { BrainContext } from './contracts.ts';
import { DocReadError, docxToText, googleExport, htmlToText, notionPageId, notionToText, pdfLinks, readBytes, readFile, readLink } from './docText.ts';

const admin = {} as AdminClient;
const brain = (over: Partial<BrainContext> = {}): BrainContext => ({
  companyId: 'co-1', productName: 'Fernly', core: '', constraints: '', retrieved: '', approvedClaims: [], demoMoments: [], conflicts: [], coverage: 0, missing: [], bannedPhrases: ['green thumb'], ...over,
});
const base = (): ImportDeps => ({
  assembleBrainContext: async () => brain(),
  loadLegacyBrand: async () => null,
  recentBriefs: async () => [],
  queueQuestion: async () => undefined,
  now: () => Date.now(),
});
const utf8 = (s: string) => new TextEncoder().encode(s);

const rawPost = (title: string, over: Record<string, unknown> = {}) => ({ title, type: 'Talking Head', origin: 'document', angle: 'For new plant owners.', hook: 'I killed six ferns.', source: 'Script 1', direction: '', ...over });

describe('document reader', () => {
  it('reads a Word file, keeping headings and list items', () => {
    const xml = '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Brief</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>Never say &quot;guaranteed&quot;</w:t></w:r></w:p></w:body></w:document>';
    expect(docxToText(xml)).toBe('# Brief\n- Never say "guaranteed"');
    const doc = readBytes(zipSync({ 'word/document.xml': utf8(xml) }), 'brief.docx');
    expect(doc).toEqual({ kind: 'text', name: 'brief.docx', text: '# Brief\n- Never say "guaranteed"' });
  });

  it('reads slides and sheets in order', () => {
    const pptx = zipSync({ 'ppt/slides/slide2.xml': utf8('<a:p><a:r><a:t>Second</a:t></a:r></a:p>'), 'ppt/slides/slide1.xml': utf8('<a:p><a:r><a:t>First</a:t></a:r></a:p>') });
    expect((readBytes(pptx, 'deck.pptx') as { text: string }).text).toBe('## Slide 1\nFirst\n\n## Slide 2\nSecond');
    const xlsx = zipSync({
      'xl/workbook.xml': utf8('<workbook/>'),
      'xl/sharedStrings.xml': utf8('<sst><si><t>Hook</t></si><si><t>I killed six ferns</t></si></sst>'),
      'xl/worksheets/sheet1.xml': utf8('<sheetData><row r="1"><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c><v>3</v></c></row></sheetData>'),
    });
    expect((readBytes(xlsx, 'plan.xlsx') as { text: string }).text).toBe('## Sheet 1\nHook | I killed six ferns | 3');
  });

  it('hands PDFs and pictures to the model as they are', () => {
    expect(readBytes(utf8('%PDF-1.7 rest'), 'a.pdf').kind).toBe('pdf');
    expect(readBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), 'page.png')).toMatchObject({ kind: 'image', mediaType: 'image/png' });
  });

  it('reads text, html and rtf, and names what it cannot open', () => {
    expect(readBytes(utf8('Hook: one\r\n\r\n\r\n\r\nClip: two'), 'a.txt')).toMatchObject({ text: 'Hook: one\n\nClip: two' });
    expect(htmlToText('<h1>Brief</h1><p>One &amp; two</p><script>x()</script>')).toBe('# Brief\nOne & two');
    expect((readBytes(utf8('{\\rtf1\\ansi Hello \\b world\\b0\\par Next}'), 'a.rtf') as { text: string }).text).toBe('Hello world\nNext');
    expect(() => readBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0]), 'old.doc')).toThrow(DocReadError);
    expect(() => readBytes(new Uint8Array(0), 'empty.txt')).toThrow('empty');
    expect(() => readBytes(utf8('x'), 'photo.heic')).toThrow('JPG or PNG');
  });

  it('maps Google and Notion links to their export paths', () => {
    expect(googleExport(new URL('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit?usp=sharing'))?.href).toBe('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/export?format=docx');
    expect(googleExport(new URL('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit#gid=0'))?.href).toContain('format=xlsx');
    expect(googleExport(new URL('https://example.com/document/d/1AbCdEfGhIjKlMnOpQrStUv'))).toBeNull();
    expect(notionPageId(new URL('https://acme.notion.site/UGC-Brief-e040febf70a94950b8620e6f00005004?pvs=4'))).toBe('e040febf-70a9-4950-b862-0e6f00005004');
    expect(notionPageId(new URL('https://example.com/e040febf70a94950b8620e6f00005004'))).toBeNull();
  });

  it('walks a Notion page in order', () => {
    const blocks = {
      p: { value: { type: 'page', properties: { title: [['UGC brief']] }, content: ['a', 'b'] } },
      a: { value: { type: 'header', properties: { title: [['Hooks']] } } },
      b: { value: { type: 'bulleted_list', properties: { title: [['I killed '], ['six ferns', [['b']]]] }, content: ['c'] } },
      c: { value: { type: 'text', properties: { title: [['nested']] } } },
    };
    expect(notionToText(blocks, 'p')).toEqual({ title: 'UGC brief', text: '# Hooks\n- I killed six ferns\nnested' });
  });

  it('reads the newer Notion shape, keeps link addresses and fetches what a toggle hides', async () => {
    const wrap = (value: unknown) => ({ value: { value, role: 'reader' } });
    const page = 'e040febf-70a9-4950-b862-0e6f00005004';
    const first = { [page]: wrap({ type: 'page', properties: { title: [['Formats']] }, content: ['t'] }), t: wrap({ type: 'toggle', properties: { title: [['Gas prices, the format to copy']] }, content: ['h'] }) };
    const hidden = { h: wrap({ type: 'text', properties: { title: [['Follow '], ['this video', [['a', 'https://www.tiktok.com/@a/video/1']]]] } }) };
    const asked: string[] = [];
    const fetcher = (url: string | URL | Request, init?: RequestInit) => {
      asked.push(String(url).split('/').pop()!);
      if (String(url).endsWith('loadPageChunk')) return Promise.resolve(Response.json({ recordMap: { block: first }, cursor: { stack: [] } }));
      expect(JSON.parse(String(init?.body)).requests).toEqual([{ pointer: { table: 'block', id: 'h' }, version: -1 }]);
      return Promise.resolve(Response.json({ recordMap: { block: hidden } }));
    };
    const doc = await readLink('https://acme.notion.site/Formats-e040febf70a94950b8620e6f00005004', fetcher as never);
    expect(asked).toEqual(['loadPageChunk', 'syncRecordValuesMain']);
    expect(doc).toEqual({ kind: 'text', name: 'Formats', text: 'Gas prices, the format to copy\nFollow this video (https://www.tiktok.com/@a/video/1)' });
  });

  it('keeps a script table row by row and the address behind a link', () => {
    const rels = '<Relationships><Relationship Id="rId9" Type="hyperlink" Target="https://www.tiktok.com/@a/video/1" TargetMode="External"/></Relationships>';
    const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
    const xml = `<w:document><w:body><w:p><w:r><w:t>Reference: </w:t></w:r><w:hyperlink r:id="rId9"><w:r><w:t>watch this</w:t></w:r></w:hyperlink></w:p><w:tbl><w:tr>${cell('Scene')}${cell('Script')}</w:tr><w:tr>${cell('Hook')}${cell('I killed six ferns.')}</w:tr></w:tbl></w:body></w:document>`;
    const docs = readFile(zipSync({ 'word/document.xml': utf8(xml), 'word/_rels/document.xml.rels': utf8(rels), 'word/media/image1.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(9000).fill(1)]) }), 'brief.docx');
    expect(docs[0]).toMatchObject({ kind: 'text', text: 'Reference: watch this (https://www.tiktok.com/@a/video/1)\n\nScene | Script\nHook | I killed six ferns.' });
    // The pictures inside the file come along for the model to look at.
    expect(docs[1]).toMatchObject({ kind: 'image', name: 'Picture 1 in brief.docx', mediaType: 'image/png' });
  });

  it('keeps a calendar row lined up under its header, with sheet names, links and speaker notes', () => {
    const xlsx = zipSync({
      'xl/workbook.xml': utf8('<workbook><sheets><sheet name="March" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': utf8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/worksheets/_rels/sheet1.xml.rels': utf8('<Relationships><Relationship Id="rId1" Target="https://www.tiktok.com/@a/video/2" TargetMode="External"/></Relationships>'),
      'xl/worksheets/sheet1.xml': utf8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Concept</t></is></c><c r="B1" t="inlineStr"><is><t>Hook</t></is></c><c r="C1" t="inlineStr"><is><t>Ref</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Six ferns</t></is></c><c r="C2" t="inlineStr"><is><t>ref</t></is></c></row></sheetData><hyperlinks><hyperlink ref="C2" r:id="rId1"/></hyperlinks></worksheet>'),
    });
    expect((readBytes(xlsx, 'plan.xlsx') as { text: string }).text).toBe('## March\nConcept | Hook | Ref\nSix ferns | | ref (https://www.tiktok.com/@a/video/2)');
    const pptx = zipSync({
      'ppt/slides/slide1.xml': utf8('<p:sld><a:p><a:r><a:rPr lang="en"/><a:t>Video 1: Storytime</a:t></a:r></a:p></p:sld>'),
      'ppt/slides/_rels/slide1.xml.rels': utf8('<Relationships><Relationship Id="rId2" Target="../notesSlides/notesSlide1.xml"/></Relationships>'),
      'ppt/notesSlides/notesSlide1.xml': utf8('<p:notes><a:p><a:r><a:t>Say it to camera.</a:t></a:r></a:p><a:p><a:r><a:t>1</a:t></a:r></a:p></p:notes>'),
    });
    expect((readBytes(pptx, 'deck.pptx') as { text: string }).text).toBe('## Slide 1\nVideo 1: Storytime\nNotes: Say it to camera.');
  });

  it('lists the addresses behind the links of a PDF', () => {
    const pdf = utf8('%PDF-1.7\n1 0 obj << /Type /Annot /A << /S /URI /URI (https://www.tiktok.com/@a/video/3) >> >> endobj\n2 0 obj << /A << /URI (https://www.tiktok.com/@a/video/3) >> >> endobj\n3 0 obj << /A << /URI (mailto:a@b.co) >> >> endobj');
    expect(pdfLinks(pdf)).toEqual(['https://www.tiktok.com/@a/video/3']);
    expect(readFile(pdf, 'a.pdf').map((d) => d.kind)).toEqual(['pdf', 'text']);
  });

  it('reads a Notion database as one entry per row with its columns named', () => {
    const blocks = {
      p: { value: { type: 'page', properties: { title: [['Plan']] }, content: ['db'] } },
      db: { value: { type: 'collection_view', collection_id: 'c1', view_ids: ['v1'] } },
      r1: { value: { type: 'page', properties: { title: [['Six ferns']], hk: [['I killed six ferns.']], dt: [['‣', [['d', { type: 'date', start_date: '2026-03-03' }]]]], who: [['‣', [['u', 'user-1']]]] }, content: ['n1'] } },
      n1: { value: { type: 'text', properties: { title: [['Film at the window.']] } } },
    };
    const tables = { db: { name: 'Ideas', schema: { title: { name: 'Name', type: 'title' }, hk: { name: 'Hook', type: 'text' }, dt: { name: 'Post date', type: 'date' }, who: { name: 'Owner', type: 'person' } }, rows: ['r1'] } };
    expect(notionToText(blocks, 'p', tables).text).toBe('## Ideas\n- Six ferns | Hook: I killed six ferns. | Post date: 2026-03-03\nFilm at the window.');
  });

  it('says a private Google file is private, and refuses local addresses', async () => {
    const signIn = async () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } });
    await expect(readLink('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit', signIn)).rejects.toThrow('Anyone with the link');
    await expect(readLink('http://localhost:3000/brief', signIn)).rejects.toThrow(DocReadError);
    const page = async () => new Response(`<html><title>Brief</title><body><p>${'Real brief text. '.repeat(30)}</p></body></html>`, { headers: { 'content-type': 'text/html' } });
    expect(await readLink('example.com/brief', page)).toMatchObject({ kind: 'text', name: 'Brief' });
  });
});


type Call = Parameters<ImportGenerate>[0];
/** A model that answers each task from a table and records what it was asked. */
function fake(answers: Record<string, unknown | ((call: Call, nth: number) => unknown)>): { calls: Call[]; run: ImportGenerate } {
  const calls: Call[] = [];
  const seen: Record<string, number> = {};
  const run = (async (call: Call) => {
    calls.push(call);
    const nth = seen[call.task] ?? 0;
    seen[call.task] = nth + 1;
    const a = answers[call.task];
    if (a === undefined) throw new Error(`no answer for ${call.task}`);
    const data = typeof a === 'function' ? (a as (c: Call, n: number) => unknown)(call, nth) : a;
    if (data instanceof Error) throw data;
    return { data };
  }) as ImportGenerate;
  return { calls, run };
}
const read = (over: RawRead = {}): RawRead => ({ readable: true, product_name: 'Fernly', product: 'Fernly tells you when to water.', rules: [], facts: [], examples: [], ...over });
const understood = (over: Partial<Understanding> = {}): Understanding => ({ ...emptyUnderstanding(), productName: 'Fernly', product: 'Fernly tells you when to water.', ...over });
const idea = (title: string, over: Record<string, unknown> = {}) => ({ situation: title, type: 'Talking Head', origin: 'new', source: '', hook_style: 'confession', title, hook: `${title} and that is the whole story.`, angle: 'For new plant owners.', creator: 'a student', scene: 'at the window', direction: '', link: '', ...over });

describe('readBrief', () => {
  it('reads a short brief in one go, with its pictures, and keeps every rule in its own words', async () => {
    const docs: ReadDoc[] = [{ kind: 'text', name: 'brief.txt', text: 'Never say guaranteed. Tag #fernlypartner.' }, { kind: 'image', name: 'Picture 1', base64: 'AAAA', mediaType: 'image/png' }];
    const m = fake({
      'brief.import.read': read({
        rules: [
          { kind: 'never_say', text: 'Never say guaranteed.', applies: '', need: 'none', where: 'anywhere', exact: ['guaranteed'] },
          { kind: 'tag', text: 'Tag #fernlypartner.', applies: 'every post', need: 'all', where: 'caption', exact: ['#fernlypartner'] },
          { kind: 'show', text: 'Show the plant.', applies: '', need: 'all', where: 'anywhere', exact: [] },
        ],
        facts: [{ wording: 'Reminds you when to water.', qualifier: '' }],
        gaps: [{ question: 'What is the call to action?', why: 'No close can be written.' }],
      }),
    });
    const u = await readBrief({ companyId: 'co-1', docs }, { generateWithFiles: m.run });
    expect(m.calls.length).toBe(1);
    expect(m.calls[0].images?.length).toBe(1);
    expect(u.rules.map((r) => [r.id, r.text, r.need])).toEqual([['r1', 'Never say guaranteed.', 'none'], ['r2', 'Tag #fernlypartner.', 'all'], ['r3', 'Show the plant.', 'judge']]);
    // "every post" is no limit on where a rule applies.
    expect(u.rules[1].applies).toBe('');
    expect(u.facts).toEqual([{ id: 'doc:1', wording: 'Reminds you when to water.', qualifier: null }]);
    expect(u.gaps.length).toBe(1);
    expect(u.read).toEqual({ parts: 1, chars: 41, cut: false });
  });

  it('reads a long brief in parts, loses nothing from the middle, and joins the parts', async () => {
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `Warm up day ${i}: like five videos and save two.`).join('\n\n');
    const text = `Fernly brief.\n\n${filler(700)}\n\nLEGAL: the caption must begin with "Ad:".\n\n${filler(700)}\n\nFINAL: never say guaranteed.`;
    const docs: ReadDoc[] = [{ kind: 'text', name: 'big.txt', text }];
    const { units } = readUnits(docs);
    expect(units.length).toBeGreaterThan(2);
    // Every character of the brief is inside some part.
    expect(units.some((u) => u.text.includes('LEGAL: the caption must begin'))).toBe(true);
    expect(units[units.length - 1].text).toContain('FINAL: never say guaranteed.');
    const m = fake({
      'brief.import.read': (call: Call) => read({
        product: call.input.includes('LEGAL: the caption') ? '' : 'Fernly tells you when to water.',
        rules: [
          ...(call.input.includes('<document name="big.txt">') && call.input.split('<opening>')[0].includes('LEGAL: the caption') ? [{ kind: 'disclosure', text: 'the caption must begin with "Ad:"', applies: '', need: 'all', where: 'caption_start', exact: ['Ad:'] }] : []),
          ...(call.input.split('<opening>')[0].includes('FINAL: never say') ? [{ kind: 'never_say', text: 'never say guaranteed', applies: '', need: 'none', where: 'anywhere', exact: ['guaranteed'] }] : []),
        ],
        facts: [{ wording: 'Fernly tells you when to water.', qualifier: '' }],
        left_out: ['account warm up'],
      }),
      'brief.import.settle': { product: 'Fernly tells you when to water.', audience: '', tone: '', drop_rules: [], drop_facts: [], gaps: [] },
    });
    const u = await readBrief({ companyId: 'co-1', docs }, { generateWithFiles: m.run });
    expect(m.calls.filter((c) => c.task === 'brief.import.read').length).toBe(units.length);
    expect(m.calls[m.calls.length - 1].task).toBe('brief.import.settle');
    expect(u.rules.map((r) => r.text)).toEqual(['the caption must begin with "Ad:"', 'never say guaranteed']);
    // The same fact from every part is one fact.
    expect(u.facts.length).toBe(1);
    expect(u.leftOut).toEqual(['account warm up']);
    expect(u.read.parts).toBe(units.length);
  });

  it('reads a failed part again, and says so when a part is lost', async () => {
    const docs: ReadDoc[] = [{ kind: 'text', name: 'brief.txt', text: 'Never say guaranteed.' }];
    const m = fake({ 'brief.import.read': (_c: Call, nth: number) => (nth === 0 ? new Error('overloaded') : read()) });
    const u = await readBrief({ companyId: 'co-1', docs }, { generateWithFiles: m.run });
    expect(m.calls.length).toBe(2);
    expect(u.read.cut).toBe(false);
  });

  it('says why when nothing in the file is a brief', async () => {
    const m = fake({ 'brief.import.read': { readable: false, unreadable_reason: 'That file is an invoice.' } });
    await expect(readBrief({ companyId: 'co-1', docs: [{ kind: 'text', name: 'i.txt', text: 'Invoice 42' }] }, { generateWithFiles: m.run })).rejects.toThrow(ImportUnreadableError);
  });

  it('keeps the rules when the join asks for most of them to go', () => {
    const u = mergeReads([read({ rules: [{ kind: 'say', text: 'Say Fernly.', need: 'judge' }, { kind: 'say', text: 'Show the plant.', need: 'judge' }] })]);
    expect(u.rules.length).toBe(2);
  });
});

describe('how many posts a brief makes', () => {
  const script = { name: 'Script 1', kind: 'script' as const, type: 'Talking Head' as const, text: 'I killed six ferns.', link: '' };
  it('is the number the brief asks for, else the posts it holds, else whatever it honestly supports', () => {
    expect(postTarget(understood({ asked: 15, examples: [script] }))).toEqual({ by: 'asked', count: 15 });
    // Posts held as examples inside a brief that gives direction for more are where the batch starts, not where it ends.
    expect(postTarget(understood({ open: true, examples: [script] }))).toEqual({ by: 'ideas', count: null });
    expect(postTarget(understood({ examples: [script, { ...script, name: 'Script 2' }] }))).toEqual({ by: 'held', count: 2 });
    // A post the brief only points to is not a post it holds.
    expect(postTarget(understood({ examples: [{ ...script, kind: 'reference' }] }))).toEqual({ by: 'ideas', count: null });
    expect(postTarget(understood())).toEqual({ by: 'ideas', count: null });
    expect(postTarget(understood({ asked: 500 })).count).toBe(60);
  });

  it('never tells the model a number nobody asked for', () => {
    const open = pitchInput(understood());
    expect(open).toContain('Nobody has picked a number');
    expect(open).toContain('Never pad');
    expect(open).not.toMatch(/pitch \d+/i);
    expect(pitchInput(understood({ asked: 15 }))).toContain('so pitch 15');
    expect(pitchInput(understood({ examples: [script] }))).toContain('add none of your own');
    // Every pitch is told how the app builds the four kinds of post.
    for (const kind of ['Talking Head:', 'Greenscreen:', 'Slideshow:', 'Long Text:']) expect(open).toContain(kind);
  });

  it('makes a second batch only from what is different', () => {
    const have = [{ title: 'I killed six ferns', hook: 'I killed six ferns.', type: 'Talking Head' as const, situation: 'overwatering' }];
    const more = pitchInput(understood({ asked: 15 }), have);
    expect(more).toContain('second batch');
    expect(more).toContain('"I killed six ferns" [overwatering]');
    expect(more).not.toContain('so pitch 15');
  });
});

describe('pitchPosts', () => {
  const docs: ReadDoc[] = [{ kind: 'text', name: 'brief.txt', text: 'Fernly brief.' }];

  it('hands each post over as it is found, with no number picked for it', async () => {
    const found: string[] = [];
    const m = fake({ 'brief.import.pitch': { situations: ['a', 'b', 'c'], posts: [idea('Six dead ferns'), idea('Watering by the calendar'), idea('The plant sitter text')] } });
    const posts = await pitchPosts(admin, { companyId: 'co-1', docs, understanding: understood(), onPost: (p, i) => found.push(`${i}:${p.title}`) }, { ...base(), generateWithFiles: m.run });
    expect(posts.length).toBe(3);
    expect(found).toEqual(['0:Six dead ferns', '1:Watering by the calendar', '2:The plant sitter text']);
    expect(posts[0].hookStyle).toBe('confession');
    expect(posts[0].situation).toBe('Six dead ferns');
    // The rules and what was read ride in the shared block; the documents are there whole.
    expect(m.calls[0].context[1]).toContain('Fernly brief.');
  });

  it('makes only the posts the brief holds when it holds posts and asks for no number', async () => {
    const u = understood({ examples: [{ name: 'Script 1', kind: 'script', type: 'Talking Head', text: 'x', link: '' }, { name: 'Script 2', kind: 'script', type: 'Talking Head', text: 'y', link: '' }] });
    const m = fake({ 'brief.import.pitch': { situations: [], posts: [idea('One', { origin: 'document', source: 'Script 1' }), idea('Two', { origin: 'document', source: 'Script 2' }), idea('Three of my own')] } });
    const posts = await pitchPosts(admin, { companyId: 'co-1', docs, understanding: u }, { ...base(), generateWithFiles: m.run });
    expect(posts.map((p) => p.title)).toEqual(['One', 'Two']);
  });

  it('keeps no more than two posts on one situation, and none that is another reworded', () => {
    const posts = tidyPosts([
      idea('Chasing friends for the deposit', { situation: 'chasing money' }),
      idea('Nobody paid me back for the cabin', { situation: 'Chasing money' }),
      idea('Still waiting on forty dollars', { situation: 'chasing money.' }),
      idea('The friend who never answers', { situation: 'silence', hook: 'She left me on read for the fourth time this week.' }),
      idea('My friend never answers', { situation: 'ghosting', hook: 'She left me on read for the fourth time this month.' }),
    ]);
    expect(posts.map((p) => p.title)).toEqual(['Chasing friends for the deposit', 'Nobody paid me back for the cabin', 'The friend who never answers']);
  });

  it('adds a second batch after the first, and may add nothing', async () => {
    const have = tidyPosts([idea('Six dead ferns', { situation: 'overwatering' }), idea('Watering by the calendar', { situation: 'overwatering' })]);
    const found: number[] = [];
    const m = fake({ 'brief.import.pitch': { situations: [], posts: [idea('Six dead ferns'), idea('Third overwatering post', { situation: 'overwatering' }), idea('The plant sitter text', { situation: 'going away' })] } });
    const more = await pitchPosts(admin, { companyId: 'co-1', docs, understanding: understood(), have, onPost: (_p, i) => found.push(i) }, { ...base(), generateWithFiles: m.run });
    expect(more.map((p) => p.title)).toEqual(['The plant sitter text']);
    expect(found).toEqual([2]);
    const none = fake({ 'brief.import.pitch': { situations: [], posts: [] } });
    expect(await pitchPosts(admin, { companyId: 'co-1', docs, understanding: understood(), have }, { ...base(), generateWithFiles: none.run })).toEqual([]);
  });

  it('pitches only kinds of post the rules can be met in', async () => {
    const u = understood({ rules: [{ id: 'r1', kind: 'say', text: 'Say Fernly out loud.', applies: '', need: 'all', where: 'spoken', exact: ['Fernly'] }] });
    expect(allowedTypes(u)).toEqual(['Talking Head', 'Greenscreen']);
    const m = fake({ 'brief.import.pitch': { situations: [], posts: [idea('A slideshow idea', { type: 'Slideshow' })] } });
    const posts = await pitchPosts(admin, { companyId: 'co-1', docs, understanding: u }, { ...base(), generateWithFiles: m.run });
    expect(posts[0].type).toBe('Talking Head');
  });

  it('throws a reason when a first batch comes back empty', async () => {
    const m = fake({ 'brief.import.pitch': { situations: [], posts: [] } });
    await expect(pitchPosts(admin, { companyId: 'co-1', docs, understanding: understood() }, { ...base(), generateWithFiles: m.run })).rejects.toThrow(ImportUnreadableError);
  });
});

describe('writeImport', () => {
  const u = understood({
    rules: [
      { id: 'r1', kind: 'never_say', text: 'Never say guaranteed.', applies: '', need: 'none', where: 'anywhere', exact: ['guaranteed'] },
      { id: 'r2', kind: 'disclosure', text: 'Every caption carries #fernlypartner.', applies: '', need: 'all', where: 'caption', exact: ['#fernlypartner'] },
      { id: 'r3', kind: 'show', text: 'Show a real plant.', applies: '', need: 'judge', where: 'anywhere', exact: [] },
    ],
    facts: [{ id: 'doc:1', wording: 'Reminds you when to water.', qualifier: null }],
    examples: [{ name: 'Script 1: six ferns', kind: 'script', type: 'Talking Head', text: 'I killed six ferns.\nPoint: water by soil.', link: '' }],
  });
  const post: ImportPost = { title: 'I killed six ferns', type: 'Talking Head', origin: 'document', angle: 'For new plant owners.', hook: 'I killed six ferns.', source: 'Script 1: six ferns', direction: 'Film at the window.', link: '', creator: 'a student', scene: 'at the window', hookStyle: 'confession', situation: 'overwatering' };
  const docs: ReadDoc[] = [{ kind: 'text', name: 'brief.txt', text: 'Script 1: six ferns\nPoint: water by soil.' }, { kind: 'pdf', name: 'b.pdf', base64: 'AAAA' }];
  const script = (over: Record<string, unknown> = {}) => ({
    title: 'I killed six ferns', phrase: 'How to keep ferns alive', angle: 'For new plant owners who keep losing ferns.',
    clips: [
      { say: 'I killed six ferns before I worked this out.', onScreen: 'I killed six ferns', cta: false, shot: 'At the window, a real fern in frame.', demo_moment_id: null, claim_ids: [] },
      { say: 'I was watering on a schedule, not by the soil.', onScreen: 'Not by the soil', cta: false, shot: 'Finger in soil.', demo_moment_id: 'made-up', claim_ids: [] },
      { say: 'Now my phone reminds me when each one is dry.', onScreen: 'It reminds me', cta: false, shot: 'Phone in hand.', demo_moment_id: null, claim_ids: ['doc:1', 'c9'] },
      { say: 'Search Fernly if you keep buying the same plant.', onScreen: 'Search Fernly', cta: true, shot: 'To camera.', demo_moment_id: null, claim_ids: [] },
    ],
    hooks: [{ say: 'x', onScreen: 'y', visual: 'z', archetype: 'confession' }],
    caption: 'How to keep ferns alive.', tags: ['planttok', '#ferns'], outline_note: 'Video on how you stopped killing ferns', questions: [],
    ...over,
  });
  const clean = { breaks: [], unsupported: [] };

  it('rewrites unnamed uploaded Long Text and checks the new line before returning it', async () => {
    const text = "i kept watering every plant on the same day, even when the top of the soil was still damp.\nnow the app reminds me when each plant needs water.\nturns out sunday is just a day i have off.";
    const long = (onScreen: string) => script({ title: 'Fernly', caption: 'Fernly', clips: [{ say: 'Fernly', onScreen, shot: 'Film Fernly', cta: false }] });
    const m = fake({ 'brief.import.write': long(text), 'brief.import.revise': long(text.replace('the app', 'fernly')), 'brief.import.check': clean });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: understood(), post: { ...post, type: 'Long Text' }, docs }, { ...base(), generateWithFiles: m.run });
    expect(m.calls.map((c) => c.task)).toEqual(['brief.import.write', 'brief.import.revise', 'brief.import.check']);
    expect(m.calls[1].input).toContain('Name Fernly once in the on-screen text');
    expect(out.clips[0].onScreen).toContain('fernly reminds me');
    expect(out.check.flags).toEqual([]);
  });

  it('does not return an old product name or a generic app after the last retry', async () => {
    const bad = script({ clips: [{ say: '', onScreen: 'The old app, FernsPro, sends a reminder.', cta: false }] });
    const m = fake({ 'brief.import.write': bad, 'brief.import.revise': bad, 'brief.import.check': clean });
    await expect(writeImport(admin, { companyId: 'co-1', understanding: understood({ productName: 'FernsPro' }), post: { ...post, type: 'Long Text' }, docs }, { ...base(), generateWithFiles: m.run })).rejects.toThrow('left out Fernly');
    expect(m.calls.filter((c) => c.task === 'brief.import.revise')).toHaveLength(2);
  });

  it('writes from the brief, repairs what has one right answer, and rewrites nothing that is clean', async () => {
    const m = fake({ 'brief.import.write': script(), 'brief.import.check': clean });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: u, post, docs }, { ...base(), generateWithFiles: m.run });
    expect(m.calls.map((c) => c.task)).toEqual(['brief.import.write', 'brief.import.check']);
    // The rules ride word for word in the block every post of the import shares, with the documents.
    expect(m.calls[0].context[1]).toContain('[r1] (never say) Never say guaranteed. Never, anywhere in the post: "guaranteed".');
    expect(m.calls[0].context[1]).toContain('Point: water by soil.');
    expect(m.calls[0].context[1]).toContain('[doc:1] Reminds you when to water.');
    expect(m.calls[0].documents?.length).toBe(1);
    expect(m.calls[0].filesAfter).toBe(1);
    // The post is written from the example the brief gives for it.
    expect(m.calls[0].input).toContain('<example name="Script 1: six ferns">');
    // The check reads only what code cannot settle, and knows the example is the brief speaking.
    expect(m.calls[1].input).toContain('[r3] (must show) Show a real plant.');
    const [toJudge, settled] = m.calls[1].input.split('# Rules already checked by code');
    expect(toJudge).not.toContain('[r1]');
    // It still sees what code settled, so a line the brief requires is not called unsupported.
    expect(settled).toContain('[r2] (disclosure)');
    expect(m.calls[1].input).toContain("one of the brief's own examples");
    // The required hashtag was missing: it is added, not sent back for a rewrite.
    expect(out.tags).toEqual(['#fernlypartner', '#planttok', '#ferns']);
    expect(out.clips[2].claim_ids).toEqual(['doc:1']);
    expect(out.clips[1].demo_moment_id).toBeNull();
    expect(out.clips[0].onScreen).toBe(out.title);
    expect(out.check).toMatchObject({ rounds: 0, flags: [], judged: true });
    expect(out.warnings).toEqual([]);
  });

  it('rewrites a post that uses a banned word, and passes it once it is clean', async () => {
    const bad = script({ caption: 'Guaranteed to keep ferns alive.' });
    const m = fake({ 'brief.import.write': bad, 'brief.import.check': clean, 'brief.import.revise': script() });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: u, post, docs }, { ...base(), generateWithFiles: m.run });
    expect(m.calls.map((c) => c.task)).toEqual(['brief.import.write', 'brief.import.check', 'brief.import.revise', 'brief.import.check']);
    expect(m.calls[2].input).toContain('Breaks a rule of the brief: "Never say guaranteed."');
    expect(out.caption).toBe('How to keep ferns alive.');
    expect(out.check.rounds).toBe(1);
    expect(out.check.fixed).toBe(1);
    expect(out.check.flags).toEqual([]);
  });

  it('rewrites a post the check finds breaking a rule or stating what the brief does not give, and checks it again', async () => {
    const m = fake({
      'brief.import.write': script(),
      'brief.import.check': (_c: Call, nth: number) => (nth === 0 ? { breaks: [{ rule: 'r3', problem: 'No clip shows a plant.', fix: 'Show the fern in the hook.' }, { rule: 'r99', problem: 'made up', fix: '' }], unsupported: [{ text: 'costs $3', problem: 'No price in the brief.' }] } : clean),
      'brief.import.revise': script(),
    });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: u, post, docs }, { ...base(), generateWithFiles: m.run });
    expect(m.calls.map((c) => c.task)).toEqual(['brief.import.write', 'brief.import.check', 'brief.import.revise', 'brief.import.check']);
    expect(m.calls[2].input).toContain('"Show a real plant." No clip shows a plant.');
    expect(m.calls[2].input).toContain('States something the brief does not support: "costs $3"');
    // A break that names no real rule is not a break.
    expect(m.calls[2].input).not.toContain('made up');
    expect(out.check).toMatchObject({ rounds: 1, flags: [] });
  });

  it('flags what is still broken after two rewrites instead of passing it', async () => {
    const stuck = { breaks: [{ rule: 'r3', problem: 'No clip shows a plant.', fix: 'Show it.' }], unsupported: [] };
    const m = fake({ 'brief.import.write': script(), 'brief.import.check': stuck, 'brief.import.revise': script() });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: u, post, docs }, { ...base(), generateWithFiles: m.run });
    expect(m.calls.filter((c) => c.task === 'brief.import.revise').length).toBe(2);
    expect(out.check.flags).toEqual([{ kind: 'rule', rule: 'Show a real plant.', message: 'No clip shows a plant.' }]);
    expect(out.warnings?.[0]).toContain('Breaks the brief: Show a real plant.');
  });

  it('does not rewrite for a word count a few words over', async () => {
    const wordy = script({ clips: script().clips.map((c, i) => (i === 0 ? { ...c, say: 'I killed six ferns in one year before I worked out what I was doing wrong.' } : c)) });
    const m = fake({ 'brief.import.write': wordy, 'brief.import.check': clean });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: u, post, docs }, { ...base(), generateWithFiles: m.run });
    expect(m.calls.some((c) => c.task === 'brief.import.revise')).toBe(false);
    // It is still said on the post.
    expect((out.warnings ?? []).join(' ')).toContain('The hook is 16 words');
  });

  it('still holds the post to the word checks when the model check cannot run', async () => {
    const m = fake({ 'brief.import.write': script({ caption: 'Guaranteed.' }), 'brief.import.check': new Error('down'), 'brief.import.revise': script({ caption: 'Guaranteed again.' }) });
    const out = await writeImport(admin, { companyId: 'co-1', understanding: u, post, docs }, { ...base(), generateWithFiles: m.run });
    expect(out.check.judged).toBe(false);
    expect(out.check.flags[0]).toMatchObject({ kind: 'rule', rule: 'Never say guaranteed.' });
  });

  it('reads an import stored before briefs were read into rules', () => {
    const old = planUnderstanding({ product: 'Fernly.', guidance: '- Never say guaranteed\n- Tag the brand', claims: [{ wording: 'Reminds you.', qualifier: null }], posts: [] });
    expect(old.rules.map((r) => r.text)).toEqual(['Never say guaranteed', 'Tag the brand']);
    expect(old.facts[0].id).toBe('doc:1');
  });
});

describe('the close names the product', () => {
  const none = { rules: [] };
  const clipOf = (say: string, onScreen: string, cta: boolean) => ({ say, onScreen, cta, shot: '', demo_moment_id: null, claim_ids: [] });

  it('reads every name the product goes by', () => {
    expect(productNames('Inkbound AI', null, 'FieldVision (FV)', 'the product')).toEqual(['Inkbound AI', 'Inkbound', 'FieldVision']);
  });

  it('turns back a close that only asks for comments', () => {
    const names = productNames('Inkbound AI');
    const slides = { clips: [clipOf('', 'No coach knew my name', false), clipOf('', "Questions about recruiting? Leave them in the comments and I'll answer", true)] };
    expect(closeIssue(slides, 'Slideshow', names, none)).toContain('Inkbound AI');
    const named = { clips: [clipOf('', 'No coach knew my name', false), clipOf('', 'I send mine with Inkbound. Questions? Comments', true)] };
    expect(closeIssue(named, 'Slideshow', names, none)).toBeNull();
    const spoken = { clips: [clipOf('Hook.', 'Hook', false), clipOf("It's called inkbound, link's in my bio.", 'One email', true)] };
    expect(closeIssue(spoken, 'Talking Head', names, none)).toBeNull();
  });

  it('requires a visible name in Long Text and keeps fixed closing lines intact', () => {
    const names = productNames('Inkbound');
    const post = { clips: [clipOf('', 'Comment your grad year', true)] };
    expect(closeIssue(post, 'Long Text', names, none)).toContain('Name Inkbound');
    expect(closeIssue({ clips: [clipOf('Inkbound', 'the app', false)] }, 'Long Text', names, none)).toContain('Name Inkbound');
    expect(closeIssue({ clips: [clipOf('', 'i use inkbound to send mine', false)] }, 'Long Text', names, none)).toBeNull();
    const fixed = { rules: [{ id: 'r1', kind: 'cta', text: 'Close on the line.', need: 'all', where: 'anywhere', exact: ['Plan first. Shop once.'] }] } as unknown as Pick<Understanding, 'rules'>;
    expect(closeIssue(post, 'Talking Head', names, fixed)).toContain('Keep the required closing line intact');
    expect(closeIssue({ clips: [clipOf('I use Inkbound.', '', false), ...post.clips] }, 'Talking Head', names, fixed)).toBeNull();
    expect(closeIssue(post, 'Talking Head', [], none)).toBeNull();
  });
});
