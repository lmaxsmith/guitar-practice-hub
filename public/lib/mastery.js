// Mastery: replay the observation log into a score per skill.
//
// Each observation is normalised to s in [0,1]:
//   hit:   got it = 1, missed = 0
//   value: measured / target, capped at 1
//   rated: half the self-mark (nailed 1, ok 0.6, struggled 0.2), half tempo / target
// m is an exponentially weighted average of s (recent sessions count most).
// Status: new -> learning -> solid (m >= 0.8 on 2+ days) -> mastered (m >= 0.92 on 3+ days).

import { addDays, diffDays } from './dates.js';

export const RATE = { nailed: 1, ok: 0.6, struggled: 0.2 };
export const ALPHA = { hit: 0.35, value: 0.5, rated: 0.5 };
export const SOLID = 0.8;
export const MASTERED = 0.92;

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export function scoreOf(atom, ob) {
  if (ob.s != null) return clamp01(ob.s);
  if (atom.kind === 'value') return atom.target ? clamp01((ob.v ?? 0) / atom.target) : 1;
  if (atom.kind === 'rated') {
    const r = RATE[ob.r] ?? 0.6;
    if (ob.v != null && atom.target) return 0.5 * r + 0.5 * clamp01(ob.v / atom.target);
    return r;
  }
  return 0;
}

export function replay(cat, events, beforeDate = '9999-12-31') {
  const states = new Map();
  const evs = events.filter((e) => e.obs && e.date < beforeDate).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const ev of evs) {
    for (const ob of ev.obs) {
      const atom = cat.atoms.get(ob.a);
      if (!atom) continue; // skill removed from the catalog: keep the log, ignore it
      const s = scoreOf(atom, ob);
      let st = states.get(ob.a);
      if (!st) {
        st = { n: 0, m: 0, days: new Set(), first: ev.date, last: null, recent: [], lastValue: null, best: null, lastRate: null, history: [] };
        states.set(ob.a, st);
      }
      st.n += 1;
      st.m = st.n === 1 ? s : st.m + ALPHA[atom.kind] * (s - st.m);
      st.days.add(ev.date);
      st.last = ev.date;
      st.recent.push(s);
      if (st.recent.length > 12) st.recent.shift();
      if (ob.v != null) {
        st.lastValue = ob.v;
        if (st.best == null || ob.v > st.best) st.best = ob.v;
      }
      if (ob.r) st.lastRate = ob.r;
      st.history.push({ date: ev.date, s, v: ob.v ?? null });
      if (st.history.length > 40) st.history.shift();
    }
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

export function intervalDays(m) {
  if (m < 0.6) return 1;
  if (m < 0.8) return 2;
  if (m < 0.9) return 4;
  if (m < 0.95) return 8;
  return 16;
}

export function dueDate(st) {
  return st ? addDays(st.last, intervalDays(st.m)) : null;
}

// How much this skill needs practice today, 0..~1.2.
export function need(st, today) {
  if (!st || st.n === 0) return 1;
  const ratio = Math.max(0, diffDays(st.last, today)) / intervalDays(st.m);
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
