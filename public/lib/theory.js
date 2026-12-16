// Music theory: pitch classes, spelling, keys, frets, and chord voicings.
// Pure functions; no DOM. Strings are numbered 6 (low E) to 1 (high e).
// Fret arrays run from string 6 to string 1; null = not played.

export const ASCII = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
export const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const FLAT_MAJOR = new Set([1, 3, 5, 8, 10]);
const FLAT_MINOR = new Set([0, 2, 3, 5, 7, 10]);

export const OPEN_PC = { 6: 4, 5: 9, 4: 2, 3: 7, 2: 11, 1: 4 };
export const STRING_NAME = { 6: 'low E', 5: 'A', 4: 'D', 3: 'G', 2: 'B', 1: 'high E' };

export function pc(name) {
  const m = /^([A-G])(#|♯|b|♭)?/.exec(name);
  if (!m) throw new Error(`bad note name: ${name}`);
  let p = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
  if (m[2] === '#' || m[2] === '♯') p += 1;
  if (m[2] === 'b' || m[2] === '♭') p -= 1;
  return (p + 12) % 12;
}

// 'Bb' -> 'B♭', 'C#m' -> 'C♯m'
export function pretty(s) {
  return String(s).replace(/([A-G])#/g, '$1♯').replace(/([A-G])b/g, '$1♭');
}

export const sharpName = (p) => SHARP[p];
export const flatName = (p) => FLAT[p];
export const bothNames = (p) => (SHARP[p] === FLAT[p] ? SHARP[p] : `${SHARP[p]}/${FLAT[p]}`);

export function spellInKey(p, keyPc, mode) {
  const flats = mode === 'minor' ? FLAT_MINOR.has(keyPc) : FLAT_MAJOR.has(keyPc);
  return (flats ? FLAT : SHARP)[p];
}

export function keyName(keyPc, mode) {
  return (mode === 'minor' ? MINOR_NAMES : MAJOR_NAMES)[keyPc];
}

export function keyLabel(keyPc, mode) {
  return pretty(keyName(keyPc, mode)) + (mode === 'minor' ? ' minor' : '');
}

// ASCII chord name from a progression step in a key: 'Bb', 'F#m', 'E7'.
export function stepChordAscii(keyPc, mode, step) {
  const root = (keyPc + step.s) % 12;
  const flats = mode === 'minor' ? FLAT_MINOR.has(keyPc) : FLAT_MAJOR.has(keyPc);
  const name = (flats ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] : ASCII)[root];
  return name + ({ min: 'm', dom7: '7', 5: '5' }[step.q] || '');
}

export function stepChordName(keyPc, mode, step, power = false) {
  const root = (keyPc + step.s) % 12;
  const n = spellInKey(root, keyPc, mode);
  if (power) return n + '5';
  return n + ({ min: 'm', dom7: '7', 5: '5' }[step.q] || '');
}

export function fretOf(p, string) {
  return (p - OPEN_PC[string] + 12) % 12;
}

// All frets 0..max where pitch class p sits on the string.
export function fretsOf(p, string, max = 12) {
  const out = [];
  for (let f = fretOf(p, string); f <= max; f += 12) out.push(f);
  return out;
}

export function bassHz(p) {
  const midi = 40 + ((p - 4 + 12) % 12); // E2..D#3
  return 440 * 2 ** ((midi - 69) / 12);
}

// ---------------------------------------------------------------- voicings ---

function parseFrets(s) {
  return [...s].map((c) => (c === 'x' ? null : Number(c)));
}

// Builds every chord voicing the hub knows: the catalog's open chords plus
// each movable shape at all 12 roots.
export function buildVoicings(catalog) {
  const map = new Map();
  for (const c of catalog.openChords) {
    const [nameAscii, kind] = c.id.split('/');
    const m = /^([A-G][#b]?)(.*)$/.exec(nameAscii);
    map.set(c.id, {
      id: c.id,
      name: pretty(c.name || nameAscii),
      root: pc(m[1]),
      chord: nameAscii,
      kind,
      open: kind === 'open' || kind === 'rock' || kind === 'small' || kind === '2n',
      frets: parseFrets(c.frets),
      fingers: c.fingers ? [...c.fingers].map((x) => (x === 'x' || x === '0' ? null : Number(x))) : null,
      note: c.note || '',
      label: 'Open position',
    });
  }
  for (const shape of catalog.shapes) {
    for (let root = 0; root < 12; root++) {
      let r = fretOf(root, shape.rootString);
      if (r === 0) r = 12;
      const base = shape.quality === 'min' ? MINOR_NAMES[root] : MAJOR_NAMES[root];
      const suffix = { maj: '', min: 'm', 5: '5', dom7: '7' }[shape.quality];
      const chord = base + suffix;
      const id = `${chord}/${shape.key}`;
      map.set(id, {
        id,
        name: pretty(chord),
        root,
        chord,
        kind: shape.key,
        open: false,
        shapeTag: shape.tag,
        rootString: shape.rootString,
        rootFret: r,
        frets: shape.offsets.map((o) => (o == null ? null : r + o)),
        fingers: [...shape.fingers].map((x) => (x === 'x' ? null : Number(x))),
        label: `${shape.label}, ${ordinal(r)} fret`,
        term: shape.term,
      });
    }
  }
  return map;
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function tabString(frets) {
  // low to high, e.g. "3-2-0-0-0-3"
  return frets.map((f) => (f == null ? 'x' : f)).join('-');
}

// Note name for display in a note-finder call: random spelling for black keys.
export function callName(p, rnd = Math.random) {
  return SHARP[p] === FLAT[p] ? SHARP[p] : rnd() < 0.5 ? SHARP[p] : FLAT[p];
}
