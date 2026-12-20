// SVG diagrams (chord boxes, fretboards, scale boxes) and reference chips:
// text like "play [[chord:G/open]] with [[term:palm-mute|palm muting]]"
// renders the tokens as tappable chips that open the diagram or definition.

import * as T from './theory.js';

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

// ------------------------------------------------------------- chord box ---

export function chordBox(v, { size = 110, title = true } = {}) {
  const frets = v.frets;
  const played = frets.filter((f) => f != null && f > 0);
  const maxF = played.length ? Math.max(...played) : 0;
  const minF = played.length ? Math.min(...played) : 1;
  const base = maxF > 4 ? minF : 1;
  const nFrets = Math.max(4, maxF - base + 1);
  const W = 100;
  const top = title ? 38 : 22;
  const gap = 17;
  const H = top + nFrets * gap + 10;
  const sx = (i) => 18 + i * 13; // i: 0 = low E
  const fy = (f) => top + (f - base + 0.5) * gap;
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: size, class: 'chordbox', role: 'img', 'aria-label': `${v.name} chord diagram, ${T.tabString(frets)}` });

  if (title) el.append(svg('text', { x: W / 2, y: 13, 'text-anchor': 'middle', class: 'cb-title' }, v.name));
  for (let i = 0; i < 6; i++) el.append(svg('line', { x1: sx(i), y1: top, x2: sx(i), y2: top + nFrets * gap, class: 'cb-line' }));
  for (let f = 0; f <= nFrets; f++) {
    el.append(svg('line', { x1: sx(0), y1: top + f * gap, x2: sx(5), y2: top + f * gap, class: f === 0 && base === 1 ? 'cb-nut' : 'cb-line' }));
  }
  if (base > 1) el.append(svg('text', { x: 9, y: top + gap * 0.65, 'text-anchor': 'end', class: 'cb-fret' }, `${base}`));

  // barre: the same finger on 2+ strings at one fret
  const fingers = v.fingers || [];
  const barres = new Map();
  frets.forEach((f, i) => {
    const fg = fingers[i];
    if (f && fg) {
      const key = `${fg}@${f}`;
      barres.set(key, [...(barres.get(key) || []), i]);
    }
  });
  const inBarre = new Set();
  for (const [key, strs] of barres) {
    if (strs.length < 2) continue;
    const f = Number(key.split('@')[1]);
    const a = Math.min(...strs);
    const b = Math.max(...strs);
    el.append(svg('rect', { x: sx(a) - 5.5, y: fy(f) - 5.5, width: sx(b) - sx(a) + 11, height: 11, rx: 5.5, class: 'cb-dot' }));
    strs.forEach((s) => { if (s !== a) inBarre.add(s); });
  }

  frets.forEach((f, i) => {
    const x = sx(i);
    const string = 6 - i;
    if (f == null) {
      el.append(svg('text', { x, y: top - 5, 'text-anchor': 'middle', class: 'cb-mark' }, '×'));
    } else if (f === 0) {
      el.append(svg('circle', { cx: x, cy: top - 8, r: 3.6, class: 'cb-open' }));
    } else if (!inBarre.has(i)) {
      const isRoot = (T.OPEN_PC[string] + f) % 12 === v.root;
      el.append(svg('circle', { cx: x, cy: fy(f), r: 5.5, class: isRoot ? 'cb-root' : 'cb-dot' }));
      if (fingers[i]) el.append(svg('text', { x, y: fy(f) + 3.3, 'text-anchor': 'middle', class: 'cb-finger' }, fingers[i]));
    }
  });
  return el;
}

// -------------------------------------------------------------- fretboard ---
// opts: from, to, highlight (string number), dots [{string, fret, label, cls}],
// heat (string, fret) -> {v: 0..1 | null, label}

export function fretboard({ from = 0, to = 12, highlight = null, dots = [], heat = null, labels = true, tap = null } = {}) {
  const fw = 50;
  const left = from === 0 ? 56 : 26;
  const W = left + (to - Math.max(from, 1) + 1) * fw + 10;
  const sy = (s) => 22 + (s - 1) * 28;
  const H = sy(6) + 34;
  const fx = (f) => (f === 0 ? left - 24 : left + (f - Math.max(from, 1) + 0.5) * fw);
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'fretboard', role: 'img', 'aria-label': 'Fretboard diagram' });

  el.append(svg('rect', { x: left, y: sy(1) - 6, width: W - left - 10, height: sy(6) - sy(1) + 12, class: 'fb-wood', rx: 3 }));
  for (const f of [3, 5, 7, 9, 15, 17]) {
    if (f >= Math.max(from, 1) && f <= to) el.append(svg('circle', { cx: fx(f), cy: (sy(3) + sy(4)) / 2, r: 6, class: 'fb-inlay' }));
  }
  if (12 >= Math.max(from, 1) && 12 <= to) {
    el.append(svg('circle', { cx: fx(12), cy: (sy(2) + sy(3)) / 2, r: 5, class: 'fb-inlay' }));
    el.append(svg('circle', { cx: fx(12), cy: (sy(4) + sy(5)) / 2, r: 5, class: 'fb-inlay' }));
  }
  for (let f = Math.max(from, 1) - 1; f <= to; f++) {
    const x = left + (f - Math.max(from, 1) + 1) * fw;
    el.append(svg('line', { x1: x, y1: sy(1) - 6, x2: x, y2: sy(6) + 6, class: f === 0 ? 'fb-nut' : 'fb-fret' }));
    if (labels && f + 1 <= to && f + 1 >= 1) el.append(svg('text', { x: fx(f + 1), y: H - 6, 'text-anchor': 'middle', class: 'fb-num' }, f + 1));
  }

  for (let s = 1; s <= 6; s++) {
    const on = highlight === s;
    el.append(svg('line', { x1: from === 0 ? 4 : left, y1: sy(s), x2: W - 10, y2: sy(s),
      class: on ? 'fb-string on' : highlight ? 'fb-string dim' : 'fb-string', 'stroke-width': on ? 7 : 1 + (s - 1) * 0.45 }));
  }
  if (highlight) {
    el.append(svg('text', { x: 3, y: sy(highlight) - 8, class: 'fb-strlabel' }, T.STRING_NAME[highlight]));
  }

  // heat cells sit on top of the strings so their labels stay readable
  if (heat) {
    for (let s = 1; s <= 6; s++) {
      for (let f = from; f <= to; f++) {
        const h = heat(s, f);
        if (!h) continue;
        const r = svg('rect', { x: fx(f) - 21, y: sy(s) - 11, width: 42, height: 22, rx: 5, class: 'fb-heat', style: `fill:${heatColor(h.v)}` });
        r.append(svg('title', {}, h.title || ''));
        el.append(r);
        el.append(svg('text', { x: fx(f), y: sy(s) + 4.5, 'text-anchor': 'middle', class: h.v == null ? 'fb-heat-label none' : 'fb-heat-label' }, h.label));
      }
    }
  }


  // tap mode: a target on every fret of one string
  if (tap) {
    for (let f = from; f <= to; f++) {
      const x0 = f === 0 ? 2 : left + (f - Math.max(from, 1)) * fw;
      const w = f === 0 ? left - 4 : fw;
      const r = svg('rect', { x: x0, y: sy(tap.string) - 16, width: w, height: 32, class: 'fb-tap', role: 'button', 'aria-label': f === 0 ? 'Open string' : `Fret ${f}` });
      r.addEventListener('pointerdown', (e) => { e.preventDefault(); tap.onTap(f); });
      el.append(r);
    }
  }

  for (const d of dots) {
    el.append(svg('circle', { cx: fx(d.fret), cy: sy(d.string), r: 12.5, class: `fb-dot ${d.cls || ''}` }));
    if (d.label) el.append(svg('text', { x: fx(d.fret), y: sy(d.string) + 4.5, 'text-anchor': 'middle', class: 'fb-dot-label' }, d.label));
  }
  return el;
}

export function heatColor(v) {
  if (v == null) return 'var(--heat-none)';
  // struggling red -> amber -> green -> deep green, so solid and mastered differ
  if (v < 0.6) return `hsl(${Math.round(8 + (v / 0.6) * 30)} 62% 48%)`;
  if (v < 0.85) return `hsl(${Math.round(38 + ((v - 0.6) / 0.25) * 70)} 60% 42%)`;
  const t = Math.min(1, (v - 0.85) / 0.15);
  return `hsl(${Math.round(115 + t * 30)} 55% ${Math.round(40 - t * 14)}%)`;
}

export function scaleDiagram(scale, rootName = 'A') {
  const rootPc = T.pc(rootName);
  let rf = T.fretOf(rootPc, scale.rootString);
  if (rf === 0) rf = 12;
  const roots = new Set(scale.roots.map(([s, o]) => `${s}:${o}`));
  const blue = new Set((scale.blueNotes || []).map(([s, o]) => `${s}:${o}`));
  const dots = scale.pattern.map(([s, o]) => ({
    string: s, fret: rf + o,
    cls: roots.has(`${s}:${o}`) ? 'root' : blue.has(`${s}:${o}`) ? 'blue' : '',
    label: roots.has(`${s}:${o}`) ? 'R' : blue.has(`${s}:${o}`) ? '♭5' : '',
  }));
  return fretboard({ from: Math.max(1, rf - 1), to: rf + 4, dots });
}

// ---------------------------------------------------------- reference chips ---

const TOKEN = /\[\[(chord|term|scale|rhythm):([^\]|]+)(?:\|([^\]]+))?\]\]/g;

export function rich(text, cat) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of String(text).matchAll(TOKEN)) {
    if (m.index > last) frag.append(document.createTextNode(text.slice(last, m.index)));
    const [, type, id, label] = m;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip ref-${type}`;
    btn.dataset.ref = `${type}:${id}`;
    btn.textContent = label || refLabel(type, id, cat);
    frag.append(btn);
    last = m.index + m[0].length;
  }
  if (last < text.length) frag.append(document.createTextNode(text.slice(last)));
  return frag;
}

function refLabel(type, id, cat) {
  if (type === 'chord') return cat.voicings.get(id)?.name || id;
  if (type === 'term') return (cat.terms.get(id)?.title || id).toLowerCase();
  if (type === 'scale') return cat.scales.get(id.split('@')[0])?.name || id;
  if (type === 'rhythm') return (cat.rhythms.get(id)?.name || id).toLowerCase();
  return id;
}

export function refContent(ref, cat) {
  const [type, ...rest] = ref.split(':');
  const id = rest.join(':');
  const box = document.createElement('div');
  box.className = 'ref';
  const h = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  };
  if (type === 'chord') {
    const v = cat.voicings.get(id);
    if (!v) return box.append(h('p', '', `Unknown chord ${id}`)), box;
    box.append(h('h3', '', v.name), chordBox(v, { size: 150, title: false }),
      h('p', 'tab', `Tab (low E → high e): ${T.tabString(v.frets)}`),
      h('p', 'muted', v.label),
      h('p', '', readName(v.name)));
    if (v.note) box.append(h('p', '', v.note));
    if (v.term) box.append(rich(`See [[term:${v.term}]].`, cat));
  } else if (type === 'note') {
    // note:<pitch class>@<string>
    const [pc, s] = id.split('@').map(Number);
    const f = T.fretOf(pc, s);
    const frets = f === 0 ? [0, 12] : [f];
    box.append(h('h3', '', `${T.bothNames(pc)} on the ${T.STRING_NAME[s]} string`),
      fretboard({ from: 0, to: 12, highlight: s, dots: frets.map((fret) => ({ string: s, fret, label: T.callName(pc, () => 0), cls: 'root' })) }),
      h('p', '', f === 0 ? `It's the open ${T.STRING_NAME[s]} string, and again at the 12th fret.` : `Fret ${f}${f + 12 <= 15 ? `, and again 12 frets up at ${f + 12}` : ''}.`),
      h('p', 'muted', s >= 5 ? `The ${T.STRING_NAME[s]} string is where barre and power chords keep their root, so this note is the key to a chord shape.` : `A note on the ${T.STRING_NAME[s]} string.`));
  } else if (type === 'pair') {
    // pair:<voicing>~<voicing>
    const vs = id.split('~').map((v) => cat.voicings.get(v)).filter(Boolean);
    box.append(h('h3', '', vs.map((v) => v.name).join(' ↔ ')));
    const row = h('div', 'shapes');
    for (const v of vs) row.append(chordBox(v, { size: 110 }));
    box.append(row, h('p', '', 'One-minute changes: switch between these two for a minute and count the clean changes. Fluent is about 100 a minute.'));
    box.append(rich('See [[term:one-minute-changes]].', cat));
  } else if (type === 'prog') {
    // prog:<progression id>@<key pitch class>
    const [pid, k] = id.split('@');
    const p = cat.progressions.get(pid);
    if (p) {
      const kp = Number(k);
      const names = p.steps.map((st) => T.stepChordAscii(kp, p.mode, st));
      box.append(h('h3', '', `${p.name} in ${T.keyLabel(kp, p.mode)}`));
      const seq = h('p', 'progline');
      p.steps.forEach((st, i) => {
        if (i) seq.append(document.createTextNode(' → '));
        const vid = cat.voicings.has(`${names[i]}/open`) ? `${names[i]}/open` : cat.voicings.has(`${names[i]}/small`) ? `${names[i]}/small` : null;
        const label = `${T.pretty(names[i])} (${st.r})`;
        if (vid) seq.append(rich(`[[chord:${vid}|${label}]]`, cat));
        else seq.append(document.createTextNode(label));
      });
      box.append(seq, h('p', 'muted', 'Roman numerals count up the key: I is the key chord, IV and V the chords on its 4th and 5th notes. Upper case is major, lower case minor, 7 adds the bluesy seventh. Tap a chord for its shape.'));
    }
  } else if (type === 'drill') {
    // drill:<skill id>: what the drill is, its shapes or pattern, and links
    const a = cat.atoms.get(id);
    const d = a?.drill;
    if (d) {
      box.append(h('h3', '', a.label));
      const what = d.what || d.teaches;
      if (what) { const p = h('p', ''); p.append(rich(what, cat)); box.append(p); }
      if (d.scale && cat.scales.get(d.scale)) box.append(scaleDiagram(cat.scales.get(d.scale), d.scaleRoot || 'A'));
      else if (d.rhythm && cat.rhythms.get(d.rhythm)) box.append(rhythmGrid(cat.rhythms.get(d.rhythm)));
      const shapes = d.shapeRows?.[0]?.shapes || d.shapes || [];
      if (shapes.length) {
        if (d.shapeRows?.[0]?.label) box.append(h('p', 'muted', d.shapeRows[0].label));
        const row = h('div', 'shapes');
        for (const v of shapes.slice(0, 6).map((x) => cat.voicings.get(x)).filter(Boolean)) row.append(chordBox(v, { size: 90 }));
        box.append(row);
      }
      if (d.links?.length) box.append(linkList(d.links));
    }
  } else if (type === 'term') {
    const t = cat.terms.get(id);
    box.append(h('h3', '', t?.title || id), h('p', '', t?.text || ''));
    if (t?.links?.length) box.append(linkList(t.links));
  } else if (type === 'rhythm') {
    const r = cat.rhythms.get(id);
    if (r) {
      box.append(h('h3', '', r.name), rhythmGrid(r), h('p', '', r.text));
      if (r.links?.length) box.append(linkList(r.links));
    }
  } else if (type === 'scale') {
    const [sid, root = 'A'] = id.split('@');
    const s = cat.scales.get(sid);
    if (s) {
      box.append(h('h3', '', `${s.name} in ${T.pretty(root)}`), scaleDiagram(s, root),
        h('p', 'muted', 'R = root. Move the whole shape so R on the low E string lands on the key you want.'));
      if (s.term) box.append(rich(`See [[term:${s.term}]].`, cat));
    }
  }
  return box;
}

// What a chord symbol says, in plain words.
export function readName(name) {
  const root = name.match(/^[A-G][#b♯♭]?/)?.[0] || '';
  const rest = name.slice(root.length).replace(/\s*\(.*\)$/, '');
  const say = {
    '': 'a plain letter means a major chord',
    m: 'the m means minor',
    5: 'the 5 means a power chord: just the root and its fifth, no third, so it is neither major nor minor',
    7: 'the 7 means a dominant seventh: a major chord plus the flat seventh, the bluesy sound of the 12-bar',
    m7: 'the m7 means a minor seventh: a minor chord plus the flat seventh',
  }[rest];
  return say ? `Reading the name: ${T.pretty(root)} is the root; ${say}.` : `Reading the name: ${T.pretty(root)} is the root.`;
}

// A strum or pick pattern: counts on top, strokes below, accents marked.
export function rhythmGrid(r) {
  const glyph = { D: '↓', U: '↑', '-': '·', x: '✕' };
  const grid = document.createElement('div');
  grid.className = 'rhythm';
  grid.style.gridTemplateColumns = `repeat(${r.cells.length}, minmax(0, 1fr))`;
  grid.setAttribute('role', 'img');
  grid.setAttribute('aria-label', `${r.name}: ${r.cells.join(' ')}`);
  r.counts.forEach((c, i) => {
    const e = document.createElement('span');
    e.className = /^\d$/.test(c) ? 'rc beat' : 'rc';
    e.textContent = c;
    grid.append(e);
  });
  r.cells.forEach((c, i) => {
    const e = document.createElement('span');
    e.className = `rs${(r.accents || []).includes(i) ? ' acc' : ''}${c === '-' ? ' miss' : ''}`;
    e.textContent = glyph[c] ?? c;
    grid.append(e);
  });
  return grid;
}

export function linkList(links) {
  const ul = document.createElement('ul');
  ul.className = 'links';
  for (const l of links) {
    if (!/^https:\/\//.test(l.url)) continue;
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = l.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = l.label;
    li.append(a);
    ul.append(li);
  }
  return ul;
}

// One popover for the whole page: tap a chip to open it, tap outside or
// press Escape to close. Hover opens it on devices with a mouse.
export function installPopover(getCat) {
  const pop = document.createElement('div');
  pop.className = 'popover';
  pop.hidden = true;
  document.body.append(pop);
  let anchor = null;
  let hoverTimer = null;

  const open = (chip) => {
    anchor = chip;
    pop.replaceChildren(refContent(chip.dataset.ref, getCat()));
    pop.hidden = false;
    const wide = window.innerWidth >= 700;
    pop.classList.toggle('sheet', !wide);
    if (wide) {
      const r = chip.getBoundingClientRect();
      const pw = pop.offsetWidth;
      const left = Math.min(Math.max(8, r.left + r.width / 2 - pw / 2), window.innerWidth - pw - 8);
      const below = r.bottom + 8 + pop.offsetHeight < window.innerHeight;
      pop.style.left = `${left}px`;
      pop.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - pop.offsetHeight - 8)}px`;
    } else {
      pop.style.left = '';
      pop.style.top = '';
    }
  };
  const close = () => {
    pop.hidden = true;
    anchor = null;
  };

  document.addEventListener('click', (e) => {
    const chip = e.target.closest?.('.chip[data-ref], .sk[data-ref]');
    if (chip) {
      e.preventDefault();
      if (anchor === chip && !pop.hidden) close();
      else open(chip);
    } else if (!pop.contains(e.target)) {
      close();
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  if (window.matchMedia?.('(hover: hover)').matches) {
    document.addEventListener('mouseover', (e) => {
      const chip = e.target.closest?.('.chip[data-ref], .sk[data-ref]');
      clearTimeout(hoverTimer);
      if (chip && chip !== anchor) hoverTimer = setTimeout(() => open(chip), 250);
    });
  }
  window.addEventListener('scroll', () => { if (!pop.classList.contains('sheet')) close(); }, { passive: true });
}
