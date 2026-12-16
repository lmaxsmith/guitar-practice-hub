// The scheduler. Pure functions: (curriculum, config, event log, today) -> plan.
// Nothing here is stored; every view is rebuilt by replaying the log, so
// changing a parameter in config re-plans history consistently.
//
// Three parts (see docs/design.md for the reasoning and the alternatives):
//   1. Item state: Leitner-box spaced repetition with a consolidation phase.
//   2. Plan position: which lesson slot is next, how far behind, the end date,
//      and the catch-up rule (extend / compress / hybrid).
//   3. Session builder: today's drills (budgeted, interleaved) and game.

import { addDays, diffDays, dow, mondayOf } from './dates.js';

const MARKS = ['nailed', 'ok', 'struggled'];

// ---------------------------------------------------------------- config ---

export function effectiveCatchUp(cfg) {
  const cu = { ...cfg.catchUp };
  if (cu.mode === 'extend') cu.compressMaxDays = 0;
  if (cu.mode === 'compress') cu.compressMaxDays = Infinity;
  return cu;
}

const isLessonDay = (d, cfg) => cfg.schedule.lessonDays.includes(dow(d));
const isWeekendDay = (d, cfg) => cfg.schedule.weekendDays.includes(dow(d));

// ---------------------------------------------------------------- events ---

export function indexEvents(events) {
  const marks = new Map(); // date -> Map(itemId -> mark event), last write wins
  const sessions = new Map(); // date -> { kind, slots, minutes }
  const sorted = [...events].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const ev of sorted) {
    if (ev.type === 'mark' && MARKS.includes(ev.mark)) {
      if (!marks.has(ev.date)) marks.set(ev.date, new Map());
      marks.get(ev.date).set(ev.item, ev);
    } else if (ev.type === 'unmark') {
      marks.get(ev.date)?.delete(ev.item);
    } else if (ev.type === 'session') {
      const s = sessions.get(ev.date) || { date: ev.date };
      if (ev.kind && !s.kind) s.kind = ev.kind; // first write fixes the kind
      if (ev.slots && !s.slots) s.slots = ev.slots; // ...and the slots served
      if (ev.minutes != null) s.minutes = ev.minutes; // minutes: last wins
      sessions.set(ev.date, s);
    }
  }
  return { marks, sessions };
}

// ------------------------------------------------- 1. spaced repetition ---

// Replays every mark made before `beforeDate` into per-item Leitner state.
export function itemStates(curr, cfg, idx, beforeDate) {
  const sr = cfg.spacedRepetition;
  const maxBox = sr.intervalsDays.length - 1;
  const states = new Map();
  const dates = [...idx.marks.keys()].filter((d) => d < beforeDate).sort();

  for (const date of dates) {
    for (const ev of idx.marks.get(date).values()) {
      const item = curr.byId.get(ev.item);
      if (!item) continue; // item removed from curriculum; keep log, ignore
      let st = states.get(ev.item);
      if (!st) {
        st = { reps: 0, box: 0, introduced: date, last: null, due: null,
               lastMark: null, lastValue: null, best: null, history: [] };
        states.set(ev.item, st);
      }
      st.reps += 1;
      st.history.push({ date, mark: ev.mark, value: ev.value ?? null });
      if (ev.value != null && Number.isFinite(ev.value)) {
        st.lastValue = ev.value;
        const lowerBetter = item.measure?.better === 'lower';
        if (st.best == null || (lowerBetter ? ev.value < st.best : ev.value > st.best)) st.best = ev.value;
      }

      const slotN = curr.itemSlot.get(ev.item);
      const slotMode = slotN ? curr.slots[slotN - 1].mode : 'learn';
      const consolidate = item.consolidate !== false;

      if (st.reps === 1 && slotMode === 'baseline') {
        // Baseline: the first mark measures what's already in the hands.
        st.box = sr.baselineEntryBox[ev.mark];
      } else if (st.box === 0 && consolidate) {
        // Consolidation: a new motor skill comes back daily for a few sessions.
        if (st.reps >= sr.consolidationSessions) {
          st.box = ev.mark === 'nailed' ? 2 : ev.mark === 'ok' ? 1 : 0;
        }
      } else if (ev.mark === 'nailed') {
        st.box = Math.min(Math.max(st.box, 1) + 1, maxBox);
      } else if (ev.mark === 'ok') {
        st.box = Math.max(st.box, 1);
      } else {
        st.box = 1; // struggled: back tomorrow
      }
      st.last = date;
      st.lastMark = ev.mark;
      st.due = addDays(date, sr.intervalsDays[st.box]);
    }
  }
  return states;
}

export function suggestValue(item, st) {
  const m = item.measure;
  if (!m || m.unit === 'none') return null;
  if (!st || st.lastValue == null) return m.start ?? null;
  const lowerBetter = m.better === 'lower';
  const step = m.step ?? Math.max(1, Math.round(st.lastValue * 0.05));
  let v = st.lastValue;
  if (st.lastMark === 'nailed') v = lowerBetter ? v - step : v + step;
  if (st.lastMark === 'struggled') v = lowerBetter ? v + step : v - step;
  if (m.target != null) v = lowerBetter ? Math.max(v, m.target) : Math.min(v, m.target);
  return v;
}

// --------------------------------------------------- 2. plan position ---

// Walks the calendar from the start date to `today`, tracking:
//   expected: lesson days elapsed (the slot you'd be on with no misses)
//   pointer:  highest slot actually served in a daily session
//   offset:   lesson days the end date has been pushed back
// Catch-up rule: once you're more than compressMaxDays behind, the excess
// becomes offset (the end date moves). Up to compressMaxDays behind, the
// session builder doubles up slots to catch you back up.
export function planState(curr, cfg, idx, today) {
  const cu = effectiveCatchUp(cfg);
  const total = curr.slots.length;
  const start = cfg.startDate;
  let expected = 0;
  let offset = 0;
  let pointer = 0;

  if (today < start) {
    return { started: false, total, pointer, expected, offset, behind: 0,
             behindToday: 0, targetEnd: nthLessonDay(start, total, cfg),
             projectedEnd: nthLessonDay(start, total, cfg) };
  }

  for (let d = start; d < today; d = addDays(d, 1)) {
    if (isLessonDay(d, cfg)) expected++;
    const s = idx.sessions.get(d);
    if (s?.slots?.length) pointer = Math.max(pointer, ...s.slots);
    const behind = Math.min(expected - offset, total) - pointer;
    if (behind > cu.compressMaxDays) offset += behind - cu.compressMaxDays;
  }

  const behind = Math.min(expected - offset, total) - pointer; // as of last night
  const expectedToday = Math.min(expected + (isLessonDay(today, cfg) ? 1 : 0) - offset, total);
  return {
    started: true,
    total,
    pointer,
    expected: expected - offset,
    offset,
    behind: Math.max(0, behind),
    ahead: Math.max(0, -behind),
    behindToday: Math.max(0, expectedToday - pointer - 1),
    targetEnd: nthLessonDay(start, total, cfg),
    projectedEnd: nthLessonDay(start, total + offset, cfg),
  };
}

function nthLessonDay(start, n, cfg) {
  let d = start;
  let count = 0;
  for (let guard = 0; guard < 3650; guard++, d = addDays(d, 1)) {
    if (isLessonDay(d, cfg)) count++;
    if (count >= n) return d;
  }
  return d;
}

// ------------------------------------------------- 3. session builder ---

export function buildToday(curr, cfg, events, today, requestedKind) {
  const idx = indexEvents(events);
  const ps = planState(curr, cfg, idx, today);
  const states = itemStates(curr, cfg, idx, today); // state at start of today
  const todayMarks = idx.marks.get(today) || new Map();
  const existing = idx.sessions.get(today);

  let kind = existing?.kind || requestedKind;
  if (!kind) kind = isLessonDay(today, cfg) ? 'daily' : isWeekendDay(today, cfg) ? 'weekend' : 'review';
  if (!ps.started) kind = 'not-started';

  const cu = effectiveCatchUp(cfg);
  const introduced = (id) => states.has(id);
  const unintroducedIn = (n) => curr.slots[n - 1].introduce.filter((id) => !introduced(id));

  // Which lesson slots does today's session serve?
  let slots = existing?.slots || [];
  if (!existing?.slots && kind === 'daily') {
    const next = ps.pointer + 1;
    const want = 1 + Math.min(ps.behindToday, cu.maxSlotsPerSession - 1);
    let newCount = carryOverIds(curr, states, ps.pointer).length;
    for (let n = next; n < next + want && n <= ps.total; n++) {
      const add = unintroducedIn(n).length;
      if (slots.length > 0 && newCount + add > cu.maxNewItemsPerSession) break;
      slots.push(n);
      newCount += add;
    }
  }

  const card = (id, reason, minutes) => itemCard(curr, cfg, id, states.get(id), reason, minutes, todayMarks.get(id));
  const week = currentWeek(curr, ps, slots);
  const base = {
    date: today,
    kind,
    slots,
    slotInfo: slots.map((n) => curr.slots[n - 1]),
    plan: ps,
    week: week && { week: week.week, title: week.title, focus: week.focus, status: week.status },
    catchUp: { mode: cfg.catchUp.mode, ...cu, compressMaxDays: cu.compressMaxDays === Infinity ? 'unlimited' : cu.compressMaxDays },
    session: existing || null,
    startDate: cfg.startDate,
  };

  if (kind === 'not-started') return { ...base, drills: [], game: null };

  if (kind === 'weekend') {
    return { ...base, ...buildWeekend(curr, cfg, idx, states, today, week, card) };
  }

  // ---- daily / review session ----
  const sch = cfg.schedule;
  const newIds = [
    ...carryOverIds(curr, states, ps.pointer),
    ...slots.flatMap((n) => unintroducedIn(n)),
  ].filter((id, i, a) => a.indexOf(id) === i);

  const isDaily = (id) => curr.byId.get(id)?.role !== 'weekend';
  const newDrills = newIds.filter((id) => curr.byId.get(id).type === 'drill');
  const newGames = newIds.filter((id) => curr.byId.get(id).type === 'game');

  const consolidating = [];
  const due = [];
  for (const [id, st] of states) {
    const item = curr.byId.get(id);
    if (!item || !isDaily(id) || item.type !== 'drill') continue;
    if (st.box === 0 && item.consolidate !== false) consolidating.push(id);
    else if (st.due <= today) due.push(id);
  }
  consolidating.sort((a, b) => (states.get(a).introduced < states.get(b).introduced ? -1 : 1));
  due.sort((a, b) => overdueRatio(states.get(b), today, cfg) - overdueRatio(states.get(a), today, cfg));

  // Game: a new one if today brings one, otherwise the most overdue, otherwise
  // the most recently introduced. Every daily session ends with a game.
  let gameIds = newGames;
  if (!gameIds.length) {
    const games = [...states.keys()].filter((id) => curr.byId.get(id)?.type === 'game' && isDaily(id));
    const dueGames = games.filter((id) => states.get(id).due <= today)
      .sort((a, b) => overdueRatio(states.get(b), today, cfg) - overdueRatio(states.get(a), today, cfg));
    const recent = games.sort((a, b) => (states.get(b).introduced > states.get(a).introduced ? 1 : -1));
    const pick = dueGames[0] || recent[0];
    if (pick) gameIds = [pick];
  }

  const budget = sch.dailyMinutes - (gameIds.length ? sch.gameMinutes : 0);
  const drills = [];
  let used = 0;
  for (const id of newDrills) {
    const m = curr.byId.get(id).minutes || 3;
    drills.push(card(id, 'new', m));
    used += m;
  }
  for (const id of consolidating) {
    if (used + sch.reviewMinutes > budget && drills.length) break;
    drills.push(card(id, 'consolidating', sch.reviewMinutes));
    used += sch.reviewMinutes;
  }
  const leftovers = [];
  for (const id of due) {
    if (used + sch.reviewMinutes > budget) { leftovers.push(id); continue; }
    drills.push(card(id, 'review', sch.reviewMinutes));
    used += sch.reviewMinutes;
  }

  // Already-marked-today items that didn't make the list stay visible.
  for (const id of todayMarks.keys()) {
    if (!drills.some((d) => d.id === id) && !gameIds.includes(id) && curr.byId.get(id)?.type === 'drill') {
      drills.push(card(id, 'extra', curr.byId.get(id).minutes || 3));
    }
  }

  return {
    ...base,
    drills: interleave(drills),
    games: gameIds.map((id) => card(id, newGames.includes(id) ? 'new' : 'review', sch.gameMinutes)),
    minutesPlanned: used + (gameIds.length ? sch.gameMinutes : 0),
    deferred: leftovers.length,
  };
}

function carryOverIds(curr, states, pointer) {
  // New items from already-served slots that were never marked.
  const ids = [];
  for (let n = 1; n <= pointer; n++) {
    for (const id of curr.slots[n - 1].introduce) if (!states.has(id)) ids.push(id);
  }
  return ids;
}

function overdueRatio(st, today, cfg) {
  const interval = cfg.spacedRepetition.intervalsDays[st.box] || 1;
  return (diffDays(st.due, today) + 1) / interval;
}

// Reorder so neighbours differ in category where possible. Keeps the
// original priority as the tie-breaker.
export function interleave(list) {
  const pool = [...list];
  const out = [];
  let prev = null;
  while (pool.length) {
    let i = pool.findIndex((x) => x.category !== prev);
    if (i < 0) i = 0;
    const [x] = pool.splice(i, 1);
    out.push(x);
    prev = x.category;
  }
  return out;
}

function currentWeek(curr, ps, slots) {
  const n = slots[0] || Math.min(ps.pointer + 1, curr.slots.length);
  const wk = curr.slots[n - 1]?.week;
  return curr.plan.weeks.find((w) => w.week === wk) || curr.plan.weeks[0];
}

function itemCard(curr, cfg, id, st, reason, minutes, todayMark) {
  const item = curr.byId.get(id);
  return {
    id,
    reason,
    minutes,
    title: item.title,
    type: item.type,
    category: item.category,
    what: item.what,
    steps: item.steps || [],
    success: item.success,
    links: item.links || [],
    runner: item.runner || null,
    runnerConfig: item.runnerConfig || null,
    measure: item.measure ? {
      ...item.measure,
      suggested: suggestValue(item, st),
      last: st?.lastValue ?? null,
      best: st?.best ?? null,
    } : null,
    box: st?.box ?? null,
    reps: st?.reps ?? 0,
    due: st?.due ?? null,
    lastMark: st?.lastMark ?? null,
    recent: st ? st.history.slice(-5) : [],
    today: todayMark ? { mark: todayMark.mark, value: todayMark.value ?? null } : null,
  };
}

function buildWeekend(curr, cfg, idx, states, today, week, card) {
  const tpl = week?.weekend || curr.plan.defaultWeekend;
  const todayMarks = idx.marks.get(today) || new Map();
  const blocks = [];

  for (const b of tpl.blocks) {
    const block = { title: b.title, minutes: b.minutes, detail: b.detail || '', kind: b.kind || 'items', items: [] };
    if (b.kind === 'review') {
      const due = [...states.entries()]
        .filter(([id, st]) => curr.byId.get(id)?.type === 'drill' && curr.byId.get(id)?.role !== 'weekend' && (st.due <= today || st.box === 0))
        .sort((a, b2) => overdueRatio(b2[1], today, cfg) - overdueRatio(a[1], today, cfg))
        .slice(0, Math.max(1, Math.floor(b.minutes / cfg.schedule.reviewMinutes)))
        .map(([id]) => id);
      block.items = due.map((id) => card(id, 'review', cfg.schedule.reviewMinutes));
    } else if (b.kind === 'record') {
      const month = today.slice(0, 7);
      const doneThisMonth = [...idx.marks.entries()].some(([d, m]) => d.slice(0, 7) === month && d !== today && m.has('record-monthly'));
      block.detail = (doneThisMonth ? 'Already recorded this month. Optional today. ' : 'First weekend of the month: due today. ') + block.detail;
      block.items = (b.items || []).map((id) => card(id, doneThisMonth ? 'optional' : 'due', b.minutes));
    } else {
      block.items = (b.items || []).map((id) => card(id, states.has(id) ? 'review' : 'new', b.minutes));
    }
    blocks.push(block);
  }

  const marked = [...todayMarks.keys()];
  for (const id of marked) {
    if (!blocks.some((bl) => bl.items.some((i) => i.id === id)) && curr.byId.has(id)) {
      blocks.push({ title: 'Also logged today', minutes: 0, kind: 'items', detail: '', items: [card(id, 'extra', 0)] });
    }
  }

  return {
    blocks,
    songs: week?.songs || [],
    listening: week?.listening || [],
    drills: [],
    games: [],
  };
}

// ------------------------------------------------------------- history ---

export function buildHistory(curr, cfg, events, today) {
  const idx = indexEvents(events);
  const states = itemStates(curr, cfg, idx, addDays(today, 1));
  const dates = new Set([...idx.marks.keys(), ...idx.sessions.keys()]);
  const days = [...dates].sort().reverse().map((date) => {
    const s = idx.sessions.get(date) || {};
    const marks = [...(idx.marks.get(date)?.values() || [])].map((ev) => ({
      item: ev.item,
      title: curr.byId.get(ev.item)?.title || ev.item,
      mark: ev.mark,
      value: ev.value ?? null,
      unit: curr.byId.get(ev.item)?.measure?.unit || null,
    }));
    const est = marks.reduce((a, m) => a + (curr.byId.get(m.item)?.minutes || 0), 0);
    return {
      date,
      kind: s.kind || null,
      slots: s.slots || [],
      minutes: s.minutes ?? null,
      minutesEstimated: s.minutes == null ? est : null,
      marks,
    };
  });

  const weeks = new Map();
  for (const d of days) {
    const wk = mondayOf(d.date);
    const w = weeks.get(wk) || { weekOf: wk, minutes: 0, sessions: 0, marks: 0, nailed: 0, struggled: 0 };
    w.minutes += d.minutes ?? d.minutesEstimated ?? 0;
    w.sessions += 1;
    w.marks += d.marks.length;
    w.nailed += d.marks.filter((m) => m.mark === 'nailed').length;
    w.struggled += d.marks.filter((m) => m.mark === 'struggled').length;
    weeks.set(wk, w);
  }

  const items = [...states.entries()].map(([id, st]) => ({
    id,
    title: curr.byId.get(id)?.title || id,
    unit: curr.byId.get(id)?.measure?.unit || null,
    target: curr.byId.get(id)?.measure?.target ?? null,
    reps: st.reps,
    box: st.box,
    due: st.due,
    best: st.best,
    last: st.lastValue,
    history: st.history,
  })).sort((a, b) => (a.due < b.due ? -1 : 1));

  const plan = planState(curr, cfg, idx, today);
  const todaySlots = idx.sessions.get(today)?.slots || [];
  if (todaySlots.length) plan.pointer = Math.max(plan.pointer, ...todaySlots); // count today's lesson as done

  return {
    days,
    weeks: [...weeks.values()].sort((a, b) => (a.weekOf < b.weekOf ? 1 : -1)),
    items,
    plan,
  };
}
