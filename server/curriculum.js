// Loads the curriculum data (curriculum/*.json) and checks it hangs together.
// The curriculum is data, not code: add drills, games, songs and weeks by
// editing the JSON files, then restart the server.

import fs from 'node:fs';
import path from 'node:path';

export function loadCurriculum(dir) {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const items = read('items.json').items;
  const plan = read('plan.json');
  const progressions = read('progressions.json').progressions;

  const errors = [];
  const byId = new Map();
  for (const it of items) {
    if (byId.has(it.id)) errors.push(`duplicate item id: ${it.id}`);
    byId.set(it.id, it);
    if (!['drill', 'game'].includes(it.type)) errors.push(`${it.id}: type must be drill or game`);
  }

  // Flatten weeks -> numbered lesson slots.
  const slots = [];
  const itemSlot = new Map();
  for (const week of plan.weeks) {
    // Outline weeks may give just a slot count; they get placeholder slots
    // (reviews only) until their drills are written.
    const weekSlots = week.slots ||
      Array.from({ length: week.slotCount || 5 }, (_, i) => ({ title: `${week.title}: day ${i + 1}` }));
    for (const s of weekSlots) {
      const slot = {
        n: slots.length + 1,
        week: week.week,
        title: s.title,
        mode: s.mode || 'learn',
        introduce: s.introduce || [],
        note: s.note || '',
      };
      for (const id of slot.introduce) {
        if (!byId.has(id)) errors.push(`week ${week.week} slot "${s.title}": unknown item ${id}`);
        if (itemSlot.has(id)) errors.push(`item ${id} introduced twice`);
        itemSlot.set(id, slot.n);
      }
      slots.push(slot);
    }
  }

  const progIds = new Set(progressions.map((p) => p.id));
  for (const it of items) {
    const pr = it.runnerConfig?.progressions || [];
    for (const p of pr) if (!progIds.has(p)) errors.push(`${it.id}: unknown progression ${p}`);
  }

  if (errors.length) {
    throw new Error('Curriculum problems:\n  ' + errors.join('\n  '));
  }

  return { items, byId, plan, slots, itemSlot, progressions };
}
