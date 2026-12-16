// Web Audio: click, bass note, beeps, and a look-ahead transport so timing
// stays tight even when the page is busy. Phones need a tap before audio.

let ctx = null;

export function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function click(time, level = 1) {
  // level: 2 accent, 1 normal, 0.4 ghost (subdivision)
  const c = audio();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'square';
  o.frequency.value = level >= 2 ? 1760 : level >= 1 ? 1100 : 900;
  const peak = level >= 2 ? 0.35 : level >= 1 ? 0.22 : 0.08;
  g.gain.setValueAtTime(peak, time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + 0.035);
  o.connect(g).connect(c.destination);
  o.start(time);
  o.stop(time + 0.04);
}

export function bass(time, hz, dur) {
  const c = audio();
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, time);
  g.gain.exponentialRampToValueAtTime(0.5, time + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  for (const [type, mult, lvl] of [['triangle', 1, 1], ['sine', 2, 0.5]]) {
    const o = c.createOscillator();
    const og = c.createGain();
    o.type = type;
    o.frequency.value = hz * mult;
    og.gain.value = lvl;
    o.connect(og).connect(g);
    o.start(time);
    o.stop(time + dur + 0.05);
  }
  g.connect(c.destination);
}

export function beep(time, hz = 880, dur = 0.25) {
  const c = audio();
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.value = hz;
  g.gain.setValueAtTime(0.3, time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  o.connect(g).connect(c.destination);
  o.start(time);
  o.stop(time + dur + 0.02);
}

// Calls onBeat(beatIndex, audioTime) slightly ahead of each beat. Schedule
// sounds at audioTime; use at(audioTime, fn) to sync visuals.
export function transport(bpm, onBeat) {
  const c = audio();
  const spb = 60 / bpm;
  let next = c.currentTime + 0.15;
  let beat = 0;
  let stopped = false;
  const timer = setInterval(() => {
    while (!stopped && next < c.currentTime + 0.12) {
      onBeat(beat, next, spb);
      beat++;
      next += spb;
    }
  }, 25);
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    get stopped() {
      return stopped;
    },
  };
}

export function at(time, fn) {
  const ms = Math.max(0, (time - audio().currentTime) * 1000);
  return setTimeout(fn, ms);
}
