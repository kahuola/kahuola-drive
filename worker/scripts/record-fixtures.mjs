#!/usr/bin/env node
// Records frozen upstream responses for fixture mode by running the real adapters against the live sources.
//   node scripts/record-fixtures.mjs            (reads FIRMS_MAP_KEY from ~/kahuola-drive/.env, in memory only)
// Output: fixtures/data/<sha256-of-sanitised-url>.bin + fixtures/manifest.json. URLs are sanitised (FIRMS key -> KEY);
// response bodies are public data and contain no key. Nothing about any vehicle is recorded.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle } from '../src/bundle.js';
import { memoryStore } from '../src/cache.js';
import { fixtureKey, liveFetcher, recordingFetcher } from '../src/fetcher.js';
import { parseTileList } from '../src/geo.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'fixtures');

// Route scenarios cover the whole route corridor at 90 km (rule reach 80 km + margin) so that every tile riskd's coverage
// check needs is recorded (review #9). Tile lists computed with target/common/corridor.c (radius 90).
export const SCENARIOS = {
  'us-bay-area-sacramento': { tiles: '-124_36,-124_37,-124_38,-123_36,-123_37,-123_38,-122_36,-122_37,-122_38,-124_39,-123_39,-122_39,-121_37,-121_38,-121_39', description: 'I-80 corridor San Francisco -> Sacramento (CA), 90 km corridor' },
  'us-san-diego-border': { tiles: '-118_32,-117_32', description: 'San Diego (CA) at the US-Mexico border' },
  'us-montana-us93': { tiles: '-116_47,-116_48,-116_49,-115_47,-115_48,-115_49,-114_47,-114_48,-114_49', description: 'US-93 Kalispell -> Stryker (MT), 90 km corridor' },
  'ca-vancouver-kamloops': { tiles: '-125_48,-125_49,-125_50,-124_48,-124_49,-124_50,-123_48,-123_49,-123_50,-122_48,-122_49,-122_50,-121_48,-121_49,-121_50,-120_48,-120_49,-120_50,-122_51,-121_51,-120_51', description: 'Hwy 1/5 Vancouver -> Kamloops (BC), 90 km corridor' },
  'ca-bc-north': { tiles: '-125_55,-124_55', description: 'Northern BC (Fort St. James area)' },
  'ca-labrador': { tiles: '-61_53,-60_53', description: 'Happy Valley-Goose Bay (NL)' },
};

async function readKey() {
  try {
    const env = await readFile(join(homedir(), 'kahuola-drive', '.env'), 'utf8');
    const m = /^FIRMS_MAP_KEY=(.*)$/m.exec(env);
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
  } catch { return ''; }
}

const key = await readKey();
if (!key) { console.error('FIRMS_MAP_KEY not found in ~/kahuola-drive/.env (FIRMS will be recorded as errors)'); }
const env = { FIRMS_MAP_KEY: key, CWFIS_MAX_AGE_DAYS: '7' };
const secrets = [key];

await rm(join(OUT, 'data'), { recursive: true, force: true });
await mkdir(join(OUT, 'data'), { recursive: true });

const files = new Map();
const fetcher = recordingFetcher(liveFetcher({ secrets }), async (cleanUrl, body) => {
  const name = `${await fixtureKey(cleanUrl)}.bin`;
  if (!files.has(name)) { files.set(name, { url: cleanUrl, file: `data/${name}`, bytes: body.byteLength }); await writeFile(join(OUT, 'data', name), body); }
}, secrets);

const now = new Date();
const store = memoryStore(); // shared so global sources are fetched once
const scenarios = {};
for (const [name, s] of Object.entries(SCENARIOS)) {
  const { tiles } = parseTileList(s.tiles);
  const b = await buildBundle({ env, tiles, mode: 'record', now, fetcher, store });
  const byKind = {};
  for (const f of b.features) byKind[f.properties.kind] = (byKind[f.properties.kind] || 0) + 1;
  scenarios[name] = { ...s, features: b.features.length, by_kind: byKind,
    sources: Object.fromEntries(Object.entries(b.sources).map(([k, v]) => [k, v.status])) };
  console.log(`${name.padEnd(26)} ${String(b.features.length).padStart(4)} features ${JSON.stringify(byKind)}  ${JSON.stringify(scenarios[name].sources)}`);
  for (const [k, v] of Object.entries(b.sources)) if (v.errors) console.log(`    ${k} errors: ${v.errors.join(' | ')}`);
}

const manifest = { recordedAt: now.toISOString(), note: 'Frozen public upstream responses for fixture mode. URLs sanitised; no keys, no vehicle data.', scenarios, files: [...files.values()].sort((a, b) => a.url.localeCompare(b.url)) };
await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const total = manifest.files.reduce((s, f) => s + f.bytes, 0);
console.log(`recorded ${manifest.files.length} upstream responses, ${(total / 1e6).toFixed(1)} MB, recordedAt ${manifest.recordedAt}`);
