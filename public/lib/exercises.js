// Exercise runners. Each one ends by calling onSave(obs, meta): obs is a
// list of per-skill datapoints, each with the time it happened (t, ms):
// {a: skillId, s: 0|1, t} for got/missed, {a, v: number, t} for a
// measurement, {a, r: 'nailed'|'ok'|'struggled', v?, t}. meta carries the
// block's start and end times (ms) and the tempo or settings used.

import { transport, click, bass, beep, at, audio } from './audio.js';
import { chordBox, fretboard, scaleDiagram, rich, rhythmGrid, linkList } from './diagrams.js';
import * as T from './theory.js';
import { createQueue } from './queue.js';

export const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
};

let active = null; // one sound source at a time
export function stopActive() {
  if (active) active.stop();
  active = null;
}
export const isPlaying = () => !!active;
// tells the page an exercise has started (the practice clock starts with it)
const began = () => window.dispatchEvent(new Event('gph:began'));
// stop a click whose controls are no longer on the page (its block was saved or closed)
export function stopOrphans() {
  if (active?.el && !document.body.contains(active.el)) stopActive();
}

const remember = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('gph:' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gph:' + k, JSON.stringify(v)); } catch { /* fine */ } },
};

// ----------------------------------------------------------- small tools ---

export function metronome(cfg, getBpm) {
  const bpb = cfg.beatsPerBar || 4;
  const accents = cfg.accents || [1];
  const dots = h('span', { class: 'dots' }, ...Array.from({ length: bpb }, (_, i) => h('span', { class: accents.includes(i + 1) ? 'dot accent' : 'dot' })));
  const sub = h('select', { 'aria-label': 'Subdivision' },
    h('option', { value: 'off' }, 'Beats only'), h('option', { value: 'straight' }, '+ eighths'), h('option', { value: 'swing' }, '+ swing'));
  sub.value = cfg.sub || 'off';
  let tr = null;
  const btn = h('button', { class: 'btn', type: 'button' }, 'Start click');
  btn.onclick = () => (tr ? stop() : start());
  function start() {
    stopActive();
    began();
    const bpm = getBpm() || 80;
    tr = transport(bpm, (beat, t, spb) => {
      const i = beat % bpb;
      click(t, accents.includes(i + 1) ? 2 : 1);
      if (sub.value === 'straight') click(t + spb / 2, 0.4);
      if (sub.value === 'swing') click(t + (spb * 2) / 3, 0.4);
      at(t, () => [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i)));
    });
    active = { stop, el: btn };
    btn.textContent = `Stop (${bpm} bpm, ${bpb}/4)`;
  }
  function stop() {
    tr?.stop();
    tr = null;
    btn.textContent = 'Start click';
    [...dots.children].forEach((d) => d.classList.remove('on'));
    if (active?.stop === stop) active = null;
  }
  return h('div', { class: 'tool' }, btn, sub, dots);
}

export function countdown(seconds, onEnd, onStart) {
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const label = h('span', { class: 'timer' }, fmt(seconds));
  const btn = h('button', { class: 'btn', type: 'button' }, `Start ${fmt(seconds)}`);
  let iv = null;
  btn.onclick = () => (iv ? stop() : start());
  function start() {
    stopActive();
    began();
    onStart?.();
    beep(audio().currentTime + 0.05, 660, 0.15);
    const end = Date.now() + seconds * 1000;
    iv = setInterval(() => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      label.textContent = fmt(left);
      if (left <= 0) {
        beep(audio().currentTime + 0.01, 990, 0.6);
        stop();
        onEnd?.();
      }
    }, 200);
    active = { stop, el: btn };
    btn.textContent = 'Stop';
  }
  function stop() {
    clearInterval(iv);
    iv = null;
    btn.textContent = `Start ${fmt(seconds)}`;
    if (active?.stop === stop) active = null;
  }
  return h('span', { class: 'countdown' }, btn, label);
}

function rateButtons(onPick, current) {
  return h('div', { class: 'marks' }, ...[['nailed', 'Nailed it'], ['ok', 'OK'], ['struggled', 'Struggled']].map(([k, l]) =>
    h('button', { type: 'button', class: `mk ${k}${current === k ? ' sel' : ''}`, onclick: () => onPick(k) }, l)));
}

function overlay(title, onClose) {
  const body = h('div', { class: 'ov-body' });
  const close = () => {
    stopActive();
    el.remove();
    document.body.classList.remove('noscroll');
    onClose?.();
  };
  const el = h('div', { class: 'overlay', role: 'dialog', 'aria-label': title },
    h('div', { class: 'ov-head' }, h('strong', {}, title), h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Close')),
    body);
  document.body.append(el);
  document.body.classList.add('noscroll');
  return { body, close };
}

function field(label, input) {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

// ------------------------------------------------- results (got / missed) ---

function resultsGrid(items, onSave, saveLabel = 'Save results') {
  const handlers = typeof onSave === 'function' ? { save: onSave } : onSave;
  // items: [{a, label, s}] ; tap to toggle got/missed
  const wrap = h('div', { class: 'results' });
  const summary = h('p', { class: 'summary' });
  const grid = h('div', { class: 'res-grid' });
  const update = () => {
    const got = items.filter((x) => x.s === 1).length;
    summary.textContent = `${got} of ${items.length}. Tap any you got wrong (or right) to fix it.`;
  };
  items.forEach((it) => {
    const b = h('button', { type: 'button', class: `res ${it.s ? 'got' : 'miss'}` }, it.s ? '✓ ' : '✗ ', it.label);
    b.onclick = () => {
      it.s = it.s ? 0 : 1;
      b.className = `res ${it.s ? 'got' : 'miss'}`;
      b.firstChild.textContent = it.s ? '✓ ' : '✗ ';
      update();
    };
    grid.append(b);
  });
  update();
  const obs = () => items.map((x) => ({ a: x.a, s: x.s, t: x.t, ...(x.ms != null ? { ms: x.ms } : {}) }));
  const save = h('button', { type: 'button', class: `btn ${handlers.again ? 'ghost' : 'primary'} big` }, handlers.again ? 'Save and close' : saveLabel);
  save.onclick = () => { save.disabled = true; handlers.save(obs()); };
  if (handlers.again) {
    const again = h('button', { type: 'button', class: 'btn primary big' }, 'Save and go again');
    again.title = 'Saves these, then a new set of calls from your latest results';
    again.onclick = () => { again.disabled = true; save.disabled = true; handlers.again(obs()); };
    wrap.append(summary, grid, h('div', { class: 'row wrap' }, again, save));
  } else wrap.append(summary, grid, save);
  return wrap;
}

// ----------------------------------------- note finder and chord finder ---
// Each call: N beats to find it (string highlighted), then N beats showing
// the answer on the neck. Tap "Missed it" any time during a call.

function makeCall(atom, cat, rnd) {
  if (atom.family === 'notes') {
    const name = T.callName(atom.pc, rnd);
    const frets = T.fretsOf(atom.pc, atom.string, 12);
    return {
      a: atom.id, big: name, sub: `on the ${T.STRING_NAME[atom.string]} string`, string: atom.string,
      dots: frets.map((f) => ({ string: atom.string, fret: f, label: name, cls: 'answer' })),
      answer: `fret ${frets.join(' and ')}`, label: `${name} · ${T.STRING_NAME[atom.string]} string`,
    };
  }
  const v = cat.voicings.get(atom.voicing);
  return {
    a: atom.id, big: v.name, sub: v.label.replace(/, \d+\w+ fret$/, ''), string: v.rootString,
    dots: v.frets.map((f, i) => (f == null ? null : { string: 6 - i, fret: f, cls: (T.OPEN_PC[6 - i] + f) % 12 === v.root ? 'answer' : 'answer2' })).filter(Boolean),
    box: v, answer: `root at fret ${v.rootFret}`, label: v.kind === '6' || v.kind === '5' ? `${v.name} on ${T.STRING_NAME[v.kind]}` : `${v.name} ${v.kind}-shape`,
  };
}

// Mark the current call missed from the keyboard: Space (or M). A press in the
// first moments of a new call counts for the one before: you realised late.
function missKeys(mark) {
  const onKey = (e) => {
    if (e.key !== ' ' && e.key !== 'm' && e.key !== 'M') return;
    if (e.target.matches?.('input, select, textarea')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'keydown' && !e.repeat) mark();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  document.activeElement?.blur?.();
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
  };
}

// The trail of calls so far: a dot per call, green got it, red missed.
function trail(items) {
  return h('div', { class: 'trail', 'aria-hidden': 'true' }, ...items.map((c) => h('span', { class: `tdot ${c.s ? 'got' : 'miss'}`, title: c.label })));
}

// The right frets for a call, for tap mode.
function answerFrets(c) {
  return c.dots.filter((d) => d.string === c.string && d.cls === 'answer').map((d) => d.fret);
}

// What a flashcard run did, in a line: what stuck, what's still coming.
function runSummary(q, cat, labelOf) {
  const name = (id) => labelOf(cat.atoms.get(id));
  const learned = q.learned();
  const still = q.stillLearning();
  const parts = [];
  if (learned.length) parts.push(`Stuck this run: ${learned.map(name).join(', ')}.`);
  if (still.length) parts.push(`Still learning (back next time): ${still.map(name).join(', ')}.`);
  return parts.length ? h('p', { class: 'small run-summary' }, parts.join(' ')) : null;
}

// The note finder and chord finder. A run is a flashcard session (queue.js):
// each call is picked when it comes up, from your answers so far.
export function openCaller({ block, cat, onSave, nextPlan }) {
  const fam = block.family;
  let plan = { queue: block.queue, calls: block.calls };
  const keyOf = (id) => cat.atoms.get(id).short;
  const ov = overlay(block.title, null);
  const tempo = h('input', { type: 'number', min: 30, max: 200, inputmode: 'numeric', value: remember.get(`bpm:${fam}`, 60) });
  const beatsSel = h('select', {}, ...[2, 4, 8].map((n) => h('option', { value: n }, `${n} beats`)));
  beatsSel.value = String(remember.get(`beats:${fam}`, 4));
  const modeSel = h('select', {}, h('option', { value: 'play' }, 'Play it on the guitar'), h('option', { value: 'tap' }, 'Tap it on the screen'));
  modeSel.value = remember.get(`mode:${fam}`, 'play');
  const startBtn = h('button', { type: 'button', class: 'btn primary big' }, 'Start');
  const stage = h('div', { class: 'stage' });
  const help = h('p', { class: 'muted small ov-help' });
  const what = fam === 'notes' ? 'note' : 'root';
  const setHelp = () => {
    const c = plan.queue.criterion;
    const how = `About ${plan.calls.length} calls. Anything new comes back until you've got it ${c.fresh} times, anything you're still learning ${c.relearn}, close together at first and further apart as it sticks; a miss starts its count over.`;
    help.textContent = modeSel.value === 'tap'
      ? `${how} Tap the ${what} on the lit string before the count runs out. Right or wrong, it shows you, then moves on. For memorising; it counts half as much as playing it.`
      : `${how} Each call: a count to find it, then the same count showing where it is. Missed one? Press Space (or tap “Missed it”); just after a new call appears, it counts for the one before.`;
  };
  modeSel.onchange = () => { remember.set(`mode:${fam}`, modeSel.value); setHelp(); };
  setHelp();
  ov.body.append(
    h('div', { class: 'row wrap setup-row' }, field('Tempo', tempo), field('Find / show', beatsSel), field('Mode', modeSel)),
    help, startBtn, stage);
  startBtn.onclick = run;

  // after a run: save and go again (a new run from your latest results), or save and close
  function results(reached, meta, q) {
    stage.replaceChildren(resultsGrid(reached, {
      save: (obs) => { onSave(obs, meta); ov.close(); },
      again: (obs) => {
        onSave(obs, meta);
        plan = nextPlan?.() || plan;
        setHelp();
        run();
      },
    }));
    const sum = runSummary(q, cat, (a) => a.label);
    if (sum) stage.prepend(sum);
  }

  function run() {
    stopActive();
    audio();
    window.dispatchEvent(new Event('gph:began'));
    const bpm = Number(tempo.value) || 60;
    const n = Number(beatsSel.value) || 4;
    remember.set(`bpm:${fam}`, bpm);
    remember.set(`beats:${fam}`, n);
    const q = createQueue({ ...plan.queue, keyOf });
    const calls = []; // grows as the run goes
    const nextCall = () => {
      const id = q.next();
      if (id == null) return null;
      const c = { ...makeCall(cat.atoms.get(id), cat, Math.random), s: 1, slot: calls.length, role: q.roleAt(calls.length) };
      calls.push(c);
      return c;
    };
    // an answer goes to the queue when the next call is picked; a later
    // change (a late Space) goes too
    const commit = (c) => { c.committed = true; q.answer(!!c.s, c.slot); };
    const progress = (i) => `Call ${i + 1} · stuck ${q.learned().length}${q.left() ? ` · ${q.left()} to go` : ''}`;
    if (modeSel.value === 'tap') return runTap({ q, calls, nextCall, commit, progress }, bpm, n);
    const runStart = Date.now();
    let cur = -1;
    let curAt = 0;
    let phase = 'count';

    const phaseEl = h('div', { class: 'phase' }, 'Count-in');
    const bigEl = h('div', { class: 'call huge' }, 'Get ready');
    const subEl = h('div', { class: 'sub' }, '');
    const board = h('div', { class: 'board' });
    const boxEl = h('div', { class: 'boxslot' });
    const dots = h('div', { class: 'dots big' }, ...Array.from({ length: n }, () => h('span', { class: 'dot' })));
    const prog = h('div', { class: 'meta' }, '');
    const trailEl = h('div');
    const missBtn = h('button', { type: 'button', class: 'btn miss big sticky-miss' }, 'Missed it ', h('kbd', {}, 'Space'));
    const showTrail = () => trailEl.replaceChildren(trail(calls.slice(0, cur + 1)));
    const mark = () => {
      if (cur < 0 || cur >= calls.length) return;
      const late = phase === 'find' && cur > 0 && Date.now() - curAt < Math.min(1500, (60 / bpm) * 1000);
      const c = calls[late ? cur - 1 : cur];
      c.s = c.s ? 0 : 1;
      if (c.committed) q.answer(!!c.s, c.slot);
      if (!late) missBtn.classList.toggle('pressed', !c.s);
      missBtn.classList.remove('flash');
      void missBtn.offsetWidth;
      missBtn.classList.add('flash');
      showTrail();
    };
    missBtn.onclick = mark;
    const unkey = missKeys(mark);
    stage.replaceChildren(phaseEl, bigEl, subEl, board, boxEl, dots, prog, trailEl, missBtn);
    board.replaceChildren(fretboard({ from: 0, to: 12 }));
    startBtn.textContent = 'Stop';
    startBtn.onclick = stopRun;
    ov.body.classList.add('running');

    let sched = null; // the call being scheduled (picked just before it shows)
    const tr = transport(bpm, (beat, t) => {
      const b = beat - n;
      const inCall = b < 0 ? beat : b % (2 * n);
      if (b >= 0 && inCall === 0) {
        const prev = calls[calls.length - 1];
        if (prev && !prev.committed) commit(prev);
        sched = nextCall();
        if (!sched) {
          at(t, finish);
          return tr.stop();
        }
      }
      const c = sched;
      const showing = b >= 0 && inCall >= n;
      const beatInPhase = b < 0 ? beat : inCall % n;
      click(t, showing ? 0.5 : beatInPhase === 0 ? 2 : 1);
      at(t, () => {
        [...dots.children].forEach((d, j) => d.classList.toggle('on', j === beatInPhase));
        if (b < 0) {
          bigEl.textContent = String(beat + 1);
          return;
        }
        if (c.slot !== cur) {
          cur = c.slot;
          curAt = Date.now();
          c.t = curAt;
          phase = 'find';
          phaseEl.textContent = c.role === 'learn' ? 'Find it' : 'Find it (review)';
          phaseEl.className = 'phase find';
          stage.classList.remove('showing');
          bigEl.textContent = c.big;
          subEl.textContent = c.sub;
          board.replaceChildren(fretboard({ from: 0, to: 12, highlight: c.string }));
          boxEl.replaceChildren();
          prog.textContent = progress(cur);
          missBtn.classList.toggle('pressed', !c.s);
          showTrail();
        }
        if (showing && phase !== 'show') {
          phase = 'show';
          phaseEl.textContent = `Here: ${c.answer}`;
          phaseEl.className = 'phase show';
          stage.classList.add('showing');
          board.replaceChildren(fretboard({ from: 0, to: 12, highlight: c.string, dots: c.dots }));
          if (c.box) boxEl.replaceChildren(chordBox(c.box, { size: 120 }));
        }
      });
    });
    active = { stop: stopRun };

    function stopRun() {
      tr.stop();
      finish();
    }
    function finish() {
      if (active?.stop === stopRun) active = null;
      unkey();
      const runEnd = Date.now();
      ov.body.classList.remove('running');
      stage.classList.remove('showing');
      const reached = calls.slice(0, Math.max(0, cur + 1));
      for (const c of reached) if (!c.committed) commit(c);
      startBtn.textContent = 'Start again';
      startBtn.onclick = run;
      if (!reached.length) {
        stage.replaceChildren(h('p', { class: 'muted' }, 'Stopped before the first call. Nothing to save.'));
        return;
      }
      results(reached, { bpm, beats: n, start: runStart, end: runEnd }, q);
    }
  }

  // Tap mode: tap the spot on the neck. Self-paced within the count; the
  // answer shows either way, then the next call.
  function runTap({ q, calls, nextCall, commit, progress }, bpm, n) {
    const runStart = Date.now();
    const windowMs = (n * 60 * 1000) / bpm;
    let c = null;
    let timer = null;
    let stopped = false;
    const bigEl = h('div', { class: 'call huge' }, '');
    const subEl = h('div', { class: 'sub' }, '');
    const verdict = h('div', { class: 'phase' }, 'Tap it');
    const board = h('div', { class: 'board tap' });
    const bar = h('div', { class: 'tapbar' }, h('span'));
    const prog = h('div', { class: 'meta' });
    const trailEl = h('div');
    stage.replaceChildren(verdict, bigEl, subEl, bar, board, prog, trailEl);
    startBtn.textContent = 'Stop';
    startBtn.onclick = () => finish();
    ov.body.classList.add('running');
    const tick = setInterval(() => window.dispatchEvent(new Event('gph:began')), 15000); // the clock knows you're here

    const next = () => {
      if (stopped) return;
      c = nextCall();
      if (!c) return finish();
      c.t = Date.now();
      verdict.textContent = c.role === 'learn' ? 'Tap it' : 'Tap it (review)';
      verdict.className = 'phase find';
      bigEl.textContent = c.big;
      subEl.textContent = c.sub;
      prog.textContent = progress(c.slot);
      trailEl.replaceChildren(trail(calls.slice(0, c.slot)));
      const fill = bar.firstChild;
      fill.style.transition = 'none';
      fill.style.width = '100%';
      void fill.offsetWidth;
      fill.style.transition = `width ${windowMs}ms linear`;
      fill.style.width = '0%';
      board.replaceChildren(fretboard({ from: 0, to: 12, highlight: c.string, tap: { string: c.string, onTap: (f) => judge(f) } }));
      timer = setTimeout(() => judge(null), windowMs);
    };
    const judge = (fret) => {
      clearTimeout(timer);
      if (!c || c.judged) return;
      c.judged = true;
      c.ms = Date.now() - c.t;
      const right = answerFrets(c);
      c.s = fret != null && right.includes(fret) ? 1 : 0;
      commit(c);
      beep(audio().currentTime + 0.01, c.s ? 880 : 220, 0.12);
      verdict.textContent = c.s ? `Yes: ${c.answer}` : fret == null ? `Time: ${c.answer}` : `No: ${c.answer}`;
      verdict.className = `phase ${c.s ? 'show' : 'miss'}`;
      const marks = [...c.dots];
      if (!c.s && fret != null) marks.push({ string: c.string, fret, label: '✗', cls: 'wrong' });
      board.replaceChildren(fretboard({ from: 0, to: 12, highlight: c.string, dots: marks }));
      setTimeout(next, c.s ? 700 : 1400);
    };
    const finish = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      clearInterval(tick);
      ov.body.classList.remove('running');
      startBtn.textContent = 'Start again';
      startBtn.onclick = run;
      const reached = calls.filter((x) => x.judged);
      if (!reached.length) {
        stage.replaceChildren(h('p', { class: 'muted' }, 'Stopped before the first call. Nothing to save.'));
        return;
      }
      const fast = reached.filter((x) => x.s).map((x) => x.ms).sort((x, y) => x - y);
      results(reached, { bpm, beats: n, mode: 'tap', start: runStart, end: Date.now() }, q);
      if (fast.length) stage.prepend(h('p', { class: 'muted small' }, `Median time to tap: ${(fast[Math.floor(fast.length / 2)] / 1000).toFixed(1)} s`));
    };
    next();
  }
}

// ------------------------------------------------------------ key caller ---

export function openKeyCaller({ block, cat, onSave, nextPlan }) {
  let plan = { queue: block.queue, calls: block.calls };
  const keyOf = (id) => cat.atoms.get(id).short;
  const ov = overlay(block.title, null);
  const tempo = h('input', { type: 'number', min: 40, max: 220, inputmode: 'numeric', value: remember.get('bpm:progs', 80) });
  const bars = h('select', {}, h('option', { value: 1 }, '1 bar'), h('option', { value: 2 }, '2 bars'), h('option', { value: 4 }, '4 bars'));
  bars.value = String(remember.get('bars:progs', 2));
  const meter = h('select', {}, h('option', { value: 4 }, '4/4'), h('option', { value: 6 }, '6/8'), h('option', { value: 5 }, '5/4'), h('option', { value: 3 }, '3/4'));
  const bassOn = h('input', { type: 'checkbox', checked: '' });
  const power = h('input', { type: 'checkbox' });
  const startBtn = h('button', { type: 'button', class: 'btn primary big' }, 'Start');
  const stage = h('div', { class: 'stage' });
  ov.body.append(
    h('div', { class: 'row wrap setup-row' }, field('Tempo', tempo), field('Per chord', bars), field('Meter', meter)),
    h('div', { class: 'row wrap setup-row' }, h('label', { class: 'check' }, bassOn, ' Bass note on the changes'), h('label', { class: 'check' }, power, ' Name chords as power chords')),
    h('p', { class: 'muted small ov-help' }, 'Each round: the hub calls a key and progression, counts you in, and plays a bass root on each change. Chord names stay hidden; come in by bar 2. Lost? Press Space (or tap “Missed it”). A key you miss comes back after one other round; a new key comes back until you’ve got it twice.'),
    startBtn, stage);
  startBtn.onclick = run;
  const strongFor = (bpb) => ({ 3: [0], 4: [0, 2], 5: [0, 3], 6: [0, 3] }[bpb] || [0]);

  function run() {
    stopActive();
    audio();
    window.dispatchEvent(new Event('gph:began'));
    const bpm = Number(tempo.value) || 80;
    const per = Number(bars.value) || 2;
    const bpb = Number(meter.value) || 4;
    remember.set('bpm:progs', bpm);
    remember.set('bars:progs', per);
    const strong = strongFor(bpb);
    const passes = 2;
    const q = createQueue({ ...plan.queue, keyOf });
    const rounds = []; // grows as the run goes: each round is picked when it's next
    const timeline = [];
    let ended = false;
    const addRound = () => {
      const prev = rounds[rounds.length - 1];
      if (prev && !prev.committed) { prev.committed = true; q.answer(!!prev.s, prev.slot); }
      const id = q.next();
      if (id == null) { ended = true; return; }
      const atom = cat.atoms.get(id);
      const prog = cat.progressions.get(atom.prog);
      const long = prog.steps.length > 4; // a 12-bar is already bar by bar
      const r = {
        a: id, s: 1, t: null, slot: rounds.length, label: atom.label, per: long ? 1 : per, passes: long ? 1 : passes,
        chords: prog.steps.map((st) => ({ r: st.r, name: T.stepChordName(atom.key, prog.mode, st, power.checked), hz: T.bassHz((atom.key + st.s) % 12) })),
      };
      rounds.push(r);
      timeline.push({ type: 'count', round: r.slot });
      for (let p = 0; p < r.passes; p++) r.chords.forEach((c, si) => { for (let b = 0; b < r.per; b++) timeline.push({ type: 'play', round: r.slot, pass: p, step: si }); });
    };
    const barAt = (i) => {
      while (!ended && timeline.length <= i) addRound();
      return timeline[i];
    };

    const callEl = h('div', { class: 'call' }, '');
    const chordsEl = h('div', { class: 'chords' });
    const dotsEl = h('div', { class: 'dots big' }, ...Array.from({ length: bpb }, (_, i) => h('span', { class: strong.includes(i) ? 'dot accent' : 'dot' })));
    const metaEl = h('div', { class: 'meta' });
    const nextEl = h('div', { class: 'next' });
    const missBtn = h('button', { type: 'button', class: 'btn miss big sticky-miss' }, 'Missed it ', h('kbd', {}, 'Space'));
    const reveal = h('button', { type: 'button', class: 'btn ghost' }, 'Reveal chord names');
    reveal.onclick = () => stage.classList.toggle('reveal');
    stage.classList.remove('reveal');
    stage.replaceChildren(callEl, chordsEl, dotsEl, metaEl, nextEl, missBtn, reveal);
    let shown = -1;
    let curRound = -1;
    const runStart = Date.now();
    let runEnd = null;
    let roundAt = 0;
    const mark = () => {
      if (curRound < 0) return;
      // in the first beat of a new round's count-in, it counts for the round before
      const late = curRound > 0 && Date.now() - roundAt < (60 / bpm) * 1000;
      const r = rounds[late ? curRound - 1 : curRound];
      r.s = r.s ? 0 : 1;
      if (r.committed) q.answer(!!r.s, r.slot);
      if (!late) missBtn.classList.toggle('pressed', !r.s);
      missBtn.classList.remove('flash');
      void missBtn.offsetWidth;
      missBtn.classList.add('flash');
    };
    missBtn.onclick = mark;
    const unkey = missKeys(mark);
    startBtn.textContent = 'Stop';
    startBtn.onclick = stopRun;
    ov.body.classList.add('running');

    const tr = transport(bpm, (beat, t, spb) => {
      const bar = barAt(Math.floor(beat / bpb));
      const nextBar = barAt(Math.floor(beat / bpb) + 1); // picks the next round a bar early, to show it
      const b = beat % bpb;
      if (!bar) {
        at(t, finish);
        return tr.stop();
      }
      click(t, b === 0 ? 2 : strong.includes(b) ? 1 : 0.6);
      if (bar.type === 'play' && bassOn.checked && strong.includes(b)) bass(t, rounds[bar.round].chords[bar.step].hz, spb * 1.6);
      at(t, () => {
        [...dotsEl.children].forEach((d, j) => d.classList.toggle('on', j === b));
        if (bar.round !== shown) {
          shown = bar.round;
          curRound = bar.round;
          const r = rounds[shown];
          r.t = Date.now();
          roundAt = r.t;
          callEl.textContent = r.label;
          chordsEl.replaceChildren(...r.chords.map((c) => h('div', { class: 'chord' }, h('div', { class: 'num' }, c.r), h('div', { class: 'name' }, c.name))));
          missBtn.classList.toggle('pressed', !r.s);
        }
        nextEl.textContent = nextBar && nextBar.round !== bar.round ? `Next: ${rounds[nextBar.round].label}` : '';
        if (bar.type === 'count') {
          metaEl.textContent = `Round ${bar.round + 1} · count-in ${b + 1}`;
          [...chordsEl.children].forEach((e) => e.classList.remove('now'));
        } else {
          metaEl.textContent = `Round ${bar.round + 1} · pass ${bar.pass + 1}/${rounds[bar.round].passes}`;
          [...chordsEl.children].forEach((e, j) => e.classList.toggle('now', j === bar.step));
        }
      });
    });
    active = { stop: stopRun };
    function stopRun() {
      tr.stop();
      finish();
    }
    function finish() {
      if (active?.stop === stopRun) active = null;
      unkey();
      runEnd = Date.now();
      ov.body.classList.remove('running');
      startBtn.textContent = 'Start again';
      startBtn.onclick = run;
      const reached = rounds.slice(0, Math.max(0, curRound + 1));
      if (!reached.length) {
        stage.replaceChildren(h('p', { class: 'muted' }, 'Stopped before the first round. Nothing to save.'));
        return;
      }
      stage.classList.add('reveal');
      const meta = { bpm, bars: per, start: runStart, end: runEnd };
      stage.replaceChildren(resultsGrid(reached, {
        save: (obs) => { onSave(obs, meta); ov.close(); },
        again: (obs) => { onSave(obs, meta); plan = nextPlan?.() || plan; run(); },
      }));
      const sum = runSummary(q, cat, (a) => T.pretty(a.short));
      if (sum) stage.prepend(sum);
    }
  }
}

// ------------------------------------------------------- chord changes ---

export function changesPanel({ block, cat, states, onSave }) {
  let startedAt = null;
  const begin = () => { if (startedAt == null) startedAt = Date.now(); };
  const rows = block.atoms.map((id) => {
    const atom = cat.atoms.get(id);
    const st = states.get(id);
    const input = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 300, placeholder: 'count' });
    const row = { id, input, t: null };
    input.addEventListener('focus', begin);
    input.addEventListener('change', () => { row.t = Date.now(); });
    const [va, vb] = atom.pair.map((v) => cat.voicings.get(v));
    return Object.assign(row, {
      el: h('div', { class: 'pair' },
        h('div', { class: 'pair-boxes' }, chordBox(va, { size: 92 }), h('span', { class: 'arrow' }, '↔'), chordBox(vb, { size: 92 })),
        h('div', { class: 'pair-side' },
          h('strong', {}, atom.label),
          h('div', { class: 'muted small' }, st ? `last ${st.lastValue ?? '—'} · best ${st.best ?? '—'} · fluent ${atom.target}` : `new · fluent is ${atom.target}/min`),
          countdown(60, () => input.focus(), begin),
          h('label', { class: 'val' }, input, h('span', {}, 'clean changes')))),
    });
  });
  const save = h('button', { type: 'button', class: 'btn primary' }, 'Save counts');
  const msg = h('span', { class: 'muted small' });
  save.onclick = () => {
    const now = Date.now();
    const obs = rows.filter((r) => r.input.value !== '').map((r) => ({ a: r.id, v: Number(r.input.value), t: r.t || now }));
    if (!obs.length) {
      msg.textContent = 'Enter at least one count.';
      return;
    }
    save.disabled = true;
    onSave(obs, { start: startedAt, end: now });
  };
  return h('div', { class: 'changes' },
    h('p', { class: 'detail' }, rich('For each pair: start the timer, strum each chord once and switch, for a minute. Count only clean changes ([[term:one-minute-changes]]).', cat)),
    ...rows.map((r) => r.el),
    h('div', { class: 'row' }, save, msg));
}

// ------------------------------------------------- technique and scales ---

export function suggest(atom, st) {
  if (!st || st.lastValue == null) return atom.start ?? null;
  let v = st.lastValue;
  if (st.lastRate === 'nailed') v += 5;
  if (st.lastRate === 'struggled') v -= 5;
  return atom.target ? Math.min(v, atom.target) : v;
}

export function drillPanel({ atom, cat, st, onSave }) {
  const d = atom.drill;
  let startedAt = null;
  const parts = [];
  if (d.what) parts.push(h('p', { class: 'what' }, rich(d.what, cat)));
  if (d.shapes?.length) {
    parts.push(h('div', { class: 'shapes' }, ...d.shapes.map((id) => cat.voicings.get(id)).filter(Boolean).map((v) => chordBox(v, { size: 88 }))));
  }
  for (const row of d.shapeRows || []) {
    parts.push(h('div', { class: 'shaperow' }, h('div', { class: 'muted small' }, row.label),
      h('div', { class: 'shapes' }, ...row.shapes.map((id) => cat.voicings.get(id)).filter(Boolean).map((v) => chordBox(v, { size: 88 })))));
  }
  if (d.rhythm && cat.rhythms.get(d.rhythm)) parts.push(rhythmGrid(cat.rhythms.get(d.rhythm)));
  if (d.playOver) parts.push(h('p', { class: 'small' }, h('strong', {}, 'Play over: '), d.playOver));
  if (d.scale) {
    const sc = cat.scales.get(d.scale);
    parts.push(h('div', { class: 'scalefig' }, h('div', { class: 'muted small' }, `${sc.name} in ${T.pretty(d.scaleRoot)}`), scaleDiagram(sc, d.scaleRoot)));
  }
  if (d.steps?.length) parts.push(h('ol', { class: 'steps' }, ...d.steps.map((s) => h('li', {}, rich(s, cat)))));
  if (d.success) parts.push(h('p', { class: 'success' }, d.success));
  if (d.links?.length) parts.push(linkList(d.links));

  const value = h('input', { type: 'number', inputmode: 'numeric', class: 'value', value: suggest(atom, st) ?? '' });
  if (d.metronome) parts.push(metronome(d.metronome, () => Number(value.value) || atom.start || 80));
  if (d.seconds) parts.push(h('div', { class: 'tool' }, countdown(d.seconds)));

  const hasValue = atom.unit && atom.unit !== 'none';
  parts.push(h('div', { class: 'log' },
    hasValue ? h('label', { class: 'val' }, value, h('span', {}, atom.unit)) : null,
    rateButtons((r) => {
      const now = Date.now();
      onSave([{ a: atom.id, r, t: now, ...(hasValue && value.value !== '' ? { v: Number(value.value) } : {}) }], { start: startedAt, end: now, bpm: atom.unit === 'bpm' && value.value !== '' ? Number(value.value) : undefined });
    })));
  if (st) parts.push(h('p', { class: 'muted small' }, `Last: ${st.lastValue ?? '—'}${atom.unit && atom.unit !== 'none' ? ' ' + atom.unit : ''} (${st.lastRate || '—'}) · best ${st.best ?? '—'} · goal ${atom.target ?? '—'}`));
  const panel = h('div', { class: 'drill' }, ...parts);
  // the block starts at the first touch of anything in it
  for (const ev of ['pointerdown', 'focusin']) panel.addEventListener(ev, () => { if (startedAt == null) startedAt = Date.now(); }, { capture: true });
  return panel;
}
