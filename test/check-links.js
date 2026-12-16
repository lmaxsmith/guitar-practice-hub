// Checks every URL in the curriculum is reachable. Needs internet, so run it
// on the machine that hosts the hub:  npm run check-links
// Exit code 1 if any link fails.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(ROOT, 'curriculum');
const urls = new Map(); // url -> where

function walk(node, where) {
  if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${where}[${i}]`));
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'url' || k === 'link') && typeof v === 'string') urls.set(v, `${where}.${k}`);
      else walk(v, node.id ? `${node.id}` : `${where}.${k}`);
    }
  }
}
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  walk(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f);
}

let bad = 0;
for (const [url, where] of urls) {
  try {
    let res = await fetch(url, { method: 'HEAD', redirect: 'follow' });
    if (res.status === 405 || res.status === 403) res = await fetch(url, { redirect: 'follow' });
    const ok = res.status < 400;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${res.status}  ${url}  (${where})`);
  } catch (err) {
    bad++;
    console.log(`FAIL ---  ${url}  (${where}): ${err.message}`);
  }
}
console.log(`\n${urls.size - bad}/${urls.size} links ok`);
process.exit(bad ? 1 : 0);
