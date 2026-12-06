/* Kahu Ola Drive HMI — map renderer. Pure: (view.map, basemap area, labels, width, height) -> SVG markup string.
 * Equirectangular projection scaled by cos(latitude), fitted to the planned route (or the area bbox). Offline: no tiles. */
const HZ_FILL = { 4: "#b3122e", 3: "#c8551b", 2: "#b88a12", 1: "#2c6db0", 0: "#2c6db0" };

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

/* view (optional): {x, y, w, h} rectangle of the SVG the content is fitted into (e.g. the part not covered by cards). */
function makeProjection(bbox, w, h, pad, view) {
  const V = view || { x: 0, y: 0, w, h };
  const [W, S, E, N] = bbox, midLat = (S + N) / 2, k = Math.cos(midLat * Math.PI / 180);
  const dx = (E - W) * k, dy = N - S;
  const scale = Math.min((V.w - 2 * pad) / dx, (V.h - 2 * pad) / dy);
  const ox = V.x + (V.w - dx * scale) / 2, oy = V.y + (V.h - dy * scale) / 2;
  const f = (lon, lat) => [ox + (lon - W) * k * scale, oy + (N - lat) * scale];
  f.kmPerPx = 111.32 / scale;
  return f;
}

function pathD(proj, pts, close) {
  let d = "";
  for (let i = 0; i < pts.length; i++) { const [x, y] = proj(pts[i][0], pts[i][1]); d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1); }
  return close ? d + "Z" : d;
}

function bboxOf(pts) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of pts) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [w, s, e, n];
}

function renderMap(m, area, labels, width, height, opts) {
  opts = opts || {};
  /* no route (live page): about 95 km around the chosen point, the reach of the corridor tiles */
  const near = m.car && m.car.here ? [m.car.p[0] - 0.85 / Math.cos(m.car.p[1] * Math.PI / 180), m.car.p[1] - 0.85, m.car.p[0] + 0.85 / Math.cos(m.car.p[1] * Math.PI / 180), m.car.p[1] + 0.85] : null;
  const fit = m.planned ? bboxOf(m.planned.pts) : near || (area ? area.bbox : [-125, 30, -60, 60]);
  const padDeg = Math.max(0.15, (fit[3] - fit[1]) * 0.12);
  const bbox = [fit[0] - padDeg * 1.4, fit[1] - padDeg, fit[2] + padDeg * 1.4, fit[3] + padDeg];
  const view = opts.view || { x: 0, y: 0, w: width, h: height };
  const avoid = (opts.avoid || []).slice();
  const P = makeProjection(bbox, width, height, 24, opts.view);
  const o = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="map">`);
  o.push(`<rect width="${width}" height="${height}" fill="#1b2329"/>`);
  if (area) {
    for (const l of area.lakes) o.push(`<path d="${pathD(P, l, true)}" fill="#1d3a52" stroke="none"/>`);
    for (const c of area.coast) o.push(`<path d="${pathD(P, c)}" fill="none" stroke="#3d6b8f" stroke-width="1.2"/>`);
    for (const r of area.rivers) o.push(`<path d="${pathD(P, r)}" fill="none" stroke="#2c5576" stroke-width="0.8"/>`);
    for (const a of area.admin) o.push(`<path d="${pathD(P, a)}" fill="none" stroke="#5b6670" stroke-width="1" stroke-dasharray="6 4"/>`);
    for (const r of area.roads) o.push(`<path d="${pathD(P, r.p)}" fill="none" stroke="${r.c === "major" ? "#8a949c" : "#5a646c"}" stroke-width="${r.c === "major" ? 1.8 : 1}"/>`);
  }
  /* hazards: areas first, then points */
  const feats = opts.noHazards ? [] : (m.features || []);
  for (const f of feats) {
    const g = f.geom; if (!g || !(g.type === "Polygon" || g.type === "MultiPolygon")) continue;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    const fill = f.kind === "smoke" ? "#9aa0a6" : f.kind === "fire_perimeter" ? "#e0301e" : HZ_FILL[f.sev] || "#2c6db0";
    const op = f.kind === "smoke" ? 0.12 + 0.08 * f.sev : f.kind === "fire_perimeter" ? 0.45 : 0.10 + 0.07 * f.sev;
    const d = polys.map((p) => p.map((ring) => pathD(P, ring, true)).join("")).join("");
    o.push(`<path d="${d}" fill="${fill}" fill-opacity="${op.toFixed(2)}" fill-rule="evenodd" stroke="${fill}" stroke-opacity="${f.top ? 1 : 0.6}" stroke-width="${f.top ? 2.5 : 1}" data-id="${esc(f.id)}"/>`);
  }
  /* planned route, recommended route */
  if (m.planned) o.push(`<path d="${pathD(P, m.planned.pts)}" fill="none" stroke="#4aa3ff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.9"/>`);
  if (m.alt && m.alt.length > 1) {
    const col = m.altKind === "BEST_AVAILABLE" ? "#ffb020" : "#3ddc84";
    o.push(`<path d="${pathD(P, m.alt)}" fill="none" stroke="${col}" stroke-width="5" stroke-dasharray="12 7" stroke-linecap="round"/>`);
  }
  for (const f of feats) {
    const g = f.geom; if (!g || !(g.type === "Point" || g.type === "MultiPoint")) continue;
    const pts = g.type === "Point" ? [g.coordinates] : g.coordinates;
    for (const p of pts) {
      const [x, y] = P(p[0], p[1]);
      if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
      if (f.kind === "fire_report") {   /* reported by fire agencies (rules/4): diamond, red wildfire / amber planned burn */
        const s = f.top ? 9 : 7, c = f.sev <= 1 ? "#ffb020" : "#ff3b1f";
        o.push(`<path d="M${x.toFixed(1)} ${(y - s).toFixed(1)}L${(x + s).toFixed(1)} ${y.toFixed(1)}L${x.toFixed(1)} ${(y + s).toFixed(1)}L${(x - s).toFixed(1)} ${y.toFixed(1)}Z" fill="${c}" stroke="${f.top ? "#fff" : "#2a1206"}" stroke-width="${f.top ? 2 : 1.2}" data-kind="fire_report"/>`);
      } else if (f.src === "goes") {   /* E: possible fire from a geostationary satellite (provisional): hollow amber ring */
        o.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${f.top ? 9 : 7}" fill="none" stroke="#ffb020" stroke-width="${f.top ? 3 : 2}" stroke-dasharray="3 2" data-src="goes"/>`);
      } else if (f.kind === "aqi") { const s = 7; o.push(`<rect x="${(x - s / 2).toFixed(1)}" y="${(y - s / 2).toFixed(1)}" width="${s}" height="${s}" fill="${HZ_FILL[f.sev] || "#2c6db0"}" stroke="#cfd8de" stroke-width="1"/>`); }   /* UI review: light outline, >= 3:1 on the map */
      else o.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${f.top ? 7 : 5}" fill="#ff3b1f" stroke="${f.top ? "#fff" : "#4a0d05"}" stroke-width="${f.top ? 2 : 1}"/>`);
    }
  }
  /* labels (never under the car marker) */
  if (m.car) { const [cx, cy] = P(m.car.p[0], m.car.p[1]); avoid.push({ x: cx - 18, y: cy - 18, w: 36, h: 36 }); }
  const seen = [];
  /* UI review 7e: a label that would sit under the car (route end: the destination) moves to the left of its dot or below
   * the car instead of disappearing; a label that would sit under a card is still left out. */
  const carBox = m.car ? avoid[avoid.length - 1] : null;
  const hits = (r, b) => b.x + b.w > r.x - 4 && b.x < r.x + r.w && b.y + b.h > r.y && b.y < r.y + r.h;
  const lab = (name, lon, lat, big) => {
    const [x, y] = P(lon, lat);
    if (x < 10 || y < 14 || x > width - 10 || y > height - 10) return;
    const tw = 6 + String(name).length * (big ? 10 : 9);          /* label box: dot + text, conservative width */
    const right = { tx: x + 6, ty: y - 5, anchor: "start", b: { x: x - 4, y: y - 22, w: tw + 4, h: 26 } };
    if (avoid.some((r) => r !== carBox && hits(r, right.b))) return;   /* never under a card */
    let c = right;
    if (carBox && hits(carBox, right.b)) {
      const below = carBox.y + carBox.h + 18;
      c = [{ tx: x - 8, ty: y - 5, anchor: "end", b: { x: x - tw - 8, y: y - 22, w: tw + 4, h: 26 } },
           { tx: x - tw / 2, ty: below, anchor: "start", b: { x: x - tw / 2 - 4, y: below - 17, w: tw + 4, h: 22 } }]
        .find((k) => !avoid.some((r) => hits(r, k.b)) && k.b.x > 4 && k.b.x + k.b.w < width - 4 && k.b.y + k.b.h < height - 4);
      if (!c) return;
    }
    if (seen.some(([a, b]) => Math.abs(a - x) < 70 && Math.abs(b - y) < 16)) return;
    seen.push([x, y]);
    o.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.5" fill="#cfd8de"/><text x="${c.tx.toFixed(1)}" y="${c.ty.toFixed(1)}"${c.anchor === "end" ? ' text-anchor="end"' : ""} fill="#cfd8de" font-size="${big ? 18 : 16}" font-family="Barlow,system-ui,sans-serif" paint-order="stroke" stroke="#1b2329" stroke-width="3" data-car="${c === right ? "" : "moved"}">${esc(name)}</text>`);
  };
  for (const [n, lat, lon] of labels || []) lab(n, lon, lat, false);
  if (area) for (const p of area.places.slice().sort((a, b) => a.r - b.r)) lab(p.n, p.p[0], p.p[1], p.r <= 4);
  /* car */
  if (m.car && m.car.here) {         /* chosen point, no direction of travel */
    const [x, y] = P(m.car.p[0], m.car.p[1]);
    o.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle r="14" fill="#0f1418" fill-opacity="0.6"/><circle r="8" fill="#4aa3ff" stroke="#ffffff" stroke-width="3"/></g>`);
  } else if (m.car) {
    const [x, y] = P(m.car.p[0], m.car.p[1]);
    o.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${m.car.heading.toFixed(0)})"><circle r="13" fill="#0f1418" fill-opacity="0.6"/><path d="M0 -11 L8 9 L0 4 L-8 9 Z" fill="#ffffff" stroke="#4aa3ff" stroke-width="2"/></g>`);
  }
  /* scale bar */
  const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((v) => v / P.kmPerPx > 70) || 500;
  const px = nice / P.kmPerPx;
  const sbx = Math.max(view.x + 16, view.x + view.w - px - 16), sby = view.y + view.h - 12;   /* bottom-right of the free area */
  o.push(`<g transform="translate(${sbx.toFixed(0)} ${sby.toFixed(0)})"><path d="M0 0 H${px.toFixed(0)}" stroke="#cfd8de" stroke-width="3"/><text x="0" y="-6" fill="#cfd8de" font-size="16" font-family="Barlow,system-ui,sans-serif">${nice} km</text></g>`);
  /* attribution is shown in the page footer (16 px minimum text size) */
  o.push(`</svg>`);
  return o.join("");
}

/* UI review 7c (2026-12-05): map key for the detail view. Lists only what this map draws, with the same symbols. */
function legendKeyOf(f) {
  const g = f.geom || {}, point = g.type === "Point" || g.type === "MultiPoint";
  if (!point) return f.kind === "smoke" ? "smoke" : f.kind === "fire_perimeter" ? "fire_perimeter" : "alert";
  if (f.kind === "fire_report") return f.sev <= 1 ? "planned_burn" : "fire_report";
  if (f.src === "goes") return "goes";
  return f.kind === "aqi" ? "aqi" : "fire";
}
const LEGEND_ORDER = ["planned", "alt", "best", "car", "here", "fire_perimeter", "fire", "fire_report", "planned_burn", "goes", "smoke", "alert", "aqi"];
function mapLegendItems(m) {
  const keys = new Set();
  if (m.planned) keys.add("planned");
  if (m.alt && m.alt.length > 1) keys.add(m.altKind === "BEST_AVAILABLE" ? "best" : "alt");
  if (m.car) keys.add(m.car.here ? "here" : "car");
  for (const f of m.features || []) keys.add(legendKeyOf(f));
  return LEGEND_ORDER.filter((k) => keys.has(k));
}
const LEGEND_SVG = {
  planned: '<path d="M2 8H24" stroke="#4aa3ff" stroke-width="5" stroke-linecap="round"/>',
  alt: '<path d="M2 8H24" stroke="#3ddc84" stroke-width="5" stroke-dasharray="7 4"/>',
  best: '<path d="M2 8H24" stroke="#ffb020" stroke-width="5" stroke-dasharray="7 4"/>',
  car: '<path d="M13 1 L20 15 L13 11 L6 15 Z" fill="#fff" stroke="#4aa3ff" stroke-width="2"/>',
  here: '<circle cx="13" cy="8" r="6" fill="#4aa3ff" stroke="#fff" stroke-width="2.5"/>',
  fire_perimeter: '<rect x="3" y="2" width="20" height="12" fill="#e0301e" fill-opacity="0.45" stroke="#e0301e" stroke-width="1.5"/>',
  fire: '<circle cx="13" cy="8" r="5" fill="#ff3b1f" stroke="#4a0d05"/>',
  fire_report: '<path d="M13 1L20 8L13 15L6 8Z" fill="#ff3b1f" stroke="#2a1206" stroke-width="1.2"/>',
  planned_burn: '<path d="M13 1L20 8L13 15L6 8Z" fill="#ffb020" stroke="#2a1206" stroke-width="1.2"/>',
  goes: '<circle cx="13" cy="8" r="6" fill="none" stroke="#ffb020" stroke-width="2" stroke-dasharray="3 2"/>',
  smoke: '<rect x="3" y="2" width="20" height="12" fill="#9aa0a6" fill-opacity="0.35" stroke="#9aa0a6"/>',
  alert: '<rect x="3" y="2" width="20" height="12" fill="#c8551b" fill-opacity="0.3" stroke="#c8551b"/>',
  aqi: '<rect x="9.5" y="4.5" width="7" height="7" fill="#2c6db0" stroke="#cfd8de"/>',
};
function mapLegendHtml(m, L) {
  const items = mapLegendItems(m);
  if (!items.length) return "";
  return `<div class="legend" role="note"><div class="lt">${esc(L.title)}</div>` + items.map((k) =>
    `<div class="li"><svg viewBox="0 0 26 16" width="26" height="16" aria-hidden="true">${LEGEND_SVG[k]}</svg><span>${esc(L[k])}</span></div>`).join("") + "</div>";
}

if (typeof module !== "undefined") module.exports = { renderMap, makeProjection, mapLegendItems, mapLegendHtml, legendKeyOf };
