# UI and design review — Kahu Ola Drive HMI (2026-12-05)

**Scope.** Presentation only, during the feature freeze. Levels, rules (kahuola-rules/5), alertd, riskd and every QNX
service are unchanged. Fixes are in `target/web/src` (the page served by hmi-bridge) and in the replay site.

**Method.**
- **Screenshots** of every screen state at 1280×720, taken from the real HMI page in a headless browser. The page
  replays the recordings of runs on the QNX target (`site/recordings/`). Crafted states, built from the same
  recordings with one field changed, cover the grey cases the recordings do not contain (for example "no GPS" or
  "clock not plausible").
- **Two sets:** before and after the fixes (136 states, plus 4 of the Montana fixture scene at the route end). They
  are kept outside the repository, in `internal/ui-review/`.
- **Measurements** in the same browser:
  - clipped elements (`overflow` hidden with more content);
  - boxes beyond the screen;
  - text under 16 px;
  - lines of text per alert card or panel.
- **Code audit** of `style.css`, `ambient.css`, `ambient.js`, `app.js`, `map.js` and the i18n files.
- **Contrast** with the WCAG 2.1 formula for every text/background pair in the CSS:
  - 4.5:1 for normal text;
  - 3:1 for large text (24 px, or 18.66 px bold) and for non-text marks.

**Requirements this review checks against** ([HMI_AMBIENT_REQUIREMENTS.md](HMI_AMBIENT_REQUIREMENTS.md)):
- minimum text 16 px at design size;
- touch targets at least 60 px high;
- text on level colours at least 4.5:1;
- EN/FR/ES for every string.

## 1. Findings fixed (ranked by impact on the driver, then on the video)

Each fix is one commit with its own test (`target/web/tests/ui_review.test.mjs`, U1–U22, unless noted; owner decisions in §8, U23–U29).

| # | Finding | Impact | Fix | Effort | Test |
|---|---|---|---|---|---|
| F1 | "What we monitor" did nothing. It sits in a `.langs` span, so the language-button loop replaced its handler: a tap set the language to `undefined` | Driver: the coverage limits could not be opened. Video: shot 11 could not be filmed | The language loops only take `[data-l]` buttons. The replay site's player had the same pattern, now fixed with a site test | S | U14, site |
| F2 | Text cut or off the screen (measured):<br>• WARNING panel, FR/ES: 29 px cut;<br>• with the stale notice: 72 px cut, so the official-orders line and prototype label were lost;<br>• gallery 02: 8 px cut;<br>• GOES WATCH card, FR/ES: 4–48 px below the screen; in ES the Details and Minimize buttons were off-screen;<br>• detail column: hazard list and alert log cut | Driver: safety lines and buttons missing in two languages. Video: the FR scene | A fit step shortens in a fixed order, and never removes the level, headline, action, safety lines, notices, official-orders line, prototype label or buttons.<br>• Card and panel: event line to its one-line form, then the satellite caveat, the count/age row, the issuer line.<br>• Detail column: log, beyond line, extra hazard rows ("+N more"), caveat.<br>The detail view now shows the satellite caveat. Re-measured: nothing is clipped | M | U9 |
| F3 | (7a, 7b) The detail banner said "No known hazard / All clear: no known hazards / No known threat", on green. It said "No known hazard" even on the grey "data unavailable" banner | Driver: claims more than is known, three times; green reads as "safe" | One headline that claims only what is known: "No hazard known from the monitored sources". One supporting line: "Not every hazard is monitored: see What we monitor." It uses the pill's neutral monitoring look (dark, teal border). Grey "cannot confirm it is safe" whenever the ambient overlay is grey. EN/FR/ES | S | U1 |
| F4 | (7d) Alert log lines such as "#1 No known hazard [unavailable] — Threat system not running" and "#4 Advisory — No known threat" | Driver and video: the history contradicts itself | Each entry says what happened, with a matching level and reason: "Start-up — waiting for the threat system", "Hazard data available — no hazard known", "Watch — Planned burn close by", "Lowered to Advisory — stepping down after a hold", "No hazard known from the monitored sources". Whole rows only | S | U2 |
| F5 | During alertd's hold the panel showed WARNING with "Fire area 71 km from you" and "Your route ahead is clear", with nothing saying the level was being lowered. The detail banner added the held reason "Fire on the route ahead", which contradicted its headline | Driver: a WARNING that looks unjustified. Video: shot 7 | Card and panel add the notice "Lowering to Advisory after a hold". The detail banner shows that line instead of the held reason. The level and the hold are unchanged | S | U6 |
| F6 | (7c) The map drew amber diamonds and blue squares while "Nearby hazards" said "None". There was no map key | Driver: unexplained symbols. Video: detail shots | A map key with only the symbols the map draws (planned burn, fire reported, air-quality station, …). The list says "None within the alert distances" and "N more in this area, beyond the alert distances (no alert)". With data unavailable it says "Cannot be checked: hazard data unavailable" | M | U3, U18 |
| F7 | Detail banner: the 16 px reason and "last known" lines at 0.85–0.9 opacity measured 3.77–4.32:1 on EVACUATE, ADVISORY and green | Driver: hard to read in sunlight | Solid text; every banner pair is now at least 4.5:1 | S | U8 |
| F8 | Detail-view touch targets below the 60 px requirement:<br>• Back: 44 px;<br>• What we monitor: 40 px;<br>• EN/FR/ES: about 30 px;<br>• US/CA: 44 px | Driver: missed taps | Header raised to 68 px, every button at least 60 × 60 px. The map is drawn at the map row's real height (it was a fixed 646 px, cut at the bottom). The connection-lost bar moved below the taller header | S | U13, U16 |
| F9 | (7e) At the Montana route end the mock navigation card still said "Continue · US-93 north". The destination label (Stryker) disappeared under the car | Video: the end of a scene looks broken | The mock card says "Destination reached" (or "Heading back" on the way back). A label at the car moves to the left of its dot or below the car instead of being dropped | S | U4 |
| F10 | (7f) The recorded-data sentence sat under the pill as a three-line box on every quiet screen | Driver: clutter on the calm screen | One line: "Recorded real data · simulated drive" (live: "Live data · simulated drive"). The full sentence with the date stays on the start-up card, every alert screen and the detail view. The replay site's gallery replaces it with "Synthetic data · simulated drive" | S | U5, site |
| F11 | The detail header showed raw codes in every language: "Données: fresh · network" | Driver: untranslated words | "Données : à jour · en ligne" (EN "up to date · online", ES "actualizados · en línea") | S | U10 |
| F12 | "Offline · using data 0 min old" and "Last update 0 min ago", while the online pill said "less than 1 min" | Wording consistency | "less than 1 min" everywhere | S | U11 |
| F13 | Detail hazard list: the category name ("Wildfire") was pushed to the far right, away from its icon | Readability | The name sits next to its icon | S | U7 |
| F14 | Air-quality squares on the map: 2.97:1 against the map (non-text minimum 3:1) | Readability | A light outline, as in the map key | S | U15 |
| F15 | Grey card: the official-orders line was 18 px regular; on every alert card and panel it is 16 px bold | Consistency | Same style everywhere | S | U12 |
| F16 | The detail banner pulsed forever at WARNING/EVACUATE | Driver: continuous motion draws the eye | Three pulses when the level appears, then still. No endless animation anywhere | S | U17 |
| F17 | Detail alert log: in French at the Montana route end, the log card's bottom edge was cut by 9 px. Whole rows were kept, but they were measured against the column's edge, not its padding | Readability | Rows are measured against the column's and the card's bottom padding | S | U19 |
| F18 | Map key in Spanish: "Incendio informado por los servicios" wraps, and the fixed row height made its second line overlap the next row | Readability in ES | Key rows grow with their label | S | U20 |
| F19 | At the end of the Chelan way back, alertd holds WARNING after the last hazard is gone. The panel showed "0 hazards nearby · time unknown" | Video: shot 7 | The count row is left out when there is nothing to count | S | U21 |
| F20 | The hold notice read "Lowering to No known hazard after a hold", using the wording F3 removed | Wording consistency | "Ending the alert after a hold" (FR "Fin de l'alerte après un délai", ES "Terminando la alerta tras una espera") | S | U22 |

## 2. Consistency audit (from the code)

| Area | What the code has | Inconsistency | Status |
|---|---|---|---|
| Type sizes | 12 sizes: 16, 17, 18, 19, 20, 22, 24, 26, 30, 32, 34, 44 px. Weights 400–800 | Near duplicates: 17/18/19 px for body lines, 22/24/26 px for card titles, 30/32/34 px for panel lines; the grey card title is 22 px, the alert card title 26 px | Option T4 |
| Spacing | Paddings 8/12, 10/12, 12/18, 14/18, 26/30 px. Radii 6, 8, 10, 12, 16, 18, 30 px | Cards, notices and detail cards each use their own padding and radius | Option T4 |
| Icon set | Level shapes (filled, 40-unit grid), category icons (2 px stroke, 24-unit grid), rail icons (stroke), coverage status icons, sound button (filled) | Filled and stroked styles mix. The detail banner shows no level shape, while the ambient card and panel show one (colour plus shape) | Option T7 |
| Colours | Amber/yellow text: #ffcc66 (prototype), #ffe08a (grey prototype, safety line, route caveat), #FFD27A (not official), #ffb020 (best route), #ffb36b (missed, source problem), #c9b27a (caveat). Event-line blue: #9fd3ff, #d6ecff, #e3f2ff | Six ambers for four roles; three blues for one role. The prototype label is #ffcc66 on cards and #ffe08a on the grey card | Option T5 |
| Wording: actions | The card has "Details", the panel "Show on map"; both open the same detail view | Two names for one action | Option T6 |
| Wording: case | "HAZARD DATA UNAVAILABLE" in capitals; everything else in sentence case | One shouting line | Option T6 |
| Wording: hazard age | The card says "Observed: 8 h 16 min ago" for a WFIGS fire perimeter; the detail view says "fire area first detected 8 h 16 min ago" for the same feature | Two descriptions of one time | Owner decision D1 |
| Wording: list title | "Nearby hazards" also lists a fire 96 km ahead on the route | The title says less than the list | Option T6 |
| Wording: "0 min", raw codes, log, banner | — | Fixed (F3, F4, F11, F12) | Fixed |

## 3. Readability

- **Minimum text size:** no text under 16 px in any measured state (browser check of every element with its own text).
- **Contrast:** 61 text pairs and 4 non-text marks computed.
  - Before: 7 failures: the six banner lines in F7, plus the air-quality squares (F14).
  - After: none. The lowest text pair is 5.01:1 (the mock "Infotainment mock (demo)" tag); level headers range from
    5.56:1 (EVACUATE) to 9.84:1 (WATCH).
- **Touch targets:** every overlay button is at least 60 px (unchanged), the pill is 60 px high, and the sound button is
  60 × 60 px. The detail view is fixed in F8.
- **Lines per alert screen** (browser count of text lines, buttons excluded):

  | Screen | Before (max, state) | After (max, state) |
  |---|---|---|
  | ADVISORY card | 18 (ES) | 18 (ES) |
  | WATCH card | 23 (GOES, ES; cut off the screen) | 20 (EN; GOES ES 17 after the fit step) |
  | WARNING/EVACUATE panel | 18 (FR, stale notice; cut) | 16 (FR EVACUATE) |
  | Grey card | 13 (ES, connection lost) | 13 (ES, connection lost) |
  | Quiet pill (with its data line) | 7 | 3 |

- **Two-second glance:** what a driver can take in during one glance is the level word, its colour and shape, the
  headline (hazard and distance) and, on the panel, the action. Those are the largest lines: 26–44 px headers,
  24–32 px headlines, a 30 px action. Everything below them is 16–20 px, and on the busiest screens that is 10 to 15
  more lines. Those lines cannot be read in a glance:
  - the satellite caveat;
  - the event line;
  - the official-orders line and the prototype label;
  - source and issuer lines.

  They are reference text for a passenger or a stopped driver, and they make the screen look busy in the video.
  Option T1.

## 4. Text fit (EN, FR, ES)

- **Measured in every captured state and language:** alert cards and panels, grey cards, the pill, the start-up card,
  the detail view, "What we monitor" for the US and Canada, and the 17 gallery scenes. Together these cover every
  official event name in the gallery, the GOES label (the longest official name line), route labels such as
  "Itinéraire conseillé : Faire demi-tour par le même chemin (US-97 vers le sud, puis US-2 vers l'ouest)", and the
  translated source lines.
- **Before:** 9 clipped overlay states, 2 off-screen cards and 3 cut detail columns (F2).
- **After:** none (§6).
- **Official names that do not fit one line wrap,** by design (`overflow-wrap:anywhere`). The longest Canadian French alert names
  ("Avertissement de pluie verglaçante", 34 characters) fit the 420 px card on two lines at most. Not in the
  recordings; checked against the 420 px width at 18 px.

## 5. Motion and sound

| Moment | Motion | Sound (alertd decides; the page plays it) |
|---|---|---|
| Quiet pill | None | None |
| ADVISORY card | Appears without animation, no frame | None |
| WATCH card | Appears without animation, 10 px frame | One tone (660 Hz, short) |
| WARNING / EVACUATE panel | Appears without animation, 18 px frame | WARNING: three tones (880 Hz). EVACUATE: its own pattern, six short alternating tones (§8) |
| Reminder at WARNING or above (alertd) | None | Three tones |
| The screen turns grey, for any cause (alertd's "data unavailable", connection lost, a producer silent, vehicle system unavailable) | Grey card, dashed frame | One neutral tone on entering grey, none while it stays grey (§8). Before: alertd's case played the WATCH tone and the others were silent |
| Lowered, all clear, data restored, stale | Card or panel changes or closes | None |
| Detail banner | Colour change (0.3 s); urgent pulse, now three times (F16) | — |

**Flags for a decision:**
- Option T2: EVACUATE sounds the same as WARNING.
- Option T3: the grey state has two sound behaviours. alertd's "data unavailable" plays the WATCH tone, while the
  page's own fault detection is silent.
- Option T8: nothing animates when a card or panel opens. That is calm, but the change is easy to miss in peripheral
  vision when sound is off.
- The browser needs one tap to enable sound (autoplay rules, as documented). In the video, enable it before recording.

## 6. After the fixes (measured)

- **140 states** re-captured and re-measured on the final code: no clipped element, no box beyond the screen and no
  text under 16 px.
  - The one exception is by design: the "What we monitor" list scrolls. It was never measured before, because F1 kept
    it from opening.
- **Montana route end** (7e) in EN, FR and ES:
  - "Destination reached";
  - the Stryker label is next to the car;
  - the banner says "No hazard known from the monitored sources";
  - the map key and "21 more in this area, beyond the alert distances (no alert)" explain the symbols.
- **Gallery images for Devpost:** one per screen state, 1280×853 (3:2), kept with the screenshots outside the
  repository. Each has a caption band under the unchanged 1280×720 screen: "Recording of a run on QNX 8.0 in QEMU …
  Hazard data: real … The vehicle drive is simulated. Prototype." The wording is the replay site's.

**Outside this review's scope (owner note O1):** on the Chelan way back, the EVACUATE panel still says "Recommended
route: Turn back the way you came" while the car is already driving back. The text comes from riskd's route status
(route logic), not from the page, so it is unchanged here.

## 7. Matters of taste — options, waiting for the owner's choice

| # | Question | Options | Recommendation | Effort |
|---|---|---|---|---|
| T1 | Busy alert screens (up to 23 lines before the fit step, 20 after) | **a)** On alert cards and panels, join the official-orders line, prototype label and event line into one 16 px footer line ("Prototype · official orders take priority · recorded real data, simulated drive"), with the full sentences on the start-up card and the detail view. Needs an SR-11 wording change (it lists both lines on every alert card).<br>**b)** Move the satellite caveat to the detail view only.<br>**c)** Keep as is | a + b | M |
| T2 | EVACUATE sounds like WARNING | **a)** Distinct EVACUATE pattern (for example five tones, lower pitch).<br>**b)** Keep | a | S |
| T3 | Grey-state sound | **a)** One neutral "attention" tone for every entry into grey, distinct from WATCH.<br>**b)** Keep alertd's tone only.<br>**c)** Silent grey | a | S |
| T4 | Type and spacing scale | **a)** Five sizes (16/20/24/32/44 px), two paddings, three radii.<br>**b)** Keep | a, after the video | M |
| T5 | Amber and blue text colours | **a)** Three amber roles (label #ffcc66, caution text #ffe08a, problem #ffb36b) and one event blue.<br>**b)** Keep | a | S |
| T6 | Wording | **a)** "Details" on both card and panel; "Hazard data unavailable" in sentence case; "Hazards for this drive" as the list title.<br>**b)** Keep | a | S |
| T7 | Level shape in the detail banner | **a)** Add the same shape icon as the ambient overlay (colour plus shape).<br>**b)** Keep | a | S |
| T8 | Card/panel entrance | **a)** A short slide-in (about 150 ms, once).<br>**b)** Keep: no animation | b | S |
| T9 | Start-up grey card says "No hazard data" | **a)** "Starting up — waiting for hazard data" until the first data (the log already says so).<br>**b)** Keep | a | S |
| T10 | Colour of the "no hazard known" banner (F3) | **a)** Neutral monitoring look (done).<br>**b)** Green with white text (5.2:1) | a: green says "safe", the pill already uses the neutral look | — |
| T11 | Detail view in Spanish: the footer wraps to two lines (nothing is cut; the map and side column are one line shorter) | **a)** Shorter ES prototype label ("Prototipo: no usar para conducir").<br>**b)** Put the map attribution in the map's corner, so the footer has two items.<br>**c)** Keep | b | S |
| T12 | WATCH card and WARNING card repeat the distance: "Fire area 91 km ahead on your route" and, in large type, "91 km ahead on your route" (HMI-A3 asks for both) | **a)** Headline without the distance ("Fire area on your route"), with the large distance below.<br>**b)** Keep the headline and drop the large distance.<br>**c)** Keep | a | S |
| T13 | During alertd's hold, with no hazard left, the panel headline reads "Hazard nearby" | **a)** "Hazard no longer nearby" while a step-down is pending and the threat has no hazard.<br>**b)** Keep (the hold notice explains it) | a | S |

**Owner decision D1 (decided 2026-12-05, §8):** the time shown for a WFIGS fire perimeter. Is it when the perimeter was observed (mapped), or
when the fire was first detected? The card and the detail view should then use the same words.

## 8. Owner decisions of 2026-12-05 and what changed

| Item | Decision | Change | Test |
|---|---|---|---|
| Live scene grey ("System clock not plausible") | Fix in the demo tooling if the cause is there | Cause: the QEMU guest clock had drifted about 11 minutes behind the host over the session. riskd correctly refuses live data from a clock more than 10 minutes behind the Worker's bundle time. `demo.sh` never set the clock. Every scene start now sets the target clock to the host's UTC and checks it. riskd and the grey state are unchanged | `target/scripts/test_demo_clock.py` |
| O1 | On the recommended way back, say so | When riskd reports `direction: "reverse"` and recommends an option marked `way_back` in `option_names.json` (turn-back, return-kalispell, return-vancouver), the panel, the card's route row and the detail route card say "You are on the recommended way back: keep going" (best available: "No clear route — you are on the best available way back: keep going"). No riskd change was needed | U23 |
| D1 | Use the source's documented meaning | NIFC defines `poly_PolygonDateTime` as "the date time that the polygon data was captured": WFIGS perimeters read "Fire area mapped: … ago" on the card and "fire area mapped … ago" in the detail view. CWFIS perimeters carry `FIRSTDATE`, the first hotspot: "Fire area first detected" on both | U24 |
| T2 | EVACUATE gets its own sound | Six short alternating high/low tones, faster than WARNING's three. alertd still decides when an alert sounds | U25 |
| T3 | One grey behaviour | One neutral tone (lower, longer) when the screen turns grey, whatever the cause; none while it stays grey. alertd's "data unavailable" no longer plays the WATCH tone | U26 |
| T6 (part) | One label for one action | "Details" on cards and panels | U27 |
| T12 | Distance once | The minimized WARNING/EVACUATE card uses the headline without the distance, like WATCH; the large distance line stays | U28 |
| T13 | Hold with no hazard left | "Alert ending after a hold: no hazard left nearby" (said once); stepping down to a lower level with nothing left: "No hazard left nearby" | U29 |
| T1 | No SR-11 change now | The official-orders line and the prototype label stay on every alert screen | — |
| T4, T5 | Waiting for the owner | Type scale and amber colours unchanged | — |

Still open: T6 (sentence case for "HAZARD DATA UNAVAILABLE", the list title), T7–T11.
