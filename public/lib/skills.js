// Skills ("atoms"): the smallest things that get scored. Built from the
// catalog, each with a family, tags (for the plan's unlocks), a priority
// (how common it is in real music, 0..1 within its family) and a scoring
// kind:
//   hit    - each call is got / missed (note finder, chord finder, key caller)
//   value  - a measured number against a target (chord changes per minute)
//   rated  - a self-mark plus a tempo against a target (technique, scales)

import * as T from './theory.js';

export function buildCatalog(catalog) {
  const voicings = T.buildVoicings(catalog);
  const atoms = new Map();
  const add = (a) => atoms.set(a.id, a);
  const W = catalog.weights;

  // Notes on strings. Lower frets break ties so landmarks come first.
  for (let s = 6; s >= 1; s--) {
    for (let p = 0; p < 12; p++) {
      const fret = T.fretOf(p, s);
      let pr = W.notes[T.ASCII[p]] * W.strings[s];
      if (p === T.OPEN_PC[s]) pr *= W.openStringNote;
      pr -= fret * 0.001;
      add({
        id: `note:${T.ASCII[p]}@${s}`, family: 'notes', kind: 'hit', priority: pr,
        tags: [`notes@${s}`], pc: p, string: s,
        label: `${T.bothNames(p)} on the ${T.STRING_NAME[s]} string`,
        short: `${T.bothNames(p)} (${T.STRING_NAME[s]})`,
      });
    }
  }

  // Movable chord voicings. Barre shapes wait for their barre drill.
  const shapeReq = new Map((catalog.shapes || []).filter((s) => s.requires).map((s) => [s.tag, s.requires]));
  for (const v of voicings.values()) {
    if (v.open) continue;
    const keyW = v.chord.includes('m') && !v.chord.endsWith('5')
      ? W.minorKeys[T.MINOR_NAMES[v.root]] ?? 0.5
      : W.majorKeys[T.MAJOR_NAMES[v.root]] ?? 0.5;
    const shapeW = W.shapes[v.shapeTag.split(':')[1]] ?? 0.5;
    // A root at the 12th fret is the open chord moved up an octave: rarely played.
    const octaveUp = v.rootFret === 12 ? 0.4 : 1;
    add({
      id: `chord:${v.id}`, family: 'chords', kind: 'hit',
      priority: keyW * shapeW * octaveUp - v.rootFret * 0.001,
      tags: [v.shapeTag], voicing: v.id, requires: shapeReq.get(v.shapeTag),
      label: `${v.name} (${v.label})`, short: v.name,
    });
  }

  // Open-chord changes, weighted by how often each pair is adjacent in the
  // common progressions in the common open-chord keys.
  const pairW = new Map();
  for (const prog of catalog.progressions) {
    const pw = W.progressions[prog.id] ?? 0.5;
    const keys = catalog.pairKeys[prog.mode] || [];
    const keyWeights = prog.mode === 'minor' ? W.minorKeys : W.majorKeys;
    for (const k of keys) {
      const kp = T.pc(k);
      const vid = (name) => (voicings.has(`${name}/open`) ? `${name}/open` : voicings.has(`${name}/small`) ? `${name}/small` : null);
      const ids = prog.steps.map((st) => vid(T.stepChordAscii(kp, prog.mode, st)));
      const seen = new Set(); // each pair counts once per progression and key
      for (let i = 0; i < ids.length; i++) {
        const a = ids[i];
        const b = ids[(i + 1) % ids.length];
        if (!a || !b || a === b) continue;
        const key = [a, b].sort().join('~');
        if (seen.has(key)) continue;
        seen.add(key);
        pairW.set(key, (pairW.get(key) || 0) + pw * (keyWeights[k] ?? 0.5));
      }
    }
  }
  const maxPair = Math.max(...pairW.values());
  for (const [key, w] of pairW) {
    const [a, b] = key.split('~');
    add({
      id: `change:${key}`, family: 'changes', kind: 'value', target: catalog.targets.changes, unit: 'changes/min',
      priority: w / maxPair, tags: [a.includes('/small') || b.includes('/small') ? 'changes:F' : a.includes('7') || b.includes('7') ? 'changes:7ths' : 'changes:open'], pair: [a, b],
      label: `${voicings.get(a).name} ↔ ${voicings.get(b).name}`, short: `${voicings.get(a).name}–${voicings.get(b).name}`,
    });
  }

  // Progressions in every key.
  for (const prog of catalog.progressions) {
    const keyWeights = prog.mode === 'minor' ? W.minorKeys : W.majorKeys;
    const names = prog.mode === 'minor' ? T.MINOR_NAMES : T.MAJOR_NAMES;
    for (let k = 0; k < 12; k++) {
      add({
        id: `prog:${prog.id}@${names[k]}`, family: 'progs', kind: 'hit',
        priority: (W.progressions[prog.id] ?? 0.5) * (keyWeights[names[k]] ?? 0.4),
        tags: [`progs:${prog.id}`], prog: prog.id, key: k, mode: prog.mode,
        label: `${prog.name} in ${T.keyLabel(k, prog.mode)}`, short: `${T.pretty(names[k])}${prog.mode === 'minor' ? 'm' : ''} ${prog.name.split(' ')[0]}`,
      });
    }
  }

  // Technique and scale drills.
  for (const d of catalog.drills) {
    add({
      id: d.id, family: d.family, kind: 'rated', priority: d.priority, tags: [d.id],
      target: d.target, start: d.start, unit: d.unit, label: d.title, short: d.title, drill: d,
    });
  }
  for (const s of catalog.songs || []) {
    const drill = { ...s, what: s.teaches, playOver: s.playOver };
    add({
      id: s.id, family: 'songs', kind: 'rated', priority: 1 - s.week * 0.01, tags: [s.id],
      unit: 'none', label: `${s.title} (${s.artist})`, short: s.title, drill,
    });
  }
  for (const x of catalog.extras) {
    add({
      id: x.id, family: 'apply', kind: x.unit === 'none' ? 'rated' : 'value', priority: 1, tags: [x.id],
      target: x.target, unit: x.unit, label: x.title, short: x.title, drill: x,
    });
  }

  return {
    atoms,
    voicings,
    progressions: new Map(catalog.progressions.map((p) => [p.id, p])),
    scales: new Map(catalog.scales.map((s) => [s.id, s])),
    terms: new Map(catalog.terms.map((t) => [t.id, t])),
    rhythms: new Map((catalog.rhythms || []).map((r) => [r.id, r])),
    drills: new Map(catalog.drills.map((d) => [d.id, d])),
    extras: new Map(catalog.extras.map((d) => [d.id, d])),
    raw: catalog,
  };
}

export function familyAtoms(cat, family) {
  return [...cat.atoms.values()].filter((a) => a.family === family).sort((a, b) => b.priority - a.priority);
}
