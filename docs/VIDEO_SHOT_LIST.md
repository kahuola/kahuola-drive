# Video shot list and narration — Kahu Ola Drive (under 3 min, ends at 2:50; QNX run and site; 2026-12-05)

Built on [DEMO_SCRIPT.md](DEMO_SCRIPT.md); commands from `target/scripts/demo.sh`. Record on a quiet host. Mapped to the
hackathon's Official Rules in [JUDGING_MAP.md](JUDGING_MAP.md).

**Screen layout:** browser at http://localhost:8080 (1280×720) on the left, and the `demo.sh pane` terminal on the right.
Shot 3 is a full-width terminal. Shots 2 and 12 are the public site, https://demo.kahuola.org, in the same browser window.
Both are shown: the QNX run (shots 3–11) and the site (shots 2 and 12). Do the privacy steps below before recording.

**Rules:**
- **Devpost (Official Rules):**
  - less than three minutes (judges need not watch beyond three);
  - shows the project running on the device it was built for (QNX 8.0 in QEMU: shots 3, 6, 9 and 10); the site
    (shot 12) comes after, and its narration says it is not QNX;
  - public on YouTube;
  - no third-party trademarks or logos, and no copyrighted music, without permission.
- no timing figures on screen or in the narration;
- never "real-time" or "instant";
- "prototype" and "simulated" said aloud and shown on screen;
- the event line stays visible in the real-event shots.

**Narration:** about 350 words at a calm pace. The word count per shot is in brackets.

| # | Time | Shot (what is on screen) | Command (off camera) | Narration |
|---|---|---|---|---|
| 1 | 0:00–0:13 | Title card: "Kahu Ola Drive — hazard alerts on QNX 8.0. Prototype." | — | [26] "Wildfire smoke, evacuation zones, severe weather: public information, spread across a dozen feeds. Kahu Ola Drive turns it into calm, honest alerts on a car screen." |
| 2 | 0:13–0:29 | The architecture diagram on https://demo.kahuola.org (scrolled to it, address bar cropped or showing only that address), then zoom on QNX | — | [36] "QNX 8.0 runs in QEMU as the car computer; a browser is the screen. A cloud worker gathers US and Canadian sources, and hazardd asks only for coarse map tiles: the car's position never leaves it." |
| 3 | 0:29–0:43 | Terminal on the QNX target: `uname -a` (QNX 8.0.0, x86_64, in QEMU), then `pidin` for alertd (priority 63, FIFO, RECEIVE) and kahuolafs (RECEIVE) | In `demo.sh rec-shell`: `ssh qnx uname -a; ssh qnx pidin -p alertd; ssh qnx pidin -p kahuolafs` (after `demo.sh us`) | [28] "This is QNX 8.0. alertd runs with FIFO scheduling, the highest priority of our processes. It and the resource manager wait in RECEIVE for QNX messages, never polling." |
| 4 | 0:43–0:58 | HMI: quiet "Monitoring" pill on US-2 near Skykomish; event line visible; the pane shows every service running, no restarts | `demo.sh stop`, then `demo.sh us` (fresh start, before recording) | [31] "A real fire: the Chelan Hills Fire in Washington, with hazard data recorded for July 4th, 2026, from public archives. The drive is simulated and time-compressed. At first, a quiet pill." |
| 5 | 0:58–1:13 | ADVISORY card → WATCH card (tone) → WARNING panel "Fire area … km ahead on your route", "Recommended route: Turn back the way you came…" | (cut through the loop) | [32] "As the fire comes within the rules' distances, the level rises: advisory, then watch, with a tone. Then a warning: the hazard, its distance, its source and age, and a clear route." |
| 6 | 1:13–1:27 | EVACUATE panel near Chelan Falls; the pane shows `threat EVACUATE FIRE_AT_VEHICLE` | — | [30] "Near Chelan Falls, the car is at the fire: evacuate. On the right is the real state of the QNX device, read with cat, as each service writes to it." |
| 7 | 1:27–1:39 | Way back: "Fire area … km away on your planned route"; "lowering to WARNING" | — | [25] "Driving back, the fire is behind, on the planned route. The alert steps down only after a hold, so a flicker never reads as all-clear." |
| 8 | 1:39–1:51 | Canada scene, French HMI: WATCH → WARNING "Feu détecté à … km de vous"; quick EN/FR/ES switch | `demo.sh ca`, then FR | [22] "Same pipeline in British Columbia, on recorded Canadian data, in French. English, French and Spanish throughout. Every source shows its typical delay." |
| 9 | 1:51–2:04 | Pane: `hazards … source cache online False (refresh failed)`; HMI still alerting (WARNING) | `demo.sh unplug` | [29] "We cut the car's internet. hazardd serves its cached data, marked offline in the device state on the right, and the alert stays. Unknown is never shown as safe." |
| 10 | 2:04–2:18 | Pane: riskd restarts=1; HMI keeps the WARNING (a brief grey "cannot confirm" may show, with its one neutral tone) | `demo.sh kill-riskd`, then `demo.sh plug` | [23] "Each service is its own process on the QNX microkernel. Kill the risk engine mid-alert: the supervisor restarts it, and the alert stays." |
| 11 | 2:18–2:27 | "What we monitor" panel: monitored, partial, not monitored, delays | (tap "What we monitor") | [21] "We're explicit about the limits: no earthquakes or landslides, some Canadian alerts missing, and satellite data that can be hours old." |
| 12 | 2:27–2:39 | **The site** (recording browser profile): https://demo.kahuola.org in the address bar, the replay starting, then "Try it live" → **Kelowna, BC** on `/live/`: the notice (prototype, runs in your browser, not the QNX system) and the car screen, its start-up notice closed with "Continue", showing its level | (click; the page loads in a few seconds, so open it once before recording) | [24] "No QNX at hand? At demo.kahuola.org, replay these runs, or try any place live: the same decision code, in your browser, not on QNX." |
| 13 | 2:39–2:50 | End card: "Prototype — not for real driving decisions. Official evacuation orders take priority." + repository, tutorial and site links (https://github.com/kahuola/kahuola-drive, https://demo.kahuola.org) | `demo.sh stop` | [23] "Kahu Ola Drive: a prototype on QNX 8.0. The code, the tutorial and the site are linked below. Always follow official evacuation orders." |

**Narration total:** about 350 words; shot 2 is the longest at 36 words, so read it briskly.

**Privacy check per shot** (what could show, and the setting that prevents it; steps in "Privacy before recording"):

| # | What could show | Setting |
|---|---|---|
| 1, 13 | an e-mail or personal name on the cards | cards hold only the project name and the repository, tutorial and site links (step 7) |
| 2 | a `file://` path with the user name; browser profile name | diagram from https://demo.kahuola.org in the recording profile (steps 4, 5) |
| 3 | prompt `user@machine:path`, window title, earlier history | `demo.sh rec-shell`, content-only capture; `uname -a` runs on the target only (steps 1–3) |
| 4–8, 11 | address bar, profile button, tabs, bookmarks | recording profile, address bar `localhost:8080` only (step 5) |
| 6, 9, 10 | the pane's title and prompt before and after it runs | `demo pane` inside `rec-shell`; the pane prints only `/dev/kahuola` fields: no address, path or host name (step 1) |
| 12 | address bar suggestions, profile button | recording profile; type `demo.kahuola.org` in full (step 5) |
| all | notification pop-ups with an e-mail; taskbar | *Do not disturb*; content-only capture (steps 2, 7) |

## Live data (optional, if time allows)

Swap shot 11 (9 s) for `demo.sh live` with the line "That's today's live data; the rest was recorded so the demo can
be repeated." Keep the end at 2:50. Shot 12 already shows live data on the site.

## Privacy before recording (do every step; then check the exported video)

Nothing on screen may show a personal e-mail address, the old Cloudflare account subdomain (`….workers.dev`), the
machine name or the Windows user name.

1. **Terminals (shots 3, 6, 9, 10 and the pane):** open each one with `target/scripts/demo.sh rec-shell`. Its prompt is
   `demo $`, its window title "Kahu Ola Drive", and it starts in the repository with no earlier history, so the up
   arrow shows nothing from before. Run `demo pane` in it for the pane (title "Kahu Ola Drive: cat /dev/kahuola").
   The default WSL prompt and title show the user, the machine name and the path: never record them.
2. **Capture the content only:** capture the terminal's text area and the browser's page and address bar, not the
   terminal's tab bar (it shows the profile's name and icon) or the Windows taskbar and title bars.
3. **Machine name:** only `ssh qnx uname -a` is shown (the target is `qnxqemu`). Do not run `hostname`, `uname -a` or
   `whoami` on the PC on camera.
4. **Windows user name:** no Windows paths on screen (`C:\Users\…`, `/mnt/c/Users/…`): no File Explorer, file dialogs,
   the recorder's own window or a `file://` address. The architecture diagram is shown from https://demo.kahuola.org,
   not from a local file.
5. **Browser:** a new Chrome profile used only for the recording, not signed in: the profile button then shows a
   plain icon with no name or e-mail. No bookmarks bar, no extension icons, no other tabs. The address bar shows only
   `localhost:8080` or `https://demo.kahuola.org/…`; type addresses in full and close the suggestion list, since a new
   profile has no history to suggest.
6. **Old account subdomain:** the target and the site use only https://hazards.kahuola.org. Before recording,
   `ssh qnx 'grep -rl workers.dev /data/kahuola/etc'` (the configs, which hold the address) prints nothing. Never show a target log on
   camera: an old log (`/data/kahuola/log/hazardd.log.before-domain-switch`) still holds the old address.
7. **E-mail:** turn on Windows *Do not disturb* (no notification pop-ups), close mail and chat apps, and do not show
   YouTube Studio or Devpost while recording. The title and end cards show only the project name and the repository,
   tutorial and site links.
8. **After export:** step through the video at every cut and check each item above, plus the publishing checks below.

## Recording checklist

1. `demo.sh dry-run` passes the same day.
2. **Browser:** zoom 100 %, window 1280×720, sound on (the alert tones are part of the story). Full screen or a cropped
   capture, so no browser or operating-system logo shows.
3. **Fresh start for shot 4:** the quiet start is only seen on the first loop. Record shot 3 just after `demo.sh us`,
   while the services run.
4. **Fixed time:** record everything within about 10 minutes, so ages on screen stay consistent between cuts.
5. **No music,** or only music you have permission to use. No third-party logos on the title or end cards.
6. **Before publishing, check:**
   - the exported video is shorter than three minutes;
   - no timing figure is visible (the pane hides them; `pidin` and `uname` show none);
   - no terminal shows a key or a path in the home folder, and every prompt is `demo $`;
   - no personal e-mail, machine name, Windows user name or `workers.dev` address in any frame (privacy steps above);
   - "Prototype" is visible in every shot.
7. **Upload:** YouTube, visibility **Public**; put the link in the submission form and in `site/config.json`.
