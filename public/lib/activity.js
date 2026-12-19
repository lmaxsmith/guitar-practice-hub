// How long you've practised today, counted from what you do: any touch, key
// or scroll, and every 15 seconds while a click or caller is running. Ten
// minutes with none of that counts as away: the gap isn't counted, and the
// next touch starts a new sitting. Blocks are timed from the end of the last
// block in the sitting (or the sitting's start) to when you save, so they
// cover the whole sitting with no gaps.

export const AFK_MS = 10 * 60 * 1000;
const KEY = 'gph:activity';

export function createActivity({ today, afkMs = AFK_MS }) {
  const fresh = () => ({ date: today(), activeMs: 0, last: null, sittingStart: null, lastBlockEnd: null });
  let st;
  try { st = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { st = fresh(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* no storage here */ } };
  const roll = () => { if (st.date !== today()) st = { ...fresh(), last: st.last, sittingStart: st.sittingStart, lastBlockEnd: st.lastBlockEnd }; };
  const away = (now = Date.now()) => st.last == null || now - st.last > afkMs;

  return {
    away,
    touch(now = Date.now()) {
      roll();
      if (!away(now)) st.activeMs += now - st.last;
      else { st.sittingStart = now; st.lastBlockEnd = null; }
      st.last = now;
      save();
    },
    // practice time today, counting up while you're here
    liveMs(now = Date.now()) { roll(); return st.activeMs + (away(now) ? 0 : now - st.last); },
    // when the block being saved now began
    blockStart(now = Date.now()) {
      if (away(now) || st.sittingStart == null) return now;
      return Math.max(st.lastBlockEnd ?? st.sittingStart, st.sittingStart);
    },
    blockSaved(end) { st.lastBlockEnd = end; save(); },
    sittingStart: () => st.sittingStart,
  };
}
