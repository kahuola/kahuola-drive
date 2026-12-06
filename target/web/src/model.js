/* Kahu Ola Drive HMI — view model. Pure: (snapshot, hazard bundle, route data, language, connection) -> what to show.
 * The screen never receives a raw vehicle position. The car marker is placed at threat.route_km along the planned route. */
const LEVELS = ["NONE", "ADVISORY", "WATCH", "WARNING", "EVACUATE"];

function haversineKm(a, b) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/* Point and heading (degrees, 0 = north) at km along a [[lon,lat],...] polyline. */
function pointAlong(pts, km) {
  if (!pts || pts.length < 2 || !(km >= 0)) return null;
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const seg = haversineKm(pts[i], pts[i + 1]);
    if (acc + seg >= km || i + 2 === pts.length) {
      const t = seg > 0 ? Math.min(1, Math.max(0, (km - acc) / seg)) : 0;
      const a = pts[i], b = pts[i + 1];
      const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      const y = Math.sin((b[0] - a[0]) * Math.PI / 180) * Math.cos(b[1] * Math.PI / 180);
      const x = Math.cos(a[1] * Math.PI / 180) * Math.sin(b[1] * Math.PI / 180) - Math.sin(a[1] * Math.PI / 180) * Math.cos(b[1] * Math.PI / 180) * Math.cos((b[0] - a[0]) * Math.PI / 180);
      return { p, heading: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 };
    }
    acc += seg;
  }
  return null;
}

/* "observed N min/h/d ago" from age in minutes */
function fmtAge(min, T) {
  if (!(min >= 0)) return "";
  if (min < 60) return fmt(T.dur.min, { N: Math.round(min) });
  if (min < 48 * 60) return fmt(T.dur.h, { H: Math.floor(min / 60), M: Math.round(min % 60) });
  return fmt(T.dur.d, { D: Math.floor(min / 1440) });
}

function fmt(s, vars) { return String(s).replace(/\{(\w)\}/g, (_, k) => vars[k] ?? ""); }

/* Section ages (ms) from hmi-bridge, computed on the target. Over these limits the producing process is considered dead. */
const ALERT_SILENT_MS = 6000, THREAT_SILENT_MS = 16000;

function buildView(snapshot, bundle, routes, lang, conn, i18n, ages, nav) {
  const T = i18n[lang] || i18n.en;
  /* B (interim): the car drives back along the planned route (ambient.js routeHeading): route-ahead wording -> "planned route" */
  /* rules/5: riskd sends threat.direction and labels planned-route hazards itself; the HMI guess is for an older riskd */
  const reverse = !!nav && nav.heading === "reverse" && !(snapshot && snapshot.threat && snapshot.threat.direction);
  const plannedOf = (h) => h.where === "planned_route" || (reverse && h.where === "route_ahead");
  const top0 = ((snapshot && snapshot.threat && snapshot.threat.hazards) || [])[0];
  const rsn = (r, planned) => (planned && T.reasonPlanned && T.reasonPlanned[r]) || T.reason[r] || r;
  const al = (snapshot && snapshot.alert) || {}, th = (snapshot && snapshot.threat) || {}, hz = (snapshot && snapshot.hazards) || {};
  const haveAlert = typeof al.level === "string" && LEVELS.includes(al.level);
  /* a silent producer overrides whatever its frozen section still says */
  const alertSilent = !!ages && ages.alert >= 0 && ages.alert > ALERT_SILENT_MS;
  const threatSilent = !!ages && ages.threat >= 0 && ages.threat > THREAT_SILENT_MS;
  const noState = !!ages && ages.state_available === false;            /* /dev/kahuola gone (hmi-bridge heartbeat) */
  const silentReason = noState ? "VEHICLE_SYSTEM_UNAVAILABLE" : alertSilent ? "ALERTD_SILENT" : threatSilent ? "RISKD_SILENT" : "";
  const dataUnavailable = !haveAlert || al.data === "unavailable" || !!silentReason;
  const level = haveAlert ? al.level : "UNKNOWN";

  const banner = {
    level, cls: dataUnavailable || (conn && conn !== "ok") ? "UNKNOWN" : level,   /* never a level colour (e.g. green) while data
                                                                               * is unavailable or the link is lost (review E11) */
    title: T.level[level] || level,
    lastKnown: !!al.last_known || (!!silentReason && haveAlert),
    message: (al.message && (al.message[lang] || al.message.en)) || "",
    reason: al.reason ? rsn(al.reason, top0 ? plannedOf(top0) : reverse) : "",
    dataUnavailable,
    dataReason: !dataUnavailable ? "" : silentReason ? T.reason[silentReason]
              : (T.reason[al.data_reason] || al.data_reason || T.reason.RISKD_NOT_RUNNING),
    stale: al.data === "stale" || hz.state === "stale" || th.data_state === "stale",
    pending: al.pending_deescalation === "NONE" ? T.loweringNone   /* UI review: not "Lowering to No known hazard" */
      : al.pending_deescalation ? fmt(T.lowering, { L: T.level[al.pending_deescalation] || al.pending_deescalation }) : "",
    urgent: al.priority === "urgent" && !dataUnavailable && (!conn || conn === "ok"),
    silent: silentReason,
  };

  const goesId = (h) => String(h.id || "").startsWith("goes:");      /* E: GOES via FIRMS, possible fire, provisional */
  const hazards = (th.hazards || []).map((h) => ({
    id: h.id, kind: goesId(h) && T.kindGoes ? T.kindGoes : T.kind[h.kind] || h.kind, level: h.level, levelText: T.level[h.level] || h.level,
    reason: rsn(h.reason, plannedOf(h)),
    where: h.where === "route_ahead" || h.where === "planned_route"
      ? (plannedOf(h) ? `${(h.along_km ?? 0).toFixed(0)} ${T.alongPlanned}` : `${(h.along_km ?? 0).toFixed(0)} ${T.km} ${T.ahead}${h.eta_min != null ? ` · ${h.eta_min} ${T.min}` : ""}`)
      : `${(h.distance_km ?? 0).toFixed(1)} ${T.km} ${T.away}`,
    age: h.age_min >= 0 && T.ago[h.kind] ? fmt(goesId(h) && T.agoGoes ? T.agoGoes : h.kind === "fire_perimeter" && String(h.id || "").startsWith("wfigs:") ? T.ago.fire_perimeter_mapped : T.ago[h.kind], { A: fmtAge(h.age_min, T) }) : "",   /* D1: WFIGS = mapped */
    goes: goesId(h),
    issued: h.issued || "",
    satellite: (h.kind === "fire" || h.kind === "fire_perimeter") && !String(h.id || "").startsWith("wfigs:"),   /* WFIGS: incident-mapped */
  }));
  const fireNote = [hazards.some((h) => h.satellite && !h.goes) ? T.fireNote : "", hazards.some((h) => h.goes) && T.amb ? T.amb.goesNote : ""].filter(Boolean).join(" ");

  const r = th.route || al.route || {};
  const route = { label: r.label || "—", status: T.status[r.status] || r.status || "—", rawStatus: r.status || "", notOfficial: r.not_official === true ? T.notOfficial : "",
                  showAlt: ["ALTERNATIVE", "BEST_AVAILABLE"].includes(r.status), polyline: Array.isArray(r.polyline) ? r.polyline : null };

  const recent = (al.recent || []).slice().reverse().map((a) => ({
    id: a.id, kind: a.kind, level: a.level, levelText: T.level[a.level] || a.level, data: a.data, reason: T.reason[a.reason] || a.reason, rawReason: a.reason,
  }));

  const SRC = { nws: "NWS", firms: "NASA FIRMS", hms: "NOAA HMS", airnow: "AirNow", eccc: "ECCC", cwfis: "CWFIS", wfigs: "NIFC WFIGS", nifc: "NIFC incident reports", bcws: "BC Wildfire Service", aqhi: "AQHI", invalid_features: "invalid hazard records", tile_list: "coverage list", generated_time: "data timestamp", sources_overflow: "source list" };
  const notCovered = (th.sources_degraded || []).includes("coverage");      /* riskd: tiles the rules can reach are missing */
  const degraded = (th.sources_degraded || []).filter((x) => x !== "coverage").map((x) => SRC[x] || x);
  /* Data age: riskd recomputes it from last_success on every tick; hazardd's own age_s freezes if hazardd dies. */
  const age = typeof th.data_age_s === "number" && th.data_age_s >= 0 ? th.data_age_s : hz.age_s;
  const state = typeof th.data_state === "string" ? th.data_state : hz.state || "—";        /* riskd's view, not hazardd's frozen one */
  const data = { state, source: hz.source || "", age, online: hz.online, stale: state === "stale" || hz.state === "stale" };

  /* map: planned route (from route data), car at route_km, recommended route, hazards from the bundle */
  const planned = (routes && routes.byRouteId && th.route_planned && routes.byRouteId[th.route_planned]) || null;
  /* No route (route_planned ""): only the browser live page runs riskd's decision core without a route; on the car riskd
   * always has one. The position is the visitor's chosen point, given by the page itself (nav.livePos), never received. */
  const noRoute = th.route_planned === "";
  const here = noRoute && nav && Array.isArray(nav.livePos) && isFinite(nav.livePos[0]) && isFinite(nav.livePos[1]) ? [+nav.livePos[0], +nav.livePos[1]] : null;
  const car = planned && th.route_km >= 0 ? pointAlong(planned.pts, th.route_km) : here ? { p: here, heading: 0, here: true } : null;
  const top = new Set((th.hazards || []).map((h) => h.id));
  /* only well-formed features reach the map: one bad feature from the Worker must never stop screen updates (review U2) */
  const features = (Array.isArray(bundle && bundle.features) ? bundle.features : []).filter(validFeature)
    .map((f) => ({ id: f.id, kind: f.properties.kind, sev: f.properties.severity, src: f.properties.source, geom: f.geometry, top: top.has(f.id) }));

  return { lang, T, conn, banner, hazards, route, recent, data, fireNote, official: T.official, noRoute,
           degraded: [notCovered ? T.notCovered : "", degraded.length ? fmt(T.degraded, { S: degraded.join(", ") }) : ""].filter(Boolean).join(" · "),
           deadline: al.deadline || null,
           map: { planned, car, alt: route.showAlt || route.rawStatus === "CURRENT_ROUTE_CLEAR" ? route.polyline : null, altKind: route.rawStatus, features } };
}

/* GeoJSON shape check for the map (Point, MultiPoint, Polygon, MultiPolygon with finite lon/lat pairs). */
function validFeature(f) {
  if (!f || typeof f !== "object" || !f.properties || typeof f.properties !== "object" || typeof f.properties.kind !== "string") return false;
  if (typeof f.properties.severity !== "number" || !isFinite(f.properties.severity)) return false;
  const g = f.geometry, pt = (p) => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1]) && typeof p[0] === "number" && typeof p[1] === "number";
  const ring = (r) => Array.isArray(r) && r.length >= 1 && r.every(pt), poly = (p) => Array.isArray(p) && p.every(ring);
  if (!g || typeof g !== "object") return false;
  if (g.type === "Point") return pt(g.coordinates);
  if (g.type === "MultiPoint") return Array.isArray(g.coordinates) && g.coordinates.every(pt);
  if (g.type === "Polygon") return poly(g.coordinates);
  if (g.type === "MultiPolygon") return Array.isArray(g.coordinates) && g.coordinates.every(poly);
  return false;
}

if (typeof module !== "undefined") module.exports = { validFeature, buildView, pointAlong, haversineKm, fmtAge, LEVELS, ALERT_SILENT_MS, THREAT_SILENT_MS };
