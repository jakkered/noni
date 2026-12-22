import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';

import {
  acceptClipCopies,
  acceptMovable,
  CLIP_VARIANTS_SCHEMA,
  clipCopyIssue,
  clipsFingerprint,
  clipVariantsInput,
  fnv1a32Hex,
  lengthBounds,
  readClips,
  sayFingerprint,
  splitMarker,
  writeClipVariants,
} from './clipVariants.ts';
import { assertStrictSchema } from './llm.ts';

const doc = (...texts: [string, string][]) => ({ texts: texts.map(([id, text]) => ({ id, text, x: 10, y: 20 })) });
const CLIPS = [
  { id: 'a', text: '', onScreen: '5 tips', cta: false, green: false, gs: null, doc: null },
  { id: 'b', text: 'say this', onScreen: 'ignored when a doc has texts', cta: true, green: false, gs: null, doc: doc(['t1', '1. Put your best clips first'], ['t2', 'Keep it short']) },
];

const POST = [
  { id: 'h', text: '', onScreen: '4 tips for a better highlight video', cta: false, doc: null },
  { id: 'c1', text: 'Open strong.', onScreen: '1. Put your best clips first', cta: false, doc: null },
  { id: 'c2', text: '', onScreen: '2. Keep it under 30 seconds', cta: false, doc: null },
  { id: 'c3', text: '', onScreen: '3. Try Clipsy free', cta: true, doc: null },
  { id: 'c4', text: '', onScreen: '4. Then follow for more', cta: false, doc: null },
];

describe('clipsFingerprint', () => {
  it('is FNV-1a 32 in lowercase hex', () => {
    // Published test vectors for FNV-1a 32.
    expect(fnv1a32Hex('')).toBe('811c9dc5');
    expect(fnv1a32Hex('a')).toBe('e40c292c');
    expect(fnv1a32Hex('foobar')).toBe('bf9cf968');
  });
  it('matches a hand written example', () => {
    const written = '[["a",false,[["_","5 tips"]]],["b",true,[["t1","1. Put your best clips first"],["t2","Keep it short"]]]]';
    expect(clipsFingerprint(CLIPS)).toBe(fnv1a32Hex(written));
    // The same string summed by a separate FNV-1a written over bytes.
    expect(clipsFingerprint(CLIPS)).toBe('c1ae5842');
  });
  it('is stable, and moves only with id, cta and on-screen text', () => {
    const again = JSON.parse(JSON.stringify(CLIPS));
    expect(clipsFingerprint(again)).toBe(clipsFingerprint(CLIPS));
    again[1].text = 'a new script';
    again[1].doc.texts[0].x = 99;
    again[1].onScreen = 'still ignored';
    expect(clipsFingerprint(again)).toBe(clipsFingerprint(CLIPS));
    for (const change of [
      (c: typeof again) => (c[1].doc.texts[0].text = '1. Put your best clip first'),
      (c: typeof again) => (c[1].cta = false),
      (c: typeof again) => (c[0].onScreen = '6 tips'),
      (c: typeof again) => (c[0].id = 'z'),
      (c: typeof again) => c.reverse(),
    ]) {
      const next = JSON.parse(JSON.stringify(CLIPS));
      change(next);
      expect(clipsFingerprint(next)).not.toBe(clipsFingerprint(CLIPS));
    }
  });
  it('reads a clip with no doc texts and no onScreen as an empty text', () => {
    expect(clipsFingerprint([{ id: 'a', doc: { texts: [] } }])).toBe(fnv1a32Hex('[["a",false,[["_",""]]]]'));
  });
});

describe('splitMarker', () => {
  it('splits each kind of number marker from the text', () => {
    expect(splitMarker('1. x')).toEqual({ marker: '1. ', number: 1, body: 'x' });
    expect(splitMarker('#2 x')).toEqual({ marker: '#2 ', number: 2, body: 'x' });
    expect(splitMarker('3) x')).toEqual({ marker: '3) ', number: 3, body: 'x' });
    expect(splitMarker('Tip 4: x')).toEqual({ marker: 'Tip 4: ', number: 4, body: 'x' });
    expect(splitMarker('  No. 12  Keep it short ')).toEqual({ marker: '  No. 12  ', number: 12, body: 'Keep it short' });
  });
  it('leaves a text with no marker alone', () => {
    expect(splitMarker('Put your best clips first')).toEqual({ marker: '', number: null, body: 'Put your best clips first' });
    expect(splitMarker('100 days of this')).toEqual({ marker: '', number: null, body: '100 days of this' });
    expect(splitMarker('3x faster')).toEqual({ marker: '', number: null, body: '3x faster' });
    expect(splitMarker('10 minutes a day')).toEqual({ marker: '', number: null, body: '10 minutes a day' });
    expect(splitMarker('5 tips for the perfect highlight video')).toEqual({ marker: '', number: null, body: '5 tips for the perfect highlight video' });
  });
});

describe('readClips', () => {
  it('keys every text but the hook, without its number', () => {
    const { clips, texts } = readClips(CLIPS);
    expect(texts).toEqual([
      { key: 'b/t1', clipId: 'b', body: 'Put your best clips first' },
      { key: 'b/t2', clipId: 'b', body: 'Keep it short' },
    ]);
    expect(clips[0]).toEqual({ id: 'a', hook: true, cta: false, say: '', texts: [{ key: null, body: '5 tips' }] });
    expect(readClips(POST).texts.map((t) => t.key)).toEqual(['c1/_', 'c2/_', 'c3/_', 'c4/_']);
  });
  it('shows the model the bodies and asks only for the keys named', () => {
    const { clips } = readClips(POST);
    const all = clipVariantsInput({ title: 'Highlights', productName: 'Clipsy', clips });
    expect(all).toContain('<clip id="h" hook="true">');
    expect(all).toContain('<clip id="c3" cta="true">');
    expect(all).toContain('<says>Open strong.</says>');
    expect(all).toContain('<text key="c1/_">Put your best clips first</text>');
    expect(all).not.toContain('1. Put');
    const some = clipVariantsInput({ title: '', productName: '', clips }, new Set(['c2/_']), { 'c2/_': ['Stay under 30 seconds'], 'c1/_': ['Lead with your best clips'] });
    expect(some).toContain('<text>Put your best clips first</text>');
    expect(some).toContain('<text key="c2/_">');
    expect(some).toContain('<taken key="c2/_">\nStay under 30 seconds');
    expect(some).not.toContain('<taken key="c1/_">');
  });
});

describe('clipCopyIssue', () => {
  const ORIGINAL = 'Put your best clips first with Clipsy in 30 seconds';
  const GOOD = 'Lead with your best clips using Clipsy in 30 seconds';
  it('passes a light rewording', () => {
    expect(clipCopyIssue(ORIGINAL, GOOD, 'Clipsy')).toBeNull();
    expect(clipCopyIssue('Try it free', 'Start for free', '')).toBeNull();
  });
  it('drops a copy that is empty or the original again', () => {
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('Clipsy', 'the app'), 'Clipsy AI')).toBe('lost the product name');
    expect(clipCopyIssue(ORIGINAL, '  ', 'Clipsy')).toBe('empty');
    expect(clipCopyIssue(ORIGINAL, 'put your best clips first, with clipsy in 30 seconds.', 'Clipsy')).toBe('same as the original');
  });
  it('drops a leading number', () => {
    expect(clipCopyIssue(ORIGINAL, `1. ${GOOD}`, 'Clipsy')).toBe('leading number');
    expect(clipCopyIssue(ORIGINAL, `Tip 2: ${GOOD}`, 'Clipsy')).toBe('leading number');
  });
  it('drops dashes used as punctuation', () => {
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('clips using', 'clips — using'), 'Clipsy')).toBe('dash');
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('clips using', 'clips – using'), 'Clipsy')).toBe('dash');
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('clips using', 'clips - using'), 'Clipsy')).toBe('dash');
  });
  it('drops emoji, hashtags, quotes and new exclamation marks', () => {
    expect(clipCopyIssue(ORIGINAL, `${GOOD} \u{1F525}`, 'Clipsy')).toBe('emoji changed');
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('using Clipsy', '#Clipsy'), 'Clipsy')).toBe('hashtag');
    expect(clipCopyIssue(ORIGINAL, `"${GOOD}"`, 'Clipsy')).toBe('quoted');
    expect(clipCopyIssue(ORIGINAL, `${GOOD}!`, 'Clipsy')).toBe('exclamation mark');
  });
  it('drops changed digits', () => {
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('30', '20'), 'Clipsy')).toBe('numbers changed');
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('30 seconds', 'thirty secs'), 'Clipsy')).toBe('numbers changed');
    expect(clipCopyIssue('Post every day', 'Post 7 days a week', '')).toBe('numbers changed');
  });
  it('drops a copy outside the length the box holds', () => {
    expect(lengthBounds('Try it free')).toEqual({ min: 8, max: 14 });
    expect(lengthBounds('x'.repeat(100))).toEqual({ min: 85, max: 115 });
    expect(clipCopyIssue('Try it free', 'Give it a try for free', '')).toMatch(/^length/);
    expect(clipCopyIssue(ORIGINAL, 'Best clips first with Clipsy in 30 secs', 'Clipsy')).toMatch(/^length/);
    expect(clipCopyIssue(ORIGINAL, `${GOOD} or even less`, 'Clipsy')).toMatch(/^length/);
  });
  it('drops a copy that loses the product name', () => {
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('Clipsy', 'theapp'), 'Clipsy')).toBe('lost the product name');
    expect(clipCopyIssue(ORIGINAL, GOOD.replace('Clipsy', 'Clipsie'), 'Clipsy')).toBe('lost the product name');
  });
  it('drops a change of capitalisation style or ending', () => {
    expect(clipCopyIssue('put your best clips first', 'Lead with your best clips', '')).toBe('capital letters added');
    expect(clipCopyIssue('BEST CLIPS FIRST', 'Lead best clips', '')).toBe('capital letters dropped');
    expect(clipCopyIssue(ORIGINAL, `l${GOOD.slice(1)}`, 'Clipsy')).toBe('first letter case changed');
    expect(clipCopyIssue(ORIGINAL, `${GOOD}.`, 'Clipsy')).toBe('end mark changed');
  });
  it('drops hype words and a text rewritten into something else', () => {
    expect(clipCopyIssue('This made editing so much faster for me', 'This made editing a game changer for me', '')).toBe('"game changer"');
    expect(clipCopyIssue(ORIGINAL, 'Open on the strongest moment via Clipsy within 30 secs', 'Clipsy')).toBe('rewritten too far');
  });
});

describe('acceptClipCopies', () => {
  it('keeps each usable copy once', () => {
    const original = 'Put your best clips first';
    const copies = ['Lead with your best clips', 'lead with your best clips.', original, 'Start with your best clips', 7, '', '1. Open with your best clips', 'Your best clips go first'];
    expect(acceptClipCopies(original, copies, '')).toEqual(['Lead with your best clips', 'Start with your best clips', 'Your best clips go first']);
    expect(acceptClipCopies(original, copies, '', ['Lead with your best clips!'])).toEqual(['Start with your best clips', 'Your best clips go first']);
    expect(acceptClipCopies(original, 'not a list', '')).toEqual([]);
  });
});

describe('acceptMovable', () => {
  const { clips } = readClips(POST);
  it('keeps known clips in brief order, never the hook', () => {
    expect(acceptMovable(['c3', 'h', 'c1', 'nope', 'c1', 4, 'c2'], clips)).toEqual(['c1', 'c2', 'c3']);
  });
  it('leaves out a clip that points back or closes the post', () => {
    expect(acceptMovable(['c1', 'c2', 'c4'], clips)).toEqual(['c1', 'c2']);
  });
  it('is empty when fewer than two can move', () => {
    expect(acceptMovable(['c1', 'h'], clips)).toEqual([]);
    expect(acceptMovable(null, clips)).toEqual([]);
  });
});

describe('writeClipVariants', () => {
  it('uses a schema structured outputs accepts', () => {
    assertStrictSchema(CLIP_VARIANTS_SCHEMA);
  });
  it('rewords only the scripts, never moves a clip, and asks once more only for the lines still short', async () => {
    const clips = [
      { id: 'h', text: 'Two tips for your highlight video.', onScreen: '2 tips', cta: false, doc: null },
      { id: 'c1', text: 'Put your best clips first.', onScreen: '1. Best clips first', cta: false, doc: null },
      { id: 'c2', text: 'Keep it under 30 seconds.', onScreen: '2. Under 30 seconds', cta: false, doc: null },
    ];
    const c1 = ['Lead with your best clips.', 'Start with your best clips.', 'Your best clips go first.', 'Open with your best clips.'];
    const c2 = ['Stay under 30 seconds.', 'Keep it below 30 seconds.'];
    const answers = [
      { movable: ['c1', 'c2'], texts: [{ key: 'c1/say', copies: c1 }, { key: 'c2/say', copies: [c2[0]] }, { key: 'c1/_', copies: ['Best clips go first'] }] },
      { movable: ['c2'], texts: [{ key: 'c2/say', copies: [c2[1]] }] },
    ];
    // deno-lint-ignore no-explicit-any
    const calls: any[] = [];
    // deno-lint-ignore no-explicit-any
    const generate = (async (args: any) => {
      calls.push(args);
      return { data: answers.shift() };
      // deno-lint-ignore no-explicit-any
    }) as any;
    const out = await writeClipVariants({ title: 'Highlights', productName: '', clips, companyId: null }, { generate });
    expect(out.answered).toBe(true);
    expect(out.movable).toEqual([]);
    expect(out.texts).toEqual({ 'c1/say': c1, 'c2/say': c2 });
    expect(calls).toHaveLength(2);
    expect(calls[1].input).toContain('Write copies only for these keys: c2/say.');
  });
  it('keeps the copies of lines an edit left alone and asks only for the rest', async () => {
    const clips = [
      { id: 'h', text: 'Hook line.', onScreen: '', cta: false, doc: null },
      { id: 'a', text: 'Put your best clips first.', onScreen: '', cta: false, doc: null },
      { id: 'b', text: 'Keep it under a minute.', onScreen: '', cta: false, doc: null },
    ];
    const kept = ['Lead with your best clips.', 'Start with your best clips.', 'Your best clips go first.', 'Open with your best clips.'];
    const B = ['Keep it below a minute.', 'Hold it under a minute.', 'Keep it to under a minute.', 'Make it under a minute.'];
    const inputs: string[] = [];
    const generate = ((req: { input: string }) => {
      inputs.push(req.input);
      return Promise.resolve({ data: { movable: [], texts: [{ key: 'b/say', copies: B }] } });
    }) as never;
    const out = await writeClipVariants({ title: '', productName: '', clips, companyId: null, keep: { 'a/say': kept } }, { generate });
    expect(out.texts['a/say']).toEqual(kept);
    expect(out.texts['b/say']).toEqual(B);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain('Write copies only for these keys: b/say.');
  });
  it('never throws when the model fails, and says it got no answer', async () => {
    // deno-lint-ignore no-explicit-any
    const generate = (() => Promise.reject(new Error('down'))) as any;
    expect(await writeClipVariants({ title: '', productName: '', clips: POST, companyId: null }, { generate })).toEqual({ movable: [], texts: {}, answered: false });
  });
  it('makes no call for a brief with nothing on screen', async () => {
    let called = 0;
    // deno-lint-ignore no-explicit-any
    const generate = (() => { called += 1; return Promise.reject(new Error('no')); }) as any;
    const bare = [{ id: 'a', onScreen: 'Hook' }, { id: 'b', onScreen: '' }];
    expect(await writeClipVariants({ title: '', productName: '', clips: bare, companyId: null }, { generate })).toEqual({ movable: [], texts: {}, answered: true });
    expect(called).toBe(0);
  });
});

describe('writeClipVariants grow', () => {
  it('adds copies to the pool it was given, and no clip ever moves', async () => {
    const clips = [
      { id: 'h', text: 'Three tips.', onScreen: '3 tips', cta: false, doc: null },
      { id: 'a', text: 'Put your best clips first.', onScreen: 'Put your best clips first', cta: false, doc: null },
      { id: 'b', text: 'Keep it under a minute.', onScreen: 'Keep it under a minute', cta: false, doc: null },
    ];
    const have = { movable: ['a', 'b'], texts: { 'a/say': ['Lead with your best clips.'], 'b/say': ['Stay under a minute.'] } };
    const inputs: string[] = [];
    const generate = ((req: { input: string }) => {
      inputs.push(req.input);
      return Promise.resolve({ data: { movable: [], texts: [
        { key: 'a/say', copies: ['Lead with your best clips.', 'Open with your best clips.', 'Start with your best clips.', 'Your best clips go first.', 'Show your best clips first.'] },
        { key: 'b/say', copies: ['Keep it below a minute.', 'Hold it under a minute.', 'Keep it to under a minute.', 'Make it under a minute.'] },
      ] } });
    }) as never;
    const out = await writeClipVariants({ title: '3 tips', productName: '', clips, companyId: null, grow: have }, { generate });
    expect(out.answered).toBe(true);
    expect(out.movable).toEqual([]);
    expect(out.texts['a/say'][0]).toBe('Lead with your best clips.');
    expect(out.texts['a/say'].length).toBeGreaterThanOrEqual(5);
    expect(new Set(out.texts['a/say']).size).toBe(out.texts['a/say'].length);
    expect(out.texts['b/say'].length).toBeGreaterThanOrEqual(5);
    expect(out.texts['a/_']).toBeUndefined();
    expect(inputs[0]).toContain('These copies already exist');
  });
});

describe('a Talking Head', () => {
  const TALK = [
    { id: 'h', text: 'Here are two tips for your highlight video.', onScreen: '2 tips', cta: false, doc: null },
    { id: 'a', text: '1. Put your best clips first, coaches decide fast.', onScreen: '1. Best clips first', cta: false, doc: null },
    { id: 'b', text: 'Keep the whole thing under a minute.', onScreen: '', cta: false, doc: null },
  ];
  const A = ['Lead with your best clips, coaches decide fast.', 'Put your best clips up front, coaches decide fast.', 'Start with your best clips, coaches decide fast.', 'Your best clips go first, coaches decide fast.'];
  const B = ['Keep the whole video under a minute.', 'Hold the whole thing under a minute.', 'Keep all of it under a minute.', 'Keep the whole thing below a minute.'];

  it('prints the scripts the way the app does', () => {
    expect(sayFingerprint(TALK)).toBe(fnv1a32Hex(JSON.stringify(TALK.map((c) => [c.id, c.text]))));
    expect(sayFingerprint([TALK[0], { ...TALK[1], text: 'Lead with your best clip.' }, TALK[2]])).not.toBe(sayFingerprint(TALK));
    // What is on screen is the other fingerprint's business.
    expect(sayFingerprint([TALK[0], { ...TALK[1], onScreen: 'x' }, TALK[2]])).toBe(sayFingerprint(TALK));
  });

  it('keys what is said after the hook, without its number, and only when asked', () => {
    const { clips, texts } = readClips(TALK, { say: true });
    expect(texts.map((t) => t.key)).toEqual(['a/_', 'a/say', 'b/say']);
    expect(texts[1].body).toBe('Put your best clips first, coaches decide fast.');
    expect(clips[0].sayKey).toBeUndefined();
    expect(readClips(TALK).texts.map((t) => t.key)).toEqual(['a/_']);
    const input = clipVariantsInput({ title: 'T', productName: '', clips, lockOrder: true });
    expect(input).toContain('<says>Here are two tips for your highlight video.</says>');
    expect(input).toContain('<says key="a/say">Put your best clips first, coaches decide fast.</says>');
    expect(input).toContain('The clips of this post keep their order.');
  });

  it('rewords the scripts and never lets a clip move', async () => {
    // deno-lint-ignore no-explicit-any
    const generate = (() => Promise.resolve({ data: { movable: ['a', 'b'], texts: [
      { key: 'a/say', copies: [...A, 'Put your best clips first, coaches decide fast.', 'Buy our amazing app today and win.'] },
      { key: 'b/say', copies: [...B, 'Keep the whole thing under 2 minutes.'] },
      { key: 'a/_', copies: ['Best clips go first', 'Lead with best clips', 'Top clips come first', 'Best clips up first'] },
      { key: 'h/say', copies: ['Two tips for your highlight video here.'] },
    ] } })) as any;
    const out = await writeClipVariants({ title: 'Highlights', productName: '', clips: TALK, companyId: null, talkingHead: true }, { generate });
    expect(out.movable).toEqual([]);
    expect(out.texts['a/say']).toEqual(A);
    expect(out.texts['b/say']).toEqual(B);
    expect(out.texts['h/say']).toBeUndefined();
    // What is on screen is never reworded.
    expect(out.texts['a/_']).toBeUndefined();
  });

  it('writes script copies for a post with nothing on screen', async () => {
    const bare = TALK.map((c) => ({ ...c, onScreen: '' }));
    // deno-lint-ignore no-explicit-any
    const generate = (() => Promise.resolve({ data: { movable: [], texts: [{ key: 'a/say', copies: A }, { key: 'b/say', copies: B }] } })) as any;
    const out = await writeClipVariants({ title: '', productName: '', clips: bare, companyId: null, talkingHead: true }, { generate });
    expect(Object.keys(out.texts).sort()).toEqual(['a/say', 'b/say']);
  });

  it('drops a grown pool\'s old order', async () => {
    // deno-lint-ignore no-explicit-any
    const generate = (() => Promise.resolve({ data: { movable: [], texts: [] } })) as any;
    const out = await writeClipVariants({ title: '', productName: '', clips: TALK, companyId: null, talkingHead: true, grow: { movable: ['a', 'b'], texts: { 'a/say': A } } }, { generate });
    expect(out.movable).toEqual([]);
    expect(out.texts['a/say']).toEqual(A);
  });
});
