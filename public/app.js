// Practice hub v2. Views: #today, #progress, #reference, #plan, #settings.

import { buildCatalog, familyAtoms } from './lib/skills.js';
import { replay, status, chordRollup } from './lib/mastery.js';
import { buildSession, currentWeek, unlockedTags } from './lib/generator.js';
import { normalize, blockRecords, sessionRecord, uid } from './lib/records.js';
import { practiceCalendar, streaks } from './lib/calendar.js';
import { changeCharts, drillTiles } from './lib/charts.js';
import { openStorage } from './lib/storage.js';
import { chordBox, fretboard, scaleDiagram, rich, installPopover, heatColor, rhythmGrid, linkList } from './lib/diagrams.js';
import { h, openCaller, openKeyCaller, changesPanel, drillPanel, stopActive, stopOrphans, isPlaying } from './lib/exercises.js';
import { createClock, FORGET_MS } from './lib/activity.js';
import { localToday, isDate, addDays, diffDays } from './lib/dates.js';
import * as T from './lib/theory.js';

const $app = document.getElementById('app');
const S = { records: [], settings: {}, again: new Set(), pending: false, refTab: 'chords', refRoot: 'G', scale: 'minpent-1', scaleRoot: 'A' };

const VIEWS = { today: viewToday, progress: viewProgress, reference: viewReference, plan: viewPlan, settings: viewSettings };
const STATUS_LABEL = { new: 'new', learning: 'learning', solid: 'solid', mastered: 'mastered' };

boot();

async function boot() {
  try {
    const get = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); });
    const [catalog, plan] = await Promise.all([get('curriculum/catalog.json'), get('curriculum/plan.json')]);
    S.cat = buildCatalog(catalog);
    S.plan = plan;
    installPopover(() => S.cat);
    $app.replaceChildren(h('p', { class: 'muted center' }, 'Opening your practice log…'));
    S.store = await openStorage();
    await loadData();
    S.store.subscribe((raw) => {
      S.records = normalize(raw, S.cat);
      seedClock();
      if (document.querySelector('.overlay') || document.activeElement?.matches('input, select')) S.pending = true;
      else render(true);
    });
    window.addEventListener('hashchange', () => render());
    watchActivity();
    render();
  } catch (err) {
    showError(err);
  }
}

async function loadData() {
  try {
    const d = await S.store.load();
    S.records = normalize(d.events || [], S.cat);
    S.settings = d.settings || {};
  } catch (err) {
    throw new Error(`Couldn't reach your saved practice data yet (${err.message}). Check the connection and reload.`);
  }
}

function showError(err) {
  $app.replaceChildren(h('div', { class: 'card error' }, h('strong', {}, 'Something went wrong. '), err.message || String(err)));
}

function viewName() {
  const n = location.hash.replace('#', '');
  return VIEWS[n] ? n : 'today';
}

function render(keepScroll) {
  const y = window.scrollY;
  S.pending = false;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${viewName()}`));
  try {
    if (!S.settings.startDate && viewName() !== 'settings') return viewSetup();
    VIEWS[viewName()]();
  } catch (err) {
    console.error(err);
    showError(err);
  }
  window.scrollTo(0, keepScroll ? y : 0);
  stopOrphans(); // a click whose block was saved or left behind stops with it
}

// ---------------------------------------------------------------- clock ---
// Practice time: Start and Stop are yours, and starting an exercise starts it
// too. It counts whether or not you touch anything. Forgotten (20 minutes
// with no touch, key, scroll, click or caller), it stops itself and takes
// back the time since your last interaction.

const clock = createClock({
  today: localToday,
  onStop: ({ date, minutes }) => { if (S.store && minutes > 0) logClock(date, minutes); },
});
try { localStorage.removeItem('gph:activity'); } catch { /* fine */ }
const clockText = (ms) => {
  const s = Math.floor(ms / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(s % 60).padStart(2, '0')}`;
};
const timeOf = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// the day's total so far, as a session record (the latest per day counts)
async function logClock(date, minutes) {
  const end = Date.now();
  const rec = sessionRecord({ session: sessionId(date), date, start: clock.sittingStart() ?? end, end, minutes, src: 'timer' });
  S.records.push(rec);
  try { await S.store.append([rec]); } catch { /* kept on the page */ }
}

// a clock that's new on this device carries on from what's already saved for today
function seedClock() {
  const today = localToday();
  const saved = Math.max(0, ...S.records.filter((r) => r.k === 'session' && r.date === today && r.src !== 'manual').map((r) => r.minutes || 0));
  clock.seed(today, saved * 60000);
}

function watchActivity() {
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(ev, () => clock.touch(), { capture: true, passive: true });
  }
  window.addEventListener('gph:began', () => { clock.start(); clock.touch(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && clock.running()) logClock(localToday(), Math.round(clock.liveMs() / 60000));
  });
  seedClock();
  // the live clock: above the menu on every page while it runs, and on Today's timer card
  const pill = h('a', { class: 'live', href: '#today', role: 'timer', 'aria-live': 'off', hidden: true, title: 'Practice time today' });
  document.querySelector('nav').append(pill);
  let ticks = 0;
  let wasRunning = clock.running();
  setInterval(() => {
    if (isPlaying() && ++ticks % 15 === 0) clock.touch(); // playing along with the click counts
    clock.check();
    const running = clock.running();
    const text = clockText(clock.liveMs());
    pill.hidden = !running;
    pill.textContent = `● ${text}`;
    for (const el of document.querySelectorAll('[data-live-clock]')) el.textContent = text;
    if (running !== wasRunning) { wasRunning = running; if (viewName() === 'today' && !document.querySelector('.overlay')) render(true); }
  }, 1000);
}

function toast(msg, bad) {
  const t = h('div', { class: `toast${bad ? ' bad' : ''}`, role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 6000 : 1800);
}

// A sitting: blocks on this device less than two hours apart share a session id.
function sessionId(date) {
  const key = 'gph:session';
  let cur = S.session;
  try { cur = JSON.parse(localStorage.getItem(key)) || cur; } catch { /* no storage here */ }
  const now = Date.now();
  if (!cur || cur.date !== date || now - cur.last > 2 * 3600 * 1000) cur = { id: `${date}-${uid().slice(0, 8)}`, date };
  cur.last = now;
  S.session = cur;
  try { localStorage.setItem(key, JSON.stringify(cur)); } catch { /* fine */ }
  return cur.id;
}

// Save one finished block: a block record plus one record per datapoint.
// A block runs from the end of the previous one in this sitting (or the
// sitting's start) to when you save it: from when you start to when you stop,
// unless you were away for 10 minutes or more.
async function record(b, obs, meta = {}) {
  stopActive();
  const end = Math.max(meta.end || 0, Date.now());
  clock.touch(end);
  let start = clock.blockStart(end);
  // came back after being away and marked straight away: the time is unknown, so guess it
  const guessed = end - start < 20000 && (b.exercise === 'drill' || b.exercise === 'extra');
  if (guessed) start = end - (b.est || 3) * 60000;
  clock.blockSaved(end);
  const date = localToday();
  const { start: _s, end: _e, ...rest } = meta;
  const recs = blockRecords({
    cat: S.cat, session: sessionId(date), date, block: b.id, ex: b.exercise, fam: b.family,
    start, end, obs: obs.map((o) => ({ ...o, t: o.t || end })),
    meta: { ...rest, ...(guessed ? { startGuessed: true } : {}) },
  });
  // today's practice time so far, from the clock
  const minutes = Math.round(clock.liveMs(end) / 60000);
  if (minutes > 0) recs.push(sessionRecord({ session: sessionId(date), date, start: clock.sittingStart() ?? start, end, minutes, src: 'timer' }));
  S.records.push(...recs);
  S.again.delete(b.id);
  render(true);
  try {
    await S.store.append(recs);
    toast('Saved');
  } catch (err) {
    toast(`Couldn't save to storage (${err?.message || err?.code || 'error'}). It's kept on this page until reload.`, true);
  }
}

async function saveSettings(patch) {
  S.settings = { ...S.settings, ...patch };
  await S.store.saveSettings(S.settings);
}

const niceDate = (d, o = { weekday: 'long', month: 'short', day: 'numeric' }) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, o);
const pct = (m) => (m == null ? '—' : `${Math.round(m * 100)}%`);

// ------------------------------------------------------------------ setup ---

function viewSetup() {
  const input = h('input', { type: 'date', value: localToday() });
  $app.replaceChildren(h('div', { class: 'card setup' },
    h('h1', {}, 'Practice hub'),
    h('p', {}, 'Every session is built from your scores: the most common skills you haven’t settled yet, with new ones added as earlier ones stick.'),
    h('label', { class: 'field' }, h('span', {}, 'Day one'), input),
    h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      await saveSettings({ startDate: input.value });
      render();
    } }, 'Start'),
    h('p', { class: 'muted small' }, S.store.label)));
}

// ------------------------------------------------------------------ today ---

function viewToday() {
  const today = localToday();
  const sess = buildSession({ cat: S.cat, plan: S.plan, settings: S.settings, records: S.records, today, kind: S.kindOverride?.[today] });
  S.states = sess.states;
  const w = sess.weekPlan;

  const parts = [
    h('header', { class: 'page-head' },
      h('h1', {}, niceDate(today)),
      h('div', { class: 'sub' }, `${sess.kind === 'weekend' ? 'Weekend session' : 'Daily session'} · core about ${sess.minutesPlanned} min, ${sess.minutesAll} min with extras`),
      h('div', { class: 'week' }, `Week ${sess.week}: ${w.title}`),
      h('p', { class: 'focus' }, w.focus)),
  ];
  if (S.store.warning) parts.push(h('div', { class: 'note warn' }, S.store.warning));
  parts.push(sessionTimer(today));

  const sharePct = Math.round(sess.share * 100);
  const floorPct = Math.round(sess.rules.newShare * 100);
  parts.push(h('p', { class: 'muted small' }, `Most urgent first: whatever has waited longest and needs the most work. `,
    sharePct > floorPct
      ? `Today up to ${sharePct}% of the core can be new or still-challenging material, because ${Math.round(sess.knownFill * 100)}% of it can be filled with things you already play well. That tightens toward ${floorPct}% as more of it is under your fingers. Anything you ace on arrival counts as known.`
      : `New and still-challenging material is held to ${floorPct}% of the core; the rest is things you already play well. Anything you ace on arrival counts as known. Mastered skills still come back, just rarely.`));
  let shownCut = false;
  sess.blocks.forEach((b, i) => {
    if (!b.core && !shownCut) {
      shownCut = true;
      parts.push(h('div', { class: 'core-cut' }, h('span', {}, `That's the core ${sess.minutesPlanned} minutes. More if you have time, still most urgent first:`)));
    }
    parts.push(blockCard(b, i + 1));
  });

  const song = (S.cat.raw.songs || []).find((s) => s.week === sess.week);
  if (w.listening?.length || song) {
    parts.push(h('section', { class: 'card' }, h('h2', {}, 'This week’s listening'),
      ...(w.listening || []).map((l) => h('p', {}, h('a', { href: l.link, target: '_blank', rel: 'noopener' }, `${l.track} · ${l.artist}`), h('br'), h('span', { class: 'muted' }, l.listenFor))),
      song ? h('p', { class: 'small' }, h('strong', {}, 'Song of the week (weekend session): '), `${song.title} · ${song.artist}. `, h('span', { class: 'muted' }, song.teaches)) : null));
  }
  if (sess.kind === 'weekend') {
    parts.push(h('p', { class: 'center' }, h('button', { class: 'link', type: 'button', onclick: () => { S.kindOverride = { [today]: 'daily' }; render(); } }, 'Short on time? Do a regular 20-minute session instead.')));
  }
  $app.replaceChildren(...parts);
}

// The reference card a skill chip opens: the chord shape, the note on the
// neck, the two chords of a pair, the progression in its key, the pattern.
function refFor(a) {
  if (!a) return null;
  if (a.family === 'chords') return `chord:${a.voicing}`;
  if (a.family === 'notes') return `note:${a.pc}@${a.string}`;
  if (a.family === 'changes') return `pair:${a.pair.join('~')}`;
  if (a.family === 'progs') return `prog:${a.prog}@${a.key}`;
  return a.drill ? `drill:${a.id}` : null;
}

// Chord shapes, as a group label for the chips and as a phrase for the text.
const SHAPE_GROUP = {
  'chords:power6': ['Power chords, root on low E', '[[term:power-chord|power chords]] with the root on the low E string'],
  'chords:power5': ['Power chords, root on A', '[[term:power-chord|power chords]] with the root on the A string'],
  'chords:E-major': ['E-shape barre chords, root on low E', '[[term:e-shape|E-shape]] barre chords, root on the low E string'],
  'chords:E-minor': ['Minor E-shape barre chords, root on low E', 'minor [[term:e-shape|E-shape]] barre chords, root on the low E string'],
  'chords:A-major': ['A-shape barre chords, root on A', '[[term:a-shape|A-shape]] barre chords, root on the A string'],
  'chords:A-minor': ['Minor A-shape barre chords, root on A', 'minor [[term:a-shape|A-shape]] barre chords, root on the A string'],
  'chords:E-dom7': ['7th chords, E shape, root on low E', '[[term:dominant-7th|7th]] chords in the E shape, root on the low E string'],
  'chords:A-dom7': ['7th chords, A shape, root on A', '[[term:dominant-7th|7th]] chords in the A shape, root on the A string'],
};
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

function skillChip(f) {
  const ref = refFor(S.cat.atoms.get(f.id));
  return h(ref ? 'button' : 'span', {
    type: ref ? 'button' : null, class: `sk ${f.fresh ? 'fresh' : f.status}${ref ? ' sk-ref' : ''}`, 'data-ref': ref,
    title: `${f.label}: ${f.fresh ? 'new today' : STATUS_LABEL[f.status]}${f.due ? ', due for review' : ''}${f.m != null ? ' · ' + pct(f.m) : ''}${ref ? '. Tap for the reference.' : ''}`,
  }, f.fresh ? '★ ' : f.due && (f.status === 'solid' || f.status === 'mastered') ? '↻ ' : '', T.pretty(f.short));
}

function focusRow(b) {
  if (!b.focus.length) return null;
  const shown = b.focus.slice(0, b.family === 'chords' ? 12 : 8);
  if (b.family !== 'chords') return h('div', { class: 'focus-row' }, ...shown.map(skillChip));
  // chord shapes: one labelled group per shape, so the chips can be just the chord names
  const groups = new Map();
  for (const f of shown) {
    const tag = S.cat.atoms.get(f.id)?.tags[0];
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(f);
  }
  return h('div', { class: 'focus-groups' }, ...[...groups].map(([tag, fs]) =>
    h('div', { class: 'focus-row' }, h('span', { class: 'focus-label' }, `${SHAPE_GROUP[tag]?.[0] || tag}:`), ...fs.map(skillChip))));
}

// What today's chord finder calls, in words: only the shapes it will actually call.
function chordFinderText(b) {
  const atoms = b.calls.map((id) => S.cat.atoms.get(id));
  const tags = [...new Set(atoms.map((a) => a.tags[0]))];
  const strings = [...new Set(atoms.map((a) => S.cat.voicings.get(a.voicing).rootString))];
  const where = strings.length === 1 ? `the ${T.STRING_NAME[strings[0]]} string` : 'the string the call names';
  return `Today: ${andList(tags.map((t) => SHAPE_GROUP[t]?.[1] || t))}. The hub calls a chord; find its root on ${where} and make the shape there before the count runs out. Then it shows you where it was. Tap a chord above for its shape.`;
}

function since(b) {
  if (b.daysSince == null) return b.family === 'apply' ? null : 'not done yet';
  if (b.daysSince <= 1) return null;
  return `last done ${b.daysSince} days ago`;
}

// A new set of calls for a block, from your results so far today: for going
// again right away. Each go gets a fresh shuffle.
function freshCalls(b) {
  S.goes = (S.goes || 0) + 1;
  const today = localToday();
  const sess = buildSession({ cat: S.cat, plan: S.plan, settings: S.settings, records: S.records, today, live: true, seed: `:again${S.goes}` });
  const nb = sess.blocks.find((x) => x.family === b.family && x.calls?.length);
  return nb ? nb.calls : b.calls;
}

function blockCard(b, n) {
  const st = (id) => S.states.get(id);
  const again = S.again.has(b.id);
  // going again on a done block: new calls from today's results
  if (again && b.calls) b = { ...b, calls: (S.againCalls ||= {})[b.id] ||= freshCalls(b) };
  const card = h('article', { class: `card block${b.done ? ' done' : ''}${b.core ? '' : ' extra'}`, id: `b-${b.id.replace(/[^a-z0-9]/gi, '-')}` });
  const note = since(b);
  card.append(h('div', { class: 'block-head' },
    h('span', { class: 'num' }, b.done ? '✓' : n),
    h('h2', {}, b.title),
    h('span', { class: 'badge', title: b.estFrom === 'history' ? 'how long this has actually taken you lately' : 'estimate' }, `~${b.est} min`)),
    ...(note && !b.done ? [h('div', { class: 'muted small since' }, note)] : []));

  if (b.done && !again) {
    card.append(resultSummary(b), h('button', { class: 'link', type: 'button', onclick: () => { S.again.add(b.id); if (S.againCalls) delete S.againCalls[b.id]; render(true); } }, b.calls ? 'Go again with new calls' : 'Do it again'));
    return card;
  }

  const fr = focusRow(b);
  if (fr) card.append(fr);
  const save = (obs, meta) => record(b, obs, meta);

  if (b.exercise === 'note-finder' || b.exercise === 'chord-finder') {
    card.append(
      h('p', { class: 'detail' }, b.family === 'notes'
        ? 'The hub calls a note and lights up its string. Find it within the count, then it shows you where it is. ★ marks notes that are new today; the rest come back until they stick.'
        : rich(chordFinderText(b), S.cat)),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openCaller({ block: b, cat: S.cat, onSave: save, nextCalls: () => freshCalls(b) }) }, `Start: ${b.calls.length} calls`));
  } else if (b.exercise === 'key-caller') {
    card.append(
      h('p', { class: 'detail' }, rich('The game. A key and a progression in [[term:roman-numerals]], a [[term:count-in]], and a bass note on each change. Come in by bar 2.', S.cat)),
      h('p', { class: 'small' }, h('strong', {}, 'Rounds: '), b.calls.map((id) => T.pretty(S.cat.atoms.get(id).short)).join(' · ')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openKeyCaller({ block: b, cat: S.cat, onSave: save, nextCalls: () => freshCalls(b) }) }, 'Play the game'));
  } else if (b.exercise === 'changes') {
    card.append(changesPanel({ block: b, cat: S.cat, states: S.states, onSave: save }));
  } else {
    const atom = S.cat.atoms.get(b.atoms[0]);
    card.append(drillPanel({ atom, cat: S.cat, st: st(atom.id), onSave: save }));
  }
  return card;
}

function resultSummary(b) {
  const obs = b.results;
  const lab = (a) => T.pretty(S.cat.atoms.get(a)?.short || a);
  if (b.exercise === 'note-finder' || b.exercise === 'chord-finder' || b.exercise === 'key-caller') {
    const got = obs.filter((o) => o.hit === 1).length;
    const missed = [...new Set(obs.filter((o) => o.hit === 0).map((o) => lab(o.a)))];
    return h('p', { class: 'summary' }, `Got ${got} of ${obs.length}.`, missed.length ? ` Missed: ${missed.join(', ')}.` : ' Clean sweep.');
  }
  if (b.exercise === 'changes') return h('p', { class: 'summary' }, obs.map((o) => `${lab(o.a)}: ${o.value}`).join(' · '));
  return h('p', { class: 'summary' }, obs.map((o) => `${o.rate || ''}${o.value != null ? ` at ${o.value}` : ''}`).join(' · '));
}

function sessionTimer(today) {
  const manualRecs = S.records.filter((r) => r.k === 'session' && r.date === today && r.src === 'manual');
  const manualNow = manualRecs.length ? manualRecs.reduce((a, b) => (a.end > b.end ? a : b)).minutes : null;
  const manual = h('input', { type: 'number', min: 0, max: 600, inputmode: 'numeric', placeholder: 'min', 'aria-label': 'Total minutes today' });
  const save = h('button', { class: 'btn ghost', type: 'button' }, 'Save');
  save.onclick = async () => {
    if (manual.value === '') return;
    const minutes = Number(manual.value);
    const end = Date.now();
    const rec = sessionRecord({ session: sessionId(today), date: today, start: end - minutes * 60000, end, minutes, src: 'manual' });
    S.records.push(rec);
    render(true);
    try { await S.store.append([rec]); toast(`Today: ${minutes} min`); } catch { toast('Couldn’t save the time.', true); }
  };
  const running = clock.running();
  const toggle = h('button', { class: `btn ${running ? '' : 'primary'} clock-btn`, type: 'button' }, running ? 'Stop' : 'Start');
  toggle.onclick = () => { if (clock.running()) clock.stop(); else clock.start(); render(true); };
  const forgot = clock.forgotAt();
  const state = running ? 'practice time today, counting'
    : forgot ? `Stopped itself: nothing for ${FORGET_MS / 60000} minutes after ${timeOf(forgot)}, so the time after that isn't counted.`
      : 'practice time today, stopped';
  return h('div', { class: 'card timer-card' },
    h('div', { class: 'row wrap' },
      h('span', { class: 'clock', 'data-live-clock': '' }, clockText(clock.liveMs())), toggle,
      h('span', { class: 'muted small' }, state)),
    h('details', { class: 'small' }, h('summary', {}, 'Practised away from the hub, or the clock is off?'),
      h('div', { class: 'row wrap' }, h('label', { class: 'val' }, manual, h('span', {}, 'minutes in total today')), save,
        manualNow != null ? h('span', { class: 'muted small' }, `You set today to ${manualNow} min`) : null),
      h('p', { class: 'muted small' }, `Start and Stop are yours, and starting an exercise starts the clock. It counts whether or not you touch anything. If you forget it, after ${FORGET_MS / 60000} minutes with no taps, keys or a click running it stops itself and takes back the time since your last tap. A total you type here is today's time.`)));
}

// --------------------------------------------------------------- progress ---

function viewProgress() {
  const today = localToday();
  const states = replay(S.cat, S.records, addDays(today, 1));
  const week = currentWeek(S.plan, S.settings, S.records, today);
  const tags = unlockedTags(S.plan, week);
  const stOf = (id) => states.get(id);
  const famStats = (fam) => {
    const atoms = familyAtoms(S.cat, fam);
    const c = { learning: 0, solid: 0, mastered: 0 };
    for (const a of atoms) { const s = status(stOf(a.id), a); if (s !== 'new') c[s]++; }
    const top = atoms.filter((a) => a.tags.some((t) => tags.has(t))).slice(0, 20);
    const settled = top.filter((a) => ['solid', 'mastered'].includes(status(stOf(a.id), a))).length;
    return { ...c, top: top.length, settled };
  };

  const famRow = (fam, title) => {
    const s = famStats(fam);
    return h('tr', {}, h('td', {}, title), h('td', {}, s.learning), h('td', {}, s.solid), h('td', {}, s.mastered),
      h('td', {}, h('span', { class: 'bar' }, h('span', { style: `width:${s.top ? (100 * s.settled) / s.top : 0}%` })), ` ${s.settled}/${s.top}`));
  };

  // notes heatmap on the neck
  const noteHeat = (s, f) => {
    const p = (T.OPEN_PC[s] + f) % 12;
    const a = S.cat.atoms.get(`note:${T.ASCII[p]}@${s}`);
    const st = stOf(a.id);
    return { v: st ? st.m : null, label: T.sharpName(p), title: `${a.label}: ${st ? `${pct(st.m)} over ${st.n} calls` : 'not started'}` };
  };

  // chord shapes grid
  const shapes = [['power6', '5', 'Power, root E'], ['power5', '5', 'Power, root A'], ['E-major', 'E', 'E-shape'], ['A-major', 'A', 'A-shape'], ['E-minor', 'E', 'E-shape m'], ['A-minor', 'A', 'A-shape m'], ['E-dom7', 'E', 'E-shape 7'], ['A-dom7', 'A', 'A-shape 7']];
  const chordGrid = h('div', { class: 'scroll' }, h('table', { class: 'heat' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Shape'), ...T.MAJOR_NAMES.map((n) => h('th', {}, T.pretty(n))))),
    h('tbody', {}, ...shapes.map(([tag, key, label]) => h('tr', {}, h('td', {}, label), ...Array.from({ length: 12 }, (_, root) => {
      const v = [...S.cat.voicings.values()].find((x) => x.shapeTag === `chords:${tag}` && x.root === root);
      const st = v && stOf(`chord:${v.id}`);
      return h('td', { class: st ? 'cell' : 'cell none', style: `background:${heatColor(st ? st.m : null)}`, title: v ? `${v.name} ${v.label}: ${st ? pct(st.m) : 'not started'}` : '' }, st ? pct(st.m) : v ? v.name : '');
    }))))));

  // changes: a triangle per key; tap a cell for its numbers
  const roll = chordRollup(S.cat, states);
  const pairDetail = h('p', { class: 'small cal-detail' }, 'Changes per minute. Tap a cell for details.');
  const triCharts = changeCharts({
    cat: S.cat, plan: S.plan, states, tags,
    onPick: (text, cell) => {
      $app.querySelectorAll('.tri-cell.picked').forEach((c) => c.classList.remove('picked'));
      cell.classList.add('picked');
      pairDetail.textContent = text;
    },
  });

  // key caller grid
  const progIds = [...S.cat.progressions.keys()];
  const keyGrid = h('div', { class: 'scroll' }, h('table', { class: 'heat' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Progression'), ...Array.from({ length: 12 }, (_, k) => h('th', {}, T.pretty(T.MAJOR_NAMES[k]))))),
    h('tbody', {}, ...progIds.map((pid) => {
      const prog = S.cat.progressions.get(pid);
      const names = prog.mode === 'minor' ? T.MINOR_NAMES : T.MAJOR_NAMES;
      return h('tr', {}, h('td', {}, prog.name), ...Array.from({ length: 12 }, (_, k) => {
        const st = stOf(`prog:${pid}@${names[k]}`);
        return h('td', { class: st ? 'cell' : 'cell none', style: `background:${heatColor(st ? st.m : null)}`, title: st ? `${pct(st.m)} over ${st.n} rounds` : 'not started' }, st ? pct(st.m) : '·');
      }));
    }))));

  const tiles = drillTiles({ cat: S.cat, states, tags, today });

  const table = (heads, rows, cls = '') => rows.length
    ? h('div', { class: 'scroll' }, h('table', { class: cls }, h('thead', {}, h('tr', {}, ...heads.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)))
    : h('p', { class: 'muted' }, 'Nothing logged yet.');

  $app.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', {}, 'Progress'), h('p', { class: 'muted' }, `Week ${week} of the plan. Settled = solid or mastered. Colors run red (struggling) to green (mastered); grey is not started.`)),
    calendarCard(today),
    h('section', { class: 'card' }, h('h2', {}, 'Overview'),
      table(['Family', 'Learning', 'Solid', 'Mastered', 'Top 20 settled'], [
        famRow('notes', 'Notes'), famRow('chords', 'Chord shapes'), famRow('changes', 'Changes'), famRow('progs', 'Progressions × keys'), famRow('tech', 'Technique'), famRow('grips', 'Progression grips'), famRow('scales', 'Scales'), famRow('songs', 'Songs')])),
    h('section', { class: 'card' }, h('h2', {}, 'Notes on the neck'), h('div', { class: 'neck' }, fretboard({ from: 0, to: 12, heat: noteHeat })), legend('the note finder')),
    h('section', { class: 'card' }, h('h2', {}, 'Chord shapes by root'), chordGrid, legend('the chord finder')),
    h('section', { class: 'card' }, h('h2', {}, 'Chord changes'),
      h('p', { class: 'muted small' }, 'One triangle per key; its relative minor shares it. Chords run down the diagonal, and each cell is the pair where its row and column meet, in clean changes per minute. Keys appear and grow as pairs come into your lessons. Neighbouring keys share chords, so a pair can show in two keys with the same number.'),
      triCharts.length ? h('div', { class: 'tri-charts' }, ...triCharts) : h('p', { class: 'muted' }, 'Nothing yet: your first pairs show up here after the first chord changes block.'),
      pairDetail,
      roll.length ? h('p', {}, h('strong', {}, 'Slowest chords: '), roll.slice(0, 3).map((r) => `${S.cat.voicings.get(r.voicing).name} (avg ${Math.round(r.avg)}/min over ${r.values.length} pair${r.values.length > 1 ? 's' : ''})`).join(' · ')) : null,
      legend('the chord changes'), h('p', { class: 'muted small' }, '“next” is in line to start; an empty cell is a pair the plan doesn’t drill.')),
    h('section', { class: 'card' }, h('h2', {}, 'Key caller: progressions × keys'), keyGrid, legend('the key caller')),
    h('section', { class: 'card' }, h('h2', {}, 'Technique, grips, scales and songs'),
      h('p', { class: 'muted small' }, 'This week’s drills and everything you’ve started. The bar runs from the starting tempo to the goal, filled to your best; the dots are your marks, oldest first; the line is your tempo by day.'),
      ...tiles, legend('these drills')),
  );
}

// GitHub-style: a square per day, greener for more practice time.
function calendarCard(today) {
  const goal = S.settings.dailyMinutes ?? 20;
  const detail = h('p', { class: 'small cal-detail' }, 'Tap a day for details.');
  const { el, labels, days, first } = practiceCalendar({
    records: S.records, today, goal, startDate: S.settings.startDate,
    onPick: (d, x, text) => {
      el.querySelectorAll('.picked').forEach((r) => r.classList.remove('picked'));
      el.querySelector(`[data-date="${d}"]`)?.classList.add('picked');
      const fams = x ? [...x.fams].map((f) => S.plan.families[f]?.title || f) : [];
      detail.textContent = fams.length ? `${text}. ${fams.join(', ')}.` : text;
    },
  });
  const active = [...days.values()].filter((x) => x.minutes || x.points);
  const total = active.reduce((s, x) => s + x.minutes, 0);
  // per day counts every calendar day since you started; today only once you've practised
  const practisedToday = !!(days.get(today)?.minutes || days.get(today)?.points);
  const calendarDays = Math.max(1, diffDays(first, today) + (practisedToday ? 1 : 0));
  const st = streaks(days, today);
  const mins = (m) => (m >= 120 ? `${(m / 60).toFixed(1)} h` : `${Math.round(m)} min`);
  const stat = (value, label) => h('div', {}, h('b', {}, value), h('span', {}, label));
  const scroller = h('div', { class: 'scroll cal-scroll' }, el);
  requestAnimationFrame(() => { scroller.scrollLeft = scroller.scrollWidth; });
  const sq = (lvl) => h('span', { class: 'sq', style: `background:${lvl ? `var(--cal${lvl})` : 'var(--heat-none)'}` });
  return h('section', { class: 'card' }, h('h2', {}, 'Practice days'),
    h('div', { class: 'cal-stats' },
      stat(mins(total), 'in total'),
      stat(mins(total / calendarDays), 'average a day'),
      stat(active.length ? mins(total / active.length) : '—', 'average a practice day'),
      stat(active.length, active.length === 1 ? 'day practised' : 'days practised'),
      stat(`${st.current} day${st.current === 1 ? '' : 's'}`, 'current streak'),
      stat(`${st.longest} day${st.longest === 1 ? '' : 's'}`, 'longest streak')),
    h('div', { class: 'cal-row' }, labels, scroller),
    h('div', { class: 'cal-legend', title: `Under ${goal / 2} min, ${goal / 2}–${goal}, ${goal}–${goal * 2}, ${goal * 2}+ (your daily goal is ${goal})` },
      'Less', sq(0), sq(1), sq(2), sq(3), sq(4), 'More',
      h('span', {}, ` · under ${goal / 2} min, ${goal / 2}–${goal}, ${goal}–${goal * 2}, ${goal * 2}+`)),
    detail);
}

function legend(source) {
  const sw = (v, label) => h('span', { class: 'lg' }, h('span', { class: 'sw', style: `background:${heatColor(v)}` }), label);
  return h('div', { class: 'legend' }, sw(null, 'not started'), sw(0.1, 'struggling'), sw(0.65, 'learning'), sw(0.86, 'solid'), sw(1, 'mastered'),
    h('span', { class: 'muted' }, `Fills in as you do ${source}.`));
}

// -------------------------------------------------------------- reference ---

function viewReference() {
  const tabs = [['chords', 'Open chords'], ['shapes', 'Movable shapes'], ['scales', 'Scales'], ['rhythms', 'Rhythms'], ['terms', 'Terms']];
  const tabRow = h('div', { class: 'tabs', role: 'tablist' }, ...tabs.map(([id, label]) =>
    h('button', { type: 'button', role: 'tab', class: S.refTab === id ? 'tab on' : 'tab', 'aria-selected': String(S.refTab === id), onclick: () => { S.refTab = id; render(true); } }, label)));
  const body = h('div', {});
  const cardFor = (v) => h('figure', { class: 'refcard' }, chordBox(v, { size: 120 }), h('figcaption', {}, T.tabString(v.frets), v.note ? h('div', { class: 'muted small' }, v.note) : null));

  if (S.refTab === 'chords') {
    const groups = [['Major and minor', (v) => v.kind === 'open' && !/[57]/.test(v.chord) || v.kind === 'rock' || v.kind === 'small'],
      ['Seventh chords', (v) => v.kind === 'open' && v.chord.includes('7')],
      ['Power chords', (v) => (v.kind === 'open' || v.kind === '2n') && /[56]$/.test(v.chord)]];
    for (const [title, test] of groups) {
      body.append(h('h2', {}, title), h('div', { class: 'refgrid' }, ...[...S.cat.voicings.values()].filter((v) => v.open && test(v)).map(cardFor)));
    }
  } else if (S.refTab === 'shapes') {
    const sel = h('select', { 'aria-label': 'Root' }, ...T.MAJOR_NAMES.map((n) => h('option', { value: n }, T.pretty(n))));
    sel.value = S.refRoot;
    sel.onchange = () => { S.refRoot = sel.value; render(true); };
    const root = T.pc(S.refRoot);
    const vs = [...S.cat.voicings.values()].filter((v) => !v.open && v.root === root);
    body.append(h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'Root'), sel)),
      h('p', { class: 'muted' }, rich('Every [[term:e-shape]] has its [[term:root]] on the low E string; every [[term:a-shape]] has it on the A string. Learn where the roots are (that is what the note finder trains) and every chord follows.', S.cat)),
      h('div', { class: 'refgrid' }, ...vs.map((v) => h('figure', { class: 'refcard' }, chordBox(v, { size: 120 }), h('figcaption', {}, v.label, h('div', { class: 'muted small' }, T.tabString(v.frets)))))));
  } else if (S.refTab === 'scales') {
    const sSel = h('select', { 'aria-label': 'Scale' }, ...[...S.cat.scales.values()].map((s) => h('option', { value: s.id }, s.name)));
    sSel.value = S.scale;
    const rSel = h('select', { 'aria-label': 'Key' }, ...T.MINOR_NAMES.map((n) => h('option', { value: n }, T.pretty(n))));
    rSel.value = S.scaleRoot;
    sSel.onchange = () => { S.scale = sSel.value; render(true); };
    rSel.onchange = () => { S.scaleRoot = rSel.value; render(true); };
    body.append(h('div', { class: 'row wrap' }, h('label', { class: 'field' }, h('span', {}, 'Scale'), sSel), h('label', { class: 'field' }, h('span', {}, 'Key'), rSel)),
      h('div', { class: 'neck' }, scaleDiagram(S.cat.scales.get(S.scale), S.scaleRoot)),
      h('p', { class: 'muted' }, 'R marks the root. Move the shape so the R on the low E string sits on your key.'));
  } else if (S.refTab === 'rhythms') {
    body.append(h('p', { class: 'muted' }, '↓ down, ↑ up, · a stroke that misses the strings. Highlighted strokes are accented.'),
      ...[...S.cat.rhythms.values()].map((r) => h('div', { class: 'term' }, h('h3', {}, r.name), rhythmGrid(r), h('p', {}, r.text), r.links?.length ? linkList(r.links) : null)));
  } else {
    body.append(...[...S.cat.terms.values()].sort((a, b) => a.title.localeCompare(b.title)).map((t) =>
      h('div', { class: 'term' }, h('h3', {}, t.title), h('p', {}, t.text), t.links?.length ? linkList(t.links) : null)));
  }
  $app.replaceChildren(h('header', { class: 'page-head' }, h('h1', {}, 'Reference')), tabRow, body);
}

// ------------------------------------------------------------------- plan ---

function tagLabel(tag) {
  const [k, v] = tag.split(/[:@]/);
  if (tag.startsWith('notes@')) return `Notes on the ${T.STRING_NAME[v]} string`;
  if (k === 'chords') return { power6: 'Power chords, root on low E', power5: 'Power chords, root on A', 'E-major': 'E-shape barre chords', 'A-major': 'A-shape barre chords', 'E-minor': 'E-shape minor barre chords', 'A-minor': 'A-shape minor barre chords', 'E-dom7': 'E-shape 7th chords', 'A-dom7': 'A-shape 7th chords' }[v] || tag;
  if (k === 'changes') return { open: 'Open-chord changes', '7ths': 'Seventh-chord changes', F: 'Changes with the small F' }[v] || tag;
  if (k === 'progs') return `${S.cat.progressions.get(v)?.name || v} in every key`;
  return S.cat.atoms.get(tag)?.label || tag;
}

function viewPlan() {
  const week = currentWeek(S.plan, S.settings, S.records, localToday());
  $app.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', {}, S.plan.title),
      h('p', {}, h('strong', {}, '3 months: '), S.plan.goal3),
      h('p', {}, h('strong', {}, '6 months: '), S.plan.goal6),
      h('p', { class: 'muted' }, `The plan steers and your scores decide. A week counts once it has ${S.plan.minActiveDays} practice days, so missed weeks pause the plan instead of breaking it. You're in week ${week}.`)),
    ...S.plan.weeks.map((w) => h('details', { class: 'card week-card', open: w.week === week ? '' : false },
      h('summary', {}, h('strong', {}, `Week ${w.week}: ${w.title}`), w.week === week ? h('span', { class: 'badge now' }, 'now') : null, w.week < week ? h('span', { class: 'badge' }, 'done') : null),
      h('p', {}, w.focus),
      w.unlock?.length ? h('p', { class: 'small' }, h('strong', {}, 'Unlocks: '), w.unlock.map(tagLabel).join(' · ')) : null,
      w.minutes ? h('p', { class: 'small muted' }, 'Daily minutes: ' + Object.entries(w.minutes).map(([f, m]) => `${S.plan.families[f]?.title || f} ${m}`).join(', ')) : null,
      ...(S.cat.raw.songs || []).filter((s) => s.week === w.week).map((s) => h('p', { class: 'small' }, h('strong', {}, 'Song: '), `${s.title} (${s.artist}). `, h('span', { class: 'muted' }, s.teaches))),
      w.songs?.length ? h('p', { class: 'small' }, h('strong', {}, 'Songs to come: '), w.songs.map((s) => `${s.title} (${s.artist})`).join(' · ')) : null)));
}

// --------------------------------------------------------------- settings ---

function viewSettings() {
  const s = S.settings;
  const num = (v, min, max) => h('input', { type: 'number', inputmode: 'numeric', value: v, min, max });
  const start = h('input', { type: 'date', value: s.startDate || '' });
  const daily = num(s.dailyMinutes ?? 20, 5, 120);
  const weekOv = num(s.weekOverride ?? 0, 0, S.plan.weeks.length);
  const caps = Object.fromEntries(Object.entries(S.plan.capacity).map(([f, c]) => [f, num(s.capacity?.[f] ?? c, 1, 30)]));
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wk = s.weekendDays ?? [6, 0];
  const dayBoxes = DAYS.map((d, i) => {
    const cb = h('input', { type: 'checkbox', value: i });
    cb.checked = wk.includes(i);
    return h('label', { class: 'check' }, cb, ` ${d}`);
  });
  const track = h('input', { type: 'text', value: s.monthlyTrack || '', placeholder: 'e.g. band practice, bass and drums only' });
  const msg = h('span', { class: 'muted small' });
  const save = h('button', { class: 'btn primary', type: 'button' }, 'Save settings');
  save.onclick = async () => {
    if (start.value && !isDate(start.value)) { msg.textContent = 'Start date looks wrong.'; return; }
    try {
      await saveSettings({
        startDate: start.value || s.startDate,
        dailyMinutes: Number(daily.value) || 20,
        weekOverride: Number(weekOv.value) || 0,
        capacity: Object.fromEntries(Object.entries(caps).map(([f, i]) => [f, Number(i.value) || S.plan.capacity[f]])),
        weekendDays: dayBoxes.map((l) => l.querySelector('input')).filter((c) => c.checked).map((c) => Number(c.value)),
        monthlyTrack: track.value,
      });
      msg.textContent = 'Saved.';
    } catch (err) {
      msg.textContent = `Couldn't save: ${err?.message || err?.code}`;
    }
  };
  const copy = h('button', { class: 'btn ghost', type: 'button' }, 'Copy my data as JSON');
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ settings: S.settings, records: S.records }, null, 1));
      toast('Copied');
    } catch { toast('The browser refused the copy.', true); }
  };
  $app.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', {}, 'Settings'), h('p', { class: 'muted' }, S.store.label)),
    h('section', { class: 'card' }, h('h2', {}, 'Schedule'),
      h('div', { class: 'row wrap' }, h('label', { class: 'field' }, h('span', {}, 'Day one'), start), h('label', { class: 'field' }, h('span', {}, 'Daily minutes'), daily),
        h('label', { class: 'field' }, h('span', {}, 'Force plan week (0 = automatic)'), weekOv)),
      h('div', { class: 'field' }, h('span', {}, 'Weekend-session days (an hour, plus the bass-riff game)'), h('div', { class: 'row wrap' }, ...dayBoxes))),
    h('section', { class: 'card' }, h('h2', {}, 'How many new skills at once'),
      h('p', { class: 'muted small' }, 'Per family, how many skills can be in “learning” at the same time. A new one is added only when one of these settles. Lower = more focus, slower spread.'),
      h('div', { class: 'row wrap' }, ...Object.entries(caps).map(([f, i]) => h('label', { class: 'field' }, h('span', {}, S.plan.families[f]?.title || f), i)))),
    h('section', { class: 'card' }, h('h2', {}, 'Monthly recording'), h('label', { class: 'field' }, h('span', {}, 'Backing track (reuse it every month)'), track)),
    h('div', { class: 'row wrap' }, save, msg),
    h('section', { class: 'card' }, h('h2', {}, 'Your data'), h('p', { class: 'muted small' }, `${S.records.length} records: ${S.records.filter((r) => r.k === 'obs').length} datapoints in ${S.records.filter((r) => r.k === 'block').length} blocks. Every datapoint has its own time, so progress can be charted over time.`), copy));
}
