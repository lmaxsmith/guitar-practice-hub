// Today's session, generated (no LLM). Assume the player won't finish it.
//
// Every started skill is either known (scoring 0.85 or better right now) or
// challenging (below that). Skills not yet seen are new.
//
//   1. Per family, pick what to work on: the most common skills that need it
//      (priority x need), every review that has come due (mastered skills
//      included), and new skills while the family has room. Room (capacity)
//      counts only challenging skills, so a new skill you ace on arrival is
//      known at once and frees its place for the next one.
//   2. Challenge share: new plus challenging material gets at most
//      max(newShare, 1 - knownFill) of the core, where knownFill is how much
//      of the core your known material could fill. Early on that is most of
//      the session; it tightens toward newShare (20%) as known material builds.
//      A new skill is charged by how often recent new skills in its family
//      turned out hard for you: ace the last six new notes and a new note
//      costs a fraction of its time, so a player who already knows the basics
//      isn't held at beginner pace.
//   3. Blocks are ordered by urgency: how long since that family was last
//      practised (growing faster than linearly), times how much it needs work,
//      times the week's emphasis. Whatever was skipped comes up first next time.
//   4. Each block's time is estimated from how long it has actually taken
//      (median of recent runs); the blocks that fit the daily minutes are the
//      core. Everything after that is extra, still in urgency order.
//
// Deterministic per day: the plan uses state as of the start of today, so
// reloading never reshuffles.

import { replay, status, need, isDue, KNOWN, firstDayMean } from './mastery.js';
import { familyAtoms } from './skills.js';
import { addDays, diffDays, dow, mondayOf } from './dates.js';

export const FAMILIES = ['notes', 'changes', 'tech', 'chords', 'grips', 'scales', 'progs', 'songs'];
export const DEFAULT_RULES = { newShare: 0.2, knownAt: KNOWN, placementWindow: 6, minHardness: 0.15, prereqAt: 0.6 };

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

// Share k more calls among items in proportion to their weight: each call
// goes to the item with the most weight per call it already has, and none
// past `cap`, so one common chord can't swamp a block.
function deal(counts, items, weightOf, k, cap) {
  for (let i = 0; i < k; i++) {
    let best = null;
    let bestScore = -1;
    for (const a of items) {
      const c = counts.get(a) || 0;
      if (c >= cap) continue;
      const score = weightOf(a) / (c + 1);
      if (score > bestScore) { best = a; bestScore = score; }
    }
    if (!best) break;
    counts.set(best, (counts.get(best) || 0) + 1);
  }
}

// Lay the calls out so the same one never comes twice in a row when that can
// be avoided. Calls that read the same (G5 on low E and G5 on A) count as the
// same: each call goes to the name with the most calls left that isn't the
// last one (ties broken at random), then to one of that name's skills.
export function arrange(counts, rand, keyOf = (a) => a) {
  const byKey = new Map();
  for (const [a, c] of counts) {
    if (c <= 0) continue;
    const k = keyOf(a);
    if (!byKey.has(k)) byKey.set(k, []);
    for (let i = 0; i < c; i++) byKey.get(k).push(a);
  }
  for (const list of byKey.values()) {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  }
  const out = [];
  let prev = null;
  while (byKey.size) {
    let options = [...byKey.keys()].filter((k) => k !== prev);
    if (!options.length) options = [...byKey.keys()];
    const most = Math.max(...options.map((k) => byKey.get(k).length));
    const top = options.filter((k) => byKey.get(k).length === most);
    const k = top[Math.floor(rand() * top.length)];
    const list = byKey.get(k);
    out.push(list.pop());
    if (!list.length) byKey.delete(k);
    prev = k;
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

  // 2. each family's block: its size, what known material could fill, and the
  // challenging and new items it would like, each with its cost in minutes
  const shapes = new Map();
  for (const f of fams) {
    const observed = observedMinutes(blockRecs, f.family, today);
    const knownItems = f.ranked.filter(f.known);
    const challenging = f.ranked.filter((a) => !f.fresh.has(a.id) && !f.known(a));
    const freshList = f.ranked.filter((a) => f.fresh.has(a.id)).sort((a, b) => b.priority - a.priority);
    const free = f.family === 'songs'; // the song of the week applies skills you have
    let sh;
    if (f.family === 'notes' || f.family === 'chords' || f.family === 'progs') {
      const isProg = f.family === 'progs';
      const n = isProg ? Math.max(4, Math.round(f.target * 1.2)) : Math.max(8, Math.round((f.target * 60) / 8));
      const per = isProg ? 1 : 2; // a new note or shape is called twice, a new key once
      const est = round5(observed ?? defaultMinutes(f.family, n));
      const unit = est / n;
      sh = {
        kind: 'calls', n, per, est, unit, minutes: est,
        knownCan: est * Math.min(1, knownItems.length / 3),
        demand: [
          // a due challenging skill's first call is always given (and charged
          // up front, below); a grant buys it one more
          ...challenging.map((a) => ({ a, calls: f.due.has(a.id) ? 1 : 2, cost: unit * (f.due.has(a.id) ? 1 : 2) })),
          ...freshList.map((a) => ({ a, calls: per, cost: unit * per * f.hard, fresh: true })),
        ],
      };
    } else if (f.family === 'changes') {
      const n = Math.max(1, Math.round(f.target / 1.2));
      const each = observed != null ? observed / Math.max(1, lastPairs(blockRecs, records, today)) : defaultMinutes('changes', 1);
      sh = {
        kind: 'pairs', n, each, minutes: each * n,
        knownCan: each * Math.min(n, knownItems.length),
        demand: [...challenging.map((a) => ({ a, calls: 1, cost: each })), ...freshList.map((a) => ({ a, calls: 1, cost: each * f.hard, fresh: true }))],
      };
    } else {
      const n = Math.min(f.ranked.length, f.family === 'songs' ? 1 : Math.max(1, Math.round(f.target / 3)));
      const est = free ? f.target : round5(observed ?? defaultMinutes(f.family, 1));
      sh = {
        kind: 'drills', n, est, minutes: est * n,
        knownCan: free ? est * n : est * Math.min(n, knownItems.length),
        demand: [...challenging.map((a) => ({ a, calls: 1, cost: free ? 0 : est })), ...freshList.map((a) => ({ a, calls: 1, cost: free ? 0 : est * f.hard, fresh: true }))],
      };
    }
    shapes.set(f.family, { ...sh, knownItems, challenging, freshList, granted: new Set(), grantedMin: 0, grantedCalls: 0 });
  }

  // 3. the challenge share: max(newShare, 1 - knownFill), where knownFill is
  // how much of the core your known material could fill. Gradual, and it
  // follows your playing. The core gets that share of its minutes; the extras
  // get the same share of theirs. Challenging and new items take turns, one
  // per family per round, in urgency order, challenging before new within a
  // family, until the budget runs out. A block short of known material runs
  // short, so the core reaches further down the list for it.
  let guaranteed = null;
  let guaranteedMin = 0;
  const grant = (group, budget) => {
    const next = new Map(group.map((f) => [f.family, 0]));
    const used = new Map(group.map((f) => [f.family, 0])); // calls, pairs or drills granted
    // every challenging skill that's due gets one call: charge those first
    for (const f of group) {
      const sh = shapes.get(f.family);
      if (sh.kind !== 'calls') continue;
      const k = Math.min(sh.challenging.filter((a) => f.due.has(a.id)).length, sh.n);
      sh.grantedCalls += k;
      sh.grantedMin += k * sh.unit;
      sh.forcedMin = k * sh.unit;
      budget -= k * sh.unit;
      used.set(f.family, k);
    }
    // the family that has waited longest (skipped on at least the last 2
    // practice days, or never started) gets its first item whatever the
    // budget: one a day, so nothing waits indefinitely and the share holds
    const longest = group
      .filter((f) => shapes.get(f.family).demand[0] && (f.sessionsSince ?? 99) >= 2)
      .sort((a, b) => (b.sessionsSince ?? 99) - (a.sessionsSince ?? 99))[0];
    for (const f of longest && !guaranteed ? [longest] : []) {
      guaranteed = f.family;
      const sh = shapes.get(f.family);
      const item = sh.demand[0];
      if (item.calls > sh.n) continue;
      sh.granted.add(item.a.id);
      sh.grantedMin += item.cost;
      sh.grantedCalls += item.calls;
      guaranteedMin = item.cost;
      budget -= item.cost;
      used.set(f.family, used.get(f.family) + item.calls);
      next.set(f.family, 1);
    }
    for (let more = true; more;) {
      more = false;
      for (const f of group) {
        const sh = shapes.get(f.family);
        const i = next.get(f.family);
        const item = sh.demand[i];
        if (!item) continue;
        if (used.get(f.family) + item.calls > sh.n || item.cost > budget + 1e-9) continue;
        sh.granted.add(item.a.id);
        sh.grantedMin += item.cost;
        sh.grantedCalls += item.calls;
        budget -= item.cost;
        used.set(f.family, used.get(f.family) + item.calls);
        next.set(f.family, i + 1);
        more = true;
      }
    }
    // budget left over buys more calls on the granted items (early on, when
    // there's little known material, that is most of each block)
    for (const f of group) {
      const sh = shapes.get(f.family);
      if (sh.kind !== 'calls' || !sh.granted.size) continue;
      const extra = Math.min(sh.n - sh.grantedCalls, Math.floor((budget + 1e-9) / sh.unit));
      if (extra <= 0) continue;
      sh.grantedCalls += extra;
      sh.grantedMin += extra * sh.unit;
      budget -= extra * sh.unit;
    }
  };

  // 4. the blocks, most urgent family first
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
      challengeMin: 0,
      ...extra,
      est: round5(extra.est ?? 4),
      estFrom: observedMinutes(blockRecs, f.family, today) != null ? 'history' : 'default',
    };
  };

  const buildBlocks = () => {
    const blocks = [];
    for (const f of fams) {
      const rand = rng(`${today}:${f.family}${seed}`);
      const sh = shapes.get(f.family);
      const { knownItems, freshList } = sh;
      const gc = sh.challenging.filter((a) => sh.granted.has(a.id));
      const gf = freshList.filter((a) => sh.granted.has(a.id));
      const isKnown = (a) => f.known(a);
      // how much an item counts toward the challenge share: challenging 1,
      // new at the family's hardness (new skills you keep acing barely count), known 0
      const chalWeight = (a) => (isKnown(a) ? 0 : f.fresh.has(a.id) ? f.hard : 1);

      if (sh.kind === 'calls') {
        const { n, per, est } = sh;
        const chal = [...gc, ...gf];
        if (!knownItems.length && !chal.length && !sh.challenging.length) {
          // nothing to review and no room for anything new today: offer it as an extra
          const items = freshList.slice(0, Math.max(1, Math.floor(n / per / 2)));
          const counts = new Map(items.map((a) => [a, per]));
          deal(counts, items, f.weight, n - per * items.length, Math.ceil(n / items.length) + 1);
          const calls = arrange(counts, rand);
          blocks.push(make(f, f.family, items, { calls: calls.map((a) => a.id), est, overflow: true, focusAtoms: items, challengeMin: est }));
          continue;
        }
        const dueKnown = knownItems.filter((a) => f.due.has(a.id));
        const counts = new Map();
        const add = (a, k = 1) => counts.set(a, (counts.get(a) || 0) + k);
        const total = () => [...counts.values()].reduce((x, y) => x + y, 0);
        // every due challenging skill gets at least one call (it can't improve
        // without one), each granted new skill its own calls, every due review one
        for (const a of sh.challenging) if (f.due.has(a.id) || sh.granted.has(a.id)) add(a);
        for (const a of gf) add(a, per);
        for (const a of dueKnown.slice(0, Math.floor(n / 2))) add(a);
        // more challenge calls, as granted
        const chalItems = [...new Set([...gc, ...gf])];
        const chalSoFar = [...counts].filter(([a]) => !f.known(a)).reduce((x, [, c]) => x + c, 0);
        if (chalItems.length) deal(counts, chalItems, f.weight, Math.min(n, sh.grantedCalls) - chalSoFar, Math.max(per + 1, Math.ceil(n / chalItems.length) + 1));
        // the rest from known material, without hammering one known item (so a
        // block with little known material runs short)
        const maxRepeat = per === 1 ? 2 : 4;
        if (knownItems.length) deal(counts, knownItems, f.weight, n - total(), maxRepeat);
        // no name may take more than half the block, or it would have to repeat back to back
        for (;;) {
          const byName = new Map();
          for (const [a, c] of counts) byName.set(a.short, (byName.get(a.short) || 0) + c);
          const [name, top] = [...byName].sort((x, y) => y[1] - x[1])[0] || [];
          if (!name || byName.size < 2 || top <= total() - top + 1) break;
          const trim = [...counts].filter(([a, c]) => a.short === name && c > 0).sort((x, y) => f.known(y[0]) - f.known(x[0]) || y[1] - x[1])[0][0];
          counts.set(trim, counts.get(trim) - 1);
        }
        const calls = arrange(counts, rand, (a) => a.short);
        const items = [...counts.keys()];
        blocks.push(make(f, f.family, items, {
          calls: calls.map((a) => a.id), est: (est * calls.length) / n,
          challengeMin: (est * calls.reduce((x, a) => x + chalWeight(a), 0)) / n,
          focusAtoms: [...new Set([...dueKnown, ...gf, ...sh.challenging, ...knownItems])].filter((a) => items.includes(a)).slice(0, 12),
        }));
      } else if (sh.kind === 'pairs') {
        const chosen = [...gc, ...gf];
        for (const a of knownItems) if (chosen.length < sh.n) chosen.push(a);
        if (chosen.length) {
          const order = new Map(f.ranked.map((a, i) => [a.id, i]));
          chosen.sort((a, b) => order.get(a.id) - order.get(b.id));
          blocks.push(make(f, 'changes', chosen, { est: sh.each * chosen.length, focusAtoms: chosen, challengeMin: sh.each * chosen.reduce((s, a) => s + chalWeight(a), 0) }));
        } else {
          const some = [...sh.challenging, ...freshList].slice(0, sh.n);
          blocks.push(make(f, 'changes', some, { est: sh.each * some.length, overflow: true, focusAtoms: some, challengeMin: sh.each * some.length }));
        }
      } else {
        // one block per drill; a challenging or new drill past today's share is offered as an extra
        let made = 0;
        for (const a of f.ranked) {
          if (made >= sh.n) break;
          const free = f.family === 'songs';
          if (!free && !isKnown(a) && !sh.granted.has(a.id)) {
            blocks.push(make(f, a.id, [a], { title: a.label, est: sh.est, overflow: true, focusAtoms: [a], challengeMin: sh.est }));
            continue;
          }
          blocks.push(make(f, a.id, [a], { title: a.label, est: sh.est, focusAtoms: [a], challengeMin: free ? 0 : sh.est * chalWeight(a) }));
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
          title: a.label, atoms: [id], focus: [], overflow: false, daysSince: null, challengeMin: 0,
          done: todaysBlocks.some((b) => b.block === id), results: todaysObs.filter((o) => o.block === id),
        });
      }
      blocks.splice(Math.min(3, blocks.length), 0, ...extras);
    }
    return blocks;
  };

  // 5. the core is a top slice: it ends at the first block that doesn't fit
  const finish = (blocks, share) => {
    let ordered;
    let used;
    const cut = () => {
      ordered = [...blocks.filter((b) => !b.overflow && !b.promoted), ...blocks.filter((b) => b.promoted), ...blocks.filter((b) => b.overflow)];
      used = 0;
      let open = true;
      for (const b of ordered) {
        b.core = open && !b.overflow && (used === 0 || used + b.est <= coreMinutes + 1);
        if (b.core) used += b.est;
        else open = false;
      }
    };
    cut();
    // if challenge material tops the share, move whole challenge blocks out of the core
    for (let guard = 0; guard < 6; guard++) {
      const core = ordered.filter((b) => b.core);
      const chal = core.reduce((s, b) => s + b.challengeMin, 0);
      if (chal <= share * used + 0.01) break;
      // (never the family that waited longest: it keeps its place)
      const out = core.filter((b) => b.challengeMin >= b.est - 0.01 && core.length > 1 && b.family !== guaranteed).sort((a, b) => b.challengeMin - a.challengeMin)[0];
      if (!out) break;
      out.overflow = true;
      cut();
    }
    // known material ran out before the core was full: fill it with challenge
    // material after all (the ratio only applies once there's enough known material)
    for (let guard = 0; guard < 8 && used < coreMinutes - 1; guard++) {
      const fit = ordered.find((b) => b.overflow && b.est <= coreMinutes + 1 - used);
      if (!fit) break;
      fit.overflow = false;
      fit.promoted = true;
      cut();
    }
    return { ordered, used };
  };

  // Which families end up in the core depends on how big their blocks turn
  // out, so plan, look at the core, and plan again with that core until it settles.
  let coreSet = new Set();
  {
    let acc = 0;
    for (const f of fams) {
      const m = shapes.get(f.family).minutes;
      if (acc !== 0 && acc + m > coreMinutes + 1) break;
      coreSet.add(f.family);
      acc += m;
    }
  }
  let result;
  let coreShare;
  const seen = new Set();
  for (let iter = 0; iter < 4; iter++) {
    for (const sh of shapes.values()) { sh.granted = new Set(); sh.grantedMin = 0; sh.grantedCalls = 0; sh.forcedMin = 0; }
    guaranteed = null;
    guaranteedMin = 0;
    const core = fams.filter((f) => coreSet.has(f.family));
    const rest = fams.filter((f) => !coreSet.has(f.family));
    const minutes = (g) => g.reduce((s, f) => s + shapes.get(f.family).minutes, 0);
    const coreMin = minutes(core);
    const knownFill = coreMin ? Math.min(1, core.reduce((s, f) => s + shapes.get(f.family).knownCan, 0) / coreMin) : 1;
    const share = Math.max(rules.newShare, 1 - knownFill);
    grant(core, share * Math.min(coreMin, coreMinutes));
    grant(rest, share * minutes(rest));
    coreShare = { share, knownFill };
    result = finish(buildBlocks(), share);
    const finalCore = new Set(result.ordered.filter((b) => b.core && b.family !== 'apply').map((b) => b.family));
    const key = [...finalCore].sort().join(',');
    if (key === [...coreSet].sort().join(',') || seen.has(key)) break;
    seen.add([...coreSet].sort().join(','));
    coreSet = finalCore;
  }
  const { ordered, used } = result;

  const core = ordered.filter((b) => b.core);
  return {
    date: today,
    kind,
    week,
    weekPlan,
    planTitle: plan.title,
    coreMinutes,
    minutesPlanned: Math.round(used),
    minutesAll: Math.round(ordered.reduce((s, b) => s + b.est, 0)),
    challengeMinutes: Math.round(core.reduce((s, b) => s + b.challengeMin, 0) * 10) / 10,
    share: coreShare.share,
    guaranteed: guaranteed && core.some((b) => b.family === guaranteed) ? { family: guaranteed, minutes: guaranteedMin } : null,
    // calls given whatever the budget: one per due challenging skill in the core's call blocks
    forcedMinutes: core.reduce((x, b) => x + (shapes.get(b.family)?.forcedMin || 0), 0),
    knownFill: coreShare.knownFill,
    hardness: Object.fromEntries(fams.map((f) => [f.family, Math.round(f.hard * 100) / 100])),
    blocks: ordered,
    states,
    rules,
  };
}
