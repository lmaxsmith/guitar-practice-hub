// Progress charts: chord changes as one triangle per key, and the drills
// (technique, grips, scales, songs) as tiles with their own picture, a tempo
// bar and a history line. Same visual language as the rest of Progress:
// heat colors from red (struggling) to deep green (mastered), grey for not
// started, chord boxes and fretboards drawn the same way as everywhere else.

import { chordBox, heatColor, rhythmGrid, scaleDiagram, svg } from './diagrams.js';
import { h } from './exercises.js';
import { familyAtoms } from './skills.js';
import { status, dueDate } from './mastery.js';
import { frontier } from './generator.js';
import * as T from './theory.js';

const STATUS = { new: 'not started', learning: 'learning', solid: 'solid', mastered: 'mastered' };
const pct = (x) => `${Math.round(x * 100)}%`;
const niceDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

// ------------------------------------------------------------ chord changes ---

export const MAJOR = [[0, 'maj', 'I'], [2, 'min', 'ii'], [4, 'min', 'iii'], [5, 'maj', 'IV'], [7, 'maj', 'V'], [9, 'min', 'vi']];
export const BLUES = [[0, 'dom7', 'I7'], [5, 'dom7', 'IV7'], [7, 'dom7', 'V7']];

// The open-position chords of a key, in degree order.
export function keyChords(cat, key, degrees) {
  const kp = T.pc(key);
  return degrees.map(([s, q, rn]) => {
    const name = T.stepChordAscii(kp, 'major', { s, q });
    const id = cat.voicings.has(`${name}/open`) ? `${name}/open` : cat.voicings.has(`${name}/small`) ? `${name}/small` : null;
    return id ? { id, rn, name: cat.voicings.get(id).chord || cat.voicings.get(id).name } : null;
  }).filter(Boolean);
}

// One triangle per key: a cell for every pair of that key's chords, the chord
// names down the diagonal. A key's relative minor shares its chart (A minor
// lives in C). The 12-bar's dominant 7ths get a triangle of their own per key.
// Only chords from pairs you've started, or that are next in line, are shown,
// so the charts start small and grow.
export function changeCharts({ cat, plan, states, tags, onPick }) {
  const pairs = familyAtoms(cat, 'changes');
  const pool = pairs.filter((a) => a.tags.some((t) => tags.has(t)));
  const { fresh } = frontier(pool, states, plan.capacity?.changes ?? 4);
  const visible = new Set(pairs.filter((a) => states.get(a.id)?.n > 0 || fresh.has(a.id)).map((a) => a.id));
  const byPair = new Map(pairs.map((a) => [[...a.pair].sort().join('~'), a]));
  const charts = [];
  for (const key of cat.raw.pairKeys.major) {
    for (const [degrees, title, sub] of [
      [MAJOR, `Key of ${T.pretty(key)}`, `and ${T.pretty(T.MINOR_NAMES[(T.pc(key) + 9) % 12])} minor`],
      [BLUES, `12-bar in ${T.pretty(key)}`, 'dominant 7ths'],
    ]) {
      const chords = keyChords(cat, key, degrees);
      const pairAt = (x, y) => byPair.get([x.id, y.id].sort().join('~'));
      const used = new Set();
      for (const x of chords) for (const y of chords) {
        const a = x !== y && pairAt(x, y);
        if (a && visible.has(a.id)) { used.add(x.id); used.add(y.id); }
      }
      const shown = chords.filter((c) => used.has(c.id));
      if (shown.length < 2) continue;
      const n = shown.length;
      const grid = h('div', { class: 'tri', style: `grid-template-columns:repeat(${n}, var(--tri-cell))`, role: 'grid', 'aria-label': `${title}: chord changes per minute` });
      shown.forEach((row, i) => {
        shown.forEach((col, j) => {
          if (j > i) return;
          const place = `grid-row:${i + 1};grid-column:${j + 1}`;
          if (i === j) {
            grid.append(h('div', { class: 'tri-label', style: place }, h('b', {}, T.pretty(row.name)), h('span', {}, row.rn)));
            return;
          }
          const a = pairAt(row, col);
          if (!a) { grid.append(h('div', { class: 'tri-cell nodrill', style: place, title: `${col.name}–${row.name}: not drilled` })); return; }
          const st = states.get(a.id);
          const started = st?.n > 0;
          const next = !started && fresh.has(a.id);
          const text = started ? String(st.lastValue ?? '·') : next ? 'next' : '';
          const cell = h('button', {
            type: 'button', class: `tri-cell${started ? '' : next ? ' next' : ' later'}`, style: `${place};background:${started ? heatColor(st.m) : 'var(--heat-none)'}`,
            title: describePair(a, st, next),
          }, text);
          cell.onclick = () => onPick?.(describePair(a, st, next), cell);
          grid.append(cell);
        });
      });
      charts.push(h('figure', { class: 'tri-chart' }, h('figcaption', {}, h('b', {}, title), h('span', { class: 'muted small' }, ` ${sub}`)), grid));
    }
  }
  return charts;
}

function describePair(a, st, next) {
  if (!st?.n) return `${a.label}: ${next ? 'next in line' : 'not started'} (fluent at ${a.target}/min)`;
  return `${a.label}: last ${st.lastValue}/min, best ${st.best}, fluent at ${a.target} · ${STATUS[status(st, a)]}${st.days.size > 1 ? ` over ${st.days.size} days` : ''}`;
}

// ------------------------------------------------------------------ drills ---

// A drill's picture: the shapes or pattern it practises.
function drillPicture(a, cat) {
  const d = a.drill;
  const boxes = (ids, size) => h('div', { class: 'shapes mini' }, ...ids.map((id) => cat.voicings.get(id)).filter(Boolean).map((v) => chordBox(v, { size })));
  if (a.family === 'scales' && d.scale) return h('div', { class: 'scalefig' }, scaleDiagram(cat.scales.get(d.scale), d.scaleRoot));
  if (a.family === 'grips' && d.shapeRows?.length) return boxes(d.shapeRows[0].shapes, 58);
  if (d.rhythm && cat.rhythms.get(d.rhythm)) return rhythmGrid(cat.rhythms.get(d.rhythm));
  if (d.shapes?.length) return boxes(d.shapes.slice(0, 4), 58);
  if (d.teaches) return h('p', { class: 'muted small' }, d.teaches);
  return null;
}

// Tempo against the goal: a track from the starting tempo to the goal, filled
// to your best, with a tick at your last.
function tempoBar(a, st) {
  const lo = a.drill.start ?? 0;
  const hi = a.target;
  if (!hi || a.unit !== 'bpm') return null;
  const at = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  const best = st?.best;
  const last = st?.lastValue;
  return h('div', { class: 'tempo', title: `Starts at ${lo}, goal ${hi} bpm` },
    h('div', { class: 'tempo-track' },
      best != null ? h('span', { class: 'tempo-fill', style: `width:${at(best)}%;background:${heatColor(st.m)}` }) : null,
      last != null ? h('span', { class: 'tempo-tick', style: `left:${at(last)}%` }) : null),
    h('div', { class: 'tempo-labels small' }, h('span', {}, `${lo}`),
      h('span', {}, best != null ? `best ${best}${last != null && last !== best ? ` · last ${last}` : ''}` : 'no tempo yet'),
      h('span', {}, `${hi} bpm`)));
}

// Every mark so far, oldest first: a dot per mark in its heat color, and the
// tempo per day as a line when there are two or more days of tempos.
function historyStrip(a, st) {
  if (!st?.history.length) return null;
  const marks = st.history.slice(-12);
  const dots = h('div', { class: 'marks', 'aria-label': 'Your marks, oldest first' }, ...marks.map((x) =>
    h('span', { class: 'mark', style: `background:${heatColor(x.s)}`, title: `${niceDate(x.date)}: ${x.s >= 0.9 ? 'nailed it' : x.s >= 0.5 ? 'OK' : 'struggled'}${x.v != null ? ` at ${x.v}` : ''}` })));
  const perDay = new Map();
  for (const x of st.history) if (x.v != null) perDay.set(x.date, Math.max(perDay.get(x.date) ?? 0, x.v));
  if (perDay.size < 2) return dots;
  const pts = [...perDay];
  const W = 150;
  const H = 34;
  const vals = pts.map(([, v]) => v).concat(a.target ? [a.target] : []);
  const lo = Math.min(...vals) * 0.95;
  const hi = Math.max(...vals) * 1.02;
  const x = (i) => 4 + (i * (W - 8)) / (pts.length - 1);
  const y = (v) => H - 4 - ((v - lo) / (hi - lo || 1)) * (H - 8);
  const spark = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'spark', role: 'img', 'aria-label': `Tempo by day: ${pts.map(([d, v]) => `${niceDate(d)} ${v}`).join(', ')}` });
  if (a.target) spark.append(svg('line', { x1: 0, x2: W, y1: y(a.target), y2: y(a.target), class: 'spark-goal' }));
  spark.append(svg('polyline', { points: pts.map(([, v], i) => `${x(i)},${y(v)}`).join(' '), class: 'spark-line' }));
  pts.forEach(([d, v], i) => { const c = svg('circle', { cx: x(i), cy: y(v), r: 2.5, class: 'spark-dot' }); c.append(svg('title', {}, `${niceDate(d)}: ${v}`)); spark.append(c); });
  return h('div', { class: 'hist' }, dots, spark);
}

export function drillTiles({ cat, states, tags, today }) {
  const groups = [['tech', 'Technique'], ['grips', 'Progression grips'], ['scales', 'Scales'], ['songs', 'Songs']];
  const out = [];
  for (const [fam, title] of groups) {
    const atoms = familyAtoms(cat, fam).filter((a) => states.get(a.id)?.n > 0 || a.tags.some((t) => tags.has(t)));
    if (!atoms.length) continue;
    atoms.sort((x, y) => (states.get(y.id)?.n > 0) - (states.get(x.id)?.n > 0));
    const tiles = atoms.map((a) => {
      const st = states.get(a.id);
      const started = st?.n > 0;
      const s = status(st, a);
      return h('article', { class: `dtile${started ? '' : ' unstarted'}`, style: `--heat:${heatColor(started ? st.m : null)}` },
        h('header', {}, h('span', { class: 'dtile-dot' }), h('b', {}, a.label), h('span', { class: 'dtile-status small' }, started ? `${STATUS[s]} · ${pct(st.m)}` : 'not started')),
        drillPicture(a, cat),
        tempoBar(a, st),
        historyStrip(a, st),
        started ? h('div', { class: 'muted small' }, dueDate(st) <= today ? 'Due for review' : `Next review ${niceDate(dueDate(st))}`) : null);
    });
    out.push(h('div', { class: 'dgroup' }, h('h3', {}, title), h('div', { class: 'dtiles' }, ...tiles)));
  }
  return out;
}
