// Calendar-date helpers. Dates are 'YYYY-MM-DD' strings in the player's local
// calendar. Arithmetic runs in UTC so daylight-saving shifts can't skew a day.

const DAY = 86400000;

export function parse(date) {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function format(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date, n) {
  return format(parse(date) + n * DAY);
}

export function diffDays(a, b) {
  // whole days from a to b (b - a)
  return Math.round((parse(b) - parse(a)) / DAY);
}

export function dow(date) {
  // 0 = Sunday ... 6 = Saturday
  return new Date(parse(date)).getUTCDay();
}

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parse(s));
}

export function mondayOf(date) {
  const d = dow(date);
  return addDays(date, d === 0 ? -6 : 1 - d);
}

export function localToday() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
