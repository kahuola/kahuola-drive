# HMI redesign — ambient behaviour (product requirement)

Status: requirement recorded 2026-12-02 (team decision). **Implemented 2026-12-02** as an overlay (commit 1e17ab4,
presentation only: model.js, riskd, alertd and the rules table unchanged). **SR-11 change approved by the team 2026-12-02 with a start-up screen** (implemented).

## Principle

Kahu Ola Drive is **ambient**. In normal conditions the car screen shows its other content (navigation, media, …). Kahu Ola
takes attention only in proportion to the threat.

> **The infotainment background is a mock.** The map with the route, the navigation card, the media card and the icon rail
> are drawn by our page only to show Kahu Ola in context. They are not part of the product, carry no real navigation or
> media, and are labelled "Infotainment mock (demo)" on screen (FR/ES translated).

## Requirements

| # | Situation | What the screen shows (as implemented) |
|---|---|---|
| HMI-A1 | Normal conditions (NONE, data fresh and complete) | A **pill** at top right, 60 px high: shield-with-check icon, "Kahu Ola", "Monitoring · data N min old". No frame. If hazardd is offline but the data is still fresh: "Offline · using data N min old". |
| HMI-A2 | ADVISORY | A **card** at top right, 420 px wide: blue header with a circle icon and "ADVISORY", then the reason, distance, hazard age and route status. **Silent**, no frame. |
| HMI-A3 | WATCH | The same card with a diamond icon and "WATCH": headline, large distance, "Satellite detection: … ago", "Your route: …", satellite caveat, official-orders line, prototype label, buttons Details and Minimize. **10 px frame** in the WATCH colour, **one tone**. |
| HMI-A4 | WARNING and EVACUATE | A **panel** covering the right 600 px at full height (navigation stays visible on the left): coloured top block with triangle (WARNING) or octagon (EVACUATE), level name and a headline with hazard and distance; the **action from the route status** in large type (stay on the route / route ahead clear / the alternative or best-available route); hazard count and age with the satellite caveat; official-orders line and prototype label; buttons Details and Minimize. **18 px frame** in the level colour, **sound** as before. |
| HMI-A5 | Data unavailable (UNKNOWN: stale, missing, incomplete or uncovered data, no GPS, clock), no known threat while stale/incomplete/off route, and system faults (process silent, vehicle system unavailable, connection lost) | A **grey card** at top right: circle-slash icon, 3 px dashed light border, "Kahu Ola cannot confirm it is safe", the specific reason from the model, the last-update age, "Last known: <level>" when a last known level ADVISORY or higher exists. **8 px dashed grey frame.** Never a level colour. |
| HMI-A6 | Details / pill tapped | The former dashboard (map, hazard list with ages, alert log, route card, data line, language switch) opens as the **detail view**, with a Back button. |
| HMI-A0 | Start-up | A start-up screen shows "Kahu Ola Drive", a one-line description, the **prototype label** and the **official-orders line**, with Continue. It sits left of the overlay area (alerts and grey states stay visible) and closes on Continue, when any alert card or panel appears, or after 20 s; once per session. |
| HMI-A7 | Minimize | Collapses a WARNING/EVACUATE panel to the card (level colour and frame stay). It never hides an alert while its level is active; any escalation re-opens the panel. On WATCH it gives a compact card. |
| HMI-A8 | A threat is known but the data is stale or incomplete, or the car is off route | The level presentation stays (an active alert is never hidden) with a notice row: "Data out of date (…)", "Some hazard sources unavailable: …", "Off the planned route — route ahead not checked". |

Shapes per state: shield (monitoring), circle (advisory), diamond (watch), triangle (warning), octagon (evacuate),
circle-slash with dashed border (unavailable).

Colours (text on background, all ≥ 4.5:1): advisory #2A62C4 / white (5.77), watch #F2B233 / #1A1300 (9.84), warning
#F07C2A / #1C0E00 (6.85), evacuate #C8281E / white (5.56), unavailable #4A525C / white (7.92), monitoring accent #4FD1C5 on
the pill (9.60). The previous dashboard colours failed (WATCH #a87c0c / white 3.78, WARNING #c8551b / white 4.40) and were
replaced by this palette in the detail view as well.

Type and layout: design size 1280×720 scaled to the window; Barlow (text) and Barlow Semi Condensed (headlines), embedded
in the page (offline); minimum text 16 px at design size; touch targets ≥ 60 px high. Frame brightness:
`frame_brightness` in target/config/hmi-ui.conf (dim for night driving). EN/FR/ES for every string; a test checks that no
FR/ES word is wider than the 420 px card or 600 px panel line and that the WATCH card fits the screen height.

Fonts: Barlow and Barlow Semi Condensed by Jeremy Tribby, SIL Open Font License 1.1 (target/web/fonts/OFL.txt), Latin
subset WOFF2 files as served by Google Fonts, downloaded 2026-12-02.

## Changes to the safety requirements

| Requirement | Change | Status |
|---|---|---|
| **SR-11** | Was: the official-orders line and the prototype label are "always on screen". Now: they appear on **every alert card, the WARNING/EVACUATE panel, the grey card and the detail view, but not on the quiet "Monitoring" pill**. This is a deliberate narrowing for the ambient design, not an oversight. **Condition of the approval:** both are also shown once on a **start-up screen** (EN/FR/ES). | **Approved 2026-12-02 with start-up screen** |
| SR-2 | Wording updated to the overlay (grey card, dashed frame, "last known" inside the card). Meaning unchanged. | editorial |
| SR-3 | Adds "no fault may leave the quiet pill looking normal". Verified F1–F16 on the target (docs/FAULT_MATRIX.md, ambient section). | stricter |

## Open questions (resolved 2026-12-02)

1. **SR-11 (always on screen)** → shown on every alert card, panel and grey state, and in the detail view; not on the quiet
   pill, plus once on a start-up screen. SR-11 rewritten to say exactly this (approved 2026-12-02 with start-up screen).
2. **SR-2 (grey while data is unavailable)** → the card or panel is replaced by the grey card; a last known level (ADVISORY or
   higher) is shown inside it, labelled "last known". Never a level colour.
3. **SR-3 / SR-12 (faults visible within budget)** → the grey card plus an 8 px dashed grey frame around the whole screen,
   within the same budgets. Re-verified F1–F16 on the target; no fault leaves the pill looking normal.
4. **Sound** → WATCH: one tone; WARNING: three urgent tones; EVACUATE: its own, more urgent pattern (owner choice
   2026-12-05); ADVISORY: silent. Grey: one neutral tone when the screen turns grey, whatever the cause, and none while
   it stays grey (owner choice 2026-12-05). alertd decides when an alert sounds; the page picks the pattern. Each alert
   sounds once, never on its updates, also across alertd restarts and reconnects (fixed 2026-12-06). In a
   browser it still needs one tap to enable (autoplay rules); an in-car integration must enable sound without the tap.
5. **De-escalation** → alertd's hold (60 s) still decides when a level is lowered; the panel closes when the level drops.
   The driver can Minimize, which never hides the alert; any escalation re-opens the panel. No separate ALL_CLEAR screen.
6. **Data age and the satellite caveat** → shown on the WATCH card ("Satellite detection: … ago" + caveat) and on the panel
   (hazard count, latest age, caveat), as well as in the detail view.
