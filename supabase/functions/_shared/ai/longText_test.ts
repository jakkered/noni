import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';

import { acceptVariants, fixedTokens, isListText, plainLongText, variantIssue, writeVariants } from './longText.ts';

const MASTER =
  "nothing is more humbling than going to the gym 6 days a week, taking creatine, hitting your protein shake every morning, and wondering why you still look exactly the same...\njust to realize you've been eating like an unsupervised 8 year old for the past 6 months.\ncalorai really be exposing things i didn't need to know";
const GOOD =
  "nothing is more humbling than hitting the gym 6 days a week, taking creatine, having your protein shake each morning, and wondering why you still look exactly the same...\njust to realize you've been eating like an unsupervised 8 year old for the last 6 months.\ncalorai really be exposing things i did not need to know";
const LIST = 'How to keep a fern alive:\n\n* Water it weekly not daily\n* Keep it out of direct sun\n* Use fernly.app for reminders\n* Mist the leaves every morning\n* Repot it once a year';

describe('variantIssue', () => {
  it('keeps the spoken name even when the company name ends in AI', () => {
    expect(variantIssue(MASTER, GOOD.replace('calorai', 'the app'), 'Calorai AI')).toBe('lost the product name');
  });
  it('passes a copy with a few small swaps', () => {
    expect(variantIssue(MASTER, GOOD, 'Calorai')).toBeNull();
  });
  it('drops anything with a dash', () => {
    expect(variantIssue(MASTER, GOOD.replace('week, taking', 'week — taking'), 'Calorai')).toBe('dash');
    expect(variantIssue(MASTER, GOOD.replace('week, taking', 'week - taking'), 'Calorai')).toBe('dash');
    expect(variantIssue(MASTER, GOOD.replace('week, taking', 'week -- taking'), 'Calorai')).toBe('dash');
  });
  it('drops a copy that changes a number, the product name, the case or the length', () => {
    expect(variantIssue(MASTER, GOOD.replace('6 days', '5 days'), 'Calorai')).toBe('numbers changed');
    expect(variantIssue(MASTER, GOOD.replace('calorai', 'this app'), 'Calorai')).toBe('lost the product name');
    expect(variantIssue(MASTER, `N${GOOD.slice(1)}`, 'Calorai')).toBe('capital letters added');
    expect(variantIssue(MASTER, `${GOOD} and honestly it changed how i think about every single meal i eat now`, 'Calorai')).toMatch(/^length/);
    expect(variantIssue(MASTER, MASTER.toUpperCase().toLowerCase(), 'Calorai')).toBe('same as the master');
  });
  it('drops marketing words, emoji, exclamation marks and new line shapes', () => {
    expect(variantIssue(MASTER, GOOD.replace('really be exposing', 'is a game changer exposing'), 'Calorai')).toBe('"game changer"');
    expect(variantIssue(MASTER, `${GOOD} \u{1F62D}`, 'Calorai')).toBe('emoji changed');
    expect(variantIssue(MASTER, GOOD.replace('to know', 'to know!'), 'Calorai')).toBe('exclamation mark');
    expect(variantIssue(MASTER, GOOD.replace('...\njust', '...\n\njust'), 'Calorai')).toBe('paragraphs changed');
  });
  it('keeps a list the same length, with its link, and lets the items move', () => {
    expect(isListText(LIST)).toBe(true);
    expect(fixedTokens(LIST)).toEqual(['fernly.app']);
    const moved = 'How to keep a fern alive:\n\n* Keep it out of direct sun\n* Water it weekly, not daily\n* Use fernly.app for reminders\n* Mist the leaves each morning\n* Repot it once a year';
    expect(variantIssue(LIST, moved, 'Fernly')).toBeNull();
    expect(variantIssue(LIST, moved.replace('\n* Repot it once a year', ''), 'Fernly')).not.toBeNull();
    expect(variantIssue(LIST, moved.replace('fernly.app', 'the fernly app'), 'Fernly')).toBe('lost fernly.app');
  });
});

describe('acceptVariants', () => {
  it('keeps the usable copies once each', () => {
    const other = GOOD.replace('wondering why', 'still wondering why');
    expect(acceptVariants(MASTER, [GOOD, GOOD, MASTER, other, 42, GOOD.replace('6 days', '7 days')], 'Calorai')).toEqual([GOOD, other]);
    expect(acceptVariants(MASTER, [GOOD], 'Calorai', [GOOD])).toEqual([]);
  });
});

describe('writeVariants', () => {
  it('reads older {a|b} saves as their first option', () => {
    expect(plainLongText('{Nobody|No one} told me')).toBe('Nobody told me');
  });
  it('asks once more when the first batch comes up short, and never returns an unchecked copy', async () => {
    const batches = [[GOOD, GOOD.replace('6 days', '9 days')], [GOOD.replace('wondering why', 'still wondering why')]];
    const inputs: string[] = [];
    // deno-lint-ignore no-explicit-any
    const generate = (async (args: any) => {
      inputs.push(args.input);
      return { data: { copies: batches.shift() ?? [] } };
      // deno-lint-ignore no-explicit-any
    }) as any;
    const out = await writeVariants({ master: MASTER, productName: 'Calorai', companyId: null }, { generate });
    expect(out).toHaveLength(2);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).toContain('These copies already exist');
    expect(await writeVariants({ master: 'too short', productName: '', companyId: null }, { generate })).toEqual([]);
  });
  it('adds to a pool: only new copies come back, none of them one already taken', async () => {
    const other = GOOD.replace('wondering why', 'still wondering why');
    const inputs: string[] = [];
    // deno-lint-ignore no-explicit-any
    const generate = (async (args: any) => {
      inputs.push(args.input);
      return { data: { copies: inputs.length === 1 ? [GOOD, other] : [] } };
      // deno-lint-ignore no-explicit-any
    }) as any;
    expect(await writeVariants({ master: MASTER, productName: 'Calorai', companyId: null, taken: [GOOD], target: 2 }, { generate })).toEqual([other]);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain('These copies already exist');
    expect(await writeVariants({ master: MASTER, productName: 'Calorai', companyId: null, taken: [GOOD, other], target: 2 }, { generate })).toEqual([]);
    expect(inputs).toHaveLength(1);
  });
});
