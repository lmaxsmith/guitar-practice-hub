// Calendar dates as 'YYYY-MM-DD' strings in the player's local calendar.
// Arithmetic runs in UTC so daylight-saving shifts can't skew a day.

const DAY = 86400000;
const parse = (d) => {
  const [y, m, dd] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, dd);
};
const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d, n) => fmt(parse(d) + n * DAY);
export const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / DAY);
export const dow = (d) => new Date(parse(d)).getUTCDay();
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function mondayOf(d) {
  const w = dow(d);
  return addDays(d, w === 0 ? -6 : 1 - w);
}

export function localToday() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
