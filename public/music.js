// Music-theory helpers for the games: note spelling, keys, chord names, frets.

const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

// Conventional key names (how a bandmate would call them).
const MAJOR_KEYS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR_KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
const FLAT_MAJOR = new Set([1, 3, 5, 8, 10]); // D♭ E♭ F A♭ B♭
const FLAT_MINOR = new Set([0, 2, 3, 5, 7, 10]); // Cm Dm E♭m Fm Gm B♭m

export const STRING_NAMES = { 6: 'low E', 5: 'A', 4: 'D', 3: 'G', 2: 'B', 1: 'high E' };
const OPEN_PC = { 6: 4, 5: 9, 4: 2, 3: 7, 2: 11, 1: 4 };

export function pc(name) {
  const n = name.replace('#', '♯').replace(/b$/, '♭').replace(/^([A-G])b/, '$1♭');
  let i = SHARP.indexOf(n);
  if (i < 0) i = FLAT.indexOf(n);
  if (i < 0) throw new Error(`bad note ${name}`);
  return i;
}

export function keyName(keyPc, mode) {
  return (mode === 'minor' ? MINOR_KEYS : MAJOR_KEYS)[keyPc];
}

export function keyLabel(keyPc, mode) {
  return keyName(keyPc, mode) + (mode === 'minor' ? ' minor' : '');
}

function spell(notePc, keyPc, mode) {
  const flats = mode === 'minor' ? FLAT_MINOR.has(keyPc) : FLAT_MAJOR.has(keyPc);
  return (flats ? FLAT : SHARP)[notePc];
}

export function chordName(keyPc, mode, step, power = false) {
  const root = (keyPc + step.s) % 12;
  const n = spell(root, keyPc, mode);
  if (power) return n + '5';
  return n + ({ min: 'm', dom7: '7', 5: '5' }[step.q] || '');
}

export function chordRootPc(keyPc, step) {
  return (keyPc + step.s) % 12;
}

// Random spelling for black keys so both names get practised.
export function randomSpelling(notePc) {
  return Math.random() < 0.5 ? SHARP[notePc] : FLAT[notePc];
}

// Common chord spellings (C♯m but D♭, F♯ but B♭...).
export function chordSpelling(notePc, quality) {
  const majorNames = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const minorNames = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
  if (quality === 'min') return minorNames[notePc] + 'm';
  if (quality === 'power') return majorNames[notePc] + '5';
  return majorNames[notePc];
}

export function fretOf(notePc, string) {
  const f = (notePc - OPEN_PC[string] + 12) % 12;
  return f === 0 ? '0 or 12' : f <= 3 ? `${f} (or ${f + 12})` : String(f);
}

export function bassHz(notePc) {
  // Root in E2..D♯3 so phone speakers have a chance.
  const midi = 40 + ((notePc - 4 + 12) % 12);
  return 440 * 2 ** ((midi - 69) / 12);
}

export function resolveKeys(spec, mode) {
  if (spec === 'all' || !spec) return [...Array(12).keys()];
  return spec.map(pc);
}

export function pick(arr, avoid) {
  if (arr.length === 1) return arr[0];
  let x;
  do x = arr[Math.floor(Math.random() * arr.length)]; while (x === avoid);
  return x;
}
