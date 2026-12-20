// Practice calendar: one square per day, a column per week (Monday on top),
// greener for more practice time. Time for a day is the larger of the minutes
// logged with the session timer and the time spent inside exercise blocks.

import { svg } from './diagrams.js';
import { addDays, diffDays, mondayOf } from './dates.js';

const STEP = 16; // cell 13 + gap 3
const CELL = 13;
const LEFT = 0; // weekday labels are drawn separately, so they stay put while the grid scrolls
const TOP = 18;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Minutes, datapoints and families per local date.
export function practiceByDay(records) {
  const days = new Map();
  const get = (d) => {
    if (!days.has(d)) days.set(d, { onTaskSec: 0, logged: null, points: 0, fams: new Set() });
    return days.get(d);
  };
  for (const r of records) {
    if (r.k === 'block') { const x = get(r.date); x.onTaskSec += r.sec || 0; if (r.fam) x.fams.add(r.fam); }
    else if (r.k === 'obs') { const x = get(r.date); x.points++; if (r.fam) x.fams.add(r.fam); }
    else if (r.k === 'session') {
      const x = get(r.date);
      if (r.src === 'manual') { if (!x.manualEnd || r.end > x.manualEnd) { x.manual = r.minutes || 0; x.manualEnd = r.end; } } // a total you typed: the latest wins
      else x.logged = Math.max(x.logged || 0, r.minutes || 0); // the clock's running total for the day
    }
  }
  for (const x of days.values()) x.minutes = x.manual != null ? x.manual : Math.max(x.logged || 0, Math.round(x.onTaskSec / 60));
  return days;
}

// 0 none, 1 under half the daily goal, 2 under the goal, 3 under twice it, 4 twice or more
export const levelOf = (min, goal) => (!min ? 0 : min < goal / 2 ? 1 : min < goal ? 2 : min < goal * 2 ? 3 : 4);

export function streaks(days, today) {
  const has = (d) => (days.get(d)?.minutes || days.get(d)?.points) > 0;
  let current = 0;
  for (let d = has(today) ? today : addDays(today, -1); has(d); d = addDays(d, -1)) current++;
  let longest = 0;
  let run = 0;
  const dates = [...days.keys()].filter(has).sort();
  for (let i = 0; i < dates.length; i++) {
    run = i > 0 && diffDays(dates[i - 1], dates[i]) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  return { current, longest };
}

// The calendar starts on the day you started (or your first practice, if that
// was earlier) and grows a column a week.
export function firstDay(records, startDate, today) {
  const dates = records.map((r) => r.date).filter(Boolean).sort();
  return [startDate || today, dates[0] || today, today].sort()[0];
}

export function practiceCalendar({ records, today, goal = 20, startDate, onPick }) {
  const days = practiceByDay(records);
  const first = firstDay(records, startDate, today);
  const start = mondayOf(first);
  const cols = diffDays(start, mondayOf(today)) / 7 + 1;
  const width = Math.max(LEFT + cols * STEP, 30);
  const height = TOP + 7 * STEP;
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'cal', role: 'img', 'aria-label': 'Practice days, greener for more practice time' });

  let lastLabel = -9;
  for (let c = 0; c < cols; c++) {
    const monday = addDays(start, c * 7);
    // month label on the first column that holds the 1st of a month
    for (let i = 0; i < 7; i++) {
      const d = addDays(monday, i);
      if (d.endsWith('-01') && c - lastLabel >= 3) {
        root.append(svg('text', { x: LEFT + c * STEP, y: 12, class: 'cal-label' }, MONTHS[Number(d.slice(5, 7)) - 1]));
        lastLabel = c;
      }
    }
    if (c === 0 && lastLabel < 0) {
      root.append(svg('text', { x: LEFT, y: 12, class: 'cal-label' }, MONTHS[Number(first.slice(5, 7)) - 1]));
      lastLabel = 0;
    }
    for (let row = 0; row < 7; row++) {
      const d = addDays(monday, row);
      if (d > today) break;
      if (d < first) continue;
      const x = days.get(d);
      const level = levelOf(x?.minutes || (x?.points ? 1 : 0), goal);
      const rect = svg('rect', {
        x: LEFT + c * STEP, y: TOP + row * STEP, width: CELL, height: CELL, rx: 2.5,
        class: `cal-cell cal-${level}${d === today ? ' cal-today' : ''}`, 'data-date': d, tabindex: x ? 0 : null,
      });
      rect.append(svg('title', {}, describe(d, x)));
      if (onPick) {
        rect.addEventListener('click', () => onPick(d, x, describe(d, x)));
        rect.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(d, x, describe(d, x)); } });
      }
      root.append(rect);
    }
  }
  const labels = svg('svg', { viewBox: `0 0 28 ${height}`, width: 28, height, class: 'cal cal-days', 'aria-hidden': 'true' });
  for (const [row, name] of [[0, 'Mon'], [2, 'Wed'], [4, 'Fri']]) {
    labels.append(svg('text', { x: 0, y: TOP + row * STEP + CELL - 2, class: 'cal-label' }, name));
  }
  return { el: root, labels, days, first };
}

export function describe(d, x) {
  const date = new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  if (!x || (!x.minutes && !x.points)) return `${date}: no practice`;
  const parts = [`${date}: ${x.minutes} min`];
  const onTask = Math.round(x.onTaskSec / 60);
  if (x.logged != null && onTask && onTask !== x.minutes) parts.push(`(${onTask} in exercises)`);
  if (x.points) parts.push(`· ${x.points} datapoints`);
  return parts.join(' ');
}
