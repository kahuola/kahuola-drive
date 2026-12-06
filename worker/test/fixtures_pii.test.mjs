// Release review S4 (expected first): no recorded fixture or test bundle holds a person's contact details.
//  P1 every e-mail address in worker/fixtures, target/tests/data, target/web/mock and spikes/G is an agency role address
//     on the allow-list below (NWS webmaster, ECCC storm and meteo desks); any other address fails the test;
//  P2 no "Forecaster: <Name>" signature (AirNow discussions are signed by people; the name is removed when recording).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';

const ROLE_ADDRESSES = new Set(['w-nws.webmaster@noaa.gov', 'ABstorm@ec.gc.ca', 'BCstorm@ec.gc.ca', 'NLstorm@ec.gc.ca',
  'meteoAB@ec.gc.ca', 'meteoBC@ec.gc.ca', 'meteoNL@ec.gc.ca']);
const DIRS = ['../fixtures/', '../../target/tests/data/', '../../target/web/mock/', '../../spikes/G/'];

async function* files(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) yield* files(p); else yield p;
  }
}

test('P1/P2 recorded data holds no personal contact details', async () => {
  const bad = [];
  let n = 0;
  for (const d of DIRS) {
    const dir = new URL(d, import.meta.url);
    try { await stat(dir); } catch { continue; }
    for await (const f of files(dir)) {
      const text = (await readFile(f)).toString('latin1');   // binary-safe; addresses are ASCII
      n++;
      for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g))
        if (!ROLE_ADDRESSES.has(m[0])) bad.push(`${f.pathname.split('/').slice(-3).join('/')}: e-mail address not on the role allow-list`);
      if (/Forecaster:\s*(?!\[contact removed\])[A-Z][a-z]+\s+[A-Z][a-z]+/.test(text)) bad.push(`${f.pathname.split('/').slice(-3).join('/')}: forecaster signature`);
    }
  }
  assert.ok(n > 50, `scanned ${n} files`);
  assert.deepEqual([...new Set(bad)], []);
});
