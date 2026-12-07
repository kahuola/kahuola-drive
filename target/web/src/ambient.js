/* Kahu Ola Drive HMI — ambient overlay presentation. Pure: (view from buildView, snapshot, connection, UI state, extra)
 * -> what the overlay shows. Presentation only: it never changes a level or decides anything; riskd/alertd decide.
 *
 *  mode "pill"  : no threat, data fresh (or "offline" variant: hazardd offline but data still within its freshness limit)
 *  mode "card"  : ADVISORY (silent), WATCH (banner card + frame + one tone), or a minimized WARNING/EVACUATE
 *  mode "panel" : WARNING / EVACUATE (right 600 px, full height, frame, sound)
 *  mode "grey"  : data unavailable / process silent / vehicle system unavailable / connection lost, or no known threat while
 *                 data is stale, incomplete or the car is off route. Never a level colour; last known level (ADVISORY+) shown.
 */
const AMB_COLORS = {
  ADVISORY: { bg: "#2A62C4", fg: "#FFFFFF" }, WATCH: { bg: "#F2B233", fg: "#1A1300" }, WARNING: { bg: "#F07C2A", fg: "#1C0E00" },
  EVACUATE: { bg: "#C8281E", fg: "#FFFFFF" }, UNAVAILABLE: { bg: "#4A525C", fg: "#FFFFFF" }, MONITOR: { accent: "#4FD1C5" },
};
const AMB_ICON = { MONITOR: "shield", ADVISORY: "circle", WATCH: "diamond", WARNING: "triangle", EVACUATE: "octagon", UNAVAILABLE: "slash" };
const AMB_RANK = { NONE: 0, ADVISORY: 1, WATCH: 2, WARNING: 3, EVACUATE: 4 };
/* Sound patterns the page plays (owner choice 2026-12-05). alertd decides WHEN an alert sounds (alert.sound, priority); the page
 * only picks the pattern. EVACUATE has its own, more urgent pattern: six short alternating high/low tones, faster than
 * WARNING's three. f: frequencies in Hz, one per tone; step: seconds between tone starts; len: seconds per tone. */
const AMB_TONES = {
  tone: { f: [660], step: 0.35, len: 0.25 },                                  /* WATCH (caution) */
  urgent: { f: [880, 880, 880], step: 0.35, len: 0.25 },                      /* WARNING, reminders below EVACUATE */
  evacuate: { f: [988, 740, 988, 740, 988, 740], step: 0.2, len: 0.16 },      /* EVACUATE: distinct from WARNING */
  grey: { f: [440], step: 0.5, len: 0.45 },                                   /* the screen turns grey: one neutral, lower, longer tone */
};
/* Grey (owner choice 2026-12-05): one behaviour everywhere. One neutral tone when the screen turns grey, whatever the cause
 * (alertd's "data unavailable", connection lost, a producer silent, ...); none while it stays grey, none on the first screen
 * of the page. alertd's DATA_UNAVAILABLE alert therefore plays no tone of its own (it would be a second one). */
function greySound(prevMode, mode) { return prevMode != null && prevMode !== "grey" && mode === "grey" ? "grey" : "none"; }
function alertSound(al) {
  if (!al || !al.sound || al.kind === "DATA_UNAVAILABLE") return "none";   /* grey: greySound plays the one tone */
  if (al.priority === "urgent") return al.level === "EVACUATE" ? "evacuate" : "urgent";
  return al.priority === "caution" ? "tone" : "none";
}
/* Which alert records sound, and which were missed (SR-12), across alertd's numbering. An alert is one record of alertd's
 * (epoch, id): alertd numbers its alerts 1, 2, ... within an epoch; a restarted alertd that finds its predecessor's alert in
 * /dev/kahuola keeps that epoch and goes on numbering, a fresh /dev/kahuola (scene restart, kahuolafs restart, reboot) starts
 * a new epoch from 1. A record sounds once, when it is first seen, if alertd gave it a sound; updates of it never sound,
 * whatever the order of reconnects. A new numbering (epoch changed, or ids went back with an alertd that publishes no epoch)
 * is a restart, not an alert change: its alertd does not know what the screen shows. Its first record with data available
 * (INITIAL, or the ESCALATION after a "data unavailable" start) sounds only if its level is above the level the screen was
 * showing: the rule alertd applies itself when it can see its predecessor's alert. Reminders (SR-9) always sound. From then
 * on alertd knows the level and its own decisions apply. The page's first state never sounds.
 * t: state from alertTrackInit(), updated in place. Returns { sound: alertSound pattern or "none", missed: [ids], renumbered }. */
function alertTrackInit() { return { started: false, epoch: null, lastId: 0, level: null, floor: null, seen: new Set() }; }
function alertTrack(t, al) {
  const out = { sound: "none", missed: [], renumbered: false };
  if (!al || al.id == null) return out;
  const epoch = al.epoch == null ? null : String(al.epoch), first = !t.started;
  if (!first && (epoch !== t.epoch || al.id < t.lastId)) { out.renumbered = true; t.lastId = 0; t.seen = new Set(); t.floor = t.level; }
  for (const a of al.recent || []) {
    if (!first && !t.seen.has(a.id) && a.id !== al.id && a.id > t.lastId) out.missed.push(a.id);
    t.seen.add(a.id);
  }
  let repeat = false;
  if (t.floor != null && al.data !== "unavailable") {    /* the new numbering's first level with data: compare, then forget */
    repeat = al.kind !== "REMINDER" && (AMB_RANK[al.level] ?? 0) <= (AMB_RANK[t.floor] ?? 0); t.floor = null;
  }
  if (!first && al.id > t.lastId && al.alert && !repeat) out.sound = alertSound(al);
  t.started = true; t.epoch = epoch; t.seen.add(al.id); t.lastId = Math.max(t.lastId, al.id); t.level = al.level;
  return out;
}
const FIRE_KINDS = ["fire", "fire_perimeter"];
/* Satellite-derived fire data (FIRMS detections, CWFIS hotspot perimeters). NIFC WFIGS perimeters ("wfigs:" ids) are mapped by
 * incident teams: no satellite caveat, not counted as satellite detections. */
const isSatelliteFire = (h) => FIRE_KINDS.includes(h.kind) && !String(h.id || "").startsWith("wfigs:");
/* E (2026-12-04): GOES via FIRMS, a POSSIBLE fire from a geostationary satellite, provisional and unconfirmed ("goes:" ids;
 * kind fire, severity 1: riskd gives at most WATCH). Own headline, label, time row and caveat; never "Fire detected". */
const isGoes = (h) => !!h && String(h.id || "").startsWith("goes:");

/* ---- Hazard categories (worker/src/categories.js; docs/HAZARD_COVERAGE.md). Presentation only: our icon, name and safety
 * line sit next to the official alert name. Route fit = how well our single evacuation-route advice fits the hazard:
 * ok (safety line below the route action), risky / wrong / na (safety line ABOVE the route action, at least as large). */
const HZ_CATEGORIES = ["wildfire", "smoke", "air_quality", "flood", "flash_flood", "tornado", "tropical", "winter", "wind", "heat",
  "thunderstorm", "visibility", "tsunami", "earthquake", "volcano", "landslide", "evacuation", "shelter", "civil", "hazmat", "marine", "info", "other"];
const HZ_ROUTE_FIT = { wildfire: "ok", flood: "risky", tropical: "risky", volcano: "risky", landslide: "risky", evacuation: "risky", civil: "risky",
  flash_flood: "wrong", tornado: "wrong", winter: "wrong", tsunami: "wrong", earthquake: "wrong", shelter: "wrong", hazmat: "wrong" };   /* others: na */
const HZ_KIND_CAT = { fire: "wildfire", fire_perimeter: "wildfire", fire_report: "wildfire", smoke: "smoke", aqi: "air_quality" };
/* Fires reported by fire agencies (kahuola-rules/4): planned (prescribed) burns are labelled as such, never "detected". */
const isPlannedBurn = (h) => h && h.kind === "fire_report" && (h.severity <= 1 || /^PLANNED_BURN/.test(h.reason || ""));
const CAT_PATHS = {
  wildfire: "M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 4 0-3 0-5 0-7z",
  smoke: "M4 16c3-3 5 3 8 0s5 3 8 0M4 11c3-3 5 3 8 0s5 3 8 0M6 6c2-2 4 2 6 0",
  air_quality: "M12 3v8M12 11c-3 0-7 2-7 7 0 2 3 2 5 0v-4M12 11c3 0 7 2 7 7 0 2-3 2-5 0v-4",
  flood: "M4 11 12 5l8 6M6 10v4M18 10v4M3 18c2-2 4 2 6 0s4 2 6 0 4 2 6 0",
  flash_flood: "M13 2 7 11h5l-2 6M3 20c2-2 4 2 6 0s4 2 6 0 4 2 6 0",
  tornado: "M3 5h18M5 9h14M8 13h9M10 17h5M11 21h2",
  tropical: "M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 4a8 8 0 0 0-6 13M12 20a8 8 0 0 0 6-13",
  winter: "M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 2 3-2M9 20l3-2 3 2",
  wind: "M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8",
  heat: "M10 4a2 2 0 1 1 4 0v10a4 4 0 1 1-4 0zM12 9v7M17 5h3M17 9h3",
  thunderstorm: "M7 15a4 4 0 1 1 1-8 5 5 0 0 1 9 2 3 3 0 0 1 0 6M12 13l-2 4h4l-2 4",
  visibility: "M3 8h18M5 12h14M3 16h18M7 20h10",
  tsunami: "M2 18c4 0 5-10 11-10 3 0 4 2 4 4-2-1-4 0-4 2 0 3 4 4 8 4M2 21h20",
  earthquake: "M2 12h4l2-6 3 12 3-9 2 5 2-2h4",
  volcano: "M3 20l6-10h6l6 10zM10 6 9 3M12 6V2M14 6l1-3",
  landslide: "M3 20 21 6v14zM7 14h.01M11 11h.01",
  evacuation: "M4 4h8v16H4zM14 12h7M18 9l3 3-3 3",
  shelter: "M3 11 12 4l9 7v9H3zM10 20v-6h4v6",
  civil: "M3 10v4h3l7 4V6l-7 4M16 9a4 4 0 0 1 0 6M18.5 7a7 7 0 0 1 0 10",
  hazmat: "M9 3h6M10 3v6L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M7 15h10",
  marine: "M10 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 7v14M8 10h8M4 13a8 8 0 0 0 16 0",
  info: "M4 4h16v16H4zM12 11v6M12 7.5v.5",
  other: "M4 4h16v16H4zM8 12h8",                         /* neutral icon: unknown or uncategorised official alert */
};
const catIcon = (c) => `<span class="cat" data-cat="${c}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${CAT_PATHS[c] || CAT_PATHS.other}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;

/* Lookup of the hazard bundle (/hazards.json) by feature id: riskd's threat carries the same ids. */
function bundleIndex(bundle) {
  const features = new Map();
  for (const f of (Array.isArray(bundle && bundle.features) ? bundle.features : [])) if (f && f.id != null) features.set(String(f.id), f.properties || {});
  return { features, sources: (bundle && bundle.sources) || {} };
}
/* Category, official name and our wording for one threat hazard (h: {id, kind}). The official name is never altered. */
/* Local clock time of an official end time: "18:00" today, "Dec 3, 04:10" on another day (browser locale and time zone). */
function ambClock(iso, now, lang) {
  const d = new Date(iso); if (!isFinite(d)) return "";
  const hm = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return new Date(now).toDateString() === d.toDateString() ? hm : `${new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" }).format(d)}, ${hm}`;
}
function hazardInfo(h, idx, lang, T, now) {
  const H = T.hz, props = (idx && idx.features && h && idx.features.get(String(h.id))) || null;
  let cat = props && props.hazard_category;
  if (!HZ_CATEGORIES.includes(cat)) cat = props && props.kind !== "weather_alert" && HZ_KIND_CAT[props.kind] ? HZ_KIND_CAT[props.kind]
    : (!props && h && HZ_KIND_CAT[h.kind]) ? HZ_KIND_CAT[h.kind] : "other";
  let officialName = "";
  if (props && props.kind === "weather_alert" && props.event) {
    const name = lang === "fr" && props.event_fr ? props.event_fr : props.event;
    officialName = `${H.officialLabel}${H.sep}${name}`;
  } else if (props && props.source && idx.sources[props.source] && idx.sources[props.source].label) {
    officialName = `${H.sourceLabel}${H.sep}${srcName(props.source, H, idx.sources[props.source].label)}`;
  }
  /* who issued it (as given by the source; else the source feed name) and when it ends: official alerts only */
  let issuerLine = "";
  if (props && props.kind === "weather_alert") {
    const src = idx.sources[props.source] || {};
    const issuer = (lang === "fr" && props.issuer_fr) || props.issuer || srcName(props.source, H, src.label) || props.source || "";
    const t = now == null ? Date.now() : now;
    const end = props.expires ? ambFmt(Date.parse(props.expires) < t ? H.ended : H.expires, { T: ambClock(props.expires, t, lang) }) : H.noEnd;
    issuerLine = `${H.issuedBy}${H.sep}${issuer} · ${end}`;
  }
  const fit = HZ_ROUTE_FIT[cat] || "na";
  const planned = props && props.kind === "fire_report" && props.planned === true;      /* rules/4: planned burn, its own line */
  if (planned) officialName = `${T.amb.plannedLabel}${officialName ? " · " + officialName : ""}`;
  if (isGoes(h) || (props && props.source === "goes")) officialName = `${T.amb.goesLabel}${officialName ? " · " + officialName : ""}`;
  return { category: cat, catIcon: cat, catName: H.cat[cat].name, safety: planned ? T.amb.plannedSafety : H.cat[cat].safety, routeFit: fit, safetyFirst: fit !== "ok", officialName, issuerLine };
}


function ambFmt(s, v) { return String(s).replace(/\{(\w)\}/g, (_, k) => (v[k] ?? "")); }
function ambKm(x) { return x >= 10 ? Math.round(x).toString() : (Math.round(x * 10) / 10).toString(); }
function ambAge(min, T) {       /* minutes -> "22 min" / "3 h 5 min" / "2 d" via the dashboard formatter's units */
  if (!(min >= 0)) return "";
  if (min < 60) return ambFmt(T.dur.min, { N: Math.round(min) });
  if (min < 48 * 60) return ambFmt(T.dur.h, { H: Math.floor(min / 60), M: Math.round(min % 60) });
  return ambFmt(T.dur.d, { D: Math.floor(min / 1440) });
}

/* Item 2: the route label in the screen language. Options come from routes/*.options in English (riskd); the table
 * web/data/option_names.json ("<planned>/<option id>") gives EN/FR/ES; riskd's own fixed labels via T.routeFixed;
 * anything unknown falls back to riskd's label (never empty). */
function routeLabelText(route, planned, lang, T, optionNames) {
  const r = route || {}, o = optionNames && optionNames[`${planned}/${r.id}`];
  return (o && (o[lang] || o.en)) || (T.routeFixed && T.routeFixed[r.label]) || r.label || "";
}
/* Route action line (ambient panel and, since C, the detail view's route card): names the recommended route. */
/* UI review O1 (2026-12-05): riskd says the car drives back along its planned route (direction "reverse") and recommends an
 * option that is that same way back (option_names way_back): the driver is already on it, so the screen says keep going
 * instead of repeating "turn back". Nothing is decided here: riskd's route status and direction are only reworded. */
function onWayBack(th, rs, optionNames) {
  const o = th && th.route && optionNames && optionNames[`${th.route_planned}/${th.route.id}`];
  return !!o && o.way_back === true && th.direction === "reverse" && (rs === "ALTERNATIVE" || rs === "BEST_AVAILABLE");
}
/* Live page only: riskd's core runs without a route (route_planned "", route not evaluated). Never on the car. */
function noRoutePlanned(th, rs) { return !!th && th.route_planned === "" && (!rs || rs === "NOT_EVALUATED"); }
function routeAction(rs, rl, routeName, th, A, optionNames) {
  if (onWayBack(th, rs, optionNames)) return rs === "ALTERNATIVE" ? A.actOnAlt : A.actOnBest;
  if (noRoutePlanned(th, rs)) return A.actNotPlanned;
  return rs === "CURRENT_ROUTE_CLEAR" ? (routeName ? ambFmt(A.actStay, { R: routeName }) : A.actClear)
       : rs === "ALTERNATIVE" ? ambFmt(A.actAlt, { L: rl })
       : rs === "BEST_AVAILABLE" ? ambFmt(A.actBest, { L: rl })
       : rs === "OFF_ROUTE" || (th && th.off_route) ? A.actOff
       : rs === "NO_ROUTE" ? A.actNone
       : rs === "NOT_APPLICABLE" ? "" : A.actClear;      /* R1: shelter-type hazard, the safety line is the action */
}
function plannedRouteName(th, extra, lang) {
  const n = extra && extra.routeNames && th && th.route_planned && extra.routeNames[th.route_planned];
  return n ? (n[lang] || n.en) : "";
}

/* C (detail view): the banner headline states the hazard and its distance like the ambient overlay ("" without a
 * hazard: the alert message is shown instead); the route card names the recommended route like the panel. */
function detailHeadline(view, snap, extra) {
  const th = (snap && snap.threat) || {}, top = (th.hazards || [])[0];
  if (!top) return holdHeadline(snap, view.T.amb);
  const T = view.T, info = hazardInfo(top, extra || {}, view.lang, T, extra && extra.now);
  return ambHazardText(top, T.amb, info, !!extra && extra.heading === "reverse" && !th.direction).headDist;
}
function detailRoute(view, snap, extra) {
  const th = (snap && snap.threat) || {}, T = view.T;
  const rs = (th.route && th.route.status) || (view.route && view.route.rawStatus) || "";
  const rl = routeLabelText(th.route, th.route_planned, view.lang || "en", T, extra && extra.optionNames);
  return { status: T.status[rs] || rs || "—", rawStatus: rs, label: rl || view.route.label, action: routeAction(rs, rl, plannedRouteName(th, extra, view.lang), th, T.amb, extra && extra.optionNames) };
}
/* UI review 7a/7b (2026-12-05): the detail-view banner has one headline and one supporting line, and claims only what is
 * known. No hazard known: "No hazard known from the monitored sources" on the neutral monitoring colour of the pill (never
 * green, which reads as "safe"), with a pointer to what is not monitored. Whenever the ambient overlay is grey (data
 * unavailable, connection lost, or no known threat while the data is stale, incomplete or the car is off route) the banner
 * is grey too: "cannot confirm it is safe", or the last known level (ADVISORY or higher) marked "last known". */
function detailBanner(view, snap, extra) {
  const T = view.T, A = T.amb, b = view.banner, th = (snap && snap.threat) || {}, conn = view.conn;
  const lost = !!conn && conn !== "ok";
  const greyNone = b.level === "NONE" && !b.dataUnavailable && (b.stale || !!view.degraded || !!th.off_route);
  if (b.dataUnavailable || lost || greyNone) {
    const known = AMB_RANK[b.level] >= 1;
    const msg = lost ? T.connLost : b.dataUnavailable ? "" : b.stale ? T.stale : view.degraded ? view.degraded : A.offRoute;
    return { cls: "UNKNOWN", urgent: false, title: known ? b.title : A.cannotConfirm, lk: known ? T.lastKnown : "", msg, why: "" };
  }
  if (b.level === "NONE")
    return { cls: "NONE", urgent: false, title: T.noneTitle, lk: "", msg: ambFmt(T.noneLine, { C: T.hz.covButton }), why: b.pending };
  const head = detailHeadline(view, snap, extra);
  return { cls: b.cls, urgent: b.urgent, title: b.title, lk: b.lastKnown ? T.lastKnown : "", msg: head || b.message, why: head && head === T.amb.holdEnding ? "" : b.pending || b.reason };   /* during the hold the held reason would contradict the headline */
}
/* UI review 7d (2026-12-05): one alert-log entry = what happened, with a level and a reason that match. Start-up entries
 * (data unavailable before any good data, first alerts of this alertd run) read as start-up, never as a level. Uses only
 * alertd's own fields (kind, level, data, reason); nothing is decided here. */
const LOG_UNAVAILABLE = ["DATA_UNAVAILABLE"], LOG_LOWER = ["DEESCALATION"], LOG_RAISE = ["INITIAL", "ESCALATION", "UPDATE"];
function logStartupIds(recent) {
  const r = (recent || []).slice().sort((a, b) => a.id - b.id), ids = new Set();
  if (!r.length || r[0].id !== 1) return ids;                    /* the start of this run is no longer in the list */
  for (const a of r) { if (a.data === "ok") break; ids.add(a.id); }
  return ids;
}
function logEntryText(a, T, startup) {
  const G = T.log, lv = T.level[a.level] || a.level, rs = T.reason[a.reason] || a.reason || "";
  const raw = a.rawReason || a.reason;
  if (startup) return `${G.startup} — ${G.wait[raw] || rs}`;
  if (LOG_UNAVAILABLE.includes(a.kind) || a.data === "unavailable") return `${G.unavailable} — ${rs}`;
  if (a.kind === "DATA_STALE" || a.data === "stale") return `${G.stale} — ${rs}`;
  const held = a.level !== "NONE" && raw === "NO_THREAT_FOUND";      /* the level is kept during alertd's hold */
  const what = a.level === "NONE" ? G.noneShort : `${lv}: ${held ? G.held : rs}`;
  if (a.kind === "DATA_RESTORED") return `${G.restored} — ${what}`;
  if (a.kind === "ALL_CLEAR" || a.level === "NONE") return T.noneTitle;
  if (LOG_LOWER.includes(a.kind)) return `${ambFmt(G.lowered, { L: lv })} — ${held ? G.held : rs}`;
  if (a.kind === "REMINDER") return `${ambFmt(G.reminder, { L: lv })} — ${rs}`;
  return `${ambFmt(G.raised, { L: lv })} — ${rs}`;
}
/* Whole rows only (C): how many rows of the given heights fit in `avail` px, reserving `moreH` for "+N more" when not all
 * fit. The first (highest) row is always kept. */
function fitCount(heights, avail, moreH) {
  const n = heights.length, total = heights.reduce((a, b) => a + b, 0);
  if (n === 0) return { show: 0, more: 0 };
  if (total <= avail) return { show: n, more: 0 };
  let k = 0, acc = 0;
  while (k < n && acc + heights[k] + moreH <= avail) acc += heights[k++];
  k = Math.max(1, k);
  return { show: k, more: n - k };
}

/* B (interim, HMI only; riskd unchanged): direction of travel along the planned route, inferred from riskd's route_km.
 * riskd measures "route_ahead" hazards along the PLANNED direction; once the car drives back, "ahead" would be wrong.
 * 1 km hysteresis against GPS jitter; a jump of more than 20 km (replay loop, position jump) or no route_km = unknown. */
const HEADING_KM = 1.0, HEADING_JUMP_KM = 20;
function routeHeading(prev, routeKm) {
  if (!(typeof routeKm === "number" && routeKm >= 0)) return { dir: "unknown", ref: null };
  if (!prev || prev.ref == null || Math.abs(routeKm - prev.ref) > HEADING_JUMP_KM) return { dir: "unknown", ref: routeKm };
  if (routeKm <= prev.ref - HEADING_KM) return { dir: "reverse", ref: routeKm };
  if (routeKm >= prev.ref + HEADING_KM) return { dir: "forward", ref: routeKm };
  return prev;
}

/* Headline + big distance for the top hazard of the threat. reverse: the car drives back along the planned route, so a
 * route_ahead hazard is said to be "on your planned route" (direction-neutral), never "ahead". */
function ambHazardText(h, A, info, reverse) {
  if (!h) return { head: A.head.x, big: "", headDist: A.head.x };
  if (h.kind === "weather_alert" && info) {        /* official alerts: our category name next to the official name (shown separately) */
    const where = h.where === "planned_route" ? ambFmt(A.planned, { D: ambKm(h.along_km || 0) })
      : h.where === "route_ahead" ? ambFmt(reverse ? A.planned : A.ahead, { D: ambKm(h.along_km || 0) }) : (h.distance_km || 0) < 0.05 ? A.here : ambFmt(A.fromYou, { D: ambKm(h.distance_km || 0) });
    const t = `${info.catName} · ${where}`;
    return { head: t, big: "", headDist: t };
  }
  const k = isPlannedBurn(h) ? "planned_burn" : isGoes(h) ? "goes" : A.head[h.kind] ? h.kind : "x";
  if (h.where === "planned_route") {          /* rules/5: riskd says it is on the planned route, not on the road driven */
    const d = ambKm(h.along_km || 0);
    return { head: A.head[k], big: ambFmt(A.planned, { D: d }), headDist: ambFmt(A.headPlanned[k], { D: d }) };
  }
  if (h.where === "route_ahead") {
    const d = ambKm(h.along_km || 0);
    return { head: A.head[k], big: ambFmt(reverse ? A.planned : A.ahead, { D: d }), headDist: ambFmt((reverse ? A.headPlanned : A.headAhead)[k], { D: d }) };
  }
  const dist = h.distance_km || 0;
  if (dist < 0.05) return { head: A.head[k], big: A.here, headDist: A.headHere[k] };
  const d = ambKm(dist);
  return { head: A.head[k], big: ambFmt(A.fromYou, { D: d }), headDist: ambFmt(A.headDist[k], { D: d }) };
}

/* ---- Recorded real past event (Worker bundle.event; hazardd status `event` id before the bundle arrives). Every overlay
 * mode, the start-up card, the detail view and "What we monitor" then say: hazard data is real, recorded for <date>;
 * the vehicle drive is simulated. The date is shown in the event's own time zone. ---- */
function eventOf(bundle, snap) {
  if (bundle && bundle.event && bundle.event.id) return bundle.event;
  const id = snap && snap.hazards && snap.hazards.event;
  if (typeof id === "string" && id) return { id };
  /* No event: still say what is recorded and what is simulated (release review V1). Fixture mode = the recorded data of a
   * date; live mode = live data. The vehicle drive is simulated in both. */
  if (bundle && bundle.mode === "fixture") return { id: "fixture", kind: "recording", as_of: bundle.fixture && bundle.fixture.recordedAt, tz: "UTC" };
  if (bundle && bundle.mode === "live") return { id: "live", kind: "live" };
  return null;
}
function eventDate(ev, lang) {
  const t = ev && Date.parse(ev.as_of);
  if (!isFinite(t)) return "";
  try {
    return new Intl.DateTimeFormat(lang, { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
      timeZone: ev.tz || "UTC", timeZoneName: "short" }).format(new Date(t));
  } catch (e) { return ""; }
}
function eventLine(ev, lang, T) {
  if (!ev) return "";
  if (ev.kind === "live") return T.amb.liveSim;
  const d = eventDate(ev, lang);
  if (ev.kind === "recording") return d ? ambFmt(T.amb.recording, { D: d }) : T.amb.recordingNoDate;
  return d ? ambFmt(T.amb.event, { D: d }) : T.amb.eventNoDate;
}
const eventDetail = eventLine;
/* UI review 7f: the quiet pill carries a one-line chip ("Recorded real data · simulated drive"); the full sentence with the
 * date stays on the start-up card, every alert card, panel and grey card, and in the detail view. */
function eventShort(ev, T) { return !ev ? "" : ev.kind === "live" ? T.amb.liveShort : T.amb.recShort; }

/* Owner choice 2026-12-05: alertd holds a level after the last hazard is gone. The headline then says what is happening
 * (the alert is ending, or nothing is left nearby while it steps down) instead of a generic "Hazard nearby". */
function holdHeadline(snap, A) {
  const th = (snap && snap.threat) || {}, al = (snap && snap.alert) || {};
  if ((th.hazards || []).length || !al.pending_deescalation) return "";
  return al.pending_deescalation === "NONE" ? A.holdEnding : A.holdNoHazard;
}
function presentation(view, snap, conn, ui, extra) {
  const T = view.T, A = T.amb, b = view.banner;
  const th = (snap && snap.threat) || {};
  const top = (th.hazards || [])[0];
  const routeName = extra && extra.routeNames && th.route_planned && extra.routeNames[th.route_planned]
    ? (extra.routeNames[th.route_planned][view.lang] || extra.routeNames[th.route_planned].en) : "";
  const ageMin = typeof view.data.age === "number" && view.data.age >= 0 ? view.data.age / 60 : null;
  const ev = extra && extra.event ? eventLine(extra.event, view.lang || "en", T) : "";
  const common = { official: T.official, prototype: T.prototype, ...(ev ? { event: ev } : {}) };

  /* notices that accompany a level (never hide it) */
  const notices = [];
  if (b.stale) notices.push(ambFmt(A.stale, { A: ageMin != null ? ambAge(ageMin, T) : "?" }));
  if (view.degraded) notices.push(view.degraded);
  if (th.off_route) notices.push(A.offRoute);
  const holdHead = holdHeadline(snap, A);
  if (b.pending && !(holdHead && holdHead === A.holdEnding)) notices.push(b.pending);   /* UI review: alertd's hold keeps the level; say that it is being lowered (the ending headline already says it) */

  /* --- grey: unavailable / faults / not confirmable --- */
  const greyReason =
    conn === "lost" ? T.connLost :
    conn === "connecting" && !snap ? T.connecting :
    b.dataUnavailable ? b.dataReason :
    b.level === "NONE" && b.stale ? T.stale :
    b.level === "NONE" && view.degraded ? view.degraded :
    b.level === "NONE" && th.off_route ? A.offRoute : "";
  if (greyReason) {
    const lk = AMB_RANK[b.level] >= 1 ? ambFmt(A.lastKnown, { L: T.level[b.level] }) : "";
    return { mode: "grey", level: "UNAVAILABLE", icon: AMB_ICON.UNAVAILABLE, colors: AMB_COLORS.UNAVAILABLE,
             frame: { width: 8, color: "#9AA3AD", dashed: true }, sound: "grey",
             title: A.cannotConfirm, reason: greyReason, lastKnown: lk,
             age: ageMin == null ? A.noUpdate : ageMin < 1 ? A.lastUpdateNow : ambFmt(A.lastUpdate, { A: ambAge(ageMin, T) }),   /* never "0 min ago" */
             buttons: [{ id: "details", label: A.details }], ...common };
  }

  const level = b.level;
  /* --- no threat: quiet pill --- */
  if (level === "NONE") {
    const offline = view.data.online === false;
    const n = ageMin != null ? Math.max(0, Math.floor(ageMin)) : 0;
    const sub = offline ? (ageMin != null && ageMin < 1 ? A.offlineNow : ambFmt(A.offline, { N: n })) : (ageMin != null && ageMin < 1 ? A.dataAgeNow : ambFmt(A.dataAge, { N: n }));
    return { mode: "pill", level: "MONITOR", variant: offline ? "offline" : "ok", icon: AMB_ICON.MONITOR, colors: AMB_COLORS.MONITOR,
             frame: null, sound: "none", title: "Kahu Ola", sub: offline ? sub : `${A.monitoring} · ${sub}`, ...(ev ? { event: eventShort(extra.event, T) } : {}) };
  }

  const info = top ? hazardInfo(top, extra, view.lang, T, extra && extra.now) : null;
  const cat = info ? { category: info.category, catIcon: info.catIcon, catName: info.catName, officialName: info.officialName, issuerLine: info.issuerLine,
                       safety: isPlannedBurn(top) ? A.plannedSafety : info.safety, routeFit: info.routeFit, safetyFirst: info.safetyFirst } : {};
  /* the HMI's own direction guess (D4) only for a riskd that does not say (rules/5 sends threat.direction) */
  const ht = holdHead ? { head: holdHead, big: "", headDist: holdHead } : ambHazardText(top, A, info, !!extra && extra.heading === "reverse" && !th.direction);

  /* when the hazard was observed/issued (riskd's age_min); never blank: "time unknown" when riskd gives none */
  const ageText = (h) => {
    const pr = h.kind === "fire_report" && extra && extra.features ? extra.features.get(String(h.id)) : null;
    const k = isGoes(h) ? "rowGoes" : h.kind === "fire" ? "rowSat" : h.kind === "weather_alert" ? "rowIssued"
            : h.kind === "fire_report" ? (pr && pr.time_basis === "discovered" ? "rowDiscovered" : "rowReported")
            /* D1: WFIGS poly_PolygonDateTime = "the date time that the polygon data was captured" (NIFC item documentation):
             * the time the fire area was mapped. CWFIS perimeters carry FIRSTDATE, the first hotspot: first detected. */
            : h.kind === "fire_perimeter" ? (String(h.id || "").startsWith("wfigs:") ? "rowMapped" : "rowFirstDet") : "rowObserved";
    return h.age_min >= 0 ? ambFmt(A[k], { A: ambAge(h.age_min, T) }) : A[k + "U"];
  };
  const ageRow = top ? ageText(top) : "";
  const rs = (th.route && th.route.status) || (view.route && view.route.rawStatus) || "";
  const rl = routeLabelText(th.route, th.route_planned, view.lang || "en", T, extra && extra.optionNames);
  /* Tsunami: "follow official routes and signs" always. kahuola-rules/3 gives no route (NOT_APPLICABLE); only when a route is
   * still shown (e.g. a wildfire at the same level) is it demoted and labelled, because our routes know no elevation. */
  const tsu = info && info.category === "tsunami" ? { safety2: A.tsuSafety2, ...(rs === "NOT_APPLICABLE" ? {} : { routeCaveat: A.tsuCaveat }) } : {};
  const wayBack = onWayBack(th, rs, extra && extra.optionNames);
  const routeShort = wayBack ? (rs === "ALTERNATIVE" ? A.routeOnAlt : A.routeOnBest) : rs === "ALTERNATIVE" ? ambFmt(A.routeAlt, { L: rl }) : rs === "BEST_AVAILABLE" ? A.routeBest : rs === "OFF_ROUTE" || th.off_route ? A.routeOff
                   : rs === "NO_ROUTE" ? A.routeNone : rs === "CURRENT_ROUTE_CLEAR" || rs === "NOT_NEEDED" ? A.routeClear : noRoutePlanned(th, rs) ? A.routeNotPlanned : A.routeUnknown;
  const anyFire = (th.hazards || []).some((h) => isSatelliteFire(h) && !isGoes(h));
  const anyGoes = (th.hazards || []).some(isGoes);
  const repNote = top && top.kind === "fire_report" ? (isPlannedBurn(top) ? A.plannedNote : A.reportNote) : "";
  const caveat = [anyFire ? T.fireNote : "", anyGoes ? A.goesNote : "", repNote].filter(Boolean).join(" ");
  const colors = AMB_COLORS[level];

  /* --- ADVISORY: small silent card, no frame --- */
  if (level === "ADVISORY") {
    return { mode: "card", level, icon: AMB_ICON.ADVISORY, colors, frame: null, sound: "none", title: T.level.ADVISORY, headline: ht.headDist,
             rows: [ageRow].filter(Boolean), routeRow: ambFmt(A.rowRoute, { S: routeShort }), notices, caveat,
             buttons: [{ id: "details", label: A.details }], ...cat, ...tsu, ...common };
  }

  const minimized = ui && ui.minimizedRank >= AMB_RANK[level];       /* an escalation (higher rank) re-opens */
  /* --- WATCH: card + 10 px frame + one tone; Minimize -> compact card (level and frame stay) --- */
  if (level === "WATCH" || minimized) {
    const compact = minimized;
    const lvColors = AMB_COLORS[level];
    return { mode: "card", level, icon: AMB_ICON[level], colors: lvColors, compact,
             frame: { width: level === "WATCH" ? 10 : 18, color: lvColors.bg, dashed: false },
             sound: level === "WATCH" ? "tone" : level === "EVACUATE" ? "evacuate" : "urgent", title: T.level[level], headline: ht.big ? ht.head : ht.headDist, big: ht.big,   /* owner choice: the distance once (large line), WATCH and minimized WARNING/EVACUATE alike */
             rows: compact ? [] : [ageRow].filter(Boolean), routeRow: compact ? "" : ambFmt(A.rowRoute, { S: routeShort }), notices, caveat: compact ? "" : caveat,
             buttons: [{ id: "details", label: A.details }, compact ? { id: "expand", label: A.expand } : { id: "minimize", label: A.minimize }],
             ...cat, ...tsu, ...common };
  }

  /* --- WARNING / EVACUATE: right panel + 18 px frame + sound --- */
  const action = routeAction(rs, rl, routeName, th, A, extra && extra.optionNames);
  const tsuRoute = !tsu.routeCaveat ? null
    : rs === "CURRENT_ROUTE_CLEAR" ? ambFmt(A.tsuRoute, { X: routeName || A.tsuCur })
    : rs === "ALTERNATIVE" ? ambFmt(A.tsuRoute, { X: rl })
    : rs === "BEST_AVAILABLE" ? ambFmt(A.tsuRoute, { X: ambFmt(A.tsuBest, { L: rl }) }) : null;
  const hz = th.hazards || [];
  const fires = hz.filter(isSatelliteFire);
  const latestOf = (list) => { const a = list.map((h) => h.age_min).filter((x) => x >= 0); return a.length ? ambAge(Math.min(...a), T) : ""; };
  let count;
  if (fires.length === 1) { const a = latestOf(fires); count = a ? ambFmt(A.countFire1, { A: a }) : A.countFire1U; }
  else if (fires.length > 1) { const a = latestOf(fires); count = ambFmt(a ? A.countFire : A.countFireU, { N: fires.length, A: a }); }
  else if (hz.length === 1) count = ageText(hz[0]);
  else if (!hz.length) count = "";   /* UI review: no '0 hazards nearby · time unknown' row (alertd's hold, nothing left nearby) */
  else { const a = latestOf(hz); count = ambFmt(a ? A.countOther : A.countOtherU, { N: hz.length, A: a }); }
  return { mode: "panel", level, icon: AMB_ICON[level], colors, frame: { width: 18, color: colors.bg, dashed: false }, sound: level === "EVACUATE" ? "evacuate" : "urgent",
           title: T.level[level], headline: ht.headDist, action: tsuRoute || action, actionSmall: !!tsuRoute, notOfficial: (tsuRoute || action) && th.route && th.route.not_official === true ? A.notOfficial : "", count, notices, caveat, ...tsu,
           buttons: [{ id: "map", label: A.details }, { id: "minimize", label: A.minimize }], ...cat, ...common };   /* owner choice: one label for one action */
}


/* ---- HTML for the overlay (pure; text always escaped) ---- */
const ambEsc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const AMB_SVG = {
  shield: '<svg viewBox="0 0 40 40"><path d="M20 3 6 8v10c0 9 6 16 14 19 8-3 14-10 14-19V8z" fill="#4FD1C5"/><path d="m13 20 5 5 9-10" stroke="#0b1316" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  circle: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="currentColor"/><path d="M20 12v10M20 27v1" stroke="#2A62C4" stroke-width="4" stroke-linecap="round"/></svg>',
  diamond: '<svg viewBox="0 0 40 40"><path d="M20 2 38 20 20 38 2 20z" fill="currentColor"/><path d="M20 11v12M20 28v1" stroke="#F2B233" stroke-width="4" stroke-linecap="round"/></svg>',
  triangle: '<svg viewBox="0 0 40 40"><path d="M20 3 38 36H2z" fill="currentColor"/><path d="M20 14v11M20 30v1" stroke="#F07C2A" stroke-width="4" stroke-linecap="round"/></svg>',
  octagon: '<svg viewBox="0 0 40 40"><path d="M13 2h14l11 11v14L27 38H13L2 27V13z" fill="currentColor"/><path d="M20 10v14M20 29v1" stroke="#C8281E" stroke-width="4" stroke-linecap="round"/></svg>',
  slash: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="none" stroke="currentColor" stroke-width="4"/><path d="M9 31 31 9" stroke="currentColor" stroke-width="4"/></svg>',
};
function overlayHtml(p) {
  const esc = ambEsc;
  const btns = (list) => `<div class="btns">${list.map((b) => `<button data-act="${b.id}">${esc(b.label)}</button>`).join("")}</div>`;
  const evt = p.event ? `<div class="evt">${esc(p.event)}</div>` : "";
  const tail = `${p.caveat ? `<div class="cav">${esc(p.caveat)}</div>` : ""}${evt}<div class="off">${esc(p.official)}</div><div class="proto">${esc(p.prototype)}</div>`;
  if (p.mode === "pill")
    return `<div class="pill ${p.variant}" data-act="details">${AMB_SVG.shield}<div><div class="t">${esc(p.title)}</div><div class="s">${esc(p.sub)}</div></div></div>${evt}`;
  if (p.mode === "grey")
    return `<div class="grey"><div class="hd">${AMB_SVG.slash}<div class="lv">${esc(p.title)}</div></div><div class="why">${esc(p.reason)}</div>` +
           `${p.lastKnown ? `<div class="lk">${esc(p.lastKnown)}</div>` : ""}<div class="age">${esc(p.age)}</div>${evt}` +
           `<div class="off">${esc(p.official)}</div><div class="proto">${esc(p.prototype)}</div>${btns(p.buttons)}</div>`;
  const hd = `<div class="hd" style="background:${p.colors.bg};color:${p.colors.fg}">${AMB_SVG[p.icon]}<div class="lv">${esc(p.title)}</div></div>`;
  const notes = (p.notices || []).map((n) => `<div class="note">${esc(n)}</div>`).join("");
  const cat = p.catIcon ? catIcon(p.catIcon) : "";
  const offName = (p.officialName ? `<div class="oname">${esc(p.officialName)}</div>` : "") + (p.issuerLine ? `<div class="issuer">${esc(p.issuerLine)}</div>` : "");
  const safety = p.safety ? `<div class="safety${p.safetyFirst ? " first" : ""}">${cat}<span>${esc(p.safety)}</span></div>` : "";
  const extra = (p.safety2 ? `<div class="safety2">${esc(p.safety2)}</div>` : "") + (p.routeCaveat ? `<div class="rcav">${esc(p.routeCaveat)}</div>` : "");
  if (p.mode === "card") {
    const route = p.routeRow ? `<div class="row route">${esc(p.routeRow)}</div>` : "";
    return `<div class="card">${hd}<div class="bd">${p.headline ? `<div class="headline">${cat}${esc(p.headline)}</div>` : (cat ? `<div class="catline">${cat}${esc(p.catName)}</div>` : "")}` +
           `${offName}${p.big ? `<div class="bigd">${esc(p.big)}</div>` : ""}${(p.rows || []).map((r) => `<div class="row">${esc(r)}</div>`).join("")}` +
           `${p.safetyFirst ? safety + extra + route : route + safety + extra}${notes}${tail}${btns(p.buttons)}</div></div>`;
  }
  /* panel */
  const action = p.action ? `<div class="action${p.actionSmall ? " small" : ""}">${esc(p.action)}</div>${p.notOfficial ? `<div class="notoff">${esc(p.notOfficial)}</div>` : ""}` : "";
  return `<div class="panel"><div class="top" style="background:${p.colors.bg};color:${p.colors.fg}"><div class="lvrow">${AMB_SVG[p.icon]}<div class="lv">${esc(p.title)}</div></div>` +
         `<div class="headline">${cat}${esc(p.headline)}</div>${offName}</div><div class="mid">${p.safetyFirst ? safety + extra + action : action + safety + extra}` +
         `${p.count ? `<div class="count">${esc(p.count)}</div>` : ""}${notes}${tail}</div>${btns(p.buttons)}</div>`;
}

/* ---- Detail view: one row per threat hazard (none dropped), with the official name next to our category ---- */
function hazardRows(view, idx, T, now) {
  const rawKind = (k) => Object.keys(T.kind).find((x) => T.kind[x] === k) || k;
  return (view.hazards || []).map((h) => {
    const i = hazardInfo({ id: h.id, kind: rawKind(h.kind) }, idx, view.lang || "en", T, now);
    return { id: h.id, icon: i.catIcon, officialName: i.officialName, issuerLine: i.issuerLine, catName: i.catName, safety: i.safety,
             detail: [h.levelText, h.where, h.age || T.hz.timeUnknown].filter(Boolean).join(" · ") };
  });
}

/* Detail list grouped by category: the safety line once per category, every hazard listed under it (first-seen order). */
function groupHazardRows(rows) {
  const groups = [];
  for (const r of rows) {
    let g = groups.find((x) => x.icon === r.icon);
    if (!g) groups.push(g = { icon: r.icon, catName: r.catName, safety: r.safety, items: [] });
    g.items.push({ id: r.id, officialName: r.officialName, issuerLine: r.issuerLine, detail: r.detail });
  }
  return groups;
}
/* UI review 7c: what "Nearby hazards" says about the map. No hazard within the rules' alert distances: "None within the
 * alert distances"; hazards in the area's data but beyond those distances are counted as such (they raise no alert). */
function nearbySummary(view, T) {
  const beyondN = ((view.map && view.map.features) || []).filter((f) => !f.top).length;
  const unknown = !!(view.banner && view.banner.dataUnavailable);       /* never "none" while the data cannot be checked */
  return { none: (view.hazards || []).length ? "" : unknown ? T.nearUnknown : T.noneNear, beyond: beyondN === 1 ? T.beyond1 : beyondN ? ambFmt(T.beyond, { N: beyondN }) : "" };
}
/* UI review 7e: the MOCK navigation card follows the simulated drive: "Destination reached" at the end of the planned
 * route (within 0.5 km), "Heading back" while the car drives back along it, otherwise "Continue". Demo context only. */
/* Mock navigation card, route line: on the way back the road back (route_names "back"), never the outbound line under
 * "Heading back"; no route planned (live page): no line. */
function navRouteText(names, heading, lang, noRoute) {
  if (noRoute || !names) return "";
  const n = heading === "reverse" && names.back ? names.back : names;
  return n[lang] || n.en || "";
}
function navMockText(routeKm, totalKm, heading, A, noRoute) {
  if (noRoute) return A.mockNoRoute;
  if (typeof routeKm === "number" && totalKm > 0 && routeKm >= totalKm - 0.5) return A.mockArrived;
  return heading === "reverse" ? A.mockBack : A.mockGo;
}
/* UI review (2026-12-05): an alert card or panel that does not fit (long FR/ES texts, several notices) is shortened in this
 * order until it fits: the event line becomes its one-line form, then the satellite caveat goes (the detail view shows it),
 * then the count/age row, then the issuer line. Never shortened: the level, headline, official name, action, safety lines,
 * notices, the official-orders line, the prototype label and the buttons. */
const OVERLAY_FIT_STEPS = ["evt-short", ".cav", ".count", ".row:not(.route)", ".issuer"];
const OVERLAY_FIT_KEEP = [".lv", ".headline", ".oname", ".action", ".notoff", ".safety", ".safety2", ".rcav", ".note", ".off", ".proto", ".btns", ".bigd", ".route"];
/* UI review: the detail header's data line in the screen language ("Hazard data: up to date · online · age 68 s"), never
 * the raw state and source codes ("fresh", "network"). */
function dataLine(d, T) {
  const st = (T.dataState && T.dataState[d.state]) || d.state, src = d.source ? (T.dataSource && T.dataSource[d.source]) || d.source : "";
  return `${T.data}: ${st}${src ? " · " + src : ""}${d.age != null && d.age >= 0 ? " · " + T.age + " " + d.age + " s" : ""}`;
}
/* Background map options: hazards drawn (fire dots, alert areas) inside the free area, labels kept out of the cards. */
function backgroundMapOpts(view, avoid) { return { view, avoid }; }

/* ---- "What Kahu Ola monitors" (docs/HAZARD_COVERAGE.md §6): static coverage + live source status from the bundle ---- */
const COVERAGE = [
  /* id,          US: [status, reason, sources],          CA: [status, reason, sources] */
  ["wildfire",    ["monitored", "wf_us", ["firms", "wfigs", "nifc", "goes"]], ["monitored", "wf_ca", ["firms", "cwfis", "bcws", "goes"]]],
  ["smoke",       ["monitored", "smoke", ["hms"]],        ["monitored", "smoke", ["hms"]]],
  ["air_quality", ["monitored", "aq_us", ["airnow"]],     ["monitored", "aq_ca", ["aqhi"]]],
  ["flood",       ["partial", "wx_us", ["nws"]],          ["partial", "fl_ca", ["eccc"]]],
  ["flash_flood", ["partial", "wx_us", ["nws"]],          ["not", "ff_ca", []]],
  ["tornado",     ["partial", "wx_us", ["nws"]],          ["partial", "wx_ca", ["eccc"]]],
  ["tropical",    ["partial", "wx_us", ["nws"]],          ["partial", "wx_ca", ["eccc"]]],
  ["winter",      ["partial", "wx_us", ["nws"]],          ["partial", "wx_ca", ["eccc"]]],
  ["wind",        ["partial", "wx_us", ["nws"]],          ["partial", "wx_ca", ["eccc"]]],
  ["heat",        ["partial", "wx_us", ["nws"]],          ["partial", "wx_ca", ["eccc"]]],
  ["tsunami",     ["partial", "relay_us", ["nws"]],       ["not", "naad_ca", []]],
  ["earthquake",  ["not", "eq", []],                      ["not", "eq", []]],
  ["volcano",     ["partial", "relay_us", ["nws"]],       ["not", "volc_ca", []]],
  ["landslide",   ["not", "ls", []],                      ["not", "ls", []]],
  ["evacuation",  ["partial", "relay_us", ["nws"]],       ["not", "naad_ca", []]],
  ["hazmat",      ["partial", "relay_us", ["nws"]],       ["not", "naad_ca", []]],
];
/* Source names in the screen language (i18n_hazards srcNames); the Worker's English label only for an unknown source id. */
function srcName(id, H, fallback) {
  return (H && H.srcNames && H.srcNames[id]) || fallback || id || "";
}
/* Optional sources (riskd does not require them): absent from a bundle is not a problem (an error status still is). */
const OPTIONAL_SOURCES = new Set(["goes"]);
function coverageModel(country, bundle, now, T) {
  const H = T.hz, srcs = (bundle && bundle.sources) || {}, c = country === "CA" ? 2 : 1;
  const ev = bundle && bundle.event ? bundle.event : null, lang = (T.lang || "EN").toLowerCase(), evDate = ev ? eventDate(ev, lang) : "";
  const srcLine = (id) => {
    const s = srcs[id], label = srcName(id, H, s && s.label);
    if (!s && OPTIONAL_SOURCES.has(id)) return { text: `${label}: ${H.optionalMissing}`, problem: false };   /* E: provisional extra */
    if (!s) return { text: `${label}: ${H.noData}`, problem: true };
    if (s.note === "not_in_recording") return { text: `${label}: ${H.notInRecording}`, problem: false };
    if (s.note === "not_in_country") return { text: `${label}: ${H.notInArea}`, problem: false };   /* Worker W2: other country's source */   /* event, or added after the fixtures */
    if (ev && evDate && ["ok", "cached"].includes(s.status)) return { text: `${label}: ${ambFmt(H.recordedFor, { D: evDate })}`, problem: false };
    const t = Date.parse(s.fetched), age = isFinite(t) ? ambAge((now - t) / 60000, T) : "";
    const st = H.st[s.status] || s.status;
    return { text: `${label}: ${st}${age ? ", " + ambFmt(H.updated, { A: age }) : ""}`, problem: !["ok", "cached"].includes(s.status) };
  };
  const groups = ["monitored", "partial", "not"].map((status) => ({ status, title: H[status], rows: COVERAGE.filter((r) => r[c][0] === status).map((r) => {
    const lines = r[c][2].map(srcLine);
    return { id: r[0], icon: r[0], name: H.cat[r[0]].name, reason: H.reasons[r[c][1]], sources: lines.map((l) => l.text), sourceProblem: lines.some((l) => l.problem) };
  }) }));
  return { country, title: H.covTitle, countryName: H.country[country === "CA" ? "CA" : "US"], groups, footer: H.footer,
           licence: country === "CA" ? H.licenceCA : "",   /* Open Government Licence statements (release review L3) */
           delayTitle: H.delayTitle, delays: H.delays[country === "CA" ? "CA" : "US"].slice(),   /* typical delay per source (wording rule, docs/DETECTION_LATENCY.md) */
           ...(ev ? { event: eventLine(ev, lang, T) } : {}) };
}

/* ---- Start-up screen (SR-11, approved 2026-12-02): prototype label + official-orders line shown once at start. It sits
 * left of the overlay area (alerts and grey states stay visible) and goes away on Continue, on any alert card or panel,
 * or after STARTUP_MS. Never shown again in the session. ---- */
const STARTUP_MS = 20000;
function startupContent(T, ev, lang) {
  const e = ev ? eventLine(ev, lang || (T.lang || "EN").toLowerCase(), T) : "";
  return { title: T.amb.startTitle, intro: T.amb.startIntro, prototype: T.prototype, official: T.official, button: T.amb.startOk, ...(e ? { event: e } : {}) };
}
function startupHtml(s) {
  const esc = ambEsc;
  return `<div class="st-card">${AMB_SVG.shield}<h1>${esc(s.title)}</h1><p class="intro">${esc(s.intro)}</p>${s.event ? `<p class="evt">${esc(s.event)}</p>` : ""}` +
         `<p class="proto">${esc(s.prototype)}</p><p class="off">${esc(s.official)}</p>` +
         `<div class="btns"><button data-act="startup-ok">${esc(s.button)}</button></div></div>`;
}
function startupInit(now) { return { visible: true, since: now }; }
function startupDismiss(s) { return { ...s, visible: false }; }
function startupTrack(s, p, now) {
  if (!s.visible) return s;
  if (p && (p.mode === "card" || p.mode === "panel")) return { ...s, visible: false };
  if (now - s.since >= STARTUP_MS) return { ...s, visible: false };
  return s;
}

/* UI reducer for Minimize/expand: minimizing remembers the level rank; any higher level re-opens (see presentation). */
function ambMinimize(ui, level) { return { ...ui, minimizedRank: AMB_RANK[level] ?? 0 }; }
function ambExpand(ui) { return { ...ui, minimizedRank: -1 }; }
/* When the level drops below the minimized rank, forget it (the next WARNING opens the panel again). */
function ambTrack(ui, level) { return ui.minimizedRank >= 0 && (AMB_RANK[level] ?? 0) < ui.minimizedRank ? { ...ui, minimizedRank: -1 } : ui; }

if (typeof module !== "undefined") module.exports = { presentation, AMB_TONES, alertSound, greySound, alertTrack, alertTrackInit, dataLine, OVERLAY_FIT_STEPS, OVERLAY_FIT_KEEP, eventShort, navMockText, navRouteText, nearbySummary, detailBanner, logEntryText, logStartupIds, routeLabelText, routeHeading, isGoes, routeAction, noRoutePlanned, detailHeadline, detailRoute, fitCount, eventOf, eventDate, eventLine, eventDetail, ambMinimize, ambExpand, ambTrack, AMB_COLORS, AMB_ICON, AMB_RANK,
  HZ_CATEGORIES, HZ_ROUTE_FIT, startupContent, startupHtml, startupInit, startupDismiss, startupTrack, STARTUP_MS, CAT_PATHS, catIcon, bundleIndex, hazardInfo, hazardRows, groupHazardRows, backgroundMapOpts, coverageModel, overlayHtml, ambEsc, AMB_SVG, ambClock };
