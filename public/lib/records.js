// The practice log, record format v3. Every datapoint is its own line item,
// so time on task, sessions, families and single skills can all be charted
// over time. Three kinds:
//
//   block    one run of one exercise block
//            {v:3, k:'block', id, session, date, block, ex, fam, start, end, sec, src, bpm?, beats?, bars?}
//   obs      one datapoint for one skill (a note call, a chord pair, a tempo mark)
//            {v:3, k:'obs', id, session, date, t, block, ex, a, fam, hit? | value? & unit? | rate?, bpm?, s, src}
//   session  time the player logged with the timer or by hand
//            {v:3, k:'session', id, session, date, start, end, minutes, src}
//
// t/start/end are ISO timestamps; date is the player's local calendar day.
// s is the 0..1 score at the time it was recorded (raw fields stay the
// source of truth: scores are recomputed from them).
// src: 'live' (recorded as it happened), 'migrated' (converted from an older
// format, timings inferred), 'import-v1' (best guess from the first version).

import { scoreOf } from './mastery.js';

export const V = 3;

export function uid() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch { /* fall through */ }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// Raw result fields for one observation, by the skill's scoring kind.
function rawFields(atom, o) {
  const out = {};
  if (o.hit != null) out.hit = o.hit ? 1 : 0;
  else if (atom?.kind === 'hit' && (o.s === 0 || o.s === 1)) out.hit = o.s;
  if (o.v != null) out.value = o.v;
  if (o.value != null) out.value = o.value;
  if (out.value != null && atom?.unit && atom.unit !== 'none') out.unit = atom.unit;
  if (o.r) out.rate = o.r;
  if (o.rate) out.rate = o.rate;
  return out;
}

// Records for one finished block: the block itself plus one obs per datapoint.
export function blockRecords({ cat, session, date, block, ex, fam, start, end, obs, meta = {}, src = 'live', ids }) {
  const startIso = new Date(start).toISOString();
  const endIso = new Date(end).toISOString();
  const b = {
    v: V, k: 'block', id: ids?.block || uid(), session, date, block, ex, fam,
    start: startIso, end: endIso, sec: Math.max(0, Math.round((new Date(end) - new Date(start)) / 1000)), src,
  };
  for (const k of ['bpm', 'beats', 'bars', 'mode', 'startGuessed']) if (meta[k] != null) b[k] = meta[k];
  const recs = [b];
  obs.forEach((o, i) => {
    const atom = cat.atoms.get(o.a);
    const raw = rawFields(atom, o);
    const r = {
      v: V, k: 'obs', id: ids?.obs?.(i) || uid(), session, date, t: new Date(o.t || end).toISOString(),
      block, ex, a: o.a, fam: atom?.family || fam, ...raw,
      s: atom ? Math.round(scoreOf(atom, { ...o, ...raw }) * 1000) / 1000 : (o.s ?? null), src,
    };
    if (o.bpm ?? meta.bpm) r.bpm = o.bpm ?? meta.bpm;
    if (meta.mode) r.mode = meta.mode; // 'tap': answered on the screen, not played
    if (o.ms != null) r.ms = o.ms; // time to answer
    recs.push(r);
  });
  return recs;
}

export function sessionRecord({ session, date, start, end, minutes, src = 'live', id }) {
  return {
    v: V, k: 'session', id: id || uid(), session, date,
    start: new Date(start).toISOString(), end: new Date(end).toISOString(), minutes, src,
  };
}

// ----------------------------------------------------- reading old data ---
// Older entries were one event per block ({t, date, block, ex, obs[...]}) or
// {type:'session', minutes}. They convert to v3 with deterministic ids, so a
// converted copy and the original never count twice.

const famOf = (cat, blockId) => cat.atoms.get(blockId)?.family || blockId.split(':')[0];

export function guessSeconds(ev) {
  const n = ev.obs?.length || 0;
  const bpm = ev.bpm || 60;
  if (ev.ex === 'note-finder' || ev.ex === 'chord-finder') return Math.round(((1 + 2 * n) * (ev.beats || 4) * 60) / bpm) + 20;
  if (ev.ex === 'key-caller') return Math.round((n * (1 + 2 * 4 * (ev.barsPerChord || 2)) * 4 * 60) / (ev.bpm || 80)) + 20;
  if (ev.ex === 'changes') return n * 80;
  return 240;
}

// A correction is a copy of a record with the same id and a higher `rev`
// (kept in a doc of its own), so it wins however the docs are read back.
export function normalize(raw, cat) {
  const out = [];
  const seen = new Map(); // id -> index in out
  const push = (r) => {
    if (!r?.id) return;
    if (seen.has(r.id)) {
      const i = seen.get(r.id);
      if ((r.rev || 0) > (out[i].rev || 0)) out[i] = r;
      return;
    }
    seen.set(r.id, out.length);
    out.push(r);
  };
  const old = [];
  for (const r of raw) {
    if (r && r.v === V) push(r);
    else if (r && r.date) old.push(r);
  }
  // Old events: each day's events in time order; a block started where the
  // previous one ended (if within 45 minutes), else its guessed length earlier.
  old.sort((a, b) => (a.t < b.t ? -1 : 1));
  let prevEnd = null;
  let prevDate = null;
  for (const ev of old) {
    const end = new Date(ev.t).getTime();
    if (ev.type === 'session') {
      const id = `m:${ev.t}:session`;
      push(sessionRecord({ id, session: `m:${ev.date}`, date: ev.date, start: end - (ev.minutes || 0) * 60000, end, minutes: ev.minutes || 0, src: 'migrated' }));
      continue;
    }
    if (!ev.obs?.length || !ev.block) continue;
    const guess = guessSeconds(ev) * 1000;
    const start = prevDate === ev.date && prevEnd != null && end - prevEnd < 45 * 60000 && end - prevEnd > 0 ? prevEnd : end - guess;
    prevEnd = end;
    prevDate = ev.date;
    const span = Math.max(1, end - start);
    const obs = ev.obs.map((o, i) => ({ ...o, t: start + ((i + 1) * span) / (ev.obs.length + 1) }));
    const src = ev.ex === 'import-v1' ? 'import-v1' : 'migrated';
    const recs = blockRecords({
      cat, session: `m:${ev.date}`, date: ev.date, block: ev.block, ex: ev.ex, fam: famOf(cat, ev.block),
      start, end, obs, meta: { bpm: ev.bpm, beats: ev.beats, bars: ev.barsPerChord }, src,
      ids: { block: `m:${ev.t}:${ev.block}`, obs: (i) => `m:${ev.t}:${ev.block}:${i}` },
    });
    recs.forEach(push);
  }
  return out.sort((a, b) => ((a.t || a.start) < (b.t || b.start) ? -1 : 1));
}
