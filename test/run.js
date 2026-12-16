// Scheduler tests and a missed-days simulation. Run: npm test
// No test framework; plain node:assert.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCurriculum } from '../server/curriculum.js';
import { buildToday, buildHistory, indexEvents, itemStates } from '../server/scheduler.js';
import { addDays, dow } from '../server/dates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const curr = loadCurriculum(path.join(ROOT, 'curriculum'));
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'defaults.json'), 'utf8'));
const START = '2026-12-16'; // a Wednesday

const cfg = (over = {}) => ({
  ...DEFAULTS,
  startDate: START,
  ...over,
  catchUp: { ...DEFAULTS.catchUp, ...(over.catchUp || {}) },
  spacedRepetition: { ...DEFAULTS.spacedRepetition, ...(over.spacedRepetition || {}) },
});

let clock = 0;
const ts = () => new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString();

// Simulates doing today's session: starts it and marks every offered item.
function practise(events, c, date, mark = 'ok') {
  const t = buildToday(curr, c, events, date);
  events.push({ t: ts(), type: 'session', date, kind: t.kind, slots: t.slots });
  const cards = t.kind === 'weekend' ? t.blocks.flatMap((b) => b.items) : [...t.drills, ...t.games];
  for (const card of cards) {
    events.push({ t: ts(), type: 'mark', date, item: card.id, mark, value: card.measure?.suggested ?? null });
  }
  events.push({ t: ts(), type: 'session', date, minutes: 20 });
  return t;
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

console.log('scheduler');

test('curriculum loads with 60 slots and week 1 filled in', () => {
  assert.equal(curr.slots.length, 60);
  assert.equal(curr.slots[0].mode, 'baseline');
  assert.ok(curr.slots[0].introduce.length >= 4);
});

test('day one serves slot 1: baseline drills plus a game, about 20 minutes', () => {
  const t = buildToday(curr, cfg(), [], START);
  assert.equal(t.kind, 'daily');
  assert.deepEqual(t.slots, [1]);
  assert.ok(t.drills.every((d) => d.reason === 'new'));
  assert.equal(t.games.length, 1);
  assert.ok(t.minutesPlanned >= 15 && t.minutesPlanned <= 25, `planned ${t.minutesPlanned}`);
});

test('before the start date the hub says not started', () => {
  const t = buildToday(curr, cfg(), [], '2026-12-15');
  assert.equal(t.kind, 'not-started');
});

test('baseline marks set the entry box: nailed 2, ok 1, struggled 0', () => {
  const ev = [];
  const t = buildToday(curr, cfg(), ev, START);
  ev.push({ t: ts(), type: 'session', date: START, kind: 'daily', slots: [1] });
  const [a, b, c] = t.drills;
  ev.push({ t: ts(), type: 'mark', date: START, item: a.id, mark: 'nailed' });
  ev.push({ t: ts(), type: 'mark', date: START, item: b.id, mark: 'ok' });
  ev.push({ t: ts(), type: 'mark', date: START, item: c.id, mark: 'struggled' });
  const st = itemStates(curr, cfg(), indexEvents(ev), addDays(START, 1));
  assert.equal(st.get(a.id).box, 2);
  assert.equal(st.get(a.id).due, addDays(START, 3));
  assert.equal(st.get(b.id).box, 1);
  assert.equal(st.get(c.id).box, 0);
});

test('a new learn-mode item consolidates daily for 3 sessions, then spaces out', () => {
  const ev = [];
  const c = cfg();
  const id = 'shape-power-chords';
  let d = START;
  for (let i = 0; i < 3; i++) {
    ev.push({ t: ts(), type: 'mark', date: d, item: id, mark: 'nailed' });
    const st = itemStates(curr, c, indexEvents(ev), addDays(d, 1)).get(id);
    if (i < 2) assert.equal(st.box, 0, `rep ${i + 1} still consolidating`);
    else assert.equal(st.box, 2, 'after 3 reps nailed -> box 2');
    d = addDays(d, 1);
  }
});

test('struggled sends an item back to tomorrow', () => {
  const ev = [];
  const id = 'shape-power-chords';
  ['nailed', 'nailed', 'nailed', 'nailed'].forEach((m, i) =>
    ev.push({ t: ts(), type: 'mark', date: addDays(START, i * 3), item: id, mark: m }));
  ev.push({ t: ts(), type: 'mark', date: addDays(START, 20), item: id, mark: 'struggled' });
  const st = itemStates(curr, cfg(), indexEvents(ev), addDays(START, 21)).get(id);
  assert.equal(st.box, 1);
  assert.equal(st.due, addDays(START, 21));
});

test('same-day re-mark replaces the earlier mark; unmark removes it', () => {
  const ev = [
    { t: ts(), type: 'mark', date: START, item: 'shape-e-barre', mark: 'struggled' },
    { t: ts(), type: 'mark', date: START, item: 'shape-e-barre', mark: 'nailed' },
    { t: ts(), type: 'mark', date: START, item: 'shape-a-barre', mark: 'ok' },
    { t: ts(), type: 'unmark', date: START, item: 'shape-a-barre' },
  ];
  const st = itemStates(curr, cfg(), indexEvents(ev), addDays(START, 1));
  assert.equal(st.get('shape-e-barre').reps, 1);
  assert.equal(st.get('shape-e-barre').lastMark, 'nailed');
  assert.ok(!st.has('shape-a-barre'));
});

test('practising every lesson day keeps you on schedule', () => {
  const ev = [];
  const c = cfg();
  let d = START;
  for (let i = 0; i < 21; i++, d = addDays(d, 1)) practise(ev, c, d);
  const h = buildHistory(curr, c, ev, d);
  assert.equal(h.plan.behind, 0);
  assert.equal(h.plan.offset, 0);
  assert.equal(h.plan.projectedEnd, h.plan.targetEnd);
});

test('hybrid: missing 2 lesson days compresses (end date holds)', () => {
  const ev = [];
  const c = cfg();
  let d = START;
  const skip = new Set(['2026-12-17', '2026-12-18']); // Thu, Fri
  for (let i = 0; i < 14; i++, d = addDays(d, 1)) if (!skip.has(d)) practise(ev, c, d);
  const h = buildHistory(curr, c, ev, d);
  assert.equal(h.plan.offset, 0, 'no extension for two missed days');
  assert.equal(h.plan.behind, 0, 'caught back up by doubling slots');
});

test('hybrid: a lost week extends the end date by the excess over 2 days', () => {
  const ev = [];
  const c = cfg();
  let d = START;
  // miss Mon Dec 21 - Fri Dec 25 (5 lesson days)
  const skip = new Set(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
  for (let i = 0; i < 28; i++, d = addDays(d, 1)) if (!skip.has(d)) practise(ev, c, d);
  const h = buildHistory(curr, c, ev, d);
  assert.equal(h.plan.offset, 3, 'five missed days: two compressed, three extend');
  assert.equal(h.plan.behind, 0);
  assert.ok(h.plan.projectedEnd > h.plan.targetEnd);
});

test('extend mode: every missed lesson day moves the end date', () => {
  const ev = [];
  const c = cfg({ catchUp: { mode: 'extend' } });
  let d = START;
  const skip = new Set(['2026-12-17', '2026-12-18']);
  for (let i = 0; i < 14; i++, d = addDays(d, 1)) if (!skip.has(d)) practise(ev, c, d);
  const h = buildHistory(curr, c, ev, d);
  assert.equal(h.plan.offset, 2);
});

test('weekends serve the weekend template, not new slots', () => {
  const ev = [];
  const c = cfg();
  let d = START;
  while (dow(d) !== 6) { practise(ev, c, d); d = addDays(d, 1); }
  const t = buildToday(curr, c, ev, d);
  assert.equal(t.kind, 'weekend');
  assert.deepEqual(t.slots, []);
  assert.ok(t.blocks.length >= 4);
  assert.ok(t.blocks.some((b) => b.items.some((i) => i.id === 'game-bass-riff')));
});

test('drill list is interleaved: no two neighbours share a category when avoidable', () => {
  const ev = [];
  const c = cfg();
  let d = START;
  for (let i = 0; i < 9; i++, d = addDays(d, 1)) practise(ev, c, d);
  const t = buildToday(curr, c, ev, d);
  const cats = t.drills.map((x) => x.category);
  const distinct = new Set(cats).size;
  if (distinct > 1) {
    let clashes = 0;
    for (let i = 1; i < cats.length; i++) if (cats[i] === cats[i - 1]) clashes++;
    const maxCat = Math.max(...[...new Set(cats)].map((k) => cats.filter((x) => x === k).length));
    assert.ok(clashes <= Math.max(0, maxCat - (cats.length - maxCat) - 1), `clashes ${clashes} in ${cats}`);
  }
});

// ------------------------------------------------------------ simulation ---
console.log('\nsimulation: holidays in weeks 2-3, hybrid rule');
{
  const ev = [];
  const c = cfg();
  const skip = new Set(['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  let d = START;
  for (let i = 0; i < 35; i++, d = addDays(d, 1)) {
    if (skip.has(d)) continue;
    const t = practise(ev, c, d);
    if (t.kind === 'daily' && (t.slots.length > 1 || i % 7 === 0)) {
      console.log(`  ${d}  slots ${JSON.stringify(t.slots)}  drills ${t.drills.length}  planned ${t.minutesPlanned} min  behind ${t.plan.behind}  end ${t.plan.projectedEnd}`);
    }
  }
  const h = buildHistory(curr, c, ev, d);
  console.log(`  after 5 weeks: slot ${h.plan.pointer}/${h.plan.total}, offset ${h.plan.offset}, target end ${h.plan.targetEnd}, projected ${h.plan.projectedEnd}`);
}

console.log(`\n${passed} passed`);
