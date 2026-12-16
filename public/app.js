// Practice hub UI. Hash routes: #/today, #/plan, #/history, #/settings.

import { h, metronome, countdown, openNoteCaller, openKeyCaller } from './runners.js';

const $app = document.getElementById('app');

// ------------------------------------------------------------------ api ---

async function json(r) {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
const api = {
  get: (p) => fetch(p).then(json),
  post: (p, body) => fetch(p, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then(json),
};

function localDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function niceDate(date, opts = { weekday: 'long', month: 'short', day: 'numeric' }) {
  return new Date(date + 'T12:00:00').toLocaleDateString(undefined, opts);
}

let curriculumCache = null;
const curriculum = async () => (curriculumCache ||= await api.get('/api/curriculum'));

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

// --------------------------------------------------------------- router ---

const routes = { today: renderToday, plan: renderPlan, history: renderHistory, settings: renderSettings };

function parseHash() {
  const [p, q] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: routes[p] ? p : 'today', query: Object.fromEntries(new URLSearchParams(q || '')) };
}

async function route(opts) {
  const { name, query } = parseHash();
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.r === name));
  if (!opts?.keepScroll) window.scrollTo(0, 0);
  try {
    await routes[name](query, opts);
  } catch (err) {
    $app.replaceChildren(h('div', { class: 'card error' }, h('strong', {}, 'Something went wrong. '), err.message,
      h('p', {}, h('button', { class: 'btn', onclick: () => route() }, 'Retry'))));
  }
}
window.addEventListener('hashchange', () => route());
route();

async function refresh() {
  const y = window.scrollY;
  await route({ keepScroll: true });
  window.scrollTo(0, y);
}

// ---------------------------------------------------------------- today ---

const REASONS = {
  new: 'New', consolidating: 'Consolidating', review: 'Review', extra: 'Extra', due: 'Due', optional: 'Optional',
};
const KIND = {
  daily: 'Daily session', weekend: 'Weekend session', review: 'Review day', 'not-started': 'Not started yet',
};

async function renderToday(query) {
  const date = localDate();
  const kindQ = query.kind ? `&kind=${encodeURIComponent(query.kind)}` : '';
  const t = await api.get(`/api/today?date=${date}${kindQ}`);
  if (t.needsSetup) return renderSetup(t);
  const c = await curriculum();

  const head = h('header', { class: 'page-head' },
    h('h1', {}, niceDate(date)),
    h('div', { class: 'sub' },
      `${KIND[t.kind]}`,
      t.kind === 'daily' || t.kind === 'review' ? ` · about ${t.minutesPlanned || 20} min` : '',
      t.kind === 'weekend' ? ' · about an hour' : ''),
    t.week ? h('div', { class: 'week' }, `Week ${t.week.week}: ${t.week.title}`) : null,
    statusLine(t));

  const parts = [head];

  if (t.kind === 'not-started') {
    parts.push(h('div', { class: 'card' }, `Day one is ${niceDate(t.startDate)}. Nothing to do yet. `,
      h('a', { href: '#/plan' }, 'Look over the plan.')));
    return $app.replaceChildren(...parts);
  }

  for (const s of t.slotInfo || []) {
    if (s.note) parts.push(h('div', { class: 'note' }, h('strong', {}, s.title + '. '), s.note));
  }

  parts.push(sessionTimer(t));

  const ctx = { date, kind: t.kind, progressions: c.progressions };

  if (t.kind === 'weekend') {
    for (const b of t.blocks) {
      const sec = h('section', { class: 'block' },
        h('h2', {}, b.title, b.minutes ? h('span', { class: 'mins' }, ` ${b.minutes} min`) : null),
        b.detail ? h('p', { class: 'detail' }, b.detail) : null);
      if (b.kind === 'listening') sec.append(listeningList(t.listening));
      for (const it of b.items) sec.append(itemCard(it, ctx));
      if (b.kind === 'review' && !b.items.length) sec.append(h('p', { class: 'muted' }, 'Nothing due. Play something you like.'));
      parts.push(sec);
    }
    if (t.songs?.length) parts.push(h('section', { class: 'block' }, h('h2', {}, "This week's songs"), songList(t.songs)));
    if (!t.session) {
      parts.push(h('p', { class: 'muted center' },
        h('a', { href: '#/today?kind=daily' }, 'Short on time? Do a regular 20-minute session instead.')));
    }
  } else {
    const perRound = Math.max(1, Math.round((t.drills.reduce((a, d) => a + d.minutes, 0) / Math.max(1, t.drills.length)) / 2));
    if (t.drills.length) {
      parts.push(h('section', { class: 'block' },
        h('h2', {}, 'Drills'),
        h('p', { class: 'detail' }, t.drills.length > 1
          ? `Two rounds: go down the list spending about ${perRound} min on each, then go down it again. Switching is the point. Mark each one after its second go.`
          : 'Mark it when you finish.'),
        ...t.drills.map((d) => itemCard(d, ctx))));
    }
    if (t.games?.length) {
      parts.push(h('section', { class: 'block' },
        h('h2', {}, 'Game'),
        h('p', { class: 'detail' }, 'Same material, a little pressure. Judge yourself honestly; the marks decide what comes back and when.'),
        ...t.games.map((g) => itemCard(g, ctx))));
    }
    if (!t.drills.length && !t.games?.length) {
      parts.push(h('div', { class: 'card' }, 'Nothing due today. Play something you like, or run a game from the plan.'));
    }
    if (t.deferred) {
      parts.push(h('p', { class: 'muted center' }, `${t.deferred} more review${t.deferred > 1 ? 's were' : ' was'} due; they'll come back next session.`));
    }
  }

  $app.replaceChildren(...parts);
}

function statusLine(t) {
  const p = t.plan;
  if (!p?.started) return null;
  const bits = [`Lesson ${Math.max(1, t.slots.length ? t.slots[t.slots.length - 1] : p.pointer)} of ${p.total}`];
  if (p.behind > 0) {
    bits.push(t.slots.length > 1
      ? `${p.behind} behind; today doubles up to catch up`
      : `${p.behind} behind`);
  } else if (p.ahead > 0) {
    bits.push(`${p.ahead} ahead`);
  } else {
    bits.push('on schedule');
  }
  if (p.offset > 0) bits.push(`end moved ${p.offset} lesson day${p.offset > 1 ? 's' : ''}`);
  bits.push(`ends ~${niceDate(p.projectedEnd, { month: 'short', day: 'numeric' })}`);
  return h('div', { class: 'status' + (p.behind > 0 ? ' warn' : '') }, bits.join(' · '));
}

function sessionTimer(t) {
  const key = `timer:${t.date}`;
  const st = store.get(key, { acc: 0, since: null });
  const now = () => st.acc + (st.since ? Date.now() - st.since : 0);
  const show = h('span', { class: 'clock' }, '0:00');
  const toggle = h('button', { class: 'btn' }, st.since ? 'Pause' : 'Start session');
  const manual = h('input', { type: 'number', min: 0, max: 600, inputmode: 'numeric', placeholder: 'min',
    value: t.session?.minutes ?? '' });
  const saved = h('span', { class: 'muted' }, t.session?.minutes != null ? `Logged ${t.session.minutes} min` : '');

  const tick = () => {
    const s = Math.floor(now() / 1000);
    show.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (!document.body.contains(show)) clearInterval(iv);
  };
  const iv = setInterval(tick, 1000);
  tick();

  toggle.onclick = async () => {
    if (st.since) {
      st.acc = now();
      st.since = null;
      toggle.textContent = 'Resume';
    } else {
      st.since = Date.now();
      toggle.textContent = 'Pause';
      api.post('/api/session/start', { date: t.date, kind: t.kind }).catch(() => {});
    }
    store.set(key, st);
  };

  const finish = h('button', { class: 'btn ghost' }, 'Finish & log time');
  finish.onclick = async () => {
    const minutes = manual.value !== '' && Number(manual.value) !== t.session?.minutes
      ? Number(manual.value)
      : Math.max(1, Math.round(now() / 60000));
    st.acc = now();
    st.since = null;
    store.set(key, st);
    await api.post('/api/session/minutes', { date: t.date, minutes, kind: t.kind });
    refresh();
  };

  return h('div', { class: 'card timer-card' },
    h('div', { class: 'row' }, show, toggle, finish),
    h('div', { class: 'row small' }, h('span', { class: 'muted' }, 'Or type minutes:'), manual, saved));
}

function itemCard(card, ctx) {
  const m = card.measure && card.measure.unit !== 'none' ? card.measure : null;
  const value = h('input', {
    type: 'number', inputmode: 'decimal', class: 'value',
    value: card.today?.value ?? m?.suggested ?? '', placeholder: '—',
  });
  const bpmFromValue = () => Number(value.value) || m?.suggested || 80;

  let tool = null;
  if (card.runner === 'metronome') tool = metronome(card, bpmFromValue);
  if (card.runner === 'timer') tool = countdown(card);
  if (card.runner === 'note-caller' || card.runner === 'key-caller') {
    tool = h('div', { class: 'tool' }, h('button', {
      class: 'btn primary',
      onclick: () => {
        const done = (bpm) => { if (m?.unit === 'bpm' && bpm) value.value = bpm; };
        if (card.runner === 'note-caller') openNoteCaller(card, bpmFromValue(), done);
        else openKeyCaller(card, bpmFromValue(), ctx.progressions, done);
      },
    }, card.type === 'game' ? 'Play the game' : 'Open the caller'));
  }

  const mark = async (mk) => {
    await api.post('/api/mark', {
      date: ctx.date, item: card.id, mark: mk, kind: ctx.kind,
      value: m && value.value !== '' ? Number(value.value) : null,
    });
    refresh();
  };
  const undo = async () => {
    await api.post('/api/unmark', { date: ctx.date, item: card.id });
    refresh();
  };

  const measureLine = m ? h('div', { class: 'measure' },
    h('span', {}, `Today: `, h('strong', {}, m.suggested ?? 'your number'), ` ${m.unit}`),
    m.last != null ? h('span', {}, ` · last ${m.last}`) : null,
    m.best != null ? h('span', {}, ` · best ${m.best}`) : null,
    m.target != null ? h('span', {}, ` · goal ${m.target}`) : null) : null;

  const marks = h('div', { class: 'marks' },
    ...[['nailed', 'Nailed it'], ['ok', 'OK'], ['struggled', 'Struggled']].map(([k, label]) =>
      h('button', { class: `mk ${k}${card.today?.mark === k ? ' sel' : ''}`, onclick: () => mark(k) }, label)));

  const recent = card.recent?.length ? h('div', { class: 'recent', title: 'Recent marks' },
    ...card.recent.map((r) => h('span', { class: `pip ${r.mark}`, title: `${r.date}: ${r.mark}${r.value != null ? ' @ ' + r.value : ''}` }))) : null;

  return h('article', { class: `card item${card.today ? ' done' : ''}`, id: `item-${card.id}` },
    h('div', { class: 'item-head' },
      h('h3', {}, card.today ? '✓ ' : '', card.title),
      h('div', { class: 'badges' },
        h('span', { class: `badge ${card.reason}` }, REASONS[card.reason] || card.reason),
        h('span', { class: 'badge' }, card.category),
        card.minutes ? h('span', { class: 'badge' }, `${card.minutes} min`) : null,
        recent)),
    h('p', { class: 'what' }, card.what),
    measureLine,
    h('details', { class: 'how', open: card.reason === 'new' ? '' : false },
      h('summary', {}, 'How'),
      h('ol', {}, ...card.steps.map((s) => h('li', {}, s))),
      card.success ? h('p', { class: 'success' }, card.success) : null),
    card.links?.length ? h('ul', { class: 'links' }, ...card.links.map((l) =>
      h('li', {}, h('a', { href: l.url, target: '_blank', rel: 'noopener' }, l.label)))) : null,
    tool,
    h('div', { class: 'log' },
      m ? h('label', { class: 'val' }, value, h('span', {}, m.unit)) : null,
      marks,
      card.today ? h('button', { class: 'link', onclick: undo }, 'undo') : null));
}

function songList(songs) {
  return h('ul', { class: 'songs' }, ...songs.map((s) => h('li', {},
    h('strong', {}, s.link ? h('a', { href: s.link, target: '_blank', rel: 'noopener' }, s.title) : s.title),
    ` · ${s.artist}`,
    s.teaches ? h('div', { class: 'muted' }, s.teaches) : null,
    s.playOver ? h('div', { class: 'muted' }, 'Play over: ' + s.playOver) : null)));
}

function listeningList(list) {
  if (!list?.length) return h('p', { class: 'muted' }, 'No listening set this week.');
  return h('ul', { class: 'songs' }, ...list.map((s) => h('li', {},
    h('strong', {}, s.link ? h('a', { href: s.link, target: '_blank', rel: 'noopener' }, s.track) : s.track),
    ` · ${s.artist}`,
    h('div', { class: 'muted' }, s.listenFor))));
}

function renderSetup(t) {
  const input = h('input', { type: 'date', value: t.suggestedStart });
  $app.replaceChildren(h('div', { class: 'card setup' },
    h('h1', {}, 'Welcome'),
    h('p', {}, 'Pick day one. The plan lays out every lesson from that date; missed days are handled by the catch-up rule (Settings).'),
    h('label', { class: 'field' }, h('span', {}, 'Start date'), input),
    h('button', { class: 'btn primary', onclick: async () => {
      await api.post('/api/settings', { startDate: input.value });
      route();
    } }, 'Start the plan')));
}

// ----------------------------------------------------------------- plan ---

async function renderPlan() {
  const [c, t] = await Promise.all([curriculum(), api.get(`/api/today?date=${localDate()}`)]);
  const current = t.week?.week;
  const byId = new Map(c.items.map((i) => [i.id, i]));
  const slotsByWeek = new Map();
  for (const s of c.slots) {
    if (!slotsByWeek.has(s.week)) slotsByWeek.set(s.week, []);
    slotsByWeek.get(s.week).push(s);
  }
  const pointer = t.plan?.pointer ?? 0;

  $app.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', {}, c.plan.title),
      h('p', {}, h('strong', {}, '3 months: '), c.plan.goal3),
      h('p', {}, h('strong', {}, '6 months: '), c.plan.goal6),
      t.plan?.started ? h('div', { class: 'status' }, `Started ${niceDate(t.startDate, { month: 'short', day: 'numeric' })} · target end ${niceDate(t.plan.targetEnd, { month: 'short', day: 'numeric' })} · projected ${niceDate(t.plan.projectedEnd, { month: 'short', day: 'numeric' })}`) : null),
    ...c.plan.weeks.map((w) => h('details', { class: 'card week-card', open: w.week === current ? '' : false },
      h('summary', {}, h('strong', {}, `Week ${w.week}: ${w.title}`),
        w.status === 'outline' ? h('span', { class: 'badge' }, 'outline') : null,
        w.week === current ? h('span', { class: 'badge new' }, 'now') : null),
      h('p', {}, w.focus),
      h('ol', { class: 'slots' }, ...(slotsByWeek.get(w.week) || []).map((s) => h('li', { class: s.n <= pointer ? 'past' : '' },
        h('strong', {}, s.title),
        s.mode === 'baseline' ? h('span', { class: 'badge' }, 'baseline') : null,
        s.introduce.length ? h('div', { class: 'muted' }, s.introduce.map((id) => byId.get(id)?.title || id).join(' · ')) : null))),
      w.songs?.length ? h('div', {}, h('h4', {}, 'Songs'), songList(w.songs)) : null,
      w.listening?.length ? h('div', {}, h('h4', {}, 'Listening'), listeningList(w.listening)) : null)));
}

// -------------------------------------------------------------- history ---

async function renderHistory() {
  const hist = await api.get(`/api/history?date=${localDate()}`);
  const p = hist.plan;
  const fmt = (d) => (d ? niceDate(d, { month: 'short', day: 'numeric' }) : '—');
  $app.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', {}, 'History'),
      p.started ? h('div', { class: 'status' + (p.behind ? ' warn' : '') },
        `${p.pointer} of ${p.total} lessons done · ${p.behind ? p.behind + ' behind' : 'on schedule'} · end moved ${p.offset} · target ${fmt(p.targetEnd)} · projected ${fmt(p.projectedEnd)}`) : null),

    h('section', { class: 'block' }, h('h2', {}, 'By week'),
      table(['Week of', 'Days', 'Minutes', 'Marks', 'Nailed', 'Struggled'],
        hist.weeks.map((w) => [fmt(w.weekOf), w.sessions, Math.round(w.minutes), w.marks, w.nailed, w.struggled]))),

    h('section', { class: 'block' }, h('h2', {}, 'Items'),
      h('p', { class: 'detail' }, 'Box 0 = consolidating (daily). Higher boxes come back less often.'),
      table(['Item', 'Reps', 'Box', 'Next', 'Best', 'Goal', 'Trend'],
        hist.items.map((i) => [i.title, i.reps, i.box, fmt(i.due), i.best ?? '—', i.target ?? '—',
          i.history.filter((x) => x.value != null).slice(-6).map((x) => x.value).join(' → ') || '—']))),

    h('section', { class: 'block' }, h('h2', {}, 'Days'),
      ...(hist.days.length ? hist.days.map((d) => h('div', { class: 'card day' },
        h('div', { class: 'row' }, h('strong', {}, niceDate(d.date)),
          h('span', { class: 'muted' }, `${d.kind || ''}${d.slots.length ? ' · lesson ' + d.slots.join('+') : ''} · ${d.minutes ?? '~' + d.minutesEstimated} min`)),
        h('div', { class: 'chips' }, ...d.marks.map((m) => h('span', { class: `chip ${m.mark}` },
          m.title, m.value != null ? ` · ${m.value}${m.unit && m.unit !== 'none' ? ' ' + m.unit : ''}` : ''))))) :
        [h('p', { class: 'muted' }, 'Nothing logged yet.')])));
}

function table(headers, rows) {
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', {}, x)))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((x) => h('td', {}, String(x))))))));
}

// ------------------------------------------------------------- settings ---

async function renderSettings() {
  const s = await api.get('/api/settings');
  const e = s.effective;
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayBoxes = (sel) => DAYS.map((d, i) => {
    const cb = h('input', { type: 'checkbox', value: i });
    cb.checked = sel.includes(i);
    return h('label', { class: 'check' }, cb, ' ' + d);
  });
  const num = (v, attrs = {}) => h('input', { type: 'number', value: v, inputmode: 'numeric', ...attrs });

  const start = h('input', { type: 'date', value: e.startDate || '' });
  const lesson = h('div', { class: 'row wrap' }, ...dayBoxes(e.schedule.lessonDays));
  const weekend = h('div', { class: 'row wrap' }, ...dayBoxes(e.schedule.weekendDays));
  const daily = num(e.schedule.dailyMinutes);
  const game = num(e.schedule.gameMinutes);
  const review = num(e.schedule.reviewMinutes);
  const mode = h('select', {}, ...['hybrid', 'extend', 'compress'].map((m) => h('option', { value: m }, m)));
  mode.value = e.catchUp.mode;
  const cmd = num(e.catchUp.compressMaxDays);
  const maxSlots = num(e.catchUp.maxSlotsPerSession);
  const maxNew = num(e.catchUp.maxNewItemsPerSession);
  const intervals = h('input', { type: 'text', value: e.spacedRepetition.intervalsDays.join(', ') });
  const consol = num(e.spacedRepetition.consolidationSessions);
  const track = h('input', { type: 'text', value: e.monthlyTrack || '', placeholder: 'e.g. Band practice 2026-12-10, bass + drums' });
  const msg = h('span', { class: 'muted' });

  const checked = (box) => [...box.querySelectorAll('input:checked')].map((x) => Number(x.value));

  const save = async () => {
    try {
      const iv = intervals.value.split(',').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);
      if (iv.length < 2) throw new Error('Intervals need at least two numbers.');
      await api.post('/api/settings', {
        startDate: start.value || null,
        schedule: { lessonDays: checked(lesson), weekendDays: checked(weekend),
          dailyMinutes: Number(daily.value), gameMinutes: Number(game.value), reviewMinutes: Number(review.value) },
        catchUp: { mode: mode.value, compressMaxDays: Number(cmd.value), maxSlotsPerSession: Number(maxSlots.value), maxNewItemsPerSession: Number(maxNew.value) },
        spacedRepetition: { intervalsDays: iv, consolidationSessions: Number(consol.value) },
        monthlyTrack: track.value,
      });
      msg.textContent = 'Saved.';
    } catch (err) {
      msg.textContent = err.message;
    }
  };

  $app.replaceChildren(
    h('header', { class: 'page-head' }, h('h1', {}, 'Settings'),
      h('p', { class: 'muted' }, 'Saved to data/settings.json on the computer running the hub (not in git). Everything is recalculated from your log, so changes apply to history too.')),
    h('section', { class: 'card' }, h('h2', {}, 'Schedule'),
      h('label', { class: 'field' }, h('span', {}, 'Day one'), start),
      h('div', { class: 'field' }, h('span', {}, 'Lesson days (new material)'), lesson),
      h('div', { class: 'field' }, h('span', {}, 'Weekend-session days'), weekend),
      h('div', { class: 'row wrap' },
        h('label', { class: 'field' }, h('span', {}, 'Daily minutes'), daily),
        h('label', { class: 'field' }, h('span', {}, 'Game minutes'), game),
        h('label', { class: 'field' }, h('span', {}, 'Minutes per review'), review))),
    h('section', { class: 'card' }, h('h2', {}, 'Catch-up rule'),
      h('p', { class: 'muted' }, 'hybrid: up to N lesson days behind, sessions double up to catch up; beyond that the end date moves. extend: every missed day moves the end date. compress: the end date never moves; sessions double up as far as the caps allow. This rule is a first draft: change it here and see how it feels.'),
      h('div', { class: 'row wrap' },
        h('label', { class: 'field' }, h('span', {}, 'Mode'), mode),
        h('label', { class: 'field' }, h('span', {}, 'Hybrid: days to compress'), cmd),
        h('label', { class: 'field' }, h('span', {}, 'Max lessons per session'), maxSlots),
        h('label', { class: 'field' }, h('span', {}, 'Max new items per session'), maxNew))),
    h('section', { class: 'card' }, h('h2', {}, 'Spaced repetition (Leitner boxes)'),
      h('p', { class: 'muted' }, 'Days until an item comes back, by box. Box 0 is consolidation. Nailed moves up a box, OK stays, Struggled drops to box 1 (tomorrow).'),
      h('div', { class: 'row wrap' },
        h('label', { class: 'field grow' }, h('span', {}, 'Intervals (days, box 0 first)'), intervals),
        h('label', { class: 'field' }, h('span', {}, 'Consolidation sessions'), consol))),
    h('section', { class: 'card' }, h('h2', {}, 'Monthly recording'),
      h('label', { class: 'field grow' }, h('span', {}, 'Backing track (reuse it every month)'), track)),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: save }, 'Save settings'), msg));
}
