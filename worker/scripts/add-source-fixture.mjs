#!/usr/bin/env node
// Adds ONE keyless global source to the existing frozen fixtures without re-recording the others (the demo data stays as it is):
//   node scripts/add-source-fixture.mjs wfigs
// Records that adapter's live upstream response(s) into fixtures/data, appends them to manifest.files, then rebuilds every
// scenario in fixture mode (at the manifest's recordedAt) to refresh its feature counts and source statuses.
// Reads no key and no .env; for sources that need a key use record-fixtures.mjs.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADAPTERS } from '../src/adapters/index.js';
import { buildBundle } from '../src/bundle.js';
import { memoryStore } from '../src/cache.js';
import { fixtureFetcher, fixtureKey, liveFetcher, recordingFetcher } from '../src/fetcher.js';
import { parseTileList } from '../src/geo.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'fixtures');
const name = process.argv[2];
const adapter = ADAPTERS.find((a) => a.name === name);
if (!adapter || adapter.scope !== 'global' || ['firms'].includes(name)) { console.error('usage: add-source-fixture.mjs <keyless global source, e.g. wfigs>'); process.exit(2); }

const manifest = JSON.parse(await readFile(join(OUT, 'manifest.json'), 'utf8'));
const files = new Map(manifest.files.map((f) => [f.file, f]));
const fetcher = recordingFetcher(liveFetcher(), async (cleanUrl, body) => {
  const file = `data/${await fixtureKey(cleanUrl)}.bin`;
  await writeFile(join(OUT, file), body);
  files.set(file, { url: cleanUrl, file, bytes: body.byteLength });
});
const recorded = await adapter.load({ env: {}, fetcher, store: memoryStore(), now: new Date(manifest.recordedAt), note: () => {} });
console.log(`${name}: ${recorded.length} features recorded (live, ${new Date().toISOString()})`);

const assets = { fetch: async (u) => { try { return new Response(await readFile(join(OUT, new URL(u).pathname.slice(1)))); } catch { return new Response('', { status: 404 }); } } };
for (const [sname, s] of Object.entries(manifest.scenarios)) {
  const { tiles } = parseTileList(s.tiles);
  const b = await buildBundle({ env: {}, tiles, mode: 'fixture', now: new Date(manifest.recordedAt), fetcher: fixtureFetcher({ assets }), store: memoryStore() });
  const byKind = {};
  for (const f of b.features) byKind[f.properties.kind] = (byKind[f.properties.kind] || 0) + 1;
  s.features = b.features.length; s.by_kind = byKind; s.sources = Object.fromEntries(Object.entries(b.sources).map(([k, v]) => [k, v.status]));
  console.log(`${sname.padEnd(26)} ${String(b.features.length).padStart(4)} features ${JSON.stringify(byKind)} ${name}=${s.sources[name]}`);
}
manifest.files = [...files.values()].sort((a, b) => a.url.localeCompare(b.url));
manifest.added = { ...(manifest.added || {}), [name]: new Date().toISOString() };
await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
