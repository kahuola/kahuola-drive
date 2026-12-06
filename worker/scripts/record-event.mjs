#!/usr/bin/env node
// Records one real past event (src/events.js) from the sources' public archives, for fixture mode:
//   node scripts/record-event.mjs <event-id> [--extend]
// --extend keeps every file already recorded (byte-identical, checked by sha256) and fetches only the responses that are
// missing, e.g. after tiles were added to the event; without it the whole event is recorded again from scratch.
// Reads FIRMS_MAP_KEY from ~/kahuola-drive/.env in memory only (never printed or written; URLs are sanitised to KEY).
// Output: fixtures/events/<id>/data/<sha256-of-sanitised-url>.bin + fixtures/events/<id>/manifest.json. The Dec 2
// fixtures (fixtures/data, fixtures/manifest.json) are not touched. After recording, the bundle is rebuilt from the
// recorded files in fixture mode and must give exactly the same features (otherwise exit 1).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from '../src/bundle.js';
import { memoryStore } from '../src/cache.js';
import { eventById } from '../src/events.js';
import { createHash } from 'node:crypto';
import { fixtureFetcher, fixtureKey, liveFetcher, recordedFirstFetcher, recordingFetcher } from '../src/fetcher.js';
import { parseTileList } from '../src/geo.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const id = process.argv[2];
const event = eventById(id);
if (!event) { console.error('usage: record-event.mjs <event id from src/events.js>'); process.exit(2); }
const DIR = join(ROOT, 'fixtures', 'events', id);
const EXTEND = process.argv.includes('--extend');
const sha = (b) => createHash('sha256').update(b).digest('hex');

async function readKey() {
  try {
    const env = await readFile(join(homedir(), 'kahuola-drive', '.env'), 'utf8');
    const m = /^FIRMS_MAP_KEY=(.*)$/m.exec(env);
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
  } catch { return ''; }
}
const key = await readKey();
if (event.sources.includes('firms') && !key) { console.error('FIRMS_MAP_KEY not found in ~/kahuola-drive/.env'); process.exit(1); }
const env = { FIRMS_MAP_KEY: key };
const secrets = [key];

const files = new Map();
const assets = { fetch: async (u) => { try { return new Response(await readFile(join(DIR, new URL(u).pathname.split('/').slice(-2).join('/')))); } catch { return new Response('', { status: 404 }); } } };
const before = new Map();
if (EXTEND) {
  const old = JSON.parse(await readFile(join(DIR, 'manifest.json'), 'utf8'));
  for (const f of old.files) {
    const buf = await readFile(join(DIR, f.file));
    if (f.sha256 && sha(buf) !== f.sha256) { console.error(`${f.file} differs from its recorded hash`); process.exit(1); }
    before.set(f.file, sha(buf));
    files.set(f.file.slice(5), { ...f, sha256: sha(buf) });
  }
} else {
  await rm(DIR, { recursive: true, force: true });
}
await mkdir(join(DIR, 'data'), { recursive: true });
const recording = recordingFetcher(liveFetcher({ secrets }), async (cleanUrl, body) => {
  const name = `${await fixtureKey(cleanUrl)}.bin`;
  if (!files.has(name)) { files.set(name, { url: cleanUrl, file: `data/${name}`, bytes: body.byteLength, sha256: sha(body) }); await writeFile(join(DIR, 'data', name), body); }
}, secrets);
const fetcher = EXTEND ? recordedFirstFetcher(fixtureFetcher({ assets, secrets, dir: 'data' }), recording) : recording;

const asOf = new Date(event.asOf);
const { tiles } = parseTileList(event.tiles);
const summary = (b) => {
  const byKind = {}, bySource = {};
  for (const f of b.features) { byKind[f.properties.kind] = (byKind[f.properties.kind] || 0) + 1; bySource[f.properties.source] = (bySource[f.properties.source] || 0) + 1; }
  return { features: b.features.length, by_kind: byKind, by_source: bySource, sources: Object.fromEntries(Object.entries(b.sources).map(([k, v]) => [k, v.status])) };
};
const rec = await buildBundle({ env, tiles, mode: 'fixture', now: asOf, fetcher, store: memoryStore(), event });
for (const [k, v] of Object.entries(rec.sources)) if (v.errors) { console.error(`${k} errors: ${v.errors.join(' | ')}`); process.exitCode = 1; }

for (const [f, h] of before) if (sha(await readFile(join(DIR, f))) !== h) { console.error(`${f} changed while extending`); process.exit(1); }
const replay = await buildBundle({ env: {}, tiles, mode: 'fixture', now: asOf, fetcher: fixtureFetcher({ assets, dir: 'data' }), store: memoryStore(), event });
const ids = (b) => b.features.map((f) => f.id).join('\n');
if (ids(rec) !== ids(replay)) { console.error('replay from the recorded files differs from the recording'); process.exit(1); }

const prev = EXTEND ? JSON.parse(await readFile(join(DIR, 'manifest.json'), 'utf8')) : null;
const manifest = { id, label: event.label, asOf: event.asOf, tz: event.tz, recordedOn: prev ? prev.recordedOn : new Date().toISOString(),
  ...(prev ? { extendedOn: new Date().toISOString(), extended_files: files.size - before.size } : {}),
  note: 'Real hazard data from public archives, for asOf; nothing after asOf. URLs sanitised; no keys, no vehicle data. The drive is simulated.',
  tiles: event.tiles, ...summary(rec), not_recorded: event.notRecorded, files: [...files.values()].sort((a, b) => a.url.localeCompare(b.url)) };
await writeFile(join(DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const total = manifest.files.reduce((s, f) => s + f.bytes, 0);
console.log(`${id}: ${manifest.features} features ${JSON.stringify(manifest.by_source)} ${JSON.stringify(manifest.sources)}`);
console.log(`recorded ${manifest.files.length} archive responses, ${(total / 1e6).toFixed(2)} MB; replay identical`);
