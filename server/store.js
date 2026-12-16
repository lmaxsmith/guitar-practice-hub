// Storage layer. Everything personal lives behind this one interface:
//   readEvents(), append(event), readSettings(), writeSettings(obj)
// v1 keeps an append-only JSON-lines log plus a settings file under data/.
// Swapping in SQLite or cloud storage later means replacing this file only.

import fs from 'node:fs';
import path from 'node:path';

export function createFileStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const logPath = path.join(dataDir, 'log.jsonl');
  const settingsPath = path.join(dataDir, 'settings.json');

  return {
    kind: 'file',
    location: dataDir,

    readEvents() {
      if (!fs.existsSync(logPath)) return [];
      const events = [];
      const lines = fs.readFileSync(logPath, 'utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          // A half-written line (power cut mid-write) is skipped, not fatal.
        }
      }
      return events;
    },

    append(event) {
      fs.appendFileSync(logPath, JSON.stringify(event) + '\n');
    },

    readSettings() {
      if (!fs.existsSync(settingsPath)) return {};
      try {
        return JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      } catch {
        return {};
      }
    },

    writeSettings(obj) {
      const tmp = settingsPath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
      fs.renameSync(tmp, settingsPath);
    },
  };
}
