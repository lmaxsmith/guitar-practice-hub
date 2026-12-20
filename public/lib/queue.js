// One run of a call drill (note finder, chord finder, key caller), scheduled
// the way a flashcard study session is. The order isn't fixed in advance: each
// call is picked from your answers so far.
//
// - Learning items are held to a criterion: for notes and chord shapes, 3
//   right for a skill that's new today, 2 for one you've started but don't
//   know yet. Learning to a criterion in each session, then relearning in
//   later sessions, is successive relearning (Rawson & Dunlosky). A miss
//   starts the count over.
// - The gap before an item comes back grows as it sticks: 1 call in between
//   after a miss, 2 after the first right answer, 5 after the second (like
//   Anki's learning steps). So a new skill is repeated close together at
//   first, then spread out as it holds.
// - At most `working` learning items at once (3). The next comes in as one is
//   learned, so a run takes on as many new skills as you actually learn in
//   it: more when they come easily, fewer when they don't.
// - Reviews that have come due are asked once each. A missed review goes back
//   to learning, to the relearning criterion.
// - Known skills only fill gaps the spacing needs, least recently asked first.
//   Skills that stuck earlier in the run can fill gaps too (one more check),
//   so the last one being learned isn't asked twice in a row.
// - An item asked `maxAsks` times without sticking is put aside for today
//   (Anki calls these leeches), so one hard note can't eat the run.
// - After `n` calls nothing new comes in; the run ends once what's started is
//   learned, or at n + 12 calls. It also ends early when there's nothing left
//   to learn or review.
//
// Answers can come in late (a Space press just after the next call starts
// counts for the one before) and can be changed: an item is never asked twice
// in a row, so an answer only matters from the call after next.

export function createQueue({
  learning = [], reviews = [], fillers = [], n = 30, working = 3,
  criterion = { fresh: 3, relearn: 2 }, gaps = [2, 5], missGap = 1, maxAsks = 7, keyOf = (id) => id,
}) {
  const inLearning = new Set(learning.map((x) => x.id));
  const waiting = learning.map((x) => ({ id: x.id, need: x.fresh ? criterion.fresh : criterion.relearn, got: 0, fresh: !!x.fresh }));
  const active = new Map(); // id -> { id, need, got, dueAt, asks, fresh }
  const graduated = new Set();
  const benched = new Set(); // asked maxAsks times without sticking: put aside for today
  const reviewQ = reviews.filter((id) => !inLearning.has(id));
  const fill = fillers.filter((id) => !inLearning.has(id) && !reviewQ.includes(id));
  const lastAt = new Map(); // id -> slot it was last asked
  const roles = []; // per slot: { id, role }
  const answered = new Map(); // slot -> correct
  const hardCap = n + 12;
  let slot = 0;
  let prevKey = null;

  const notPrev = (id) => keyOf(id) !== prevKey;
  const take = (id, role) => {
    roles.push({ id, role });
    lastAt.set(id, slot);
    prevKey = keyOf(id);
    const a = active.get(id);
    if (a) a.asks++;
    slot++;
    return id;
  };
  const activate = (w) => active.set(w.id, { id: w.id, need: w.need, got: w.got, dueAt: slot, asks: 0, fresh: w.fresh });
  const relearn = (id, at) => active.set(id, { id, need: criterion.relearn, got: 0, dueAt: at + missGap + 1, asks: 0 });

  return {
    // the next call, or null when the run is done
    next() {
      const closing = slot >= n;
      if (slot >= hardCap || (closing && !active.size)) return null;
      // 1. a learning item whose gap is up, the most overdue first
      const due = [...active.values()].filter((x) => x.dueAt <= slot && notPrev(x.id)).sort((a, b) => a.dueAt - b.dueAt || a.got - b.got);
      if (due.length) return take(due[0].id, 'learn');
      // 2. room for another learning item
      if (!closing && active.size < working) {
        const i = waiting.findIndex((w) => notPrev(w.id));
        if (i >= 0) {
          const [w] = waiting.splice(i, 1);
          activate(w);
          return take(w.id, 'learn');
        }
      }
      // 3. a review that's due
      if (!closing) {
        const r = reviewQ.findIndex(notPrev);
        if (r >= 0) return take(reviewQ.splice(r, 1)[0], 'review');
      }
      if (!active.size && (closing || (!waiting.length && !reviewQ.length))) return null; // nothing left
      // 4. a gap while learning items wait their turn: a known skill, least recently asked
      const f = fill.filter(notPrev).sort((a, b) => (lastAt.get(a) ?? -1) - (lastAt.get(b) ?? -1))[0];
      if (f != null) return take(f, 'fill');
      // 5. nothing to fill it with: the learning item due soonest, a shorter gap than planned
      const soon = [...active.values()].filter((x) => notPrev(x.id)).sort((a, b) => a.dueAt - b.dueAt)[0];
      if (soon) return take(soon.id, 'learn');
      if (!closing && waiting.length) {
        const w = waiting.shift();
        activate(w);
        return take(w.id, 'learn');
      }
      if (!closing && reviewQ.length) return take(reviewQ.shift(), 'review');
      // only one thing left and it was just asked: ask it again rather than stop
      const any = [...active.values()][0];
      return any ? take(any.id, 'learn') : null;
    },

    // The answer for the call at `at` (default: the latest). Answering a call
    // again replaces its answer.
    answer(correct, at = slot - 1) {
      const call = roles[at];
      if (!call) return;
      correct = !!correct;
      const before = answered.get(at);
      if (before === correct) return;
      answered.set(at, correct);
      const { id } = call;
      let a = active.get(id);
      if (!a && !correct && before === true && (graduated.has(id) || benched.has(id))) {
        // changed to a miss after it had been learned: back to learning
        graduated.delete(id);
        benched.delete(id);
        const i = fill.indexOf(id);
        if (i >= 0) fill.splice(i, 1);
        relearn(id, at);
        return;
      }
      if (a) {
        if (before === true && a.got > 0) a.got--; // take back the earlier "right"
        if (correct) {
          a.got++;
          if (a.got >= a.need) {
            active.delete(id);
            graduated.add(id);
            if (!fill.includes(id)) fill.push(id); // can fill a gap later in the run
            return;
          }
          a.dueAt = at + gaps[Math.min(a.got, gaps.length) - 1] + 1;
        } else {
          a.got = 0;
          a.dueAt = at + missGap + 1;
        }
        if (a.asks >= maxAsks) {
          active.delete(id);
          benched.add(id);
        }
        return;
      }
      // a missed review or filler goes to learning, to the relearning criterion
      if (!correct && (call.role === 'review' || call.role === 'fill')) {
        relearn(id, at);
        const i = fill.indexOf(id);
        if (i >= 0) fill.splice(i, 1);
      }
    },

    roleAt: (at) => roles[at]?.role,
    learned: () => [...graduated],
    stillLearning: () => [...active.keys(), ...benched],
    // learning items started or waiting, plus reviews not yet asked
    left: () => active.size + waiting.length + reviewQ.length,
    get slot() { return slot; },
  };
}

// A whole run in one go, for previews and tests: answer(id, i) says whether
// call i (of skill id) was right.
export function runQueue(spec, answer = () => true) {
  const q = createQueue(spec);
  const out = [];
  for (let id = q.next(); id != null; id = q.next()) {
    const i = out.length;
    const ok = !!answer(id, i);
    out.push({ id, ok, role: q.roleAt(i) });
    q.answer(ok, i);
  }
  return out;
}
