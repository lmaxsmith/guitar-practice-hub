// Today's session, generated (no LLM). Assume the player won't finish it:
//
//   1. For each skill family the plan has unlocked, pick what to practise:
//      the most common skills not yet settled (priority x need), every review
//      that has come due (mastered skills included), and new skills only as
//      earlier ones settle (capacity).
//   2. After a warm-up of a few practice days, new material is capped at a
//      share of the core session's time (default 20%); the rest is review.
//   3. Blocks are ordered by urgency: how long since that family was last
//      practised, times how much it needs work, times the week's emphasis.
//      Whatever was skipped yesterday comes up first today.
//   4. Each block's time is estimated from how long it has actually taken
//      (median of recent runs), and the blocks that fit the daily minutes are
//      the core session. Everything after that is extra, still in priority order.
//
// Deterministic per day: the plan uses state as of the start of today, so
// reloading never reshuffles.

import { replay, status, need, isDue } from './mastery.js';
import { familyAtoms } from './skills.js';
import { addDays, diffDays, dow, mondayOf } from './dates.js';

export const FAMILIES = ['notes', 'changes', 'tech', 'chords', 'grips', 'scales', 'progs', 'songs'];
export const DEFAULT_RULES = { newShare: 0.2, warmupDays: 5 };

export function practiceDates(records) {
  return new Set(records.filter((r) => r.k === 'obs').map((r) => r.date));
}

// Week of the plan: 1 + completed calendar weeks that had enough practice.
export function currentWeek(plan, settings, records, today) {
  if (settings.weekOverride) return Math.min(settings.weekOverride, plan.weeks.length);
  if (!settings.startDate) return 1;
  const days = practiceDates(records);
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

// Skills already started, plus new ones in priority order while fewer than
// `cap` are still being learned.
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

// n weighted picks, every item of `must` included, no immediate repeats.
function sequence(items, weightOf, n, rand, must = []) {
  if (!items.length) return [];
  const out = must.slice(0, n);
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

// Minutes a block takes before there's history: size is calls, rounds or pairs.
export function defaultMinutes(family, size) {
  if (family === 'notes' || family === 'chords') return ((1 + 2 * size) * 4 + 30) / 60; // 60 bpm, 4 beats find + 4 show
  if (family === 'progs') return (size * (1 + 2 * 4 * 2) * 4 * 0.75 + 30) / 60; // 80 bpm, 2 bars a chord, 2 passes
  if (family === 'changes') return (size * 80) / 60;
  if (family === 'songs') return 15;
  return 4;
}

function observedMinutes(blockRecs, family, today) {
  const secs = blockRecs
    .filter((b) => b.fam === family && b.date < today && b.src !== 'import-v1' && b.sec > 30)
    .slice(-5).map((b) => b.sec).sort((a, b) => a - b);
  return secs.length >= 2 ? secs[Math.floor(secs.length / 2)] / 60 : null;
}

const round5 = (m) => Math.max(1, Math.round(m * 2) / 2);

// Pairs in the last changes blocks (to turn their time into minutes per pair).
function lastPairs(blockRecs, records, today) {
  const last = blockRecs.filter((b) => b.fam === 'changes' && b.date < today && b.src !== 'import-v1').slice(-5);
  if (!last.length) return 1;
  const ids = new Set(last.map((b) => `${b.session}|${b.block}|${b.date}`));
  const n = records.filter((r) => r.k === 'obs' && r.fam === 'changes' && ids.has(`${r.session}|${r.block}|${r.date}`)).length;
  return Math.max(1, n / last.length);
}

export function buildSession({ cat, plan, settings, records, today, kind: requestedKind }) {
  const states = replay(cat, records, today); // as of the start of today
  const obsBefore = records.filter((r) => r.k === 'obs' && r.date < today);
  const blockRecs = records.filter((r) => r.k === 'block');
  const week = currentWeek(plan, settings, records, today);
  const weekPlan = plan.weeks.find((w) => w.week === week) || plan.weeks[0];
  const tags = unlockedTags(plan, week);
  const weekendDays = settings.weekendDays ?? [6, 0];
  const kind = requestedKind || (weekendDays.includes(dow(today)) ? 'weekend' : 'daily');
  const daily = settings.dailyMinutes ?? 20;
  const scale = (daily / 20) * (kind === 'weekend' ? 1.25 : 1);
  const coreMinutes = kind === 'weekend' ? daily * 3 : daily;
  const mins = { ...plan.defaultMinutes, ...(weekPlan.minutes || {}) };
  const fixed = kind === 'weekend' ? { ...(plan.weekendMinutes || {}) } : {};
  const caps = { ...plan.capacity, ...(settings.capacity || {}) };
  const rules = { ...DEFAULT_RULES, ...(plan.rules || {}), ...(settings.rules || {}) };
  const practiceDays = new Set(obsBefore.map((r) => r.date)).size;
  const warm = practiceDays >= rules.warmupDays;

  const lastByFam = new Map();
  for (const r of [...obsBefore, ...blockRecs.filter((b) => b.date < today)]) {
    if (r.fam && (!lastByFam.has(r.fam) || lastByFam.get(r.fam) < r.date)) lastByFam.set(r.fam, r.date);
  }
  const todaysBlocks = blockRecs.filter((b) => b.date === today);
  const todaysObs = records.filter((r) => r.k === 'obs' && r.date === today);

  // 1. what each family would practise, and how urgent it is
  const fams = [];
  for (const family of FAMILIES) {
    const pool = familyAtoms(cat, family).filter((a) => a.tags.some((t) => tags.has(t)));
    const target = fixed[family] ?? Math.round((mins[family] || 0) * scale * 10) / 10;
    if (!pool.length || !target) continue;
    const { active, fresh } = frontier(pool, states, caps[family] ?? 4);
    if (!active.length) continue;
    const st = (a) => states.get(a.id);
    const due = new Set(active.filter((a) => !fresh.has(a.id) && isDue(st(a), today)).map((a) => a.id));
    const weight = (a) => a.priority * (need(st(a), today) + 0.05) * (due.has(a.id) ? 1.5 : 1);
    let ranked = [...active].sort((a, b) => weight(b) - weight(a));
    // the most overdue review always makes the cut, even if it's mastered
    const overdue = (a) => diffDays(st(a).last, today);
    const firstDue = [...due].map((id) => active.find((a) => a.id === id)).sort((a, b) => overdue(b) - overdue(a) || weight(b) - weight(a))[0];
    if (firstDue) ranked = [firstDue, ...ranked.filter((a) => a !== firstDue)];
    const top = ranked.slice(0, 5);
    const meanW = top.reduce((s, a) => s + weight(a), 0) / top.length;
    const last = lastByFam.get(family);
    const daysSince = last ? diffDays(last, today) : null;
    // waiting grows faster than linearly, so nothing sits at the bottom for long
    const d = Math.min(daysSince ?? 7, 10);
    const staleness = 1 + 0.5 * d + 0.15 * d * d;
    fams.push({ family, active, fresh, due, ranked, weight, target, daysSince, score: staleness * meanW * Math.sqrt(target / 3) });
  }
  fams.sort((a, b) => b.score - a.score);

  // 2. how big each block is, and what one new item in it would cost
  const shapes = new Map();
  for (const f of fams) {
    const observed = observedMinutes(blockRecs, f.family, today);
    const freshList = f.ranked.filter((a) => f.fresh.has(a.id)).sort((a, b) => b.priority - a.priority);
    let sh;
    if (f.family === 'notes' || f.family === 'chords' || f.family === 'progs') {
      const isProg = f.family === 'progs';
      const n = isProg ? Math.max(4, Math.round(f.target * 1.2)) : Math.max(8, Math.round((f.target * 60) / 8));
      const per = isProg ? 1 : 2; // a new note or shape is called twice, a new key once
      const est = round5(observed ?? defaultMinutes(f.family, n));
      sh = { kind: 'calls', n, per, est, cost: (est * per) / n, max: Math.min(freshList.length, Math.floor((rules.newShare * n) / per)) };
    } else if (f.family === 'changes') {
      const n = Math.max(1, Math.round(f.target / 1.2));
      const each = observed != null ? observed / Math.max(1, lastPairs(blockRecs, records, today)) : defaultMinutes('changes', 1);
      sh = { kind: 'pairs', n, each, cost: each, max: Math.min(freshList.length, n) };
    } else {
      const n = Math.min(f.ranked.length, f.family === 'songs' ? 1 : Math.max(1, Math.round(f.target / 3)));
      const est = f.family === 'songs' ? f.target : round5(observed ?? defaultMinutes(f.family, 1));
      sh = { kind: 'drills', n, est, cost: est, max: Math.min(freshList.length, n) };
    }
    shapes.set(f.family, { ...sh, freshList });
  }

  // 3. who gets today's new material. Before the warm-up ends: everyone, as
  // capacity allows. After: new items take turns, one per family per round,
  // starting with the family that has gone longest without anything new,
  // until the budget (newShare of the core) runs out. The song of the week
  // applies skills you have, so it doesn't count as new material.
  // The core and the extras each get their own share, so going long stays
  // mostly review too.
  const allow = new Map(fams.map((f) => [f.family, Infinity]));
  if (warm) {
    const firstSeen = new Map();
    for (const r of obsBefore) if (!firstSeen.has(r.a) || firstSeen.get(r.a) > r.date) firstSeen.set(r.a, r.date);
    const lastIntro = (f) => f.active.reduce((m, a) => (firstSeen.get(a.id) > m ? firstSeen.get(a.id) : m), '');
    const minutesOf = (sh) => (sh.kind === 'calls' ? sh.est : sh.kind === 'pairs' ? sh.each * sh.n : sh.est * sh.n);
    const core = [];
    const rest = [];
    let acc = 0;
    for (const f of fams) {
      const m = minutesOf(shapes.get(f.family));
      if (rest.length === 0 && (acc === 0 || acc + m <= coreMinutes + 1)) { core.push(f); acc += m; } else rest.push(f);
    }
    const share = (group) => {
      let budget = rules.newShare * group.reduce((s, f) => s + minutesOf(shapes.get(f.family)), 0);
      const order = group.filter((f) => f.family !== 'songs').sort((a, b) => (lastIntro(a) < lastIntro(b) ? -1 : lastIntro(a) > lastIntro(b) ? 1 : 0));
      for (const f of order) allow.set(f.family, 0);
      for (let more = true; more;) {
        more = false;
        for (const f of order) {
          const sh = shapes.get(f.family);
          if (allow.get(f.family) < sh.max && sh.cost <= budget + 1e-9) {
            allow.set(f.family, allow.get(f.family) + 1);
            budget -= sh.cost;
            more = true;
          }
        }
      }
    };
    share(core);
    share(rest);
  }

  // 4. the blocks, most urgent family first
  const blocks = [];
  const make = (f, id, atoms, extra = {}) => {
    const done = todaysBlocks.filter((b) => b.block === id);
    const focusAtoms = extra.focusAtoms || f.ranked.slice(0, 10);
    delete extra.focusAtoms;
    return {
      id, family: f.family, exercise: plan.families[f.family].exercise, title: plan.families[f.family].title,
      atoms: atoms.map((a) => a.id),
      focus: focusAtoms.map((a) => ({
        id: a.id, label: a.label, short: a.short, fresh: f.fresh.has(a.id), due: f.due.has(a.id),
        status: status(states.get(a.id), a), m: states.get(a.id)?.m ?? null,
      })),
      done: done.length > 0,
      results: todaysObs.filter((o) => o.block === id),
      daysSince: f.daysSince,
      overflow: false,
      freshMin: 0,
      ...extra,
      est: round5(extra.est ?? 4),
      estFrom: observedMinutes(blockRecs, f.family, today) != null ? 'history' : 'default',
    };
  };

  for (const f of fams) {
    const rand = rng(`${today}:${f.family}`);
    const sh = shapes.get(f.family);
    const introduced = f.ranked.filter((a) => !f.fresh.has(a.id));
    const { freshList } = sh;
    const ok = allow.get(f.family);

    if (sh.kind === 'calls') {
      const { n, per, est } = sh;
      const useFresh = freshList.slice(0, ok);
      if (!introduced.length && !useFresh.length) {
        // nothing but new material, and none of today's budget: offer it as extra
        const items = freshList.slice(0, Math.max(1, Math.floor(n / per / 2)));
        const calls = sequence(items, f.weight, n, rand, items.flatMap((a) => Array(per).fill(a)));
        blocks.push(make(f, f.family, items, { calls: calls.map((a) => a.id), est, overflow: true, focusAtoms: items, freshMin: est }));
        continue;
      }
      const items = [...introduced, ...useFresh];
      const dueList = introduced.filter((a) => f.due.has(a.id));
      const must = [...useFresh.flatMap((a) => Array(per).fill(a)), ...dueList];
      // after warm-up, new items get only their own slots; the rest is review
      const calls = sequence(warm && introduced.length ? introduced : items, f.weight, n, rand, must);
      const freshIds = new Set(useFresh.map((a) => a.id));
      const freshMin = (est * calls.filter((a) => freshIds.has(a.id)).length) / calls.length;
      blocks.push(make(f, f.family, items, { calls: calls.map((a) => a.id), est, focusAtoms: [...useFresh, ...introduced].slice(0, 10), freshMin }));
    } else if (sh.kind === 'pairs') {
      const okFresh = new Set(freshList.slice(0, ok).map((a) => a.id));
      const chosen = f.ranked.filter((a) => !f.fresh.has(a.id) || okFresh.has(a.id)).slice(0, sh.n);
      if (chosen.length) {
        blocks.push(make(f, 'changes', chosen, { est: sh.each * chosen.length, focusAtoms: chosen, freshMin: sh.each * chosen.filter((a) => f.fresh.has(a.id)).length }));
      } else {
        const some = freshList.slice(0, sh.n);
        blocks.push(make(f, 'changes', some, { est: sh.each * some.length, overflow: true, focusAtoms: some, freshMin: sh.each * some.length }));
      }
    } else {
      // one block per drill; new drills past today's budget are offered as extras
      const okFresh = new Set(freshList.slice(0, ok).map((a) => a.id));
      let made = 0;
      for (const a of f.ranked) {
        if (made >= sh.n) break;
        const isFresh = f.fresh.has(a.id);
        if (isFresh && !okFresh.has(a.id)) {
          blocks.push(make(f, a.id, [a], { title: a.label, est: sh.est, overflow: true, focusAtoms: [a], freshMin: sh.est }));
          continue;
        }
        blocks.push(make(f, a.id, [a], { title: a.label, est: sh.est, focusAtoms: [a], freshMin: isFresh && f.family !== 'songs' ? sh.est : 0 }));
        made++;
      }
    }
  }

  // weekend-only blocks go in after the first three
  if (kind === 'weekend') {
    const month = today.slice(0, 7);
    const recorded = records.some((r) => r.k === 'obs' && r.date.slice(0, 7) === month && r.a === 'apply:monthly-recording' && r.date !== today);
    const extras = [];
    for (const id of ['apply:bass-riff', 'apply:monthly-recording']) {
      if (id === 'apply:monthly-recording' && recorded) continue;
      const a = cat.atoms.get(id);
      extras.push({
        id, family: 'apply', exercise: 'extra', est: id === 'apply:bass-riff' ? 15 : 10, estFrom: 'default',
        title: a.label, atoms: [id], focus: [], overflow: false, daysSince: null,
        done: todaysBlocks.some((b) => b.block === id), results: todaysObs.filter((o) => o.block === id),
      });
    }
    blocks.splice(Math.min(3, blocks.length), 0, ...extras);
  }

  // 3. over-budget new material goes last; the blocks that fit are the core
  // the core is a top slice: it ends at the first block that doesn't fit
  let ordered;
  let used;
  const cut = () => {
    ordered = [...blocks.filter((b) => !b.overflow), ...blocks.filter((b) => b.overflow)];
    used = 0;
    let open = true;
    for (const b of ordered) {
      b.core = open && !b.overflow && (used === 0 || used + b.est <= coreMinutes + 1);
      if (b.core) used += b.est;
      else open = false;
    }
  };
  cut();
  // if the cut left the core short, new material can top 20% of what's left:
  // move whole new-material blocks out of the core until it doesn't
  if (warm) {
    for (let guard = 0; guard < 6; guard++) {
      const core = ordered.filter((b) => b.core);
      const fresh = core.reduce((s, b) => s + b.freshMin, 0);
      if (fresh <= rules.newShare * used + 0.01) break;
      const out = core.filter((b) => b.freshMin >= b.est - 0.01).sort((a, b) => b.freshMin - a.freshMin)[0];
      if (!out) break;
      out.overflow = true;
      cut();
    }
  }

  return {
    date: today,
    kind,
    week,
    weekPlan,
    planTitle: plan.title,
    coreMinutes,
    minutesPlanned: Math.round(used),
    minutesAll: Math.round(ordered.reduce((s, b) => s + b.est, 0)),
    blocks: ordered,
    states,
    warm,
    practiceDays,
    rules,
  };
}
