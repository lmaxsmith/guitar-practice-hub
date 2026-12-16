// Today's session, generated (no LLM): for each skill family the plan has
// unlocked, take the most common skills you haven't settled, add new ones
// only as earlier ones settle (capacity), and weight each by
// priority x need. Deterministic per day: reloading never reshuffles.

import { replay, status, need } from './mastery.js';
import { familyAtoms } from './skills.js';
import { addDays, dow, mondayOf } from './dates.js';

export const ORDER = ['notes', 'changes', 'tech', 'chords', 'grips', 'scales', 'progs', 'songs'];

export function practiceDates(events) {
  return new Set(events.filter((e) => e.obs?.length).map((e) => e.date));
}

// Week of the plan: 1 + completed calendar weeks that had enough practice.
export function currentWeek(plan, settings, events, today) {
  if (settings.weekOverride) return Math.min(settings.weekOverride, plan.weeks.length);
  if (!settings.startDate) return 1;
  const days = practiceDates(events);
  let week = 1;
  for (let w = mondayOf(settings.startDate); w < mondayOf(today); w = addDays(w, 7)) {
    let n = 0;
    for (let i = 0; i < 7; i++) if (days.has(addDays(w, i))) n++;
    if (n >= plan.minActiveDays) week++;
  }
  return Math.min(week, plan.weeks.length);
}

export function unlockedTags(plan, week) {
  const tags = new Set();
  for (const w of plan.weeks) if (w.week <= week) for (const t of w.unlock || []) tags.add(t);
  return tags;
}

// The active set for one family: skills already started, plus new ones in
// priority order while fewer than `cap` are still being learned.
export function frontier(pool, states, cap) {
  const introduced = pool.filter((a) => states.get(a.id)?.n > 0);
  const learning = introduced.filter((a) => status(states.get(a.id), a) === 'learning').length;
  const fresh = [];
  for (const a of pool) {
    if (learning + fresh.length >= cap) break;
    if (!(states.get(a.id)?.n > 0)) fresh.push(a);
  }
  return { active: [...introduced, ...fresh], fresh: new Set(fresh.map((a) => a.id)) };
}

function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

// A sequence of n picks, weighted, no immediate repeats, every `must` item
// at least `mustTimes` times.
function sequence(items, weightOf, n, rand, must = [], mustTimes = 2) {
  if (!items.length) return [];
  const out = [];
  for (const m of must) for (let i = 0; i < mustTimes && out.length < n; i++) out.push(m);
  const total = items.reduce((s, a) => s + weightOf(a), 0);
  while (out.length < n) {
    let r = rand() * total;
    let pick = items[items.length - 1];
    for (const a of items) {
      r -= weightOf(a);
      if (r <= 0) { pick = a; break; }
    }
    out.push(pick);
  }
  // shuffle, then break up neighbours that repeat
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  for (let i = 1; i < out.length; i++) {
    if (out[i] === out[i - 1]) {
      const j = out.findIndex((x, k) => k > i && x !== out[i - 1] && x !== out[i + 1]);
      if (j > 0) [out[i], out[j]] = [out[j], out[i]];
    }
  }
  return out;
}

export function buildSession({ cat, plan, settings, events, today, kind: requestedKind }) {
  const states = replay(cat, events, today); // as of the start of today
  const week = currentWeek(plan, settings, events, today);
  const weekPlan = plan.weeks.find((w) => w.week === week) || plan.weeks[0];
  const tags = unlockedTags(plan, week);
  const weekendDays = settings.weekendDays ?? [6, 0];
  const kind = requestedKind || (weekendDays.includes(dow(today)) ? 'weekend' : 'daily');
  const scale = (settings.dailyMinutes ?? 20) / 20 * (kind === 'weekend' ? 1.25 : 1);
  const mins = { ...plan.defaultMinutes, ...(weekPlan.minutes || {}) };
  const fixed = kind === 'weekend' ? { ...(plan.weekendMinutes || {}) } : {}; // minutes that don't scale
  const caps = { ...plan.capacity, ...(settings.capacity || {}) };
  const todays = events.filter((e) => e.date === today && e.obs);

  const blocks = [];
  for (const family of ORDER) {
    const pool = familyAtoms(cat, family).filter((a) => a.tags.some((t) => tags.has(t)));
    const minutes = fixed[family] ?? Math.round((mins[family] || 0) * scale * 10) / 10;
    if (!pool.length || !minutes) continue;
    const { active, fresh } = frontier(pool, states, caps[family] ?? 4);
    if (!active.length) continue;
    const weight = (a) => a.priority * (need(states.get(a.id), today) + 0.05) * (fresh.has(a.id) ? 1.3 : 1);
    const ranked = [...active].sort((a, b) => weight(b) - weight(a));
    const rand = rng(`${today}:${family}`);
    const exercise = plan.families[family].exercise;

    const mk = (id, atoms, extra = {}) => {
      const done = todays.filter((e) => e.block === id);
      return {
        id, family, exercise, minutes, title: plan.families[family].title,
        atoms: atoms.map((a) => a.id),
        focus: ranked.slice(0, 10).map((a) => ({
          id: a.id, label: a.label, short: a.short, fresh: fresh.has(a.id),
          status: status(states.get(a.id), a), m: states.get(a.id)?.m ?? null,
        })),
        done: done.length > 0,
        results: done.flatMap((e) => e.obs),
        ...extra,
      };
    };

    if (family === 'notes' || family === 'chords') {
      const calls = Math.max(8, Math.round((minutes * 60) / 8));
      const must = ranked.filter((a) => fresh.has(a.id));
      blocks.push(mk(family, ranked, { calls: sequence(ranked, weight, calls, rand, must, 2).map((a) => a.id) }));
    } else if (family === 'progs') {
      const rounds = Math.max(4, Math.round(minutes * 1.2));
      const must = ranked.filter((a) => fresh.has(a.id)).slice(0, rounds);
      blocks.push(mk(family, ranked, { calls: sequence(ranked, weight, rounds, rand, must, 1).map((a) => a.id) }));
    } else if (family === 'changes') {
      const n = Math.max(1, Math.round(minutes / 1.2));
      const b = mk(family, ranked.slice(0, n));
      b.focus = b.focus.filter((f) => b.atoms.includes(f.id));
      blocks.push(b);
    } else {
      // tech / scales: one block per drill
      const n = Math.min(ranked.length, family === 'songs' ? 1 : Math.max(1, Math.round(minutes / 3)));
      for (const a of ranked.slice(0, n)) {
        blocks.push(mk(a.id, [a], { title: a.label, minutes: Math.round((minutes / n) * 10) / 10 }));
      }
    }
  }

  if (kind === 'weekend') {
    const month = today.slice(0, 7);
    const recorded = events.some((e) => e.date.slice(0, 7) === month && e.obs?.some((o) => o.a === 'apply:monthly-recording'));
    for (const id of ['apply:bass-riff', 'apply:monthly-recording']) {
      if (id === 'apply:monthly-recording' && recorded && !todays.some((e) => e.block === id)) continue;
      const a = cat.atoms.get(id);
      const done = todays.filter((e) => e.block === id);
      blocks.push({ id, family: 'apply', exercise: 'extra', minutes: id === 'apply:bass-riff' ? 15 : 10,
        title: a.label, atoms: [id], focus: [], done: done.length > 0, results: done.flatMap((e) => e.obs) });
    }
  }

  return {
    date: today,
    kind,
    week,
    weekPlan,
    planTitle: plan.title,
    minutesPlanned: Math.round(blocks.reduce((s, b) => s + b.minutes, 0)),
    blocks,
    states,
  };
}
