// The deterministic parts of the brief engine, with a fake model. Run from
// supabase/functions: DENO_NO_PACKAGE_JSON=1 deno test --allow-env _shared/ai/
import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';
import {
  ANGLE_SCHEMA,
  CRITIC_SCHEMA,
  ENGINE_SYSTEM,
  OUTLINE_SCHEMA,
  SCRIPT_SCHEMA,
  TITLES_SCHEMA,
  WRITER_EFFORT,
  askBrief,
  tidyAnswers,
  budgetFor,
  buildContext,
  tallyBriefViews,
  workedBlock,
  checkScript,
  countWords,
  enforceScript,
  legacyClaimId,
  resolveSpins,
  sanitizeCopy,
  writeBrief,
  type AdminClient,
  type Angle,
  type BriefEngineDeps,
  type CheckContext,
  type Critique,
  type GenerateArgs,
  type LegacyBrand,
  type ManagerAnswer,
  type QueuedQuestion,
  type Script,
  managerOutline,
} from './briefEngine.ts';
import type { BrainContext, BriefPlan, PlanClip, ReferenceAnalysis } from './contracts.ts';
import { PLAYBOOK_CORE, PLAYBOOK_REFERENCE, playbookForType } from './playbook.ts';

// ---------------------------------------------------------------- fixtures (an invented plant-care app)

const brain = (over: Partial<BrainContext> = {}): BrainContext => ({
  companyId: 'co-1',
  productName: 'Fernly',
  core: 'Fernly is a phone app that tells people when to water each houseplant.',
  constraints: 'Never say a plant cannot die.',
  retrieved: 'Quote [q1]: "I have killed three ferns and I do not know why."',
  approvedClaims: [
    { id: 'c2', wording: 'Reminds you on the day each plant needs water.', qualifier: null },
    { id: 'c1', wording: 'Identifies a plant from one photo.', qualifier: 'most common houseplants' },
  ],
  demoMoments: [
    { id: 'd1', title: 'Photo to schedule', start_state: 'the camera', user_action: 'photographs a plant', end_state: 'a watering schedule', seconds: 5, media_url: null },
  ],
  conflicts: [],
  coverage: 0.8,
  missing: [],
  bannedPhrases: ['green thumb'],
  ...over,
});

const legacy: LegacyBrand = {
  companyName: 'Fernly Inc',
  productName: 'Fernly',
  tone: 'dry',
  audience: 'people with a few houseplants',
  products: 'A plant watering app.',
  pillars: [],
  buyingPath: null,
  vertical: null,
  docs: { productTruth: 'Old sheet text.', audienceNiche: '', voice: '' },
  approvedClaims: [{ id: 'pf-9', name: 'Light meter', what_it_does: 'Measures light with the camera.', claim: '' }],
  features: [],
  hashtagBank: [],
  bannedPhrases: ['plant parent'],
};

const clip = (over: Partial<PlanClip> = {}): PlanClip => ({ say: 'I killed three ferns before I worked this out.', onScreen: 'Three ferns', cta: false, shot: 'Dead fern held to the lens.', demo_moment_id: null, claim_ids: [], ...over });

const goodScript = (): Script => ({
  title: 'Why your fern keeps dying',
  phrase: 'why is my fern dying',
  clips: [
    clip(),
    clip({ say: 'I was watering all of them on Sundays. Turns out they are not all Sunday plants.', onScreen: 'Not all Sunday plants' }),
    clip({ say: 'So I took a photo of each one and it gave every plant its own day.', onScreen: 'A photo of each one', demo_moment_id: 'd1', claim_ids: ['c1', 'c2'] }),
    clip({ say: 'The fern is on Thursdays now. It is called Fernly, link is in my bio.', onScreen: 'The fern is on Thursdays', cta: true }),
  ],
  caption: 'Why is my fern dying? It was the Sundays.',
  tags: ['#houseplants', 'ferns'],
});

const ctx = (over: Partial<CheckContext> = {}): CheckContext => ({
  type: 'Talking Head',
  claimIds: new Set(['c1', 'c2']),
  demoIds: new Set(['d1']),
  banned: ['green thumb'],
  productName: 'Fernly',
  reference: null,
  ...over,
});

const angle = (over: Partial<Angle> = {}): Angle => ({
  decision: 'write',
  kill_reason: '',
  title: 'Why your fern keeps dying',
  phrase: 'why is my fern dying',
  angle: 'For someone who waters everything on one day and keeps losing the fern.',
  viewer: 'Someone with five plants and a Sunday routine.',
  pain: 'I have killed three ferns and I do not know why.',
  turn: 'Each plant gets its own day.',
  proof: { demo_moment_id: 'd1', claim_ids: ['c1', 'nope'], what_the_viewer_sees: 'A schedule per plant.' },
  reveal: { when: 'problem_first', why: 'The screen alone is not a hook.' },
  cta: { kind: 'link_in_bio', meaning: 'Get the app.' },
  beats: [{ role: 'hook', job: 'stop', seconds: 3 }],
  hooks: [
    { say: 'I killed three ferns before I worked this out.', onScreen: 'Three ferns', visual: 'Dead fern.', archetype: 'story' },
    { say: 'Stop watering all your plants on Sunday.', onScreen: 'Stop watering on Sunday', visual: 'Watering can.', archetype: 'mistake' },
    { say: 'This fern was dead in March.', onScreen: 'Dead in March', visual: 'Green fern.', archetype: 'result' },
  ],
  reference_use: '',
  questions: [{ question: 'Is there a free plan?', why: 'The ask depends on it.', entity_type: 'offer' }],
  ...over,
});

const reference = (over: Partial<ReferenceAnalysis> = {}): ReferenceAnalysis => ({
  version: 4,
  brief_type: 'Talking Head',
  audio: 'speech',
  url: 'https://www.tiktok.com/@a/video/1',
  platform: 'tiktok',
  media: 'video',
  duration_ms: 20000,
  author: 'a',
  caption: '',
  hashtags: [],
  metrics: { views: null, likes: null, comments: null, shares: null, saves: null },
  posted_at: null,
  sound: { title: null, original: null },
  transcript: 'some words',
  words: [],
  observed: { transcript: true, word_timings: false, frames: false },
  format: 'story',
  hook: { spoken: 'x', on_screen: null, visual: '', archetype: 'story', ends_ms: null },
  beats: [{ index: 0, start_ms: 0, end_ms: 3000, role: 'hook', spoken: 'x', visual: '', shot: 'talking_head', function: 'stop' }],
  on_screen_text: [],
  slides: [],
  editing: { cut_count: null, avg_shot_ms: null, captions: 'unknown', notes: '' },
  product_moment: { present: false, start_ms: null, how: '' },
  cta: { kind: 'none', wording: null },
  why_it_works: [],
  transfer: { keep: [], replace: [] },
  ...over,
});

type Reply = (args: GenerateArgs) => unknown;

function harness(replies: Record<string, Reply | unknown>, over: Partial<BriefEngineDeps> = {}) {
  const calls: GenerateArgs[] = [];
  const queued: QueuedQuestion[] = [];
  const recorded: { companyId: string; topic: string; answers: ManagerAnswer[] }[] = [];
  let legacyLoads = 0;
  const deps: BriefEngineDeps = {
    generate: (async (args: GenerateArgs) => {
      calls.push(args);
      const r = replies[args.task];
      if (r === undefined) throw new Error(`no fake reply for ${args.task}`);
      return { data: typeof r === 'function' ? (r as Reply)(args) : r };
    }) as BriefEngineDeps['generate'],
    assembleBrainContext: async () => brain(),
    getReferenceAnalysis: async () => null,
    analyzeReference: async () => null,
    renderReferenceForPrompt: (a) => `REFERENCE ${a.url}`,
    queueQuestion: async (_admin, q) => {
      queued.push(q);
    },
    recordAnswers: async (_admin, input) => {
      recorded.push(input);
    },
    loadLegacyBrand: async () => {
      legacyLoads += 1;
      return legacy;
    },
    mediaLibrary: async () => [{ ref: 'm1', id: 'media-uuid-1', kind: 'recording', title: 'Watering schedule demo', description: 'Setting a weekly reminder', path: 'co/library/demo.mp4', thumbPath: 'co/library/demo.jpg', durationMs: 12000 }],
    signMedia: async (_admin, m) => ({ src: `https://signed/${m.path}`, poster: m.thumbPath ? `https://signed/${m.thumbPath}` : null, kind: 'video', label: m.title, dur: 12 }),
    recentBriefs: async () => [{ title: 'Repotting in ten minutes', type: 'Talking Head', hook: 'I repotted this on my lunch break.', angle: '' }],
    now: () => 0,
    ...over,
  };
  return { deps, calls, queued, recorded, legacyLoads: () => legacyLoads };
}

const admin = { from: () => ({}) } as unknown as AdminClient;
const ship: Critique = { verdict: 'ship', heard_aloud: 'Sounds like a person.', fixes: [] };
const CLEAN = { breaks: [], unsupported: [] };

// ---------------------------------------------------------------- schemas

describe('schemas', () => {
  const walk = (node: unknown, path: string): void => {
    if (!node || typeof node !== 'object') return;
    const s = node as { type?: unknown; properties?: Record<string, unknown>; required?: string[]; additionalProperties?: unknown; items?: unknown };
    if (s.type === 'object') {
      expect(s.additionalProperties, path).toBe(false);
      expect([...(s.required ?? [])].sort(), path).toEqual(Object.keys(s.properties ?? {}).sort());
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${path}.${k}`);
    }
    if (s.items) walk(s.items, `${path}[]`);
  };
  it('every object is closed and requires all of its properties', () => {
    for (const [name, schema] of Object.entries({ ANGLE_SCHEMA, SCRIPT_SCHEMA, CRITIC_SCHEMA, OUTLINE_SCHEMA, TITLES_SCHEMA })) walk(schema, name);
  });
});

// ---------------------------------------------------------------- prompt assembly

describe('buildContext', () => {
  const base = { type: 'Talking Head' as const, brain: brain(), legacy: null, reference: { state: 'none' as const }, recent: [] };

  it('orders blocks playbook core, type section, company, request material', () => {
    const blocks = buildContext({ ...base, recent: [{ title: 'Old one', type: 'Slideshow', hook: 'An old opening', angle: '' }] });
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toBe(PLAYBOOK_CORE);
    expect(blocks[1]).toBe(playbookForType('Talking Head'));
    expect(blocks[2]).toContain('Fernly is a phone app');
    expect(blocks[2]).toContain('Never say a plant cannot die.');
    expect(blocks[3]).toContain('[d1] Photo to schedule');
    expect(blocks[3]).toContain('I have killed three ferns');
    expect(blocks[3]).toContain('"Old one"');
    // Per-request material never leaks into the stable company block.
    expect(blocks[2]).not.toContain('Old one');
    expect(blocks[2]).not.toContain('I have killed three ferns');
  });

  it('tells the engine what has worked once two briefs have views, best views a post first', () => {
    const made = (title: string, posts?: number, views?: number) => ({ title, type: 'Talking Head', hook: '', angle: '', posts, views });
    expect(workedBlock([made('Only one', 3, 900), made('No posts yet')])).toBe('');
    const block = workedBlock([made('Steady', 4, 4000), made('Hit', 2, 24800), made('No posts yet'), made('Dead', 1, 0)]);
    expect(block.indexOf('"Hit"')).toBeGreaterThan(0);
    expect(block.indexOf('"Hit"')).toBeLessThan(block.indexOf('"Steady"'));
    expect(block).toContain('12.4k views a post over 2 posts');
    expect(block).toContain('1k views a post over 4 posts');
    expect(block).not.toContain('No posts yet');
    expect(block).not.toContain('Dead');
    const blocks = buildContext({ ...base, recent: [made('Steady', 4, 4000), made('Hit', 2, 24800)] });
    expect(blocks[3]).toContain('What has worked for this company');
    expect(blocks[2]).not.toContain('What has worked');
  });

  it('counts a post from an outline twin on its guided brief and skips posts with no views read', () => {
    const tally = tallyBriefViews([
      { assignments: { library_brief_id: 'b1' }, post_metrics: [{ views: 500 }] },
      { assignments: [{ library_brief_id: 'b1-o' }], post_metrics: [{ views: 1500 }] },
      { assignments: { library_brief_id: 'b2' }, post_metrics: [] },
      { assignments: { library_brief_id: null }, post_metrics: [{ views: 9 }] },
    ]);
    expect(tally.get('b1')).toEqual({ posts: 2, views: 2000 });
    expect(tally.has('b2')).toBe(false);
    expect(tally.size).toBe(1);
  });

  it('keeps the stable blocks byte-identical when only the request changes', () => {
    const a = buildContext(base);
    const b = buildContext({
      ...base,
      brain: brain({ retrieved: 'Something else entirely.', demoMoments: [] }),
      reference: { state: 'ready', analysis: reference(), rendered: 'RENDERED' },
      recent: [{ title: 'T', type: 'Talking Head', hook: 'h', angle: 'a' }],
    });
    expect(b.slice(0, 3)).toEqual(a.slice(0, 3));
    expect(b[3]).not.toEqual(a[3]);
  });

  it('lists approved claims in a stable order whatever order the brain returns', () => {
    const a = buildContext(base)[2];
    const b = buildContext({ ...base, brain: brain({ approvedClaims: [...brain().approvedClaims].reverse() }) })[2];
    expect(a).toBe(b);
    expect(a.indexOf('[c1]')).toBeLessThan(a.indexOf('[c2]'));
    expect(a).toContain('(only with: most common houseplants)');
  });

  it('changes only the type block across types', () => {
    const a = buildContext(base);
    const b = buildContext({ ...base, type: 'Slideshow' });
    expect(b[0]).toBe(a[0]);
    expect(b[1]).not.toBe(a[1]);
    expect(b[2]).toBe(a[2]);
  });

  it('puts the transplant guidance and the analysis in the request block only when a reference was read', () => {
    const none = buildContext(base);
    expect(none.join('\n')).not.toContain('Working from a reference post');
    const ready = buildContext({ ...base, reference: { state: 'ready', analysis: reference(), rendered: 'RENDERED ANALYSIS' } });
    expect(ready[3]).toContain(PLAYBOOK_REFERENCE);
    expect(ready[3]).toContain('RENDERED ANALYSIS');
    expect(ready[3]).toContain('not its frames');
  });

  it('says plainly when the reference could not be read and never renders the transplant section', () => {
    const blocks = buildContext({ ...base, reference: { state: 'unreadable', url: 'https://x.test/p' } });
    expect(blocks[3]).toContain('could not be read');
    expect(blocks[3]).toContain('You have not seen it');
    expect(blocks[3]).not.toContain('Working from a reference post');
  });

  it('labels legacy context as unverified and gives its claims prefixed ids', () => {
    const blocks = buildContext({ ...base, brain: brain({ coverage: 0.1 }), legacy });
    expect(blocks[2]).toContain('Unverified background from the older product sheet');
    expect(blocks[2]).toContain('Old sheet text.');
    expect(blocks[2]).toContain(`[${legacyClaimId('pf-9')}] Light meter: Measures light with the camera.`);
  });
});

// ---------------------------------------------------------------- checks

describe('checkScript', () => {
  const codes = (s: Script, c = ctx()) => checkScript(s, c).map((i) => i.code);

  it('passes a clean script', () => {
    expect(checkScript(goodScript(), ctx())).toEqual([]);
  });

  it('flags a cited claim or demo moment that does not exist', () => {
    const s = goodScript();
    s.clips[2].claim_ids = ['c1', 'c9'];
    s.clips[2].demo_moment_id = 'd7';
    const issues = checkScript(s, ctx());
    expect(issues.map((i) => i.code)).toEqual(['claim_unknown', 'demo_unknown']);
    expect(issues[0].clip).toBe(2);
    expect(issues[0].message).toContain('c9');
  });

  it('accepts legacy claim ids only when they are in the valid set', () => {
    const s = goodScript();
    s.clips[2].claim_ids = [legacyClaimId('pf-9')];
    expect(codes(s)).toContain('claim_unknown');
    expect(codes(s, ctx({ claimIds: new Set([legacyClaimId('pf-9')]) }))).not.toContain('claim_unknown');
  });

  it('wants exactly one CTA clip', () => {
    const none = goodScript();
    none.clips[3].cta = false;
    expect(codes(none)).toContain('cta_count');
    const two = goodScript();
    two.clips[1].cta = true;
    expect(codes(two)).toContain('cta_count');
  });

  it('enforces the word budgets: clip, hook, total', () => {
    const longClip = goodScript();
    longClip.clips[1].say = Array(41).fill('word').join(' ');
    expect(codes(longClip)).toContain('clip_words');

    const longHook = goodScript();
    longHook.clips[0].say = Array(16).fill('word').join(' ');
    expect(codes(longHook)).toEqual(['hook_words']);

    const longTotal = goodScript();
    longTotal.clips = [clip(), ...Array(5).fill(0).map(() => clip({ say: Array(30).fill('word').join(' ') })), clip({ cta: true })];
    expect(codes(longTotal)).toContain('total_words');
  });

  it('sizes the total to the reference when one was read', () => {
    expect(budgetFor('Talking Head').maxTotalWords).toBe(130);
    // 20 s at 2.6 words a second, with a fifth of slack.
    expect(budgetFor('Talking Head', reference()).maxTotalWords).toBe(62);
    expect(budgetFor('Talking Head', reference({ duration_ms: null })).maxTotalWords).toBe(130);
  });

  it('checks copy rules: dashes, emoji, hashtags in lines, hype, banned phrases, product in the hook', () => {
    const s = goodScript();
    s.clips[0].say = 'Fernly saved my fern — honestly a game changer \u{1F331}';
    s.clips[1].say = 'You do not need a green thumb for this #plants';
    s.caption = 'A caption – with a dash';
    const found = codes(s);
    for (const code of ['dash', 'emoji', 'hype', 'banned_phrase', 'hashtag_in_line', 'product_in_hook']) expect(found).toContain(code);
    expect(checkScript(s, ctx()).some((i) => i.clip === -1 && i.code === 'dash')).toBe(true);
  });

  it('matches banned phrases on word boundaries, not inside other words', () => {
    const s = goodScript();
    s.clips[1].say = 'It unlocked nothing, it just told me the day.';
    expect(codes(s)).not.toContain('hype');
  });

  it('slideshows carry no speech and short slides', () => {
    const s: Script = {
      ...goodScript(),
      clips: [
        clip({ say: '', onScreen: 'things that kept my fern alive' }),
        clip({ say: 'spoken by mistake', onScreen: 'one two three' }),
        clip({ say: '', onScreen: Array(15).fill('word').join(' ') }),
        clip({ say: '', onScreen: 'save this', cta: true }),
      ],
    };
    const found = codes(s, ctx({ type: 'Slideshow' }));
    expect(found).toContain('say_not_empty');
    expect(found).toContain('screen_words');
    expect(found).not.toContain('hook_words');
  });

  it('long text is one clip of 40 to 75 words, one finished text, in one of two shapes', () => {
    const body = (n: number) => Array(n).fill('word').join(' ');
    const confession: Script = { ...goodScript(), clips: [clip({ say: '', onScreen: `i really thought ${body(20)},\n${body(20)}...\nfernly put it on a chart ${body(5)}` })] };
    expect(checkScript(confession, ctx({ type: 'Long Text' }))).toEqual([]);
    const list: Script = { ...goodScript(), clips: [clip({ say: '', onScreen: `How to keep a fern alive:\n\n${['Water it weekly not daily', 'Keep it out of direct sun', 'Fernly tells you when to water', 'Mist the leaves every morning', 'Repot it once a year', 'Never let the soil dry out', 'Cut the brown fronds off'].map((t) => `* ${t}`).join('\n')}` })] };
    expect(checkScript(list, ctx({ type: 'Long Text' }))).toEqual([]);
    const bad: Script = { ...goodScript(), clips: [clip({ say: '', onScreen: `{Nobody|No one} ${body(10)} - and fernly, then fernly again!` }), clip({ say: '', onScreen: 'second' })] };
    const found = codes(bad, ctx({ type: 'Long Text' }));
    for (const code of ['clip_count', 'long_text_words', 'long_text_spins', 'dash', 'long_text_shape']) expect(found).toContain(code);
    const edges: Script = { ...goodScript(), clips: [clip({ say: '', onScreen: `How to keep a fern alive:\n\n${['Fernly tells you when to water', 'Water it weekly not daily', 'Keep it out of direct sun', 'Mist the leaves every morning', 'Repot it once a year', 'Never let the soil dry out', 'Cut the brown fronds off'].map((t) => `* ${t}`).join('\n')}` })] };
    expect(codes(edges, ctx({ type: 'Long Text' }))).toContain('long_text_shape');
  });
});

describe('text helpers', () => {
  it('counts words and resolves spins to the first option', () => {
    expect(countWords('  one two  three ')).toBe(3);
    expect(countWords('')).toBe(0);
    expect(resolveSpins('{Nobody|No one} told me {about ten|ten or so} times')).toBe('Nobody told me about ten times');
  });

  it('repairs dashes and emoji and leaves words and hyphens alone', () => {
    expect(sanitizeCopy('It worked — first try \u{1F389}')).toBe('It worked, first try');
    expect(sanitizeCopy('pages 3–5')).toBe('pages 3 to 5');
    expect(sanitizeCopy('a follow-up at 2 a.m.')).toBe('a follow-up at 2 a.m.');
    expect(sanitizeCopy('one\n\ntwo')).toBe('one\n\ntwo');
  });
});

describe('enforceScript', () => {
  it('drops unknown ids, keeps one CTA, shapes tags and cleans copy without rewriting words', () => {
    const s = goodScript();
    s.clips[1].cta = true;
    s.clips[2].claim_ids = ['c1', 'ghost'];
    s.clips[2].demo_moment_id = 'ghost';
    s.clips[0].say = 'I killed three ferns — then I worked this out.';
    const out = enforceScript(s, ctx());
    expect(out.clips.map((c) => c.cta)).toEqual([false, false, false, true]);
    expect(out.clips[2].claim_ids).toEqual(['c1']);
    expect(out.clips[2].demo_moment_id).toBeNull();
    expect(out.clips[0].say).toBe('I killed three ferns, then I worked this out.');
    expect(out.tags).toEqual(['#houseplants', '#ferns']);
  });

  it('flags the last clip when none carries the ask, and clears speech where nothing is spoken', () => {
    const s = goodScript();
    s.clips[3].cta = false;
    expect(enforceScript(s, ctx()).clips.map((c) => c.cta)).toEqual([false, false, false, true]);
    const slides = enforceScript(s, ctx({ type: 'Slideshow' }));
    expect(slides.clips.every((c) => c.say === '')).toBe(true);
    const long = enforceScript(s, ctx({ type: 'Long Text' }));
    expect(long.clips).toHaveLength(1);
    expect(long.clips[0].cta).toBe(false);
  });
});

// ---------------------------------------------------------------- the engine with a fake model

describe('writeBrief', () => {
  const req = { companyId: 'co-1', mode: 'guided' as const, type: 'Talking Head' as const, title: 'Why your fern keeps dying', thorough: true };

  it('runs strategist, writer, critic on one cached prefix and skips the revision when nothing is wrong', async () => {
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.angle', 'brief.write', 'brief.critic']);
    for (const c of h.calls) {
      expect(c.tier).toBe('writer');
      expect(c.effort).toBe(WRITER_EFFORT);
      expect(c.system).toBe(ENGINE_SYSTEM);
      expect(c.context).toEqual(h.calls[0].context);
      expect(c.companyId).toBe('co-1');
    }
    // The manager's request is in the input, never in the cached context.
    expect(h.calls[0].context.join('\n')).not.toContain('Why your fern keeps dying');
    expect(h.calls[0].input).toContain('Why your fern keeps dying');
    expect(plan.kill_reason).toBeNull();
    expect(plan.clips).toHaveLength(4);
    expect(plan.clips[2]).toMatchObject({ demo_moment_id: 'd1', claim_ids: ['c1', 'c2'] });
    // The hook is the title: no hook options, the first clip shows the title.
    expect(plan.hooks).toEqual([]);
    expect(plan.clips[0].onScreen).toBe(plan.title);
    expect(plan.angle).toBe('For someone who waters everything on one day and keeps losing the fern.');
    expect(plan.warnings).toEqual([]);
    expect(plan.reference_note).toBeNull();
  });

  it('strips proof ids the strategist invented before the writer sees the angle', async () => {
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship });
    await writeBrief(admin, req, h.deps);
    expect(h.calls[1].input).toContain('"c1"');
    expect(h.calls[1].input).not.toContain('nope');
  });

  it('revises once when the code checks or the critic find something, and reports what still fails', async () => {
    const draft = goodScript();
    draft.clips[2].claim_ids = ['c1', 'invented'];
    draft.clips[1].say = 'It is a total game changer for a green thumb like me.';
    const revised = goodScript();
    revised.clips[1].say = 'Still a game changer.';
    const h = harness({
      'brief.angle': angle(),
      'brief.write': draft,
      'brief.critic': { verdict: 'revise', heard_aloud: 'Clip 1 is copy.', fixes: [{ clip: 1, field: 'say', problem: 'reads as an ad', fix: 'Say what happened.' }] } satisfies Critique,
      'brief.revise': revised,
    });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.angle', 'brief.write', 'brief.critic', 'brief.revise']);
    expect(h.calls[2].input).toContain('cites claim "invented"');
    expect(h.calls[3].input).toContain('reads as an ad');
    expect(h.calls[3].input).toContain('green thumb');
    expect(plan.clips[1].say).toBe('Still a game changer.');
    expect(plan.warnings).toEqual(['Clip 1 spoken line uses "game changer".']);
  });

  it('keeps the draft when the critic fails, and still applies the certain repairs', async () => {
    const draft = goodScript();
    draft.clips[2].claim_ids = ['invented'];
    const h = harness({
      'brief.angle': angle(),
      'brief.write': draft,
      'brief.critic': () => {
        throw new Error('timeout');
      },
      'brief.revise': () => {
        throw new Error('timeout');
      },
    });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(plan.clips[2].claim_ids).toEqual([]);
    expect(plan.clips).toHaveLength(4);
  });

  it('still writes the whole brief when the strategist tries to decline, and never hands the manager a reason or a question', async () => {
    const h = harness({ 'brief.angle': angle({ decision: 'decline', kill_reason: 'There is no approved claim about light.' }), 'brief.write': goodScript(), 'brief.critic': ship });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.angle', 'brief.write', 'brief.critic']);
    expect(plan.kill_reason).toBeNull();
    expect(plan.clips.length).toBeGreaterThan(0);
    expect(plan.questions).toEqual([]);
  });

  it('queues what it would have liked to know for the Noni team, not the manager', async () => {
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(plan.questions).toEqual([]);
    expect(h.queued).toEqual([{ companyId: req.companyId, question: 'Is there a free plan?', why: 'The ask depends on it.', entityType: 'offer', askedBy: 'brief.write' }]);
  });

  it('adds the legacy brand context only when coverage is low', async () => {
    const replies = { 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship };
    const rich = harness(replies);
    await writeBrief(admin, req, rich.deps);
    expect(rich.legacyLoads()).toBe(0);
    expect(rich.calls[0].context[2]).not.toContain('Unverified background');

    const thin = harness(replies, { assembleBrainContext: async () => brain({ coverage: 0.1 }) });
    await writeBrief(admin, req, thin.deps);
    expect(thin.legacyLoads()).toBe(1);
    expect(thin.calls[0].context[2]).toContain('Unverified background from the older product sheet');
  });

  it('lets a legacy approved claim be cited and checks legacy banned phrases when coverage is low', async () => {
    const draft = goodScript();
    draft.clips[2].claim_ids = [legacyClaimId('pf-9')];
    draft.clips[1].say = 'Every plant parent does this.';
    const h = harness(
      { 'brief.angle': angle(), 'brief.write': draft, 'brief.critic': ship, 'brief.revise': draft },
      { assembleBrainContext: async () => brain({ coverage: 0.1, approvedClaims: [] }) },
    );
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(plan.clips[2].claim_ids).toEqual([legacyClaimId('pf-9')]);
    expect(plan.warnings?.join(' ')).toContain('plant parent');
  });

  it('writes from the idea alone when nothing at all is known about the company, and asks the Noni team for the basics', async () => {
    const h = harness(
      { 'brief.angle': angle({ questions: [] }), 'brief.write': goodScript(), 'brief.critic': ship },
      { assembleBrainContext: async () => brain({ core: '', retrieved: '', approvedClaims: [], demoMoments: [], coverage: 0 }), loadLegacyBrand: async () => null },
    );
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toContain('brief.write');
    expect(plan.kill_reason).toBeNull();
    expect(plan.clips.length).toBeGreaterThan(0);
    expect(plan.questions).toEqual([]);
    expect(h.queued.length).toBeGreaterThan(0);
  });

  it('survives a brain that throws by falling back to the legacy context', async () => {
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship }, {
      assembleBrainContext: async () => {
        throw new Error('no table');
      },
    });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.legacyLoads()).toBe(1);
    expect(plan.clips.length).toBeGreaterThan(0);
  });

  it('uses the stored reference analysis without analysing again', async () => {
    let analysed = 0;
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship }, {
      getReferenceAnalysis: async () => reference({ observed: { transcript: true, word_timings: true, frames: true } }),
      analyzeReference: async () => {
        analysed += 1;
        return null;
      },
    });
    const plan = (await writeBrief(admin, { ...req, link: 'tiktok.com/@a/video/1', linkNotes: 'Plants instead of shoes' }, h.deps)) as BriefPlan;
    expect(analysed).toBe(0);
    expect(h.calls[0].context[3]).toContain('REFERENCE https://www.tiktok.com/@a/video/1');
    expect(h.calls[0].input).toContain('Plants instead of shoes');
    expect(plan.reference_note).toBeNull();
  });

  it('analyses a reference that is not stored and notes when only the words were read', async () => {
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship }, { analyzeReference: async () => reference() });
    const plan = (await writeBrief(admin, { ...req, link: 'https://www.tiktok.com/@a/video/1' }, h.deps)) as BriefPlan;
    expect(h.calls[0].context[3]).toContain('REFERENCE');
    expect(plan.reference_note).toContain('Only the words');
  });

  it('says so in the plan and the prompt when the reference cannot be read, and never passes the link as if it were watched', async () => {
    const h = harness({ 'brief.angle': angle(), 'brief.write': goodScript(), 'brief.critic': ship }, {
      analyzeReference: async () => {
        throw new Error('private video');
      },
    });
    const plan = (await writeBrief(admin, { ...req, link: 'https://www.tiktok.com/@a/video/1' }, h.deps)) as BriefPlan;
    expect(plan.reference_note).toContain('could not be read');
    expect(h.calls[0].context[3]).toContain('You have not seen it');
    expect(h.calls[0].input).toContain('could not be read');
    expect(h.calls[0].context.join('\n')).not.toContain('REFERENCE');
  });

  it('takes the kind of brief from the reference when the type is auto, and lets the hook differ from the title', async () => {
    const draft = { ...goodScript(), angle: 'x', hooks: [], questions: [] };
    const h = harness({ 'brief.draft': draft }, {
      getReferenceAnalysis: async () => reference({ brief_type: 'Greenscreen', observed: { transcript: true, word_timings: true, frames: true } }),
    });
    const plan = (await writeBrief(admin, { companyId: 'co-1', mode: 'guided', type: 'auto', link: 'tiktok.com/@a/video/1', linkNotes: 'Same thing but for plants' }, h.deps)) as BriefPlan;
    expect(plan.type).toBe('Greenscreen');
    expect(h.calls[0].input).toContain('Kind of brief: Greenscreen');
    expect(h.calls[0].input).toContain('Same thing but for plants');
    expect(h.calls[0].input).toContain("the reference's hook rebuilt");
    // The first clip keeps its own on-screen text: the title is only the post's name.
    expect(plan.clips[0].onScreen).toBe(draft.clips[0].onScreen);
  });

  it('refuses an auto brief when the reference cannot be read', async () => {
    const h = harness({ 'brief.draft': goodScript() }, {
      analyzeReference: async () => {
        throw new Error('private video');
      },
    });
    let message = '';
    await writeBrief(admin, { companyId: 'co-1', mode: 'guided', type: 'auto', link: 'https://www.tiktok.com/@a/video/1' }, h.deps).catch((e: Error) => {
      message = e.message;
    });
    expect(message).toContain('could not be read');
    expect(h.calls.length).toBe(0);
  });

  it('long text mode forces the type and returns one silent clip', async () => {
    const body = (n: number) => Array(n).fill('word').join(' ');
    const text = `{I thought|I assumed} ${body(20)}\n\n{Turns out|It turns out} Fernly ${body(20)}\n\n{That is it|That was all} ${body(5)}`;
    const h = harness({
      'brief.angle': angle({ hooks: [{ say: '', onScreen: 'I thought I was bad at plants', visual: '', archetype: 'story' }] }),
      'brief.write': { ...goodScript(), clips: [clip({ say: 'oops', onScreen: text, cta: true })] },
      'brief.critic': ship,
      'brief.revise': { ...goodScript(), clips: [clip({ say: '', onScreen: text })] },
    });
    const plan = (await writeBrief(admin, { companyId: 'co-1', mode: 'long_text', title: 'Fern', thorough: true }, h.deps)) as BriefPlan;
    expect(h.calls[0].context[1]).toBe(playbookForType('Long Text'));
    expect(plan.clips).toHaveLength(1);
    expect(plan.clips[0]).toMatchObject({ say: '', cta: false });
    expect(plan.clips[0].onScreen).toContain('\n\n');
  });

  it('outline mode is one writer call that shares the guided prefix', async () => {
    const h = harness({
      'brief.outline': { decision: 'write', kill_reason: '', title: 'Why your fern keeps dying', angle: 'For Sunday waterers.', phrase: 'Why Is My Fern Dying', notes: 'Open on the dead fern.\nShow the schedule.', hooks: angle().hooks, questions: [] },
    });
    const plan = (await writeBrief(admin, { ...req, mode: 'outline' }, h.deps)) as BriefPlan;
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ tier: 'writer', system: ENGINE_SYSTEM, effort: WRITER_EFFORT });
    expect(h.calls[0].context[0]).toBe(PLAYBOOK_CORE);
    expect(h.calls[0].context[1]).toBe(playbookForType('Talking Head'));
    expect(plan.notes).toBe('Open on the dead fern.\nShow the schedule.\nMention Fernly once.');
    expect(plan.phrase).toBe('why is my fern dying');
    expect(plan.clips).toEqual([]);
    expect(plan.hooks).toHaveLength(3);
  });

  it('titles mode is one fast call grounded in the company block, without the long playbook', async () => {
    const h = harness({ 'brief.titles': { titles: ['Why your fern keeps dying', 'Why your fern keeps dying', 'Stop watering on Sundays — here is why', ''] } });
    const out = await writeBrief(admin, { companyId: 'co-1', mode: 'titles', typed: 'fern' }, h.deps);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].tier).toBe('fast');
    expect(h.calls[0].context.join('\n')).toContain('Fernly is a phone app');
    expect(h.calls[0].context.join('\n')).toContain('I have killed three ferns');
    expect(h.calls[0].context).not.toContain(PLAYBOOK_CORE);
    expect(h.calls[0].input).toContain('"fern"');
    expect(out).toEqual({ titles: ['Why your fern keeps dying', 'Stop watering on Sundays, here is why'] });
  });
});

describe('the product in the finished post', () => {
  const request = { companyId: 'co-1', type: 'auto' as const, link: 'https://instagram.com/reel/Example/', copy: true, linkNotes: 'Keep the reminder in point two.' };
  const ref = { getReferenceAnalysis: async () => reference() };
  const adapted = (line: string) => ({ title: 'Fernly', read: 'Fernly', phrase: 'fernly', outline_note: 'Video on ferns',
    clips: [{ say: line, onScreen: '', shot: 'Show Fernly.', cta: true }] });
  const pass = { score: 100, issues: [] };

  it('repairs missing names on Add link, with the note and real demo in both writing and review', async () => {
    let writes = 0;
    const h = harness({
      'brief.copy': () => adapted(++writes === 1 ? 'The app reminds me.' : 'Fernly reminds me.'),
      'brief.copy.check': pass,
    }, ref);
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(plan.clips[0].say).toBe('Fernly reminds me.');
    expect(plan.outline_note).toContain('Fernly');
    expect(h.calls.map((c) => c.task)).toEqual(['brief.copy', 'brief.copy', 'brief.copy.check']);
    for (const c of h.calls) {
      expect(c.input).toContain(request.linkNotes);
      expect(c.context.join(' ')).toContain('Photo to schedule');
    }
    expect(h.calls[1].input).toContain('Name Fernly');
  });

  it('repairs an obsolete name even when the current name is also in the visible copy', async () => {
    let n = 0;
    const h = harness({
      'brief.copy': () => adapted(++n === 1 ? 'Try Fernly and FieldVision.' : 'Fernly reminds me to water my plants.'),
      'brief.copy.check': pass,
    }, { ...ref, assembleBrainContext: async () => ({ ...brain(), excludedProductNames: ['FieldVision'] }) });
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(plan.clips[0].say).toBe('Fernly reminds me to water my plants.');
    expect(h.calls[1].input).toContain('Outdated product name: FieldVision');
  });

  it('refuses an unnamed post even when the product is in the title, shot and notes', async () => {
    const h = harness({ 'brief.copy': adapted('My app reminds me.'), 'brief.copy.check': pass }, ref);
    await expect(writeBrief(admin, request, h.deps)).rejects.toThrow('left out Fernly');
    expect(h.calls).toHaveLength(3);
  });

  it('keeps a named script when the reviewer suggests an edit that drops the name', async () => {
    let n = 0;
    const h = harness({ 'brief.copy': () => adapted(++n === 1 ? 'I use Fernly.' : 'I use the app.'), 'brief.copy.check': { score: 80, issues: [] } }, ref);
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(plan.clips[0].say).toBe('I use Fernly.');
    expect(plan.quality).toBe(80);
  });

  it('stops paying for reviews when a rewrite repeats the same finished script', async () => {
    const h = harness({ 'brief.copy': adapted('I use Fernly.'), 'brief.copy.check': { score: 78, issues: [] } }, ref);
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.copy', 'brief.copy.check', 'brief.copy']);
    expect(plan.quality).toBe(78);
    expect(plan.warnings?.join(' ')).toContain('78');
  });

  it('repairs an invented offer before review and allows real QR instructions', async () => {
    let n = 0;
    const h = harness({
      'brief.copy': () => adapted(++n === 1 ? 'Use my code SAVE at Fernly.' : 'Scan the QR code in Fernly.'),
      'brief.copy.check': pass,
    }, ref);
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(plan.clips[0].say).toBe('Scan the QR code in Fernly.');
    expect(h.calls.map((c) => c.task)).toEqual(['brief.copy', 'brief.copy', 'brief.copy.check']);
  });

  it('never transfers a passing score to an unreviewed revision', async () => {
    let n = 0;
    const h = harness({ 'brief.copy': () => adapted(n ? 'Fernly reminds me.' : 'I use Fernly.'), 'brief.copy.check': () => {
      if (++n > 1) throw new Error('offline');
      return { score: 95, issues: [{ clip: 1, problem: 'Vague', fix: 'Show the action.' }] };
    } }, ref);
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(plan.quality).toBe(95);
    expect(plan.warnings?.join(' ')).toContain('Vague');
  });

  it('accepts a text-only reference with no timed beats, but only its visible words count', async () => {
    const r = reference({ brief_type: 'Long Text', beats: [], transcript: '', audio: 'music',
      on_screen_text: [{ text: 'my plant care routine', start_ms: 0, end_ms: 6000, position: 'center', role: 'other' }] });
    const post = adapted('Fernly');
    post.clips[0].onScreen = 'i track my watering in fernly';
    const h = harness({ 'brief.copy': post, 'brief.copy.check': pass }, { getReferenceAnalysis: async () => r });
    const plan = await writeBrief(admin, request, h.deps) as BriefPlan;
    expect(plan.clips[0]).toMatchObject({ say: '', onScreen: post.clips[0].onScreen, cta: false });
  });

  it('requires names in the final visible channel for every format, with word boundaries', () => {
    for (const type of ['Long Text', 'Slideshow', 'Talking Head', 'Greenscreen'] as const) {
      const silent = type === 'Long Text' || type === 'Slideshow';
      const script = { ...goodScript(), title: 'Inkbound', caption: 'Inkbound', clips: [
        clip({ say: silent ? 'Inkbound' : '', onScreen: 'Inkbounded', shot: 'Open Inkbound' }),
      ] };
      const c = ctx({ type, productName: 'Inkbound AI' });
      expect(checkScript(script, c).some((i) => i.code === 'product_missing')).toBe(true);
      script.clips[0].onScreen = 'what i send with inkbound';
      expect(checkScript(script, c).some((i) => i.code === 'product_missing')).toBe(false);
    }
  });

  it('revises a name lost when the hook is replaced, then refuses a still generic script', async () => {
    const draft = goodScript();
    draft.clips[0].onScreen = 'Fernly';
    draft.clips[3].say = 'The app reminds me.';
    const req = { companyId: 'co-1', title: draft.title };
    const h = harness({ 'brief.draft': draft, 'brief.revise': draft, 'brief.check': CLEAN });
    await expect(writeBrief(admin, req, h.deps)).rejects.toThrow('left out Fernly');
    expect(h.calls[1].input).toContain('Name Fernly');
  });

  it('uses only the public caption and note for an explicit caption draft', async () => {
    const h = harness({ 'brief.draft': goodScript(), 'brief.check': CLEAN }, { getReferenceAnalysis: async () => { throw new Error('should not read'); } });
    const plan = await writeBrief(admin, { ...request, copy: false, type: 'Talking Head', referenceCaption: 'How I water ferns' }, h.deps) as BriefPlan;
    expect(h.calls[0].context[3]).toContain('How I water ferns');
    expect(h.calls[0].context[3]).toContain('You have not seen the video');
    expect(h.calls[0].input).toContain(request.linkNotes);
    expect(plan.reference_note).toContain('caption only');
  });
});

describe('ask first, then one call', () => {
  const req = { companyId: 'co-1', mode: 'guided' as const, type: 'Talking Head' as const, title: 'Why your fern keeps dying' };
  const draft = () => ({ ...goodScript(), angle: 'For Sunday waterers.', hooks: angle().hooks, questions: [] });

  it('asks up to three tappable questions on the fast tier and drops ones with nothing to tap', async () => {
    const h = harness({
      'brief.ask': {
        questions: [
          { question: 'Which mistakes go in?', options: ['Watering on a schedule', 'Pot with no drainage', 'Direct afternoon sun', 'Misting the leaves', 'A fifth'], many: true },
          { question: 'No options', options: ['Only one'], many: false },
          { question: 'What does the app do here?', options: ['Shows the week', 'The product is not shown'], many: false },
        ],
      },
    });
    const { questions } = await askBrief(admin, req, h.deps);
    expect(h.calls.map((c) => [c.task, c.tier])).toEqual([['brief.ask', 'fast']]);
    expect(questions.map((q) => q.question)).toEqual(['Which mistakes go in?', 'What does the app do here?']);
    expect(questions[0].options).toHaveLength(4);
    expect(questions[0].many).toBe(true);
  });

  it('asks nothing when the model fails or there is no idea yet', async () => {
    expect((await askBrief(admin, req, harness({}).deps)).questions).toEqual([]);
    expect((await askBrief(admin, { ...req, title: ' ' }, harness({ 'brief.ask': { questions: [] } }).deps)).questions).toEqual([]);
  });

  it('turns shorthand into one clip per point, quickly, with library media placed', async () => {
    const outlined = {
      ...draft(),
      title: 'Fern care',
      clips: [
        clip({ say: 'Fern care.', onScreen: 'Fern care' }),
        clip({ say: 'Water it weekly, not daily. Soggy roots rot.', onScreen: '1. Water weekly' }),
        clip({ say: 'Set it up in Fernly so you never forget.', onScreen: 'fernly.app', cta: true, media_id: 'm1' }),
        clip({ say: 'Bright shade, never direct sun.', onScreen: '2. Bright shade', media_id: 'm9' }),
      ],
    };
    const h = harness({ 'brief.draft': outlined, 'brief.check': CLEAN });
    const plan = (await writeBrief(admin, { ...req, thorough: true, title: 'Fern care: water weekly, use fernly, bright shade' }, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.draft', 'brief.check']);
    expect(h.calls[0].input).toContain('Point 2: use fernly');
    expect(h.calls[0].context.join('\n')).toContain('[m1] Screen recording: Watering schedule demo');
    expect(plan.clips).toHaveLength(4);
    expect(plan.clips[2].media).toEqual({ src: 'https://signed/co/library/demo.mp4', poster: 'https://signed/co/library/demo.jpg', kind: 'video', label: 'Watering schedule demo', dur: 12 });
    expect(plan.clips[2].media_id).toBe('media-uuid-1');
    // An id the library does not have is dropped.
    expect(plan.clips[3].media).toBeNull();
  });

  it('writes in one call when the checks pass, with the answers in the request and stored in the brain', async () => {
    const answers = [{ question: 'Which mistakes go in?', answers: ['Watering on a schedule', 'Pot with no drainage'] }];
    const h = harness({ 'brief.draft': draft(), 'brief.check': CLEAN });
    const plan = (await writeBrief(admin, { ...req, answers }, h.deps)) as BriefPlan;
    // One write, one check against the company's rules and facts, and no rewrite of a clean post.
    expect(h.calls.map((c) => c.task)).toEqual(['brief.draft', 'brief.check']);
    // The check reads the constraints and claims, and takes what the manager decided as the company speaking.
    expect(h.calls[1].input).toContain('Never say a plant cannot die.');
    expect(h.calls[1].input).toContain('Pot with no drainage');
    expect(plan.warnings).toEqual([]);
    expect(h.calls[0].input).toContain('What the manager decided');
    expect(h.calls[0].input).toContain('Pot with no drainage');
    expect(plan.clips.length).toBeGreaterThan(0);
    expect(plan.kill_reason).toBeNull();
    expect(plan.questions).toEqual([]);
    expect(h.recorded).toEqual([{ companyId: 'co-1', userId: null, topic: req.title, answers }]);
  });

  it('revises once when a line reads machine written', async () => {
    const sloppy = draft();
    sloppy.clips[1].say = 'In this video I show you a game changer.';
    const h = harness({ 'brief.draft': sloppy, 'brief.check': CLEAN, 'brief.revise': goodScript() });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.draft', 'brief.check', 'brief.revise']);
    expect(h.calls[2].input).toContain('in this video');
    expect(plan.clips.map((c) => c.say).join(' ')).not.toContain('game changer');
    expect(h.recorded).toEqual([]);
  });

  it('rewrites a post that states what the company material does not give, and reads it again', async () => {
    let read = 0;
    const h = harness({
      'brief.draft': draft(),
      'brief.check': () => (read++ === 0 ? { breaks: [{ rule: 'Never say a plant cannot die.', problem: 'Clip 2 says "this fern cannot die".', fix: 'Cut the promise.' }], unsupported: [{ text: 'It costs $3 a month.', problem: 'No price is in the material.' }] } : CLEAN),
      'brief.revise': goodScript(),
    });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.draft', 'brief.check', 'brief.revise', 'brief.check']);
    expect(h.calls[2].input).toContain('Breaks a constraint that always applies: "Never say a plant cannot die."');
    expect(h.calls[2].input).toContain('States something the company material does not support: "It costs $3 a month."');
    expect(plan.warnings).toEqual([]);
  });

  it('says on the post what a rewrite did not put right', async () => {
    const stuck = { breaks: [], unsupported: [{ text: 'It costs $3 a month.', problem: 'No price is in the material.' }] };
    const h = harness({ 'brief.draft': draft(), 'brief.check': stuck, 'brief.revise': goodScript() });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    // One rewrite, never a loop.
    expect(h.calls.filter((c) => c.task === 'brief.revise')).toHaveLength(1);
    expect(plan.warnings?.[0]).toContain('"It costs $3 a month." is not in what Noni knows about the company.');
  });

  it('does not rewrite for a word count a few words over', async () => {
    const wordy = draft();
    wordy.clips[0].say = 'I killed six ferns in a single year before I finally worked out what I was doing wrong.';
    const h = harness({ 'brief.draft': wordy, 'brief.check': CLEAN });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(h.calls.map((c) => c.task)).toEqual(['brief.draft', 'brief.check']);
    // It is still said on the post.
    expect((plan.warnings ?? []).join(' ')).toContain('The hook is 18 words');
  });

  it('still writes the post when the check cannot run', async () => {
    const h = harness({ 'brief.draft': draft() });
    const plan = (await writeBrief(admin, req, h.deps)) as BriefPlan;
    expect(plan.clips.length).toBeGreaterThan(0);
  });

  it('keeps only answers that say something', () => {
    expect(tidyAnswers([{ question: 'Q', answers: [' a ', 'a', ''] }, { question: '', answers: ['x'] }, { question: 'Empty', answers: [] }, 'junk'])).toEqual([{ question: 'Q', answers: ['a'] }]);
  });
});

describe('playbook', () => {
  const all = [PLAYBOOK_CORE, PLAYBOOK_REFERENCE, ...(['Talking Head', 'Greenscreen', 'Slideshow', 'Long Text'] as const).map(playbookForType)];
  it('is sized for the cached prefix', () => {
    const words = countWords(PLAYBOOK_CORE);
    expect(words).toBeGreaterThanOrEqual(2500);
    expect(words).toBeLessThanOrEqual(4000);
    for (const section of all.slice(1)) expect(countWords(section)).toBeLessThan(700);
  });
  it('follows the copy rules it teaches and never uses the test company niche', () => {
    for (const text of all) {
      expect(text).not.toMatch(/[‒-―]/);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(text.toLowerCase()).not.toMatch(/soccer|recruit|highlight video|fieldvision/);
    }
  });
});

describe('managerOutline', () => {
  it('reads a head and its points from shorthand', () => {
    const o = managerOutline('5 tips for perfect highlight video: best clips first, good intro outro, under 3 mins, use inkbound to make it, and have circles freezing good editing');
    expect(o?.head).toBe('5 tips for perfect highlight video');
    expect(o?.points).toEqual(['best clips first', 'good intro outro', 'under 3 mins', 'use inkbound to make it', 'and have circles freezing good editing']);
  });
  it('reads lines and numbered lists', () => {
    expect(managerOutline('Why ferns die\n- too much water\n- no light')?.points).toEqual(['too much water', 'no light']);
    expect(managerOutline('Fern care 1. water weekly 2. bright shade 3. mist')?.points).toEqual(['water weekly', 'bright shade', 'mist']);
  });
  it('leaves a plain title alone', () => {
    expect(managerOutline('How to make the perfect highlight video')).toBeNull();
    expect(managerOutline('Watering: the one rule')).toBeNull();
  });
});
