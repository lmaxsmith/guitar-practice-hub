// Where the practice log lives. Same interface everywhere:
//   load() -> {events, settings};  append(records[]);  saveSettings(obj);
//   subscribe(cb(events)) for changes made on other devices.
// `events` is the raw list as stored (records.js normalizes it).
// 1. Inside a claude.ai artifact: the artifact's private database. One
//    document per (day, page load) holds that load's events, so two devices
//    never overwrite each other.
// 2. Served by the hub's own server (./start.sh): its JSON API, which keeps
//    data/log.jsonl on that computer.
// 3. Neither: this browser's localStorage, with a warning.

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

export async function openStorage() {
  if (window.claude && typeof window.claude.use === 'function') {
    let db = null;
    try {
      db = await withTimeout(window.claude.use('db'), 15000);
    } catch { /* fall through */ }
    if (db) return dbStore(db);
    return localStore('The cloud store is not available in this view (signed out?). Practice saves only in this browser for now.');
  }
  try {
    const r = await withTimeout(fetch('api/ping'), 3000);
    if (r.ok) return apiStore();
  } catch { /* not served by the hub server */ }
  return localStore('Not connected to a hub server. Practice saves only in this browser.');
}

function flatten(snap) {
  return snap.docs.flatMap((d) => {
    const data = d.data() || {};
    return Array.isArray(data.events) ? data.events : [];
  });
}

function dbStore(db) {
  const load = Math.random().toString(36).slice(2, 10);
  const mine = new Map(); // docId -> events written by this page load
  let chain = Promise.resolve();
  return {
    kind: 'cloud',
    label: 'Saved to your private artifact database (all your devices).',
    async load() {
      const [days, set] = await withTimeout(Promise.all([db.collection('days').get(), db.doc('settings/main').get()]), 12000);
      return { events: flatten(days), settings: set.exists ? { ...set.data() } : {}, fromCache: days.metadata?.fromCache };
    },
    append(recs) {
      recs = Array.isArray(recs) ? recs : [recs];
      const date = recs[0].date;
      const id = `${date}_${load}`;
      const list = [...(mine.get(id) || []), ...recs];
      mine.set(id, list);
      const body = { date, load, format: 3, events: list };
      // one write at a time; a failed write doesn't block the next one
      const p = chain.catch(() => {}).then(() => db.doc(`days/${id}`).set(body));
      chain = p;
      return p;
    },
    saveSettings(s) {
      const p = chain.catch(() => {}).then(() => db.doc('settings/main').set(s));
      chain = p;
      return p;
    },
    subscribe(cb) {
      return db.collection('days').onSnapshot(
        (snap) => { if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) cb(flatten(snap)); },
        (err) => console.warn('db listener ended', err?.code),
      );
    },
  };
}

function apiStore() {
  const j = async (r) => {
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    return r.json();
  };
  const post = (p, body) => fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(j);
  return {
    kind: 'server',
    label: 'Saved on the computer running the hub (data/ folder).',
    async load() {
      const [ev, settings] = await Promise.all([fetch('api/events').then(j), fetch('api/settings').then(j)]);
      return { events: ev.events, settings };
    },
    append: (recs) => post('api/events', { records: Array.isArray(recs) ? recs : [recs] }),
    saveSettings: (s) => post('api/settings', s),
    subscribe: () => () => {},
  };
}

function localStore(warning) {
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
  return {
    kind: 'local',
    label: warning,
    warning,
    async load() { return { events: get('gph:events', []), settings: get('gph:settings', {}) }; },
    async append(recs) { set('gph:events', [...get('gph:events', []), ...(Array.isArray(recs) ? recs : [recs])]); },
    async saveSettings(s) { set('gph:settings', s); },
    subscribe: () => () => {},
  };
}
