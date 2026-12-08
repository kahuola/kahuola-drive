# Replay site and "Try it live" page (public demo, no QNX needed)

Two pages, both static files:

Deployed: replay at https://demo.kahuola.org, "Try it live" at https://demo.kahuola.org/live/ (2026-12-05).

- **Replay** (`/`): replays recordings of real runs on the QNX 8.0 target (in QEMU) with the real HMI page. It needs no
  QNX, no backend and no hazard service: everything is loaded once from the site's own files, then it works offline.
- **Try it live** (`/live/`): anyone picks a place in the US or Canada and sees what the car screen would show there,
  with live hazard data. See [Try it live](#try-it-live) below.

- **Scenes:** Chelan Hills Fire (real past event), Canada in French (real recorded data), the hazard category gallery
  (synthetic alerts) and the resilience scene (internet cut, riskd killed).
- **Every scene is labelled:**
  - a recording of a run on QNX 8.0 in QEMU, with its date;
  - hazard data real or synthetic, with its date;
  - vehicle drive simulated;
  - prototype, not for real driving decisions.
- **Nothing calls the network:** the Content-Security-Policy in `public/_headers` allows no connection beyond the site
  itself.

## Layout

| Path | What |
|---|---|
| `src/` | Player page template, styles, `player.js`, `replay.js` (feeds a recording to the HMI page), `scenes.json` (scenes and labels in EN/FR/ES) |
| `config.json` | Pitch and links (repository, tutorial, Devpost, video); empty = "link added at submission" |
| `recordings/` | One JSON per scene (gallery: per category) + `NAME.levels.json`, the screen levels seen live while recording |
| `tools/` | `record_all.sh` (records on the target), `record_scene.py`, `gallery_bundles.py`, `build_site.py` |
| `tests/replay.test.mjs` | The replay shows the same level sequence as the recorded run |
| `core/` | The decision core for the browser: `kahuola_core.c` (glue only) + `target/common` C files compiled unchanged to `kahuola_core.wasm` by `build.sh` (wasi-sdk 34.0); the `.wasm` is committed |
| `src/live*.js`, `live.tpl.html`, `live.css`, `live_text.json`, `livefeed.js`, `core.js` | The live page: engine, page, texts (EN/FR/ES), the HMI feeder, the module loader |
| `live/basemap/` | Natural Earth chunks for the live page's maps (`tools/make_live_basemap.py`) |
| `tests/core.test.mjs`, `tests/live.test.mjs` | WebAssembly = native on every rule and boundary scenario; the live page's grey states, load and headers |
| `public/` | Built site (not committed): `python3 -I site/tools/build_site.py` |
| `public/video/` | The demo video and its poster, copied from `internal/video/` by the build when they are there (never in git) |

## Build and test (no QNX)

```bash
python3 -I site/tools/build_site.py          # -> site/public/ (replay at /, live page at /live/)
node --test site/tests/*.test.mjs                      # replay = recorded run; WebAssembly = native; live page
python3 -I scripts/check_public.py           # includes the site checks (site_*)
python3 -m http.server -d site/public 8099   # then open http://localhost:8099
```

## Demo video

- **On the site, when the file is there.** The build copies `internal/video/kahuola-drive-final.mp4` (the file uploaded to
  YouTube) and `internal/video/kahuola-drive-poster.jpg` to `public/video/`. The Video box then plays it with the
  browser's own player: controls, the poster (the WARNING panel at 1:09), `preload="none"` (only the 120 KB poster loads
  until the visitor presses play), no autoplay. "Watch on YouTube" stays under the player as a plain link; nothing is
  embedded from YouTube or any other host, and the page contacts only demo.kahuola.org.
- **Without the file** (a fresh clone of the public repository: `internal/` and every video file are git-ignored), the
  Video box shows the YouTube link only, as before.
- **Poster.** Made once from the video, without metadata (ffmpeg on the PATH):
  `ffmpeg -ss 69 -i internal/video/kahuola-drive-final.mp4 -frames:v 1 -vf scale=1280:720 -q:v 4 -map_metadata -1 -fflags +bitexact -flags:v +bitexact internal/video/kahuola-drive-poster.jpg`
- **Size.** The video is about 14 MB, under the 25 MiB limit for one static file on Cloudflare.
- **Checks.** `site/tests/live.test.mjs` L7 (player attributes, only same-site addresses, the link-only fallback) and
  `scripts/check_public.py` `site_no_qnx_files` (the two files are an MP4 and a JPEG with no path, e-mail address or
  tool tag in their bytes).

## Record again (QNX target booted and deployed)

```bash
site/tools/record_all.sh all                 # or: us | ca | resilience | gallery
```

- **Scene starts:** each scene starts the deployed services fresh. The resilience scene runs `target/scripts/demo.sh
  resilience`.
- **The gallery:**
  - each synthetic bundle goes into the target's cache;
  - hazardd has the network off;
  - the target computes every level itself.
- **What is published:**
  - recordings keep whole-second times only;
  - monotonic clocks and alertd's deadline fields are removed;
  - the raw screen logs stay in `internal/site-recordings/` (private).

## Try it live

- **What runs where.** The page runs the decision core in the visitor's browser: `target/common/risk.c` (with `hz.c`,
  `kgeo.c`, `kjson.c`), alertd's policy (`alertpolicy.c`) and hazardd's tile choice and bundle checks (`corridor.c`,
  `summary.c`), compiled unchanged to WebAssembly. No rule is written in JavaScript. The QNX system is not involved; the page
  says so at the top, with the prototype notice and "do not use while driving".
- **No planned route.** Only the rules based on the distance from the car apply; the screen says "No route planned".
- **Data.** From our hazard Worker at `live_worker_url` in `config.json` (`https://hazards.kahuola.org`). One request when
  a new area is chosen (none if the data already covers the new point), then one every 5 minutes while the page is
  visible; at most 6 a minute from one page; after a "too many requests" answer (HTTP 429) the page waits 60 seconds.
  The Worker allows 20 requests a minute per client address, so about three visitors behind one shared address can choose
  new places at full speed before the limit is reached; the page then shows grey and says why.
- **Grey, never "no hazard",** when the data cannot be trusted: the request failed, was rate-limited or refused, no data
  yet, or the data is more than 15 minutes old.
- **Privacy.** The chosen place stays in the browser (not stored, not in the address). Requests carry only the 1° tile ids
  around it (90 km, the same as hazardd) plus 4 random tiles, shuffled; no cookies, no referrer. Neither host sets a
  cookie. Cloudflare's Network Error Logging also applies to the live page (see "Privacy" under hosting, step 3), and
  the page's privacy line says so in EN/FR/ES (`scripts/check_public.py` `site_privacy_claims`).
- **Security header.** `public/_headers` keeps `connect-src 'self'` and no geolocation for the replay, and allows media
  from this site only (`media-src 'self'`, the demo video). The rule for `/live/*` replaces that policy with one that also
  allows `live_worker_url` (and nothing else), `'wasm-unsafe-eval'` (to compile the module) and `geolocation=(self)`
  ("Use my location"); it plays no media (`media-src 'none'`).
- **The Worker needs no code change:** it already answers every request with `Access-Control-Allow-Origin: *` (the
  rate-limit answer too). It is served at `https://hazards.kahuola.org` (set up 2026-12-05: SETUP.md §7b, below).

## Hosting on Cloudflare at demo.kahuola.org (you do this; Claude does not deploy)

Use the Cloudflare account that owns the `kahuola-hazards` Worker.

1. **Zone.** Dashboard → *Websites* (*Domains*): `kahuola.org` must be listed and **Active**.
   - If it is not: *Add a site* → `kahuola.org` → Free plan.
   - Then change the nameservers at the registrar to the two Cloudflare shows, and wait until the zone is Active.
   - This is the same step as SETUP §7b step 1.
2. **Free the name.** *kahuola.org* → *DNS* → *Records*: there must be **no** record named `demo`. Delete one if it
   exists; the deploy creates the record and the certificate itself.
3. **Privacy.**
   - *Analytics & Logs*: do not enable *Web Analytics*, and no *Logpush* job for the zone.
   - Do not enable *Zaraz*.
   - The site's own Worker keeps no logs (`[observability] enabled = false`) and sets no cookies. The replay loads
     nothing from other hosts; the live page calls only `hazards.kahuola.org`. Cloudflare still sees every request and
     its IP address, as any host does.
   - **Network Error Logging.** Cloudflare adds `NEL` and `Report-To` headers (`success_fraction` 0) to every
     response from `demo.kahuola.org` and `hazards.kahuola.org`. A browser that has seen them reports failed requests (network errors,
     HTTP 4xx/5xx such as a 404 or the Worker's 429) to `a.nel.cloudflare.com`: the URL, including its query (the tile ids
     for the live page), the status, the server IP and timing, and Cloudflare sees the browser's IP address. Successful
     requests are not reported. `_headers` cannot remove these headers (Cloudflare adds them after it).
     The pages say this in their privacy lines. The favicon is inline, so a normal visit has no failed request to
     report: checked 2026-12-05 with Chrome's network log, no request to `a.nel.cloudflare.com` from either page
     (before the inline favicon, the `/favicon.ico` 404 made Chrome send reports there). Check whether the headers are still sent:

     ```bash
     ! curl -sI https://demo.kahuola.org/ | grep -i -e '^nel' -e '^report-to'
     ```

     If this prints nothing after turning Network Error Logging off in the dashboard, the privacy lines can drop the
     Network Error Logging sentence (and `site_privacy_claims` its requirement); until then they must keep it.
4. **Deploy** (from the repository root, with the wrangler already installed in `worker/`):

   ```bash
   ! python3 -I site/tools/build_site.py && (cd worker && npx wrangler deploy -c ../site/wrangler.toml)
   ```

   This creates the Worker `kahuola-drive-demo`, which serves static files only. It attaches the custom domain
   `demo.kahuola.org`. There is no `*.workers.dev` address and there are no preview URLs.
5. **Check.**
   - Open `https://demo.kahuola.org` in a browser. Run the visual check below.
   - Check the headers: `curl -sI https://demo.kahuola.org | grep -i content-security-policy` must show `connect-src 'self'`.
   - Live page: `curl -sI https://demo.kahuola.org/live/ | grep -i -e content-security-policy -e permissions-policy`
     must show `connect-src 'self' https://hazards.kahuola.org` and `geolocation=(self)`, and only one
     Content-Security-Policy line.
6. **Links.** Put the repository, tutorial, Devpost and video links in `site/config.json`, then repeat step 4.
7. **Removing the site:** *Workers & Pages* → `kahuola-drive-demo` → *Settings* → *Delete*.

### For the live page: the Worker at hazards.kahuola.org (done 2026-12-05, steps 1-7)

Kept for reference (for example to set it up again in another account). The replay works without this; without it the
live page shows grey ("Could not reach the hazard service").

1. **Zone:** step 1 above (`kahuola.org` Active on Cloudflare).
2. **Custom domain for the Worker.** *Workers & Pages* → `kahuola-hazards` → *Settings* → *Domains & Routes* → *Add* →
   *Custom domain* → `hazards.kahuola.org` → *Add domain*. Wait until it shows **Active**.
3. **No challenge pages for that name.** *Security* → *Bots*: Bot Fight Mode **off**, or a WAF custom rule *Skip* (all bot
   and security features) for `http.host eq "hazards.kahuola.org"`. A challenge page has no CORS header, so browsers (and
   hazardd on the car) would see a failure.
4. **Privacy:** no *Logpush* job, no *Web Analytics*, no *Zaraz* for `hazards.kahuola.org`. Network Error Logging: see
   hosting step 3 (the same headers are on `hazards.kahuola.org`).
5. **Check:**

   ```bash
   ! curl -s https://hazards.kahuola.org/v1/health
   ! curl -s -D- -o /dev/null -H "Origin: https://demo.kahuola.org" "https://hazards.kahuola.org/v1/hazards?tile=-120_49&mode=live" | grep -i access-control
   ```

   The first shows `firms_key: true` and `kv: true`; the second shows `access-control-allow-origin: *`.
6. **Keep the domain on later Worker deploys** (SETUP.md §7b step 6, done): `worker/wrangler.toml` has
   `routes = [{ pattern = "hazards.kahuola.org", custom_domain = true }]` and `workers_dev = false`; a Worker deploy is
   `! cd worker && npx wrangler deploy`.
7. **Then** deploy the site (step 4 above) and run the live-page visual check below (done 2026-12-05).

## Visual check (desktop browser, then a phone)

1. The page loads; the loading text disappears and the Chelan scene starts. Open DevTools → *Network*: after loading,
   no new requests appear while scenes play, switch and restart.
2. The label above the screen names: a recording of a run on QNX 8.0 in QEMU (with a date), hazard data real (Chelan
   Hills Fire, 4 July 2026), vehicle drive simulated, prototype.
3. **Chelan:**
   - the start-up notice, then the quiet pill;
   - then ADVISORY, WATCH, WARNING and EVACUATE in that order;
   - at the end, WARNING with "km away on your planned route".
4. **Canada:** opens in French (screen and label); ADVISORY, WATCH and WARNING appear; the label says real data recorded
   on 2 December 2026.
5. **Gallery:**
   - it steps through the categories with "Category N of 17", and ‹ › change the category;
   - the panel footer reads "Hazard data is synthetic …", never "real";
   - alerts are named "Synthetic alert: …", never "Official alert";
   - the label says synthetic and explains the two replaced texts.
6. **Resilience:**
   - the screen stays connected throughout;
   - a WARNING arrives while offline (source cache);
   - a short grey "cannot confirm" while riskd restarts, then the WARNING again;
   - the label says the internet was cut and riskd was killed on purpose.
7. **Controls:**
   - EN / FR / ES change both the screen and the label;
   - the screen's own language buttons also update the label;
   - Restart starts the scene again, with the start-up notice;
   - a scene link (`#ca`, `#gallery`, `#resilience`) opens that scene.
8. **Rest of the page:**
   - the video box says the link comes at submission (or plays the link, once set);
   - the architecture diagram is readable;
   - the links show the repository, tutorial and Devpost (or "link added at submission");
   - the first link, "Try it live", opens `/live/`; the tab shows the Kahu Ola icon (no `/favicon.ico` request).
9. **Offline:** after loading, turn the network off (DevTools → *Offline*); switching scenes and Restart still work.
10. **Phone width:** the controls wrap, the screen keeps 16:9, the text is readable without zooming.

## Visual check of the live page (`https://demo.kahuola.org/live/`)

1. The notice is at the top: prototype, not for driving decisions, do not use while driving; runs in your browser, not
   the QNX system; the QNX system is in the replay (link) and the source code. Above it, "← Back to the replay of runs on
   QNX 8.0" opens `/`.
2. Before choosing a place, the screen says "Choose a place to start"; DevTools → *Network* shows no request to
   `hazards.kahuola.org`.
3. **Kelowna, BC** (an example button): the car screen shows the start-up notice, then a level; the navigation card says
   "No route planned"; an alert card says "Your route: Not planned"; the map shows the chosen place (blue dot) with roads
   and towns around it. *Network*: one request to `hazards.kahuola.org/v1/hazards?tile=…&mode=live` with only tile ids.
4. **Hazard data** under the screen: "Up to date", data age, next update in about 5 minutes, "1 in the last minute (at
   most 6)", the map squares asked for ("N around the place + 4 random") and the sources with their status.
5. **Tap the map** near the first place: no new request when the data already covers it; far away: one new request.
6. **Use my location:** the browser asks for permission; allowing it moves the dot to your area; refusing says "Location
   not available".
7. **Details** on the screen opens the detail view with the map key "Chosen location"; **What we monitor** under the
   screen opens the screen's own coverage panel (the country tab follows the place).
8. **EN / FR / ES** change the page and the screen; the screen's own language buttons change the page too.
9. **Grey:** DevTools → *Network* → *Offline*, then choose a far place: the screen turns grey ("cannot confirm") and the
   status says the hazard service could not be reached. Back online: within a minute it updates.
10. **Replay unaffected:** on `https://demo.kahuola.org/`, DevTools shows no request to any other host.
11. **Phone width:** the picker comes first, then the screen (16:9) and the data; nothing is cut at the right edge.
