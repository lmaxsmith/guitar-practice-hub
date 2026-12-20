// Mastery: replay the observation log into a score per skill.
//
// Each observation is normalised to s in [0,1]:
//   hit:   got it = 1, missed = 0
//   value: measured / target, capped at 1
//   rated: half the self-mark (nailed 1, ok 0.6, struggled 0.2), half tempo / target
// m is an exponentially weighted average of s (recent sessions count most).
// Status: new -> learning -> solid (m >= 0.8 on 2+ days) -> mastered (m >= 0.92 on 3+ days).
// Mastered skills still come back, at intervals that double up to 90 days.

import { addDays, diffDays } from './dates.js';

export const RATE = { nailed: 1, ok: 0.6, struggled: 0.2 };
export const ALPHA = { hit: 0.35, value: 0.5, rated: 0.5 };
export const SOLID = 0.8;
export const MASTERED = 0.92;
// "Known": performing well right now, however recently it was introduced.
// Below this a started skill is "challenging".
export const KNOWN = 0.85;

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export function scoreOf(atom, ob) {
  if (ob.hit != null) return ob.hit ? 1 : 0;
  const value = ob.value ?? ob.v;
  const rate = ob.rate ?? ob.r;
  if (atom.kind === 'value' && value != null) return atom.target ? clamp01(value / atom.target) : 1;
  if (atom.kind === 'rated' && rate) {
    const r = RATE[rate] ?? 0.6;
    if (value != null && atom.target) return 0.5 * r + 0.5 * clamp01(value / atom.target);
    return r;
  }
  if (ob.s != null) return clamp01(ob.s);
  return 0;
}

// Replays obs records (format v3, see records.js) made before `beforeDate`.
export function replay(cat, records, beforeDate = '9999-12-31') {
  const states = new Map();
  const obs = records.filter((r) => r.k === 'obs' && r.date < beforeDate).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const ob of obs) {
    const atom = cat.atoms.get(ob.a);
    if (!atom) continue; // skill removed from the catalog: keep the log, ignore it
    const s = scoreOf(atom, ob);
    let st = states.get(ob.a);
    if (!st) {
      st = { n: 0, m: 0, days: new Map(), first: ob.date, last: null, recent: [], lastValue: null, best: null, lastRate: null, history: [], streak: 0 };
      states.set(ob.a, st);
    }
    st.n += 1;
    // answers tapped on the screen (memorising, not playing) count half as much
    const tap = ob.mode === 'tap';
    const alpha = ALPHA[atom.kind] * (tap ? 0.5 : 1);
    st.m = st.n === 1 && !tap ? s : st.m + alpha * (s - st.m);
    const d = st.days.get(ob.date) || { sum: 0, n: 0 };
    d.sum += s;
    d.n += 1;
    st.days.set(ob.date, d);
    st.last = ob.date;
    st.recent.push(s);
    if (st.recent.length > 12) st.recent.shift();
    const value = ob.value ?? ob.v;
    if (value != null) {
      st.lastValue = value;
      if (st.best == null || value > st.best) st.best = value;
    }
    if (ob.rate || ob.r) st.lastRate = ob.rate || ob.r;
    st.history.push({ date: ob.date, t: ob.t, s, v: value ?? null, m: st.m });
    if (st.history.length > 60) st.history.shift();
  }
  // streak: how many of the most recent practice days averaged 0.85 or better
  for (const st of states.values()) {
    const days = [...st.days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
    let k = 0;
    for (const [, d] of days) {
      if (d.sum / d.n >= 0.85) k++;
      else break;
    }
    st.streak = k;
  }
  return states;
}

export function status(st, atom) {
  if (!st || st.n === 0) return 'new';
  const days = st.days.size;
  if (st.m >= MASTERED && days >= 3) return 'mastered';
  const minN = atom.kind === 'hit' ? 3 : 2;
  if (st.m >= SOLID && st.n >= minN && days >= 2) return 'solid';
  return 'learning';
}

// Days until a skill comes back. Mastered skills never drop out: they come
// back after 14 days, then 28, 56, up to maxDays, doubling with each review
// that stays at 0.85 or better. A skill aced the first time still has to
// prove it after a night's sleep: back within 2 days after its first day,
// within 7 after its second.
export function intervalDays(m, streak = 0, maxDays = 90, nDays = 99) {
  let d;
  if (m < 0.6) d = 1;
  else if (m < 0.8) d = 2;
  else if (m < 0.9) d = 4;
  else if (m < 0.95) d = 7;
  else d = Math.min(maxDays, 14 * 2 ** Math.max(0, streak - 3));
  if (nDays <= 1) return Math.min(d, 2);
  if (nDays === 2) return Math.min(d, 7);
  return d;
}

const interval = (st) => intervalDays(st.m, st.streak, 90, st.days.size);

export function dueDate(st) {
  return st ? addDays(st.last, interval(st)) : null;
}

export function isDue(st, today) {
  return !!st && diffDays(st.last, today) >= interval(st);
}

export const isKnown = (st) => !!st && st.n > 0 && st.m >= KNOWN;

// Mean score on the skill's first day: a skill aced on arrival wasn't really new.
export function firstDayMean(st) {
  const d = st?.days.get(st.first);
  return d ? d.sum / d.n : null;
}

// How much this skill needs practice today, 0..~1.2.
export function need(st, today) {
  if (!st || st.n === 0) return 1;
  const ratio = Math.max(0, diffDays(st.last, today)) / interval(st);
  return (1 - st.m) * 0.8 + 0.2 * Math.min(1, ratio) + (ratio > 1 ? 0.2 * Math.min(1, ratio - 1) : 0);
}

// Per open chord: average of the latest changes-per-minute of every pair it's in.
export function chordRollup(cat, states) {
  const per = new Map();
  for (const a of cat.atoms.values()) {
    if (a.family !== 'changes') continue;
    const st = states.get(a.id);
    if (!st || st.lastValue == null) continue;
    for (const v of a.pair) {
      const r = per.get(v) || { voicing: v, values: [], pairs: [] };
      r.values.push(st.lastValue);
      r.pairs.push({ other: a.pair.find((x) => x !== v), value: st.lastValue });
      per.set(v, r);
    }
  }
  return [...per.values()]
    .map((r) => ({ ...r, avg: r.values.reduce((x, y) => x + y, 0) / r.values.length }))
    .sort((a, b) => a.avg - b.avg);
}
