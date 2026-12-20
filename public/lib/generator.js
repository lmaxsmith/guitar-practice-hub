// Today's session, generated (no LLM). Assume the player won't finish it.
//
// Every started skill is either known (scoring 0.85 or better right now) or
// challenging (below that). Skills not yet seen are new.
//
//   1. Per family, pick what to work on: the most common skills that need it
//      (priority x need), every review that has come due (mastered skills
//      included), and new skills while the family has room. Room (capacity)
//      counts only challenging skills, so a new skill you ace on arrival is
//      known at once and frees its place for the next one. A family where
//      recent new skills have come easily to you gets more room.
//   2. Call drills (note finder, chord finder, key caller) are flashcard
//      runs: each call is picked from your answers so far, new and
//      challenging skills are repeated until they stick (3 right for a new
//      one), reviews come once, and known skills only fill the gaps the
//      spacing needs. See queue.js.
//   3. Blocks are ordered by urgency: how long since that family was last
//      practised (growing faster than linearly), times how much it needs work,
//      times the week's emphasis. Whatever was skipped comes up first next time.
//   4. Each block's time is estimated from how long it has actually taken; the
//      blocks that fit the daily minutes are the core. Everything after that
//      is extra, still in urgency order.
//
// Deterministic per day: the plan uses state as of the start of today, so
// reloading never reshuffles.

import { replay, status, need, isDue, KNOWN, firstDayMean } from './mastery.js';
import { familyAtoms } from './skills.js';
import { runQueue } from './queue.js';
import { addDays, diffDays, dow, mondayOf } from './dates.js';

export const FAMILIES = ['notes', 'changes', 'tech', 'chords', 'grips', 'scales', 'progs', 'songs'];
// Flashcard runs (queue.js), per call drill. criterion: right answers needed
// in a run, for a skill new today and for one started but not yet known.
// gaps: calls in between after the 1st and 2nd right answer; missGap after a
// miss. working: learning items at once. maxAsks: tries before an item is put
// aside for the day. min: the fewest calls a run is planned for.
export const QUEUE = {
  notes: { criterion: { fresh: 3, relearn: 2 }, gaps: [2, 5], missGap: 1, working: 3, maxAsks: 7, min: 8 },
  chords: { criterion: { fresh: 3, relearn: 2 }, gaps: [2, 5], missGap: 1, working: 3, maxAsks: 7, min: 8 },
  // a round of the key caller is a whole progression, so fewer and closer
  progs: { criterion: { fresh: 2, relearn: 1 }, gaps: [1], missGap: 1, working: 2, maxAsks: 4, min: 4 },
};
export const DEFAULT_RULES = { knownAt: KNOWN, placementWindow: 6, minHardness: 0.15, prereqAt: 0.6, queue: QUEUE };

// A skill that needs another (a barre-chord shape needs its barre drill)
// waits until that one scores prereqAt; once started it stays.
export const ready = (a, states, rules = DEFAULT_RULES) =>
  !a.requires || states.get(a.id)?.n > 0 || (states.get(a.requires)?.m ?? 0) >= rules.prereqAt;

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
// `cap` are still challenging (below knownAt).
export function frontier(pool, states, cap, knownAt = KNOWN) {
  const introduced = pool.filter((a) => states.get(a.id)?.n > 0);
  const challenging = introduced.filter((a) => states.get(a.id).m < knownAt).length;
  const fresh = [];
  for (const a of pool) {
    if (challenging + fresh.length >= cap) break;
    if (!(states.get(a.id)?.n > 0)) fresh.push(a);
  }
  return { active: [...introduced, ...fresh], fresh: new Set(fresh.map((a) => a.id)) };
}

// How likely a new skill in this family is to be hard for this player: the
// share of the last few skills introduced here that scored below knownAt on
// their first day. It starts from one imagined hard skill, so a single easy
// one doesn't open the gates: 1 of 1 aced gives 0.5, 6 of 6 gives 0.14.
export function hardness(introduced, states, rules) {
  const recent = introduced.map((a) => states.get(a.id)).filter((st) => st?.first)
    .sort((x, y) => (x.first < y.first ? 1 : x.first > y.first ? -1 : 0))
    .slice(0, rules.placementWindow);
  const hard = recent.filter((st) => firstDayMean(st) < rules.knownAt).length;
  return Math.max(rules.minHardness, (hard + 1) / (recent.length + 1));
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

// Minutes per call in recent runs of a call drill (median of the last five).
function minutesPerCall(blockRecs, records, family, today) {
  const last = blockRecs.filter((b) => b.fam === family && b.date < today && b.src !== 'import-v1' && b.sec > 30).slice(-5);
  if (last.length < 2) return null;
  const keys = new Map(last.map((b) => [`${b.session}|${b.block}|${b.date}`, 0]));
  for (const r of records) {
    if (r.k !== 'obs' || r.fam !== family) continue;
    const k = `${r.session}|${r.block}|${r.date}`;
    if (keys.has(k)) keys.set(k, keys.get(k) + 1);
  }
  const per = last.map((b) => { const n = keys.get(`${b.session}|${b.block}|${b.date}`); return n ? b.sec / n / 60 : null; })
    .filter((x) => x != null).sort((a, b) => a - b);
  return per.length >= 2 ? per[Math.floor(per.length / 2)] : null;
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

// `live`: plan from your results so far today too (for going again right
// away), with `seed` for a fresh shuffle. Otherwise the day's plan uses state
// as of the start of today, so reloading never reshuffles.
export function buildSession({ cat, plan, settings, records, today, kind: requestedKind, live = false, seed = '' }) {
  const states = replay(cat, records, live ? addDays(today, 1) : today);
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
  rules.queue = Object.fromEntries(Object.keys(QUEUE).map((k) => [k, { ...QUEUE[k], ...(plan.rules?.queue?.[k] || {}), ...(settings.rules?.queue?.[k] || {}) }]));
  const K = rules.knownAt;

  const lastByFam = new Map();
  for (const r of [...obsBefore, ...blockRecs.filter((b) => b.date < today)]) {
    if (r.fam && (!lastByFam.has(r.fam) || lastByFam.get(r.fam) < r.date)) lastByFam.set(r.fam, r.date);
  }
  // waiting is counted in practice days, so holidays don't pile everything up
  const practiced = [...new Set(obsBefore.map((r) => r.date))].sort();
  const waited = (last) => (last ? practiced.filter((d) => d > last).length : null);
  const todaysBlocks = blockRecs.filter((b) => b.date === today);
  const todaysObs = records.filter((r) => r.k === 'obs' && r.date === today);

  // 1. what each family would practise, and how urgent it is
  const fams = [];
  for (const family of FAMILIES) {
    const pool = familyAtoms(cat, family).filter((a) => a.tags.some((t) => tags.has(t)) && ready(a, states, rules));
    const target = fixed[family] ?? Math.round((mins[family] || 0) * scale * 10) / 10;
    if (!pool.length || !target) continue;
    // a family where most new skills turn out easy gets more room at once:
    // capacity x 0.5 / hardness once fewer than half are hard (x3.3 at most)
    const hard = hardness(pool.filter((a) => states.get(a.id)?.n > 0), states, rules);
    const cap = caps[family] ?? 4;
    const { active, fresh } = frontier(pool, states, Math.round(cap * Math.max(1, 0.5 / hard)), K);
    if (!active.length) continue;
    const st = (a) => states.get(a.id);
    const known = (a) => !fresh.has(a.id) && st(a).m >= K;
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
    const sessionsSince = waited(last); // practice days since, not counting today
    // waiting grows faster than linearly, so nothing sits at the bottom for long
    const d = Math.min(sessionsSince == null ? 7 : sessionsSince + 1, 10);
    const staleness = 1 + 0.5 * d + 0.15 * d * d;
    fams.push({ family, active, fresh, due, ranked, weight, known, hard, target, daysSince, sessionsSince, score: staleness * meanW * Math.sqrt(target / 3) });
  }
  fams.sort((a, b) => b.score - a.score);

  // 2a. a block
  const make = (f, id, atoms, extra = {}) => {
    const done = todaysBlocks.filter((b) => b.block === id);
    const focusAtoms = extra.focusAtoms || f.ranked.slice(0, 10);
    delete extra.focusAtoms;
    return {
      id, family: f.family, exercise: plan.families[f.family].exercise, title: plan.families[f.family].title,
      atoms: atoms.map((a) => a.id),
      focus: focusAtoms.map((a) => {
        const st = states.get(a.id);
        return {
          id: a.id, label: a.label, short: a.short, fresh: f.fresh.has(a.id), due: f.due.has(a.id),
          known: f.known(a), status: st ? status(st, a) : 'new', m: st?.m ?? null,
        };
      }),
      done: done.length > 0,
      results: todaysObs.filter((o) => o.block === id),
      daysSince: f.daysSince,
      sessionsSince: f.sessionsSince,
      overflow: false,
      estFrom: observedMinutes(blockRecs, f.family, today) != null ? 'history' : 'default',
      ...extra,
      est: round5(extra.est ?? 4),
    };
  };

  // 2. each family's block. A call drill (note finder, chord finder, key
  // caller) is a flashcard run, picked call by call from your answers (see
  // queue.js): everything you're learning goes in (every started skill not
  // yet known, then new skills while the family has room), reviews that have
  // come due are asked once each, and known skills only fill the gaps the
  // spacing needs. Other blocks take the skills that need work most.
  const keyOf = (id) => cat.atoms.get(id).short;
  const blocks = [];
  for (const f of fams) {
    const observed = observedMinutes(blockRecs, f.family, today);
    const knownItems = f.ranked.filter(f.known);
    const challenging = f.ranked.filter((a) => !f.fresh.has(a.id) && !f.known(a));
    const freshList = f.ranked.filter((a) => f.fresh.has(a.id)).sort((a, b) => b.priority - a.priority);
    const qr = rules.queue?.[f.family];
    if (qr) {
      const per = minutesPerCall(blockRecs, records, f.family, today);
      const perCall = per ?? defaultMinutes(f.family, 1) - defaultMinutes(f.family, 0);
      const byNeed = (a, b) => f.due.has(b.id) - f.due.has(a.id) || f.weight(b) - f.weight(a);
      const dueKnown = knownItems.filter((a) => f.due.has(a.id));
      let spec = {
        learning: [...[...challenging].sort(byNeed).map((a) => ({ id: a.id })), ...freshList.map((a) => ({ id: a.id, fresh: true }))],
        reviews: dueKnown.map((a) => a.id),
        fillers: knownItems.filter((a) => !f.due.has(a.id)).map((a) => a.id),
        n: Math.max(qr.min, Math.round(f.target / perCall)),
        working: qr.working, criterion: qr.criterion, gaps: qr.gaps, missGap: qr.missGap, maxAsks: qr.maxAsks,
      };
      // nothing to learn and nothing due: a short review of the weakest known ones, as an extra
      const extra = !spec.learning.length && !spec.reviews.length;
      if (extra) spec = { ...spec, reviews: spec.fillers.slice(0, 6), fillers: spec.fillers.slice(6) };
      if (!spec.learning.length && !spec.reviews.length) continue;
      // a likely run, for the time estimate and the preview: new skills right
      // about as often as new skills in this family have gone for you so far,
      // started ones at their score, known ones nearly always
      const p = (id) => (f.fresh.has(id) ? 1 - 0.5 * f.hard : Math.min(0.95, Math.max(0.3, states.get(id)?.m ?? 0.5)));
      const prand = rng(`${today}:${f.family}${seed}:preview`);
      const calls = runQueue({ ...spec, keyOf }, (id) => prand() < p(id)).map((c) => c.id);
      const inSpec = [...spec.learning.map((x) => x.id), ...spec.reviews];
      const atoms = [...new Set([...inSpec, ...calls])].map((id) => cat.atoms.get(id));
      blocks.push(make(f, f.family, atoms, {
        queue: spec, calls, overflow: extra,
        est: defaultMinutes(f.family, 0) + perCall * calls.length,
        estFrom: per != null ? 'history' : 'default',
        focusAtoms: [...[...challenging].sort(byNeed), ...freshList, ...dueKnown].slice(0, 12),
      }));
    } else {
      // same order as a flashcard deck: what you've started and not yet got
      // (most needed first), then new, then known ones that have come due
      const order = new Map(f.ranked.map((a, i) => [a.id, i]));
      const pick = (n) => [...challenging, ...freshList, ...knownItems.filter((a) => f.due.has(a.id)), ...knownItems]
        .filter((a, i, all) => all.indexOf(a) === i).slice(0, n).sort((a, b) => order.get(a.id) - order.get(b.id));
      if (f.family === 'changes') {
        const n = Math.max(1, Math.round(f.target / 1.2));
        const each = observed != null ? observed / Math.max(1, lastPairs(blockRecs, records, today)) : defaultMinutes('changes', 1);
        const chosen = pick(n);
        blocks.push(make(f, 'changes', chosen, { est: each * chosen.length, focusAtoms: chosen }));
      } else {
        const n = Math.min(f.ranked.length, f.family === 'songs' ? 1 : Math.max(1, Math.round(f.target / 3)));
        const est = f.family === 'songs' ? f.target : observed ?? defaultMinutes(f.family, 1);
        for (const a of f.family === 'songs' ? f.ranked.slice(0, n) : pick(n)) blocks.push(make(f, a.id, [a], { title: a.label, est, focusAtoms: [a] }));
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

  // 3. the core is the top of the list, up to the first block that doesn't fit
  // the day's minutes; everything after it is extra, still in urgency order
  const ordered = [...blocks.filter((b) => !b.overflow), ...blocks.filter((b) => b.overflow)];
  let used = 0;
  let open = true;
  for (const b of ordered) {
    b.core = open && !b.overflow && (used === 0 || used + b.est <= coreMinutes + 1);
    if (b.core) used += b.est;
    else open = false;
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
    hardness: Object.fromEntries(fams.map((f) => [f.family, Math.round(f.hard * 100) / 100])),
    blocks: ordered,
    states,
    rules,
  };
}
