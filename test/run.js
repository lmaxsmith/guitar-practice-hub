// Skill model, record format, generator tests and a 4-week simulation. Run: npm test

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog, familyAtoms } from '../public/lib/skills.js';
import { replay, status, chordRollup, intervalDays, isDue } from '../public/lib/mastery.js';
import { buildSession, currentWeek, ready } from '../public/lib/generator.js';
import { blockRecords, normalize } from '../public/lib/records.js';
import { addDays, diffDays } from '../public/lib/dates.js';
import * as T from '../public/lib/theory.js';
import { createQueue, runQueue } from '../public/lib/queue.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'curriculum', f), 'utf8'));
const cat = buildCatalog(read('catalog.json'));
const plan = read('plan.json');
const START = '2026-12-16';
const settings = { startDate: START, dailyMinutes: 20 };

let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`); };

// One finished block as v3 records, at 7pm local-ish on `date`.
const at = (date, min) => new Date(`${date}T19:00:00Z`).getTime() + min * 60000;
function blk(date, block, obs, { fam, ex = 'x', startMin = 0, minutes = 4 } = {}) {
  const start = at(date, startMin);
  const end = start + minutes * 60000;
  return blockRecords({
    cat, session: `s-${date}`, date, block, ex, fam: fam || cat.atoms.get(obs[0]?.a)?.family || block,
    start, end, obs: obs.map((o, i) => ({ ...o, t: start + ((i + 1) * (end - start)) / (obs.length + 1) })),
  });
}

const keyOf = (id) => cat.atoms.get(id).short;

// A simulated player who does the blocks in order and stops when time's up.
function play(recs, date, skill = () => 0.8, minutes = 20) {
  const s = buildSession({ cat, plan, settings, records: recs, today: date });
  let used = 0;
  for (const b of s.blocks) {
    if (used >= minutes) break;
    if (b.queue) {
      const obs = runQueue({ ...b.queue, keyOf }, (a) => rand() < skill(a, date)).map((c) => ({ a: c.id, s: c.ok ? 1 : 0 }));
      recs.push(...blk(date, b.id, obs, { fam: b.family, ex: b.exercise, startMin: used, minutes: b.est }));
      used += b.est;
      continue;
    }
    const obs = b.atoms.map((a) => {
      const atom = cat.atoms.get(a);
      const p = skill(a, date);
      if (atom.kind === 'hit') return { a, s: rand() < p ? 1 : 0 };
      if (atom.kind === 'value') return { a, v: Math.round((atom.target || 6) * p) };
      return { a, r: p > 0.85 ? 'nailed' : p > 0.5 ? 'ok' : 'struggled', v: Math.round((atom.target || 100) * p) };
    });
    recs.push(...blk(date, b.id, obs, { fam: b.family, ex: b.exercise, startMin: used, minutes: b.est }));
    used += b.est;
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
test('7th-chord barre shapes and the 12-bar', () => {
  assert.equal(T.tabString(cat.voicings.get('A7/E').frets), '5-7-5-6-5-5');
  assert.equal(T.tabString(cat.voicings.get('D7/A').frets), 'x-5-7-5-7-5');
  assert.ok(cat.atoms.has('prog:12-bar@A'));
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

console.log('records');
test('a block becomes one block record plus one timestamped record per datapoint', () => {
  const recs = blk(START, 'notes', [{ a: 'note:G@6', s: 1 }, { a: 'note:A@6', s: 0 }], { ex: 'note-finder', minutes: 2 });
  assert.equal(recs.length, 3);
  const [b, o1, o2] = recs;
  assert.equal(b.k, 'block');
  assert.equal(b.sec, 120);
  assert.equal(b.fam, 'notes');
  assert.ok(o1.k === 'obs' && o1.hit === 1 && o1.s === 1 && o1.fam === 'notes' && o1.session === b.session);
  assert.equal(o2.hit, 0);
  assert.ok(o1.t > b.start && o2.t > o1.t && o2.t < b.end, 'datapoints are timed inside their block');
  const [, c] = blk(START, 'changes', [{ a: 'change:C/open~G/open', v: 70 }], { ex: 'changes' });
  assert.equal(c.value, 70);
  assert.equal(c.unit, 'changes/min');
});
test('old entries convert with inferred times, and converting twice never double counts', () => {
  const old = [
    { t: '2026-12-17T18:26:25.000Z', date: '2026-12-17', block: 'notes', ex: 'note-finder', bpm: 60, beats: 4, obs: [{ a: 'note:G@6', s: 1 }, { a: 'note:A@6', s: 1 }] },
    { t: '2026-12-17T18:30:48.000Z', date: '2026-12-17', block: 'changes', ex: 'changes', obs: [{ a: 'change:C/open~G/open', v: 68 }] },
    { t: '2026-12-17T18:47:58.000Z', date: '2026-12-17', type: 'session', minutes: 26 },
  ];
  const a = normalize(old, cat);
  const b = normalize([...old, ...a], cat);
  assert.deepEqual(a.map((r) => r.id), b.map((r) => r.id));
  const blocks = a.filter((r) => r.k === 'block');
  assert.equal(blocks[1].start, blocks[0].end, 'the second block starts where the first ended');
  assert.equal(a.filter((r) => r.k === 'obs').length, 3);
  assert.equal(a.find((r) => r.k === 'session').minutes, 26);
  assert.ok(a.every((r) => r.src === 'migrated'));
});

test('calls are spread out: no chord or note twice in a row', () => {
  const recs = [];
  let d = START;
  for (let i = 0; i < 10; i++, d = addDays(d, 1)) {
    const s = play(recs, d, () => 0.9, 30);
    for (const b of s.blocks.filter((x) => x.queue)) {
      const run = runQueue({ ...b.queue, keyOf }, () => rand() < 0.8);
      const names = run.map((c) => keyOf(c.id));
      if (new Set(names).size < 2) continue;
      for (let j = 1; j < names.length; j++) assert.notEqual(names[j], names[j - 1], `${d} ${b.id}: ${names.join(' ')}`);
    }
  }
});

console.log('\nflashcard runs');
{
  const ids = (k, p = 'x') => Array.from({ length: k }, (_, i) => `${p}${i}`);
  const slots = (run, id) => run.map((c, i) => (c.id === id ? i : -1)).filter((i) => i >= 0);
  test('a new skill comes back until it is right 3 times: 2 calls between, then 5', () => {
    const run = runQueue({ learning: [{ id: 'new', fresh: true }], fillers: ids(8) });
    const at = slots(run, 'new');
    assert.deepEqual(at, [0, 3, 9], run.map((c) => c.id).join(' '));
    assert.equal(run.length, 10, 'the run ends once it has stuck');
  });
  test('a miss brings it back after one call and starts its count over', () => {
    let k = 0;
    const run = runQueue({ learning: [{ id: 'F', fresh: true }], fillers: ids(8) }, (id) => id !== 'F' || k++ !== 1);
    const at = slots(run, 'F');
    assert.deepEqual(at.slice(0, 3), [0, 3, 5], 'right, missed, back after one call');
    assert.equal(at.length, 5, '3 right after the miss');
  });
  test('three learning at once; the next comes in as one sticks', () => {
    const run = runQueue({ learning: ids(5, 'n').map((id) => ({ id, fresh: true })), fillers: ids(10), n: 60 });
    const firsts = ids(5, 'n').map((id) => slots(run, id)[0]);
    assert.deepEqual(firsts.slice(0, 3), [0, 1, 2]);
    const graduated = slots(run, 'n0')[2];
    assert.ok(firsts[3] > graduated, 'the fourth waits for a place');
    for (const id of ids(5, 'n')) assert.equal(slots(run, id).length, 3, id);
    const fill = run.filter((c) => c.role === 'fill').length;
    assert.ok(fill / run.length < 0.35, `known fillers ${fill} of ${run.length}`);
  });
  test('reviews come once; a missed one comes back until it is right twice', () => {
    const run = runQueue({ reviews: ['r1', 'r2', 'r3'], fillers: ids(6) }, (id, i) => !(id === 'r2' && i < 3));
    assert.equal(slots(run, 'r1').length, 1);
    assert.equal(slots(run, 'r3').length, 1);
    assert.equal(slots(run, 'r2').length, 3, run.map((c) => c.id).join(' '));
  });
  test('an answer changed later (a late Space) counts', () => {
    const q = createQueue({ learning: [{ id: 'G', fresh: true }], fillers: ids(8), criterion: { fresh: 1, relearn: 2 } });
    assert.equal(q.next(), 'G');
    q.answer(true, 0);
    assert.deepEqual(q.learned(), ['G']);
    q.answer(false, 0); // marked missed after all
    assert.deepEqual(q.learned(), []);
    const next = [q.next(), q.next(), q.next()];
    assert.ok(next.includes('G'), next.join(' '));
  });
  test('one that never sticks is put aside after 7 tries, so it cannot eat the run', () => {
    const run = runQueue({ learning: [{ id: 'hard', fresh: true }, { id: 'easy', fresh: true }], fillers: ids(8) }, (id) => id !== 'hard');
    assert.equal(slots(run, 'hard').length, 7);
    assert.equal(slots(run, 'easy').length, 3);
  });
  test('after n calls nothing new comes in, but what is started finishes', () => {
    const run = runQueue({ learning: ids(20, 'n').map((id) => ({ id, fresh: true })), fillers: ids(8), n: 12 });
    const started = new Set(run.filter((c) => c.role === 'learn').map((c) => c.id));
    for (const id of started) assert.equal(slots(run, id).length, 3, `${id} finished`);
    assert.ok(run.length <= 24, `${run.length} calls`);
  });
}

test('going again uses today\'s results: what stuck makes room for new ones at once', () => {
  const morning = buildSession({ cat, plan, settings, records: [], today: START });
  const notes = morning.blocks.find((b) => b.family === 'notes');
  const run = runQueue({ ...notes.queue, keyOf }).map((c) => ({ a: c.id, s: 1 }));
  const recs = blk(START, 'notes', run, { ex: 'note-finder' });
  const same = buildSession({ cat, plan, settings, records: recs, today: START });
  assert.deepEqual(same.blocks.find((b) => b.family === 'notes').queue, notes.queue, 'the day\'s plan stays put');
  const again = buildSession({ cat, plan, settings, records: recs, today: START, live: true, seed: ':again1' }).blocks.find((b) => b.family === 'notes');
  const before = new Set(notes.queue.learning.map((x) => x.id));
  assert.ok(again.queue.learning.some((x) => x.fresh && !before.has(x.id)), 'new notes come in');
  assert.ok(notes.queue.learning.every((x) => !again.queue.learning.some((y) => y.id === x.id)), 'the ones that stuck are not learning any more');
});

test('a correction (same id, higher rev) wins over the original, in any order', () => {
  const [, o] = blk(START, 'grip:I-IV-V', [{ a: 'grip:I-IV-V', r: 'struggled' }], { ex: 'drill' });
  const fix = { ...o, a: 'tech:barre-E', fam: 'tech', rev: 1 };
  for (const list of [[o, fix], [fix, o]]) {
    const out = normalize(list, cat);
    assert.equal(out.length, 1);
    assert.equal(out[0].a, 'tech:barre-E');
  }
});

const { createClock } = await import('../public/lib/activity.js');
test('practice clock: your start and stop; counts untouched; stops itself only when forgotten', () => {
  const T0 = Date.parse('2026-12-20T05:00:00Z');
  const min = (m) => T0 + m * 60000;
  const stops = [];
  const clock = createClock({ today: () => '2026-12-19', onStop: (x) => stops.push(x) });
  clock.start(min(0));
  assert.equal(clock.liveMs(min(15)), 15 * 60000, 'counts while you play without touching');
  clock.touch(min(15));
  clock.stop(min(25));
  assert.equal(clock.liveMs(min(40)), 25 * 60000, 'stopped means stopped');
  assert.equal(stops.at(-1).minutes, 25);
  clock.start(min(50));
  clock.touch(min(52));
  assert.ok(clock.running());
  clock.check(min(80));          // 28 minutes with nothing: forgotten
  assert.ok(!clock.running(), 'stops itself when forgotten');
  assert.equal(clock.liveMs(min(80)), 27 * 60000, 'and takes back the time since the last touch');
  assert.ok(stops.at(-1).forgot);
  clock.start(min(100));
  assert.equal(clock.blockStart(min(104)), min(100), 'a block starts no earlier than the clock');
  clock.blockSaved(min(104));
  assert.equal(clock.blockStart(min(109)), min(104), 'the next starts where the last ended');
});

console.log('mastery and generator');
test('day one: capacity-limited new skills, a core of about 20 minutes, extras after, deterministic', () => {
  const a = buildSession({ cat, plan, settings, records: [], today: START });
  const b = buildSession({ cat, plan, settings, records: [], today: START });
  assert.deepEqual(a.blocks.map((x) => x.calls || x.atoms), b.blocks.map((x) => x.calls || x.atoms));
  const notes = a.blocks.find((x) => x.family === 'notes');
  assert.equal(notes.queue.learning.length, 6, 'six notes to start');
  assert.ok(notes.queue.learning.every((x) => x.fresh));
  assert.ok(a.minutesPlanned <= 21, `core minutes ${a.minutesPlanned}`);
  assert.ok(a.blocks.filter((x) => x.core).length >= 1);
  const firstExtra = a.blocks.findIndex((x) => !x.core);
  assert.ok(firstExtra > 0 && a.blocks.slice(firstExtra).every((x) => !x.core), 'the core is the top of the list');
  console.log(`      core ${a.minutesPlanned} min, all ${a.minutesAll} min: ${a.blocks.map((x) => `${x.family}${x.core ? '' : '*'}`).join(' ')}`);
});

test('a skill becomes solid after enough hits over two days, mastered over three', () => {
  const atom = cat.atoms.get('note:G@6');
  const recs = [];
  for (let d = 0; d < 3; d++) recs.push(...blk(addDays(START, d), 'notes', [1, 1, 1].map(() => ({ a: atom.id, s: 1 }))));
  const days = (n) => recs.filter((r) => r.date < addDays(START, n));
  assert.equal(status(replay(cat, days(1), '2099-01-01').get(atom.id), atom), 'learning', 'one day is not enough');
  assert.equal(status(replay(cat, days(2), '2099-01-01').get(atom.id), atom), 'solid');
  assert.equal(status(replay(cat, recs, '2099-01-01').get(atom.id), atom), 'mastered');
});

test('mastered skills keep coming back, at intervals that widen to 90 days', () => {
  assert.equal(intervalDays(0.97, 0), 14);
  assert.equal(intervalDays(0.97, 4), 28);
  assert.equal(intervalDays(0.97, 5), 56);
  assert.equal(intervalDays(0.97, 12), 90);
  const recs = [];
  for (let d = 0; d < 4; d++) recs.push(...blk(addDays(START, d), 'notes', [1, 1, 1].map(() => ({ a: 'note:G@6', s: 1 }))));
  // four clean days: mastered, with a 28-day review interval
  const st0 = replay(cat, recs, addDays(START, 20)).get('note:G@6');
  assert.equal(status(st0, cat.atoms.get('note:G@6')), 'mastered');
  assert.ok(!isDue(st0, addDays(START, 20)), 'not due 17 days later');
  const later = addDays(START, 3 + 28);
  const st = replay(cat, recs, later).get('note:G@6');
  assert.ok(isDue(st, later), 'due again after four weeks');
  const s = buildSession({ cat, plan, settings, records: recs, today: later });
  const notes = s.blocks.find((x) => x.family === 'notes');
  assert.ok(notes.calls.includes('note:G@6'), 'a mastered note that is due gets called');
  assert.ok(notes.focus.find((f) => f.id === 'note:G@6').due);
});

test('a player who struggles with new notes still gets a few new ones, not a flood', () => {
  const recs = [];
  let d = START;
  const known = new Set(['note:G@6', 'note:A@6', 'note:C@6']);
  for (let i = 0; i < 4; i++, d = addDays(d, 1)) play(recs, d, (a) => (known.has(a) ? 1 : 0.3), 60);
  const st = replay(cat, recs);
  const started = familyAtoms(cat, 'notes').filter((a) => st.get(a.id));
  const challenging = started.filter((a) => st.get(a.id).m < 0.85);
  console.log(`      after 4 days: ${started.length} notes started, ${challenging.length} still challenging`);
  assert.ok(started.length >= 6, `started ${started.length}`);
  assert.ok(challenging.length <= 8, `challenging ${challenging.length}`);
});

test('weak changes come back before strong ones', () => {
  const recs = blk(START, 'changes', [{ a: 'change:C/open~G/open', v: 70 }, { a: 'change:C/open~D/open', v: 98 }, { a: 'change:D/open~G/open', v: 99 }], { ex: 'changes' });
  const s = buildSession({ cat, plan, settings, records: recs, today: addDays(START, 1) });
  const ch = s.blocks.find((x) => x.family === 'changes');
  const idx = (id) => (ch.atoms.includes(id) ? ch.atoms.indexOf(id) : Infinity);
  assert.ok(ch.atoms.includes('change:C/open~G/open'), 'the weak pair is in today\'s drill');
  assert.ok(idx('change:C/open~G/open') < idx('change:C/open~D/open'));
  assert.ok(idx('change:C/open~G/open') < idx('change:D/open~G/open'));
  const roll = chordRollup(cat, replay(cat, recs));
  assert.equal(roll[0].voicing, 'C/open', 'C is the slowest chord across its pairs');
});

test('a player who aces new material is placed quickly; one who struggles is not', () => {
  const run = (p) => {
    const recs = [];
    let d = START;
    for (let i = 0; i < 6; i++, d = addDays(d, 1)) play(recs, d, () => p, 20);
    const st = replay(cat, recs);
    return familyAtoms(cat, 'notes').filter((a) => st.get(a.id)).length;
  };
  const ace = run(1);
  const struggle = run(0.5);
  console.log(`      notes started in 6 days of 20 minutes: acing ${ace}, struggling ${struggle}`);
  assert.ok(ace >= struggle + 6, `ace ${ace} vs struggle ${struggle}`);
});

test('a skill aced on day one is known, but comes back within 2 days to confirm', () => {
  const recs = blk(START, 'notes', [{ a: 'note:G@6', s: 1 }, { a: 'note:G@6', s: 1 }]);
  const st = replay(cat, recs).get('note:G@6');
  assert.ok(st.m >= 0.85);
  assert.ok(!isDue(st, addDays(START, 1)));
  assert.ok(isDue(st, addDays(START, 2)));
});

test('what was skipped yesterday comes first today', () => {
  const recs = [];
  const d1 = buildSession({ cat, plan, settings, records: recs, today: START });
  // do only the first block
  play(recs, START, () => 0.8, 1);
  const d2 = buildSession({ cat, plan, settings, records: recs, today: addDays(START, 1) });
  assert.notEqual(d2.blocks[0].family, d1.blocks[0].family, 'a different family leads the next day');
  const skipped = new Set(d1.blocks.slice(1).map((b) => b.family));
  assert.ok(skipped.has(d2.blocks[0].family), 'it is one that was skipped');
  console.log(`      day 1 led with ${d1.blocks[0].family}, day 2 leads with ${d2.blocks[0].family}`);
});

test('block times come from history once there is some', () => {
  const recs = [];
  const eight = familyAtoms(cat, 'notes').slice(0, 8).map((a) => ({ a: a.id, s: 1 }));
  for (let d = 0; d < 3; d++) recs.push(...blk(addDays(START, d), 'notes', [...eight, ...eight], { ex: 'note-finder', minutes: 9 }));
  const s = buildSession({ cat, plan, settings, records: recs, today: addDays(START, 3) });
  const notes = s.blocks.find((x) => x.family === 'notes');
  // 9 minutes for 16 calls: about 34 seconds a call, times the calls this run will likely take
  const want = Math.round((34 / 60 + (9 / 16) * notes.calls.length) * 2) / 2;
  assert.equal(notes.est, want);
  assert.equal(notes.estFrom, 'history');
});

test('weeks advance only after weeks with 3+ practice days; holidays pause', () => {
  const recs = [];
  for (const d of ['2026-12-16', '2026-12-17', '2026-12-18']) recs.push(...blk(d, 'notes', [{ a: 'note:G@6', s: 1 }]));
  assert.equal(currentWeek(plan, settings, recs, '2026-12-22'), 2);
  recs.push(...blk('2026-12-23', 'notes', [{ a: 'note:G@6', s: 1 }]));
  assert.equal(currentWeek(plan, settings, recs, '2026-12-29'), 2, 'one-day holiday week does not count');
});

test('weekend adds the bass-riff game and the monthly recording once a month', () => {
  const s = buildSession({ cat, plan, settings, records: [], today: '2026-12-19' });
  assert.equal(s.kind, 'weekend');
  assert.ok(s.blocks.some((b) => b.id === 'apply:bass-riff'));
  assert.ok(s.blocks.some((b) => b.id === 'apply:monthly-recording'));
});

test('weekend: the song of the week gets a fixed 15 minutes', () => {
  const s = buildSession({ cat, plan, settings, records: [], today: '2026-12-19' });
  const song = s.blocks.find((b) => b.family === 'songs');
  assert.ok(song, 'song block');
  assert.equal(song.est, 15);
  assert.equal(song.atoms[0], 'song:back-in-black');
  const weekday = buildSession({ cat, plan, settings, records: [], today: '2026-12-17' });
  assert.ok(!weekday.blocks.some((b) => b.family === 'songs'), 'no songs on weekdays');
});

test('next month: weeks 2-5 unlock their skills, and nothing early', () => {
  const wk = (week) => buildSession({ cat, plan, settings: { ...settings, weekOverride: week }, records: [], today: '2026-12-22' });
  const fams = (s) => new Set(s.blocks.map((b) => b.family));
  assert.ok(fams(wk(1)).has('grips'), 'the I-IV-V grip is a week-1 lesson');
  const w1 = wk(1).blocks.flatMap((b) => b.calls || b.atoms);
  assert.ok(!w1.some((a) => a.includes('/E') && a.includes('m/')), 'no minor barre shapes in week 1');
  assert.ok(wk(4).blocks.length >= 7, `week 4 blocks ${wk(4).blocks.length}`);
  const tags = new Set(); for (const w of plan.weeks.slice(0, 5)) for (const t of w.unlock) tags.add(t);
  for (const t of ['changes:F', 'chords:E-dom7', 'grip:12-bar', 'tech:12bar-shuffle', 'song:house-of-the-rising-sun']) assert.ok(tags.has(t), t);
  assert.ok(!plan.weeks.slice(0, 4).some((w) => w.unlock.includes('changes:F')), 'small-F changes wait for week 5');
});

{
  const { keyChords, MAJOR, BLUES } = await import('../public/lib/charts.js');
  test('chord-change charts: a key holds its open chords, relative minor included; the 12-bar gets I7 IV7 V7', () => {
    assert.deepEqual(keyChords(cat, 'G', MAJOR).map((c) => c.name), ['G', 'Am', 'C', 'D', 'Em']);
    assert.deepEqual(keyChords(cat, 'C', MAJOR).map((c) => c.name), ['C', 'Dm', 'Em', 'F', 'G', 'Am']);
    assert.deepEqual(keyChords(cat, 'A', BLUES).map((c) => c.name), ['A7', 'D7', 'E7']);
    // every drilled pair fits in at least one key chart
    const keys = cat.raw.pairKeys.major;
    for (const a of familyAtoms(cat, 'changes')) {
      const home = keys.some((k) => [MAJOR, BLUES].some((deg) => { const ids = keyChords(cat, k, deg).map((c) => c.id); return a.pair.every((p) => ids.includes(p)); }));
      assert.ok(home, `${a.id} has no key chart`);
    }
  });
}
test('every chord, term and shape a drill refers to exists', () => {
  const missing = [];
  for (const a of cat.atoms.values()) {
    const d = a.drill;
    if (!d) continue;
    const text = JSON.stringify([d.what, d.teaches, d.steps, d.success]);
    for (const [, type, id] of text.matchAll(/\[\[(chord|term|scale|rhythm):([^\]|]+)/g)) {
      const ok = type === 'chord' ? cat.voicings.has(id) : type === 'term' ? cat.terms.has(id) : type === 'scale' ? cat.scales.has(id.split('@')[0]) : cat.rhythms.has(id);
      if (!ok) missing.push(`${a.id}: ${type}:${id}`);
    }
    for (const id of [...(d.shapes || []), ...(d.shapeRows || []).flatMap((r) => r.shapes)]) if (!cat.voicings.has(id)) missing.push(`${a.id}: shape ${id}`);
  }
  assert.deepEqual(missing, []);
});

test('the I–IV–V box is power chords; barre chords are their own drills', () => {
  const grip = cat.atoms.get('grip:I-IV-V').drill;
  assert.ok(grip.shapeRows[0].shapes.every((id) => /5\/[56]$/.test(id)), 'first row is power chords');
  assert.ok(cat.atoms.has('tech:barre-E') && cat.atoms.has('tech:barre-A'));
  assert.ok(plan.weeks[0].unlock.includes('tech:barre-E'));
});

test('barre shapes wait for their barre drill; an OK mark opens them', () => {
  const gE = cat.atoms.get('chord:G/E');
  const cA = cat.atoms.get('chord:C/A');
  const g5 = cat.atoms.get('chord:G5/6');
  const st = (recs) => replay(cat, recs);
  assert.ok(ready(g5, st([])), 'power chords need nothing');
  assert.ok(!ready(gE, st([])), 'no E-shape barre before the barre drill');
  assert.ok(!ready(gE, st(blk(START, 'tech:barre-E', [{ a: 'tech:barre-E', r: 'struggled' }], { ex: 'drill' }))), 'still waiting after a struggle');
  const ok = st(blk(START, 'tech:barre-E', [{ a: 'tech:barre-E', r: 'ok' }], { ex: 'drill' }));
  assert.ok(ready(gE, ok), 'an OK opens the E shape');
  assert.ok(!ready(cA, ok), 'the A shape waits for its own drill');
  const calls = buildSession({ cat, plan, settings, records: [], today: START }).blocks.find((b) => b.family === 'chords').atoms;
  assert.ok(calls.every((id) => /5\/[56]$/.test(cat.atoms.get(id).voicing)), 'day one: power chords only');
});

console.log('\nsimulation: 4 weeks, 20 minutes a day (never the whole list), a player who gets each skill a bit more often each time they meet it');
{
  const recs = [];
  const seen = new Map();
  const skill = (a) => {
    const k = (seen.get(a) || 0) + 1;
    seen.set(a, k);
    return Math.min(0.97, 0.35 + k * 0.08);
  };
  const newCalls = []; // calls each skill got on the day it arrived, when its run reached it
  let knownCalls = 0;
  let learnCalls = 0;
  const lastDone = new Map(); // family -> index of the practice day it was last done
  const maxGap = new Map();
  let day = 0;
  let d = START;
  for (let i = 0; i < 28; i++, d = addDays(d, 1)) {
    if (['2026-12-24', '2026-12-25', '2026-12-31'].includes(d)) continue;
    const before = replay(cat, recs);
    play(recs, d, skill, 20);
    for (const fam of ['notes', 'chords']) {
      const todays = recs.filter((r) => r.k === 'obs' && r.date === d && r.fam === fam);
      const count = new Map();
      for (const o of todays) count.set(o.a, (count.get(o.a) || 0) + 1);
      for (const [a, k] of count) {
        if (!before.get(a)) newCalls.push(k);
        if (before.get(a)?.m >= 0.85) knownCalls += k;
        else learnCalls += k;
      }
    }
    day++;
    for (const f of new Set(recs.filter((r) => r.k === 'block' && r.date === d).map((r) => r.fam))) {
      if (lastDone.has(f)) maxGap.set(f, Math.max(maxGap.get(f) || 0, day - lastDone.get(f)));
      lastDone.set(f, day);
    }
  }
  const st = replay(cat, recs);
  for (const f of ['notes', 'chords', 'changes', 'progs', 'tech', 'grips', 'scales', 'songs']) {
    const counts = { learning: 0, solid: 0, mastered: 0 };
    for (const a of familyAtoms(cat, f)) { const s = status(st.get(a.id), a); if (s !== 'new') counts[s]++; }
    console.log(`  ${f.padEnd(8)} ${JSON.stringify(counts)}  longest gap ${maxGap.get(f) ?? '—'} practice days`);
  }
  const pct = (x) => `${Math.round(x * 100)}%`;
  console.log(`  week now: ${currentWeek(plan, settings, recs, d)}`);
  const avg = newCalls.reduce((x, y) => x + y, 0) / newCalls.length;
  console.log(`  new notes and shapes: ${newCalls.length}, calls each on their first day: mean ${avg.toFixed(1)}, fewest ${Math.min(...newCalls)}`);
  console.log(`  note and chord calls on skills still being learned: ${learnCalls}; on known ones (reviews and gaps): ${knownCalls}`);
  console.log(`  ${recs.length} records: ${recs.filter((r) => r.k === 'obs').length} datapoints, ${recs.filter((r) => r.k === 'block').length} blocks`);
  test('simulation: a new note or shape gets at least 3 calls on the day it arrives', () => {
    assert.ok(avg >= 3, `mean ${avg}`);
    assert.ok(newCalls.filter((k) => k < 3).length <= newCalls.length * 0.1, `under 3: ${newCalls.filter((k) => k < 3).length} of ${newCalls.length}`);
  });
  test('simulation: most calls go to what you are learning, not what you know', () => assert.ok(learnCalls > knownCalls, `${learnCalls} vs ${knownCalls}`));
  test('simulation: on 20 minutes a day, no family waits more than 7 practice days', () => {
    for (const f of ['notes', 'chords', 'changes', 'progs', 'tech', 'grips', 'scales']) if (maxGap.has(f)) assert.ok(maxGap.get(f) <= 7, `${f} gap ${maxGap.get(f)}`);
  });
}

console.log(`\n${passed} passed`);
