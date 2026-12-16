// Skill model + generator tests and a 3-week simulation. Run: npm test

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, familyAtoms } from '../public/lib/skills.js';
import { replay, status, chordRollup } from '../public/lib/mastery.js';
import { buildSession, currentWeek } from '../public/lib/generator.js';
import { addDays } from '../public/lib/dates.js';
import * as T from '../public/lib/theory.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'curriculum', f), 'utf8'));
const cat = buildCatalog(read('catalog.json'));
const plan = read('plan.json');
const START = '2026-12-16';
const settings = { startDate: START, dailyMinutes: 20 };

let clock = 0;
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const ts = () => new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString();
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`); };

// A simulated player: knows some notes, slowly learns others.
function play(events, date, skill = () => 0.8) {
  const s = buildSession({ cat, plan, settings, events, today: date });
  for (const b of s.blocks) {
    const ids = b.calls || b.atoms;
    const obs = ids.map((a) => {
      const atom = cat.atoms.get(a);
      const p = skill(a, date);
      if (atom.kind === 'hit') return { a, s: rand() < p ? 1 : 0 };
      if (atom.kind === 'value') return { a, v: Math.round((atom.target || 6) * p) };
      return { a, r: p > 0.85 ? 'nailed' : p > 0.5 ? 'ok' : 'struggled', v: Math.round((atom.target || 100) * p) };
    });
    events.push({ t: ts(), date, block: b.id, obs });
  }
  return s;
}

console.log('theory');
test('fret math: G on low E is fret 3, C on A is fret 3, E on low E is 0', () => {
  assert.equal(T.fretOf(T.pc('G'), 6), 3);
  assert.equal(T.fretOf(T.pc('C'), 5), 3);
  assert.equal(T.fretOf(T.pc('E'), 6), 0);
});
test('voicings: G/E is 355433, Cm/A is x35543, C5/5 is x355xx', () => {
  assert.equal(T.tabString(cat.voicings.get('G/E').frets), '3-5-5-4-3-3');
  assert.equal(T.tabString(cat.voicings.get('Cm/A').frets), 'x-3-5-5-4-3');
  assert.equal(T.tabString(cat.voicings.get('C5/5').frets), 'x-3-5-5-x-x');
  assert.equal(T.tabString(cat.voicings.get('G/open').frets), '3-2-0-0-0-3');
});

console.log('skills');
test('every family has skills; notes rank landmarks on low E and A first', () => {
  const notes = familyAtoms(cat, 'notes').slice(0, 6).map((a) => a.id);
  assert.deepEqual(notes, ['note:G@6', 'note:A@6', 'note:C@6', 'note:D@6', 'note:C@5', 'note:D@5']);
  for (const f of ['chords', 'changes', 'progs', 'tech', 'scales']) assert.ok(familyAtoms(cat, f).length, f);
});
test('the most common open-chord changes come out on top', () => {
  const top = familyAtoms(cat, 'changes').slice(0, 6).map((a) => a.short);
  console.log('      top changes:', top.join(', '));
  assert.ok(top.some((x) => x.includes('G') && x.includes('C')));
});
test('key caller starts with I–IV–V in the five guitar keys', () => {
  const top = familyAtoms(cat, 'progs').slice(0, 5).map((a) => a.id).sort();
  assert.deepEqual(top, ['prog:I-IV-V-I@A', 'prog:I-IV-V-I@C', 'prog:I-IV-V-I@D', 'prog:I-IV-V-I@E', 'prog:I-IV-V-I@G']);
});

console.log('mastery and generator');
test('day one: capacity-limited new skills, ~20 minutes, deterministic', () => {
  const a = buildSession({ cat, plan, settings, events: [], today: START });
  const b = buildSession({ cat, plan, settings, events: [], today: START });
  assert.deepEqual(a.blocks.map((x) => x.calls || x.atoms), b.blocks.map((x) => x.calls || x.atoms));
  const notes = a.blocks.find((x) => x.family === 'notes');
  assert.equal(new Set(notes.calls).size, 6, 'six notes to start');
  assert.ok(a.minutesPlanned >= 17 && a.minutesPlanned <= 22, `minutes ${a.minutesPlanned}`);
  assert.ok(!a.blocks.some((x) => x.family === 'progs' && x.calls.some((c) => !c.startsWith('prog:I-IV-V-I'))));
});

test('a skill becomes solid after enough hits over two days, mastered over three', () => {
  const atom = cat.atoms.get('note:G@6');
  const ev = [];
  for (let d = 0; d < 3; d++) for (let i = 0; i < 3; i++) ev.push({ t: ts(), date: addDays(START, d), obs: [{ a: atom.id, s: 1 }] });
  const s1 = replay(cat, ev.slice(0, 3), '2099-01-01').get(atom.id);
  assert.equal(status(s1, atom), 'learning', 'one day is not enough');
  const s2 = replay(cat, ev.slice(0, 6), '2099-01-01').get(atom.id);
  assert.equal(status(s2, atom), 'solid');
  const s3 = replay(cat, ev, '2099-01-01').get(atom.id);
  assert.equal(status(s3, atom), 'mastered');
});

test('new notes enter only as earlier ones settle', () => {
  const ev = [];
  let d = START;
  const known = new Set(['note:G@6', 'note:A@6', 'note:C@6']);
  for (let i = 0; i < 4; i++, d = addDays(d, 1)) play(ev, d, (a) => (known.has(a) ? 1 : 0.3));
  const s = buildSession({ cat, plan, settings, events: ev, today: d });
  const notes = s.blocks.find((x) => x.family === 'notes');
  assert.ok(notes.focus.length > 6, `active notes ${notes.focus.length}`);
  const learning = notes.focus.filter((f) => f.status === 'learning' || f.fresh).length;
  assert.ok(learning <= 6, `learning ${learning}`);
});

test('weak changes come back before strong ones', () => {
  const ev = [{ t: ts(), date: START, obs: [
    { a: 'change:C/open~G/open', v: 70 }, { a: 'change:C/open~D/open', v: 98 }, { a: 'change:D/open~G/open', v: 99 },
  ] }];
  const s = buildSession({ cat, plan, settings, events: ev, today: addDays(START, 1) });
  const ch = s.blocks.find((x) => x.family === 'changes');
  const at = (id) => (ch.atoms.includes(id) ? ch.atoms.indexOf(id) : Infinity);
  assert.ok(ch.atoms.includes('change:C/open~G/open'), 'the weak pair is in today\'s drill');
  assert.ok(at('change:C/open~G/open') < at('change:C/open~D/open'));
  assert.ok(at('change:C/open~G/open') < at('change:D/open~G/open'));
  const roll = chordRollup(cat, replay(cat, ev));
  assert.equal(roll[0].voicing, 'C/open', 'C is the slowest chord across its pairs');
});

test('weeks advance only after weeks with 3+ practice days; holidays pause', () => {
  const ev = [];
  for (const d of ['2026-12-16', '2026-12-17', '2026-12-18']) ev.push({ t: ts(), date: d, obs: [{ a: 'note:G@6', s: 1 }] });
  assert.equal(currentWeek(plan, settings, ev, '2026-12-22'), 2);
  ev.push({ t: ts(), date: '2026-12-23', obs: [{ a: 'note:G@6', s: 1 }] });
  assert.equal(currentWeek(plan, settings, ev, '2026-12-29'), 2, 'one-day holiday week does not count');
});

test('weekend adds the bass-riff game and the monthly recording once a month', () => {
  const s = buildSession({ cat, plan, settings, events: [], today: '2026-12-19' });
  assert.equal(s.kind, 'weekend');
  assert.ok(s.blocks.some((b) => b.id === 'apply:bass-riff'));
  assert.ok(s.blocks.some((b) => b.id === 'apply:monthly-recording'));
});

test('next month: weeks 2-5 unlock their skills, and nothing early', () => {
  const at = (week) => buildSession({ cat, plan, settings: { ...settings, weekOverride: week }, events: [], today: '2026-12-22' });
  const fams = (s) => new Set(s.blocks.map((b) => b.family));
  assert.ok(fams(at(1)).has('grips'), 'the I-IV-V grip is a week-1 lesson');
  const w1 = at(1).blocks.flatMap((b) => b.calls || b.atoms);
  assert.ok(!w1.some((a) => a.includes('/E') && a.includes('m/')), 'no minor barre shapes in week 1');
  const w4 = buildSession({ cat, plan, settings: { ...settings, weekOverride: 4 }, events: [], today: '2026-12-22' });
  assert.ok(w4.blocks.length >= 7, `week 4 blocks ${w4.blocks.length}`);
  const tags = new Set(); for (const w of plan.weeks.slice(0, 5)) for (const t of w.unlock) tags.add(t);
  for (const t of ['changes:F', 'chords:E-dom7', 'grip:12-bar', 'tech:12bar-shuffle', 'song:house-of-the-rising-sun']) assert.ok(tags.has(t), t);
  assert.ok(!plan.weeks.slice(0, 4).some((w) => w.unlock.includes('changes:F')), 'small-F changes wait for week 5');
});

test('7th-chord barre shapes and the 12-bar', () => {
  assert.equal(T.tabString(cat.voicings.get('A7/E').frets), '5-7-5-6-5-5');
  assert.equal(T.tabString(cat.voicings.get('D7/A').frets), 'x-5-7-5-7-5');
  assert.ok(cat.atoms.has('prog:12-bar@A'));
});

test('weekend: the song of the week gets a fixed 15 minutes', () => {
  const s = buildSession({ cat, plan, settings, events: [], today: '2026-12-19' });
  const song = s.blocks.find((b) => b.family === 'songs');
  assert.ok(song, 'song block');
  assert.equal(song.minutes, 15);
  assert.equal(song.atoms[0], 'song:back-in-black');
  const weekday = buildSession({ cat, plan, settings, events: [], today: '2026-12-17' });
  assert.ok(!weekday.blocks.some((b) => b.family === 'songs'), 'no songs on weekdays');
});

console.log('\nsimulation: 3 weeks, a player who learns each skill over ~4 sessions');
{
  const ev = [];
  const seen = new Map();
  const skill = (a) => {
    const k = (seen.get(a) || 0) + 1;
    seen.set(a, k);
    return Math.min(0.97, 0.35 + k * 0.08);
  };
  let d = START;
  for (let i = 0; i < 21; i++, d = addDays(d, 1)) {
    if (['2026-12-24', '2026-12-25', '2026-12-31'].includes(d)) continue;
    play(ev, d, skill);
  }
  const st = replay(cat, ev);
  for (const f of ['notes', 'chords', 'changes', 'progs', 'tech', 'grips', 'scales', 'songs']) {
    const atoms = familyAtoms(cat, f);
    const counts = { learning: 0, solid: 0, mastered: 0 };
    for (const a of atoms) { const s = status(st.get(a.id), a); if (s !== 'new') counts[s]++; }
    console.log(`  ${f.padEnd(8)} ${JSON.stringify(counts)}`);
  }
  console.log(`  week now: ${currentWeek(plan, settings, ev, d)}`);
}

console.log(`\n${passed} passed`);
