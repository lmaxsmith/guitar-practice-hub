// On-page tools: metronome and countdown timer (inline), and the two games
// (note/chord caller and key caller) in a full-screen overlay.

import { transport, click, bass, beep, at, audio } from './audio.js';
import * as M from './music.js';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
};

let active = null; // only one sound source at a time
function stopActive() {
  if (active) active.stop();
  active = null;
}

// --------------------------------------------------------------- metronome ---

export function metronome(card, getBpm) {
  const cfg = card.runnerConfig || {};
  const accents = cfg.accents || [1];
  const bpb = cfg.beatsPerBar || 4;
  const dots = h('div', { class: 'dots' }, ...Array.from({ length: bpb }, (_, i) =>
    h('span', { class: accents.includes(i + 1) ? 'dot accent' : 'dot' })));
  const sub = h('select', { class: 'small', 'aria-label': 'Subdivision' },
    h('option', { value: 'off' }, 'Beats only'),
    h('option', { value: 'straight' }, '+ eighths'),
    h('option', { value: 'swing' }, '+ swing eighths'));
  if (cfg.swing) sub.value = 'swing';
  let tr = null;
  const btn = h('button', { class: 'btn', onclick: () => (tr ? stop() : start()) }, 'Start click');
  function start() {
    stopActive();
    const bpm = getBpm() || 80;
    tr = transport(bpm, (beat, t, spb) => {
      const i = beat % bpb;
      click(t, accents.includes(i + 1) ? 2 : 1);
      if (sub.value === 'straight') click(t + spb / 2, 0.4);
      if (sub.value === 'swing') click(t + (spb * 2) / 3, 0.4);
      at(t, () => {
        [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i));
      });
    });
    active = { stop };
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

// ------------------------------------------------------------------- timer ---

export function countdown(card) {
  const total = card.runnerConfig?.seconds || 60;
  let left = total;
  let iv = null;
  const label = h('span', { class: 'timer' }, fmt(total));
  const btn = h('button', { class: 'btn', onclick: () => (iv ? stop() : start()) }, `Start ${fmt(total)}`);
  function start() {
    stopActive();
    audio();
    left = total;
    beep(audio().currentTime + 0.05, 660, 0.15);
    const end = Date.now() + total * 1000;
    iv = setInterval(() => {
      left = Math.max(0, Math.round((end - Date.now()) / 1000));
      label.textContent = fmt(left);
      if (left <= 0) {
        beep(audio().currentTime + 0.01, 990, 0.5);
        stop();
      }
    }, 200);
    active = { stop };
    btn.textContent = 'Stop';
  }
  function stop() {
    clearInterval(iv);
    iv = null;
    btn.textContent = `Start ${fmt(total)}`;
    if (active?.stop === stop) active = null;
  }
  return h('div', { class: 'tool' }, btn, label);
}

function fmt(s) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ------------------------------------------------------------ game overlay ---

function overlay(title, onClose) {
  const body = h('div', { class: 'ov-body' });
  const close = () => {
    stopActive();
    el.remove();
    document.body.classList.remove('noscroll');
    onClose?.();
  };
  const el = h('div', { class: 'overlay' },
    h('div', { class: 'ov-head' }, h('strong', {}, title), h('button', { class: 'btn ghost', onclick: close }, 'Close')),
    body);
  document.body.append(el);
  document.body.classList.add('noscroll');
  return { body, close };
}

function field(label, input) {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

// Note / chord / power-chord caller.
export function openNoteCaller(card, bpm, onDone) {
  const cfg = { beatsPerBar: 4, barsPerCall: 1, count: 16, strings: [6, 5], mode: 'note', qualities: ['maj', 'min'], ...card.runnerConfig };
  const ov = overlay(card.title, () => onDone(lastBpm));
  let lastBpm = bpm;
  const tempo = h('input', { type: 'number', value: bpm, min: 30, max: 240, inputmode: 'numeric' });
  const count = h('input', { type: 'number', value: cfg.count, min: 4, max: 64, inputmode: 'numeric' });
  const show = h('div', { class: 'stage' });
  const startBtn = h('button', { class: 'btn big', onclick: run }, 'Start');
  ov.body.append(
    h('div', { class: 'row' }, field('Tempo', tempo), field('Calls', count)),
    startBtn, show);

  function makeCall(prev) {
    let n;
    do n = Math.floor(Math.random() * 12); while (prev && n === prev.pc);
    const string = M.pick(cfg.strings);
    if (cfg.mode === 'chord') {
      const q = M.pick(cfg.qualities);
      const shape = string === 6 ? 'E shape' : 'A shape';
      return { pc: n, big: M.chordSpelling(n, q), small: `${shape}, root on the ${M.STRING_NAMES[string]} string`, answer: `fret ${M.fretOf(n, string)}`, string };
    }
    if (cfg.mode === 'power') {
      return { pc: n, big: M.chordSpelling(n, 'power'), small: 'root on the 6th or 5th string', answer: `6th string: fret ${M.fretOf(n, 6)} · 5th string: fret ${M.fretOf(n, 5)}`, string };
    }
    return { pc: n, big: M.randomSpelling(n), small: `on the ${M.STRING_NAMES[string]} string`, answer: `fret ${M.fretOf(n, string)}`, string };
  }

  function run() {
    stopActive();
    lastBpm = Number(tempo.value) || bpm;
    const n = Number(count.value) || cfg.count;
    const bpb = cfg.beatsPerBar;
    const calls = [];
    for (let i = 0; i < n; i++) calls.push(makeCall(calls[i - 1]));
    const totalBars = 1 + n * cfg.barsPerCall;
    show.replaceChildren(
      h('div', { class: 'call huge' }, 'Get ready'),
      h('div', { class: 'sub' }, `Count-in: ${bpb} clicks`),
      h('div', { class: 'answer' }, ''),
      h('div', { class: 'meta' }, ''));
    const [callEl, subEl, ansEl, metaEl] = show.children;
    startBtn.textContent = 'Stop';
    startBtn.onclick = stop;
    const tr = transport(lastBpm, (beat, t) => {
      const bar = Math.floor(beat / bpb);
      const b = beat % bpb;
      if (bar >= totalBars) {
        at(t, finish);
        return tr.stop();
      }
      click(t, b === 0 ? 2 : 1);
      at(t, () => {
        if (bar === 0) {
          callEl.textContent = String(b + 1);
          return;
        }
        const idx = Math.floor((bar - 1) / cfg.barsPerCall);
        if (b === 0 && (bar - 1) % cfg.barsPerCall === 0) {
          const c = calls[idx];
          callEl.textContent = c.big;
          subEl.textContent = c.small;
          const prev = calls[idx - 1];
          ansEl.textContent = prev ? `Last: ${prev.big} = ${prev.answer}` : '';
          metaEl.textContent = `${idx + 1} / ${n}`;
        }
      });
    });
    active = { stop };
    function stop() {
      tr.stop();
      finish();
    }
    function finish() {
      if (active?.stop === stop) active = null;
      startBtn.textContent = 'Again';
      startBtn.onclick = run;
      const last = calls[calls.length - 1];
      ansEl.textContent = last ? `Last: ${last.big} = ${last.answer}` : '';
      subEl.textContent = 'Done. Close this and mark yourself.';
    }
  }
}

// Key caller: calls a key and progression, counts in, plays a bass root on
// the strong beats, highlights the current chord. Chord names hidden by default.
export function openKeyCaller(card, bpm, progressions, onDone) {
  const cfg = { beatsPerBar: 4, barsPerChord: 1, rounds: 6, passes: 2, bass: true, mode: 'major', ...card.runnerConfig };
  const progs = cfg.progressions.map((id) => progressions.find((p) => p.id === id)).filter(Boolean);
  const keys = M.resolveKeys(cfg.keys, cfg.mode);
  const ov = overlay(card.title, () => onDone(lastBpm));
  let lastBpm = bpm;

  const tempo = h('input', { type: 'number', value: bpm, min: 30, max: 240, inputmode: 'numeric' });
  const bars = h('select', {}, h('option', { value: 1 }, '1 bar'), h('option', { value: 2 }, '2 bars'), h('option', { value: 4 }, '4 bars'));
  bars.value = String(cfg.barsPerChord);
  const rounds = h('input', { type: 'number', value: cfg.rounds, min: 1, max: 30, inputmode: 'numeric' });
  const meter = h('select', {}, h('option', { value: 4 }, '4/4'), h('option', { value: 6 }, '6/8'), h('option', { value: 5 }, '5/4'), h('option', { value: 3 }, '3/4'));
  meter.value = String(cfg.beatsPerBar);
  const bassOn = h('input', { type: 'checkbox' });
  bassOn.checked = cfg.bass;
  const names = h('input', { type: 'checkbox' });
  const shortGap = h('input', { type: 'checkbox' });
  const power = h('input', { type: 'checkbox' });

  const stage = h('div', { class: 'stage' });
  const startBtn = h('button', { class: 'btn big', onclick: run }, 'Start');
  ov.body.append(
    h('div', { class: 'row' }, field('Tempo', tempo)),
    h('details', { class: 'settings' }, h('summary', {}, 'Game settings'),
      h('div', { class: 'row wrap' },
        field('Per chord', bars), field('Rounds', rounds), field('Meter', meter)),
      h('div', { class: 'row wrap' },
        h('label', { class: 'check' }, bassOn, ' Bass note'),
        h('label', { class: 'check' }, names, ' Show chord names'),
        h('label', { class: 'check' }, power, ' Name as power chords'),
        h('label', { class: 'check' }, shortGap, ' Shorter gaps'))),
    startBtn, stage);

  function accentsFor(bpb) {
    return { 3: [0], 4: [0, 2], 5: [0, 3], 6: [0, 3] }[bpb] || [0];
  }

  function run() {
    stopActive();
    lastBpm = Number(tempo.value) || bpm;
    const bpb = Number(meter.value);
    const perChord = Number(bars.value);
    const nRounds = Number(rounds.value) || cfg.rounds;
    const gapBars = shortGap.checked ? 0 : 1;
    const strong = accentsFor(bpb);

    // Build the bar timeline.
    const timeline = [];
    const calls = [];
    let prevKey = null;
    for (let r = 0; r < nRounds; r++) {
      const prog = M.pick(progs);
      const key = M.pick(keys, prevKey);
      prevKey = key;
      const mode = prog.mode;
      const call = {
        prog, key, mode,
        label: `${prog.name} in ${M.keyLabel(key, mode)}`,
        chords: prog.steps.map((s) => ({ r: s.r, name: M.chordName(key, mode, s, power.checked), hz: M.bassHz(M.chordRootPc(key, s)) })),
      };
      calls.push(call);
      const lead = r === 0 ? 1 : gapBars;
      for (let i = 0; i < lead; i++) timeline.push({ type: 'countin', round: r });
      for (let p = 0; p < cfg.passes; p++) {
        call.chords.forEach((ch, si) => {
          for (let b = 0; b < perChord; b++) timeline.push({ type: 'play', round: r, pass: p, step: si, first: b === 0 });
        });
      }
    }

    stage.replaceChildren(
      h('div', { class: 'call' }, ''),
      h('div', { class: 'chords' }),
      h('div', { class: 'dots' }, ...Array.from({ length: bpb }, (_, i) => h('span', { class: strong.includes(i) ? 'dot accent' : 'dot' }))),
      h('div', { class: 'meta' }, ''),
      h('div', { class: 'next' }, ''),
      h('button', { class: 'btn ghost', onclick: () => stage.classList.toggle('reveal') }, 'Reveal chord names'));
    const [callEl, chordsEl, dotsEl, metaEl, nextEl] = stage.children;
    stage.classList.toggle('reveal', names.checked);
    let shownRound = -1;

    function showRound(r) {
      const c = calls[r];
      callEl.textContent = c.label;
      chordsEl.replaceChildren(...c.chords.map((ch) =>
        h('div', { class: 'chord' }, h('div', { class: 'num' }, ch.r), h('div', { class: 'name' }, ch.name))));
      shownRound = r;
    }

    startBtn.textContent = 'Stop';
    startBtn.onclick = stop;
    const tr = transport(lastBpm, (beat, t, spb) => {
      const barIdx = Math.floor(beat / bpb);
      const b = beat % bpb;
      const bar = timeline[barIdx];
      if (!bar) {
        at(t, finish);
        return tr.stop();
      }
      click(t, b === 0 ? 2 : strong.includes(b) ? 1 : 0.6);
      if (bar.type === 'play' && bassOn.checked && strong.includes(b)) {
        bass(t, calls[bar.round].chords[bar.step].hz, spb * 1.6);
      }
      at(t, () => {
        [...dotsEl.children].forEach((d, j) => d.classList.toggle('on', j === b));
        if (bar.round !== shownRound) showRound(bar.round);
        if (bar.type === 'countin') {
          metaEl.textContent = `Round ${bar.round + 1}/${calls.length} · count-in ${b + 1}`;
          [...chordsEl.children].forEach((el) => el.classList.remove('now'));
        } else {
          metaEl.textContent = `Round ${bar.round + 1}/${calls.length} · pass ${bar.pass + 1}/${cfg.passes}`;
          [...chordsEl.children].forEach((el, j) => el.classList.toggle('now', j === bar.step));
        }
        const nextBar = timeline[barIdx + 1];
        nextEl.textContent = nextBar && nextBar.round !== bar.round ? `Next: ${calls[nextBar.round].label}` : '';
      });
    });
    active = { stop };
    function stop() {
      tr.stop();
      finish();
    }
    function finish() {
      if (active?.stop === stop) active = null;
      startBtn.textContent = 'Again';
      startBtn.onclick = run;
      metaEl.textContent = 'Done. Close this and mark yourself.';
      nextEl.textContent = '';
      stage.classList.add('reveal');
    }
  }
}

export { h };
