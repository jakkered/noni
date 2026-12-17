import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';

import { assertStrictSchema } from './llm.ts';
import { adHits, CAPTION_SCHEMA, captionBody, fillHashtags, captionClashes, captionKey, captionRepeats, captionInput, captionIssue, joinCaption, namesProduct, pickHashtags, plainCaption, suggestTags, writeCaption, type CaptionMaterial } from './postCaption.ts';

const M: CaptionMaterial = {
  productName: 'Fern',
  sells: 'Fern is an app that reminds you when to water each plant.',
  audience: 'People who keep killing their houseplants.',
  title: '3 rules for keeping a fern alive',
  notes: '',
  onScreen: ['3 rules for keeping a fern alive', '1. Water on a schedule', '2. Keep it out of direct sun'],
  said: '',
  master: 'how to keep a fern alive when you forget to water it. Fern reminds me.',
  phrase: 'how to keep a fern alive',
  taken: ['how to keep a fern alive when you forget to water it. Fern reminds me. #plants #fern'],
};
const free: CaptionMaterial = { ...M, master: '', phrase: '', taken: [], title: '', onScreen: [] };

describe('captionIssue', () => {
  it('passes a plain caption that names the product', () => {
    expect(captionIssue('how to keep a fern alive, honestly Fern does the remembering for me', M)).toBeNull();
    expect(captionIssue('my plants stopped dying once I let Fern tell me when to water', free)).toBeNull();
  });
  it('rejects ad wording', () => {
    for (const bad of [
      'Fern is so good, link in bio',
      'get Fern with code PLANT10',
      'Fern is 20% off right now',
      'download Fern now and thank me later',
      'check out Fern if your plants keep dying',
      'Fern is only $5 and my plants are alive',
      'go to fern.app if your plants keep dying',
      'follow for more plant tips, I use Fern',
      'sponsored by Fern but I mean it',
    ]) {
      expect(captionIssue(bad, free)).toMatch(/reads like an ad/);
    }
  });
  it('lets through what the company caption already says', () => {
    expect(adHits('Fern keeps them alive, link in bio', 'my plants live now. link in bio')).toEqual([]);
  });
  it('rejects hashtags, dashes, emoji, hype, invented numbers and a missing name', () => {
    expect(captionIssue('Fern keeps my plants alive #plants', free)).toBe('hashtags in the text');
    expect(captionIssue('Fern keeps my plants alive — finally', free)).toBe('dash');
    expect(captionIssue('Fern keeps my plants alive 🌱', free)).toBe('emoji');
    expect(captionIssue('Fern is a game changer for my plants', free)).toBe('"game changer"');
    expect(captionIssue('Fern saved 12 of my plants this year', free)).toMatch(/a number/);
    expect(captionIssue('this app keeps every plant I own alive', free)).toBe('does not name Fern');
  });
  it('keeps a number the post already shows', () => {
    expect(captionIssue('how to keep a fern alive, these 3 rules plus Fern did it for me', M)).toBeNull();
  });
  it('does not force the search phrase word for word, and needs a caption nobody else has', () => {
    expect(captionIssue('Fern taught me how to keep a fern alive. finally', { ...M, phrase: 'keep a fern alive at home', taken: [] })).toBeNull();
    expect(captionIssue('how to keep a fern alive when you forget to water it, Fern reminds me', M)).toBe('too close to another caption');
  });
});

describe('namesProduct', () => {
  it('takes the name as people say it', () => {
    expect(namesProduct('inkbound sorted my whole recruiting list', 'Inkbound AI')).toBe(true);
    expect(namesProduct('inkbound ai sorted it', 'Inkbound AI')).toBe(true);
    expect(namesProduct('this app sorted my whole recruiting list', 'Inkbound AI')).toBe(false);
    expect(namesProduct('ferns are hard to keep alive', 'Fern App')).toBe(false);
  });
});

describe('captionClashes', () => {
  it('finds the same caption whatever the tags and case', () => {
    expect(captionClashes('Fern reminds me to water. #a #b', ['fern reminds me to water #c'])).toBe(true);
    expect(captionClashes('Fern reminds me to water.', ['my plants are alive because of Fern'])).toBe(false);
  });
});

describe('pickHashtags', () => {
  const bank = ['plants', 'fern', 'houseplants', 'planttok', 'plantcare', 'indoorplants', 'greenthumb'];
  it('gives three to five allowed tags, steady per seed', () => {
    const a = pickHashtags(bank, 'post-1');
    expect(a.length).toBeGreaterThanOrEqual(3);
    expect(a.length).toBeLessThanOrEqual(5);
    expect(a.every((t) => bank.includes(t.slice(1)))).toBe(true);
    expect(pickHashtags(bank, 'post-1')).toEqual(a);
  });
  it('gives different posts different tag blocks', () => {
    const blocks = new Set(Array.from({ length: 20 }, (_, i) => pickHashtags(bank, `post-${i}`).join(' ')));
    expect(blocks.size).toBeGreaterThan(12);
  });
  it('keeps a disclosure tag first and uses no tags when none are allowed', () => {
    expect(pickHashtags(bank, 'x', 'love it #ad #plants')[0]).toBe('#ad');
    expect(pickHashtags(bank, 'x', 'love it #fernpartner')[0]).toBe('#fernpartner');
    expect(pickHashtags([], 'x')).toEqual([]);
  });
  it('joins words and tags', () => {
    expect(joinCaption('hello Fern', ['#a', '#b'])).toBe('hello Fern #a #b');
    expect(captionBody('hello Fern #a #b')).toBe('hello Fern');
  });
});

describe('writeCaption', () => {
  it('has a strict schema and shows the model the post', () => {
    assertStrictSchema(CAPTION_SCHEMA);
    const input = captionInput(M);
    expect(input).toContain('The product is called Fern.');
    expect(input).toContain('- 1. Water on a schedule');
    expect(input).toContain('Captions already used');
  });
  it('returns the first candidate that passes', async () => {
    const generate = (() => Promise.resolve({ data: { captions: ['Buy Fern now, link in bio', 'my plants stopped dying once Fern started reminding me'] } })) as never;
    const out = await writeCaption(free, { companyId: null }, { generate });
    expect(out.body).toBe('my plants stopped dying once Fern started reminding me');
    expect(out.rejected.length).toBe(1);
  });
  it('asks again with what was wrong, three writes in all, then gives up', async () => {
    const inputs: string[] = [];
    const generate = ((req: { input: string }) => {
      inputs.push(req.input);
      return Promise.resolve({ data: { captions: ['Fern is 50% off today'] } });
    }) as never;
    const out = await writeCaption(free, { companyId: null }, { generate });
    expect(out.body).toBeNull();
    expect(inputs.length).toBe(3);
    expect(inputs[1]).toContain('These were thrown away');
  });
  it('takes one that is only close to a used caption, never one word for word', async () => {
    const used = 'my plants stopped dying once Fern started reminding me';
    const m = { ...free, taken: [used] };
    const same = (() => Promise.resolve({ data: { captions: ['My plants stopped dying, once Fern started reminding me!'] } })) as never;
    expect((await writeCaption(m, { companyId: null }, { generate: same })).body).toBeNull();
    const close = (() => Promise.resolve({ data: { captions: ['my plants stopped dying when Fern started reminding me daily'] } })) as never;
    expect((await writeCaption(m, { companyId: null }, { generate: close })).body).toBe('my plants stopped dying when Fern started reminding me daily');
  });
  it('compares captions without tags, case or punctuation', () => {
    expect(captionKey('Fern, reminds me to water! #plants')).toBe('fern reminds me to water');
    expect(captionRepeats('fern reminds me to water #a', ['Fern reminds me to water.'])).toBe(true);
    expect(captionRepeats('fern reminds me to water daily', ['Fern reminds me to water.'])).toBe(false);
  });
  it('survives a failed call', async () => {
    let n = 0;
    const generate = (() => {
      n += 1;
      return n === 1 ? Promise.reject(new Error('down')) : Promise.resolve({ data: { captions: ['Fern is how I remember to water anything'] } });
    }) as never;
    expect((await writeCaption(free, { companyId: null }, { generate })).body).toBe('Fern is how I remember to water anything');
  });
});

describe('the five hashtags of a post', () => {
  it("fills up from the product's own tag and the niche tags, each once, never a reach tag", () => {
    expect(fillHashtags([], ['collegesoccer', 'fyp', 'd1soccer', 'CollegeSoccer', 'soccer recruiting', 'recruiting', 'highlightvideo'], 'Inkbound AI')).toEqual(['#inkboundai', '#collegesoccer', '#d1soccer', '#soccerrecruiting', '#recruiting']);
  });

  it("keeps the company's own tags first and adds only what is missing", () => {
    expect(fillHashtags(['#ad', '#plants', '#fern'], ['houseplants', 'plantcare'], 'Fern')).toEqual(['#ad', '#plants', '#fern', '#houseplants', '#plantcare']);
  });
});

describe('the read-back that picks a caption', () => {
  const two = ['been using Fern for my fern, how to keep a fern alive finally clicked', 'how to keep a fern alive, the three rules I follow. Fern reminds me when to water'];

  it('takes the candidate that scores best, not the first that is allowed', async () => {
    const gen = (async (req: { task: string }) =>
      req.task === 'post.caption' ? { data: { captions: two } } : { data: { scores: [{ score: 60, why: 'bent' }, { score: 95, why: 'reads right' }] } }) as never;
    const out = await writeCaption({ ...M, taken: [] }, { companyId: null, rounds: 1 }, { generate: gen });
    expect(out.body).toBe(two[1]);
    expect(out.score).toBe(95);
  });

  it('writes again when nothing passes, and still hands back the best it has', async () => {
    let calls = 0;
    const gen = (async (req: { task: string }) => {
      if (req.task === 'post.caption') {
        calls += 1;
        return { data: { captions: [two[calls - 1]] } };
      }
      return { data: { scores: [{ score: calls === 1 ? 70 : 80, why: 'stiff' }] } };
    }) as never;
    const out = await writeCaption({ ...M, taken: [] }, { companyId: null, rounds: 2 }, { generate: gen });
    expect(calls).toBe(2);
    expect(out.body).toBe(two[1]);
    expect(out.score).toBe(80);
  });
});

// ---------------------------------------------------------------- the plain caption

const PLAIN: CaptionMaterial = {
  productName: 'Inkbound AI',
  sells: '',
  audience: '',
  title: 'Recruiting Redo Three Steps',
  notes: '',
  onScreen: ['HOW TO GET\nRECRUITED TO PLAY\nCOLLEGE SOCCER', 'TALENT ALONE', '1. BUILD A\nHIGHLIGHT REEL\nNOT AN EDIT'],
  said: '',
  master: '',
  phrase: '',
  taken: [],
};

describe('plainCaption', () => {
it('passes every check and names the product', () => {
  const c = plainCaption(PLAIN, 'a');
  expect(c).toBeTruthy();
  expect(captionIssue(c!, PLAIN)).toBeNull();
  expect(c).toContain('Inkbound');
});

it('never one already taken, for many posts of one brief', () => {
  const taken: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    const c = plainCaption({ ...PLAIN, taken }, `post-${i}`);
    expect(c).toBeTruthy();
    expect(captionRepeats(c!, taken)).toBe(false);
    taken.push(c!);
  }
});

it('a post with no words of its own still gets one', () => {
  expect(plainCaption({ ...PLAIN, onScreen: [] }, 'a')).toBeTruthy();
});

it('the read-back and the tags run past the month limit, like the caption', async () => {
  const asked: Record<string, unknown>[] = [];
  const gen = ((req: Record<string, unknown>) => {
    asked.push(req);
    return Promise.resolve({ data: req.task === 'post.caption' ? { captions: ['been using Inkbound for the emailing part of this'] } : req.task === 'post.tags' ? { tags: [] } : { scores: [{ score: 95, why: '' }] } });
  }) as never;
  const out = await writeCaption(PLAIN, { companyId: 'c' }, { generate: gen });
  await suggestTags(PLAIN, { companyId: 'c' }, { generate: gen });
  expect(out.body).toBeTruthy();
  expect(asked.map((r) => [r.task, r.safety])).toEqual([['post.caption', true], ['post.caption.check', true], ['post.tags', true]]);
});
});
