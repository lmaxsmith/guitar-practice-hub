// The practice clock and the activity behind it.
//
// Start and Stop are yours. While the clock runs it counts, touched or not:
// playing along doesn't need the screen. If you forget it, it stops itself:
// after FORGET_MS with no touch, key or scroll and no click or caller
// running, it stops and takes back the time since your last interaction.
// Starting any exercise starts it too.
//
// Blocks are timed from the end of the last block in the sitting (or the
// sitting's start) to when you save. A sitting starts with the clock, or
// with your first interaction after AWAY_MS of nothing.

export const FORGET_MS = 20 * 60 * 1000;
export const AWAY_MS = 10 * 60 * 1000;
const KEY = 'gph:clock';

export function createClock({ today, forgetMs = FORGET_MS, awayMs = AWAY_MS, onStop }) {
  const fresh = (date = today()) => ({ date, doneMs: 0, runStart: null, last: null, sittingStart: null, lastBlockEnd: null, forgotAt: null });
  let st;
  try { st = { ...fresh(), ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { st = fresh(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* no storage here */ } };

  // stop at `at`, counting the run up to there
  const halt = (at, forgot = false) => {
    if (st.runStart == null) return;
    st.doneMs += Math.max(0, at - st.runStart);
    st.runStart = null;
    st.forgotAt = forgot ? at : null;
    save();
    onStop?.({ date: st.date, minutes: Math.round(st.doneMs / 60000), at, forgot });
  };
  // forgotten? stop it at the last interaction
  const check = (now) => {
    if (st.runStart != null && st.last != null && now - st.last > forgetMs) halt(st.last, true);
  };
  // a new day starts at zero (a clock left running carries on from midnight)
  const roll = (now) => {
    check(now);
    if (st.date === today()) return;
    const running = st.runStart != null;
    if (running) halt(now);
    st = { ...fresh(), last: st.last };
    if (running) st.runStart = now;
    save();
  };

  return {
    running: () => st.runStart != null,
    forgotAt: () => st.forgotAt,
    start(now = Date.now()) {
      roll(now);
      if (st.runStart != null) return;
      st.runStart = now;
      st.last = now;
      st.forgotAt = null;
      if (st.sittingStart == null || st.lastActive == null || now - st.lastActive > awayMs) { st.sittingStart = now; st.lastBlockEnd = null; }
      st.lastActive = now;
      save();
    },
    stop(now = Date.now()) { roll(now); halt(now); },
    // any interaction, or a click or caller running
    touch(now = Date.now()) {
      roll(now);
      if (st.lastActive == null || now - st.lastActive > awayMs) {
        if (st.runStart == null) { st.sittingStart = now; st.lastBlockEnd = null; }
      }
      st.last = now;
      st.lastActive = now;
      save();
    },
    // today's practice time
    liveMs(now = Date.now()) { roll(now); return st.doneMs + (st.runStart != null ? now - st.runStart : 0); },
    // when the block being saved now began
    blockStart(now = Date.now()) {
      roll(now);
      // with the clock running, nothing before this run counts; without it, the sitting
      const floor = st.runStart != null ? st.runStart : st.sittingStart;
      if (floor == null) return now;
      return Math.max(st.lastBlockEnd ?? floor, floor);
    },
    blockSaved(end) { st.lastBlockEnd = end; save(); },
    // carry on from a total already saved for today (by another device, or before this clock)
    seed(date, ms) { roll(Date.now()); if (st.date === date && ms > st.doneMs) { st.doneMs = ms; save(); } },
    sittingStart: () => st.sittingStart,
    date: () => st.date,
    check(now = Date.now()) { roll(now); },
  };
}
