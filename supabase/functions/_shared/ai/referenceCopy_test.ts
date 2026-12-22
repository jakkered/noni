import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';

import type { ReferenceAnalysis } from './contracts.ts';
import { assertStrictSchema } from './llm.ts';
import { ADAPT_CHECK_SCHEMA, ADAPT_SCHEMA, adaptCheckInput, adaptFixInput, adaptInput, copyUnits, creatorLeft, creatorMarks, finishAdapt } from './referenceCopy.ts';

const SAID = 'I stopped killing my plants last month. Here is what changed. I water on a schedule now. I use an app called Sprout for that. Follow for more.';
const words = SAID.split(' ').map((w, i) => ({ w, s: i * 400, e: i * 400 + 350 }));
const at = (i: number) => words[i].s;

const BASE = {
  version: 4, url: 'https://www.tiktok.com/@a/video/1', platform: 'tiktok', media: 'video', duration_ms: 12000, author: 'a', caption: '', hashtags: [],
  metrics: { views: 1, likes: null, comments: null, shares: null, saves: null }, posted_at: null, sound: { title: null, original: true },
  transcript: SAID, words, observed: { transcript: true, word_timings: true, frames: true }, format: 'talking head', brief_type: 'Talking Head', audio: 'speech',
  hook: { spoken: '', on_screen: null, visual: '', archetype: '', ends_ms: 3000 },
  beats: [
    { index: 0, start_ms: at(0), end_ms: at(7), role: 'hook', spoken: 'I stopped killing my plants last month.', visual: 'Face to camera', shot: 'talking_head', function: '' },
    // The model left "Here is what changed." out of every beat.
    { index: 1, start_ms: at(11), end_ms: at(17), role: 'point', spoken: 'I water on a schedule now.', visual: 'Watering can', shot: 'b_roll', function: '' },
    { index: 2, start_ms: at(17), end_ms: at(25), role: 'demo', spoken: 'I use an app called Sprout for that.', visual: 'Phone screen', shot: 'screen_recording', function: '' },
    { index: 3, start_ms: at(25), end_ms: 12000, role: 'cta', spoken: 'Follow for more.', visual: 'Face to camera', shot: 'talking_head', function: '' },
  ],
  on_screen_text: [
    { text: 'i stopped killing my plants', start_ms: 0, end_ms: at(7), position: 'top', role: 'hook' },
    { text: 'I water on a schedule now', start_ms: at(11), end_ms: at(17), position: 'lower', role: 'caption' },
    { text: 'the app', start_ms: at(18), end_ms: at(24), position: 'center', role: 'label' },
  ],
  slides: [], editing: { cut_count: 3, avg_shot_ms: 3000, captions: 'phrase', notes: '' },
  product_moment: { present: true, start_ms: at(17), how: 'Names the app Sprout' }, cta: { kind: 'follow', wording: 'Follow for more.' }, why_it_works: [], transfer: { keep: [], replace: [] },
} as unknown as ReferenceAnalysis;

const same = (s: string) => s;
const clip = (say: string, onScreen = '', cta = false, from = 1) => ({ from, say, onScreen, shot: 'Face to camera', cta, media_id: null });

describe('a reference post laid out for the writer', () => {
  it('has strict schemas', () => {
    assertStrictSchema(ADAPT_SCHEMA);
    assertStrictSchema(ADAPT_CHECK_SCHEMA);
  });

  it('keeps every word, in order, one clip per beat', () => {
    const { type, units } = copyUnits(BASE);
    expect(type).toBe('Talking Head');
    expect(units.length).toBe(4);
    expect(units.map((u) => u.say).join(' ')).toBe(SAID);
    expect(units[0].say).toBe('I stopped killing my plants last month. Here is what changed.');
  });

  it('puts the text on the clip it was on and leaves speech captions out', () => {
    const { units } = copyUnits(BASE);
    expect(units.map((u) => u.onScreen)).toEqual(['i stopped killing my plants', '', 'the app', '']);
  });

  it('uses burned in words on the corresponding shot only when there is no speech transcript', () => {
    const silent = { ...BASE, transcript: '', words: [], beats: BASE.beats.map((b) => ({ ...b, spoken: '' })) };
    const { units } = copyUnits(silent);
    expect(units.map((u) => u.say)).toEqual(['', 'I water on a schedule now', '']);
    expect(units[1].shot).toBe('Watering can');
  });

  it('copies a slideshow slide by slide and a text post line by line', () => {
    const slides = { ...BASE, media: 'slideshow', brief_type: 'Slideshow', audio: 'music', words: [], transcript: '', slides: ['3 plants you cannot kill', 'Snake plant'], beats: [], on_screen_text: [] } as unknown as ReferenceAnalysis;
    expect(copyUnits(slides).units.map((u) => u.onScreen)).toEqual(['3 plants you cannot kill', 'Snake plant']);
    const text = { ...BASE, brief_type: 'Long Text', audio: 'music', words: [], transcript: '', beats: [], on_screen_text: [{ text: 'things i learned at 25\n1. water less', start_ms: 0, end_ms: 9000, position: 'center', role: 'other' }] } as unknown as ReferenceAnalysis;
    expect(copyUnits(text).units.length).toBe(2);
  });

  it('shows the writer the video, its own product and what the manager said', () => {
    const { type, units } = copyUnits(BASE);
    const input = adaptInput({ ...BASE, author: 'plantjon' } as ReferenceAnalysis, type, units, 'plug the reminders');
    expect(input).toContain('Clip 3 (demo)');
    expect(input).toContain('posted by @plantjon');
    expect(input).toContain('Names the app Sprout');
    expect(input).toContain('plug the reminders');
  });
});

describe('the adapted script', () => {
  it('drops empty clips and leaves exactly one clip with the ask', () => {
    const clips = finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip('One.', '', true), clip(''), clip('Two, with Fern.', 'fern', true), clip('Follow for more.')] }, 'Talking Head', same);
    expect(clips.map((c) => c.say)).toEqual(['One.', 'Two, with Fern.', 'Follow for more.']);
    expect(clips.map((c) => c.cta)).toEqual([false, true, false]);
  });

  it('gives the last clip the ask when none was marked, and refuses an empty script', () => {
    expect(finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip('One.'), clip('Two.')] }, 'Talking Head', same).map((c) => c.cta)).toEqual([false, true]);
    expect(() => finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip('')] }, 'Talking Head', same)).toThrow();
  });

  it('keeps a slideshow silent and a text post one clip', () => {
    const slides = finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip('spoken', 'Slide one'), clip('', 'I track mine in Fern', true)] }, 'Slideshow', same);
    expect(slides.every((c) => c.say === '')).toBe(true);
    const text = finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip('', 'things i learned at 25'), clip('', '1. let Fern remind you', true)] }, 'Long Text', same);
    expect(text.length).toBe(1);
    expect(text[0].onScreen).toBe('things i learned at 25\n1. let Fern remind you');
  });

  it('finds the original creator left in a script, said or on screen', () => {
    const marks = creatorMarks({ ...BASE, author: 'jonwinston07' } as ReferenceAnalysis);
    expect(marks).toEqual(['jonwinston07', 'jonwinston']);
    const clips = finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip("I'm Jon Winston. I play at Howard."), clip('Email coaches.', '@JonWinston07'), clip('ID camps are a seven.')] }, 'Talking Head', same);
    expect(creatorLeft(clips, marks)).toEqual([1, 2]);
    expect(creatorLeft(clips, [])).toEqual([]);
  });

  it('hands the check and the revision the original and the script', () => {
    const { type, units } = copyUnits(BASE);
    const clips = finishAdapt({ read: '', title: 't', phrase: 'p', outline_note: '', clips: [clip('I use Fern for that.', 'the app', true)] }, type, same);
    expect(adaptCheckInput(BASE, type, units, clips)).toContain('# The script to check\nClip 1\n  says: I use Fern for that.');
    const fix = adaptFixInput(BASE, type, units, '', clips, [{ clip: 1, problem: 'Still names Sprout.', fix: 'Name Fern.' }]);
    expect(fix).toContain('Clip 1: Still names Sprout. Fix: Name Fern.');
  });
});
