# Kahu Ola Drive — hazard data Worker (Phase 1, M1)

Cloudflare Worker that turns public US and Canadian hazard feeds into one compact GeoJSON bundle per set of 1° tiles.
The car never sends its location; see [`docs/CONTRACT.md`](docs/CONTRACT.md) for the interface.

```
src/index.js        routes (/v1/hazards, /v1/health, /v1/fixtures) + cron pre-warm
src/bundle.js       bundle assembly (shared by Worker, recorder, tests)
src/adapters/       nws, firms, hms, airnow, wfigs, nifc (US) · eccc, cwfis, aqhi, bcws (CA) · firms, goes, hms (both)
src/fetcher.js      live fetch / fixture replay / recording; strips the FIRMS key from URLs
src/cache.js        KV cache-aside with TTL, stale fallback, in-flight de-duplication
src/geo.js          tiles, bbox, EPSG:3978 → WGS84, simplification, coarse US/CA label
src/shapefile.js    minimal .shp/.dbf reader (CWFIS)
fixtures/           frozen public upstream responses + manifest.json (demo / fixture mode); events/<id>/ per past event
src/events.js       recorded real past events (fixture mode only, ?event=<id>)
scripts/            record-fixtures.mjs, record-event.mjs, add-source-fixture.mjs, validate.mjs
test/               node:test unit tests (uses spikes/G samples)
```

## Run locally (no Cloudflare account needed)

```bash
# Node.js 22; from the repository root:
cd worker
npm ci                          # once: wrangler from the lockfile (local devDependency)
npm test                        # unit tests
npm run dev                     # http://127.0.0.1:8787 ; FIRMS key read from ../.env (not copied anywhere)
                                # stop with Ctrl+C: the wrapper deletes Wrangler's local trace store, which records
                                # FIRMS request URLs (key in the path) while the dev server runs

curl 'http://127.0.0.1:8787/v1/hazards?tile=-122_37'                 # US, live
curl 'http://127.0.0.1:8787/v1/hazards?tile=-123_49&mode=fixture'    # Canada, frozen demo data
node scripts/validate.mjs 'http://127.0.0.1:8787/v1/hazards?tile=-123_49'
curl 'http://127.0.0.1:8787/__scheduled?cron=*/15+*+*+*+*'           # trigger the cron pre-warm locally
```

Re-record fixtures (live sources, ~12 s, ~7 MB): `npm run record-fixtures`. Scenarios are listed in `scripts/record-fixtures.mjs`.

Real past event (2026-12-03): `node scripts/record-event.mjs us-wa-chelan-hills-2026-07-04` records the Chelan Hills Fire
(WA) from the sources' public archives, as of 4 July 2026, 9:30 pm PDT, into `fixtures/events/<id>/` (28 responses,
3.8 MB; the replay from the files must equal the recording). Served with `&mode=fixture&event=<id>`. **The hazard data is
real, recorded for 4 July 2026, 9:30 pm PDT; the vehicle drive that goes with it is simulated.** NWS alerts are not in
this recording (see docs/CONTRACT.md).

## Deployment

**Live URL: https://hazards.kahuola.org** (deployed 2026-12-01, Workers Paid plan, cron `*/15 * * * *`)

```bash
curl 'https://hazards.kahuola.org/v1/health'
node scripts/validate.mjs 'https://hazards.kahuola.org/v1/hazards?tile=-123_49'
node scripts/validate.mjs 'https://hazards.kahuola.org/v1/hazards?tile=-122_37&mode=fixture'
```

Steps (first deploy; the human does every login and secret step):

1. `npx wrangler login` — human, in the browser. Check with `npx wrangler whoami` (one account, so no `account_id` is needed in `wrangler.toml`).
2. `npx wrangler kv namespace create HAZARD_CACHE` → the id is in `wrangler.toml` (namespace "HAZARD_CACHE"; other namespaces on the account are unrelated).
3. **Secret:** `npx wrangler secret put FIRMS_MAP_KEY`, then paste the key **only at the prompt**. Never put the key on the command line: `wrangler secret put <key>` would make the key the secret's *name*, which is not confidential. Check with `npx wrangler secret list` (expect only the name `FIRMS_MAP_KEY`).
4. `npx wrangler deploy` (uploads code + `fixtures/` as static assets). Later deploys: only this step.
5. Verify: `/v1/health` must show `"firms_key": true, "kv": true`, then run the `validate.mjs` lines above.

Privacy settings in `wrangler.toml` (contract §1): `logpush = false`; `[observability]`, `[observability.logs]` (incl. `invocation_logs`) and `[observability.traces]` all disabled; `preview_urls = false`. The code has no `console.*` calls and no per-client state; KV holds only public source data keyed by source/tile. `wrangler tail` (a live stream, nothing stored) is the only way to see invocations and is used only for manual checks.
Outside the Worker's control: Cloudflare sees each request and its IP address, and adds Network Error Logging headers
(`NEL`, `Report-To`) to every response, so a browser (the site's live page) reports failed requests, URL with tile ids
included, to `a.nel.cloudflare.com`. hazardd (libcurl) does not act on these headers. See site/README.md, hosting step 3.

Verified on 2026-12-01: `/v1/health` OK; US tile `-122_37` and Canada tile `-123_49` valid in live and fixture mode; all sources `ok`/`cached`.
CPU (from `wrangler tail`, all outcomes `ok`, no exceptions): a request that refreshes CWFIS + HMS + AirNow + NWS + ECCC together took **327 ms CPU** (2.3 s wall), and a cached request 11 ms. The cron pre-warm doing the same full refresh (CWFIS + HMS + AirNow, keys deleted beforehand) took **316 ms CPU** (1.9 s wall). The Workers Paid default limit is 30 s CPU per invocation (Free: 10 ms, too low for these refreshes).

## Cost and quota protection (paid plan)

Two Workers rate-limiting bindings in `wrangler.toml` (no dashboard step; they deploy with the Worker):
- **REQ_LIMIT:** 20 `/v1/hazards` requests per minute per client and mode. The key is a SHA-256 of the connecting IP,
  never the address; Cloudflare keeps the counter for the 60 s period only, and the Worker stores and logs nothing. A car
  needs 1–2 requests a minute, so one stranger can cause at most 20 requests a minute instead of an unbounded number.
  Over the limit: `429` + `Retry-After: 60`.
- **FIRMS_GUARD:** 300 upstream FIRMS calls per minute for all clients together (per Cloudflare location), so at most
  3000 per 10 minutes against the key's 5000. A FIRMS call over the guard is not made; the tile's cached copy is used while
  it is still usable, otherwise FIRMS shows as degraded for that tile (never as "safe").
- **Also:** per-tile caching (FIRMS 5 min), at most 64 tiles per request, Canadian-only sources skipped for US-only tiles
  and the reverse (fewer upstream calls), and short error text (host name only).

## Data attribution

NASA FIRMS (VIIRS NOAA-20/21 NRT; the past event uses the archived standard product; GOES_NRT provisional geostationary detections from NOAA GOES-18/19 FDC, live only) · NOAA/NWS (api.weather.gov) · National Interagency Fire Center, WFIGS current and 2026 year-to-date interagency fire perimeters and current incident locations from IRWIN (public US government data, no warranty) · NOAA NESDIS Hazard Mapping System · AirNow / US EPA (preliminary data; daily file archive for the past event) ·
Environment and Climate Change Canada, MSC GeoMet (Open Government Licence – Canada) · Natural Resources Canada, CWFIS (Open Government Licence – Canada) · BC Wildfire Service, Fire Locations – Current (Open Government Licence – British Columbia).
Required statements: "Contains information licensed under the Open Government Licence – Canada." · "Contains information
licensed under the Open Government Licence – British Columbia." · "Data Source: Environment and Climate Change Canada".
HMI fonts: Barlow and Barlow Semi Condensed (SIL Open Font Licence 1.1, `target/web/fonts/OFL.txt`). Basemap: Natural
Earth (public domain). Road geometry: USDOT BTS NTAD (public domain).

Prototype, not for real driving decisions.
