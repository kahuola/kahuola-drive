// Geometry helpers shared by all adapters. Pure functions, no I/O.

// ---- Tiles: fixed 1° x 1° grid. Tile id "<lonFloor>_<latFloor>", e.g. "-122_37" = lon [-122,-121), lat [37,38).
export const TILE_RE = /^(-?\d{1,3})_(-?\d{1,2})$/;
export const MAX_TILES = 64;
// Service area: USA (incl. Alaska, Hawaii, Puerto Rico) + Canada, with margin.
export const SERVICE_BBOX = [-180, 14, -50, 84];

export function parseTile(id) {
  const m = TILE_RE.exec(String(id).trim());
  if (!m) return null;
  const lon = Number(m[1]), lat = Number(m[2]);
  if (lon < -180 || lon > 179 || lat < -90 || lat > 89) return null;
  return { id: `${lon}_${lat}`, lon, lat, bbox: [lon, lat, lon + 1, lat + 1] };
}

export function parseTileList(param) {
  if (!param) return { tiles: [], errors: ['missing ?tile= (comma-separated, e.g. -122_37,-121_37)'] };
  const raw = String(param).split(',').map((s) => s.trim()).filter(Boolean);
  const errors = [];
  const seen = new Map();
  for (const r of raw) {
    const t = parseTile(r);
    if (!t) errors.push(`invalid tile id: ${r.slice(0, 20)}`);
    else seen.set(t.id, t);
  }
  if (seen.size > MAX_TILES) errors.push(`too many tiles (${seen.size} > ${MAX_TILES})`);
  return { tiles: [...seen.values()], errors };
}

export function tilesForBbox([w, s, e, n]) {
  const out = [];
  for (let lon = Math.floor(w); lon < e; lon++) for (let lat = Math.floor(s); lat < n; lat++) out.push(`${lon}_${lat}`);
  return out;
}

// ---- Bounding boxes [w, s, e, n]
export function bboxIntersects(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function unionBbox(boxes) {
  if (!boxes.length) return null;
  return boxes.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])]);
}

export function geometryBbox(g) {
  if (!g) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const visit = (c) => {
    if (typeof c[0] === 'number') {
      if (c[0] < w) w = c[0]; if (c[0] > e) e = c[0];
      if (c[1] < s) s = c[1]; if (c[1] > n) n = c[1];
    } else for (const x of c) visit(x);
  };
  if (g.type === 'GeometryCollection') { for (const x of g.geometries) { const b = geometryBbox(x); if (b) visit([[b[0], b[1]], [b[2], b[3]]]); } }
  else visit(g.coordinates);
  return w === Infinity ? null : [w, s, e, n];
}

// Round coordinates to `d` decimals (4 ≈ 11 m) and drop consecutive duplicate vertices.
export function roundGeometry(g, d = 4) {
  if (!g) return g;
  const f = 10 ** d;
  const r = (v) => Math.round(v * f) / f;
  const pt = (c) => [r(c[0]), r(c[1])];
  const ring = (cs) => {
    const out = [];
    for (const c of cs) { const p = pt(c); const l = out[out.length - 1]; if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p); }
    return out;
  };
  switch (g.type) {
    case 'Point': return { type: 'Point', coordinates: pt(g.coordinates) };
    case 'MultiPoint': case 'LineString': return { type: g.type, coordinates: ring(g.coordinates) };
    case 'Polygon': case 'MultiLineString': return { type: g.type, coordinates: g.coordinates.map(ring) };
    case 'MultiPolygon': return { type: g.type, coordinates: g.coordinates.map((p) => p.map(ring)) };
    case 'GeometryCollection': return { type: g.type, geometries: g.geometries.map((x) => roundGeometry(x, d)) };
    default: return g;
  }
}

// Merge several Polygon/MultiPolygon geometries into one MultiPolygon.
export function mergePolygons(geoms) {
  const polys = [];
  for (const g of geoms) {
    if (!g) continue;
    if (g.type === 'Polygon') polys.push(g.coordinates);
    else if (g.type === 'MultiPolygon') polys.push(...g.coordinates);
    else if (g.type === 'GeometryCollection') { const m = mergePolygons(g.geometries); if (m) polys.push(...m.coordinates); }
  }
  return polys.length ? { type: 'MultiPolygon', coordinates: polys } : null;
}

// ---- EPSG:3978 (NAD83 / Canada Atlas Lambert) -> lon/lat. Lambert Conformal Conic 2SP on GRS80.
// Used for CWFIS perimeters. NAD83 is treated as WGS84 (difference < 2 m, below our 4-decimal rounding).
const LCC = (() => {
  const a = 6378137, f = 1 / 298.257222101, e = Math.sqrt(2 * f - f * f);
  const rad = Math.PI / 180;
  const phi1 = 49 * rad, phi2 = 77 * rad, phi0 = 49 * rad, lam0 = -95 * rad;
  const m = (p) => Math.cos(p) / Math.sqrt(1 - e * e * Math.sin(p) ** 2);
  const t = (p) => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
  const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
  const F = m(phi1) / (n * t(phi1) ** n);
  const rho0 = a * F * t(phi0) ** n;
  return { a, e, n, F, rho0, lam0, rad, t };
})();

export function lcc3978ToLonLat(x, y) {
  const { a, e, n, F, rho0, lam0, rad } = LCC;
  const dy = rho0 - y;
  const rho = Math.sign(n) * Math.sqrt(x * x + dy * dy);
  const tt = (rho / (a * F)) ** (1 / n);
  const theta = Math.atan2(x, dy);
  let phi = Math.PI / 2 - 2 * Math.atan(tt);
  for (let i = 0; i < 15; i++) {
    const es = e * Math.sin(phi);
    const next = Math.PI / 2 - 2 * Math.atan(tt * ((1 - es) / (1 + es)) ** (e / 2));
    if (Math.abs(next - phi) < 1e-12) { phi = next; break; }
    phi = next;
  }
  return [(theta / n + lam0) / rad, phi / rad];
}

export function lonLatToLcc3978(lon, lat) {
  const { a, n, F, rho0, lam0, rad, t } = LCC;
  const rho = a * F * t(lat * rad) ** n;
  const theta = n * (lon * rad - lam0);
  return [rho * Math.sin(theta), rho0 - rho * Math.cos(theta)];
}

// ---- Coarse US/Canada split for cross-border sources (FIRMS, HMS). Approximate (±~30 km near the border);
// only used for the `country` label, never for filtering. Returns 'US', 'CA' or 'XX' (elsewhere).
const BORDER_EAST = [ // [lon, lat] points along the border east of -95 (Great Lakes / St. Lawrence / Maine), west to east
  [-95.2, 49.0], [-89.6, 48.0], [-84.8, 46.9], [-84.1, 46.5], [-82.4, 45.3], [-82.5, 42.3], [-79.0, 42.5],
  [-79.2, 43.4], [-76.3, 44.2], [-74.7, 45.0], [-71.5, 45.0], [-70.6, 45.5], [-70.0, 46.7], [-69.2, 47.45],
  [-67.8, 47.1], [-67.8, 45.6], [-67.0, 44.8],
];
function borderLatAt(lon) {
  if (lon <= BORDER_EAST[0][0]) return 49.0;
  for (let i = 1; i < BORDER_EAST.length; i++) {
    const [x1, y1] = BORDER_EAST[i - 1], [x2, y2] = BORDER_EAST[i];
    if (lon <= x2) return y1 + ((lon - x1) / (x2 - x1 || 1)) * (y2 - y1);
  }
  return 43.5; // Atlantic: Nova Scotia south tip
}
// Alaska panhandle border, [lat, lon] south to north: points west of this line are Alaska (US).
const PANHANDLE = [[54.6, -130.6], [56.0, -130.0], [57.0, -131.8], [58.0, -133.3], [58.6, -133.8], [59.4, -135.0], [59.8, -136.5], [60.3, -139.1], [60.3, -141]];
function panhandleLonAt(lat) {
  for (let i = 1; i < PANHANDLE.length; i++) {
    const [y1, x1] = PANHANDLE[i - 1], [y2, x2] = PANHANDLE[i];
    if (lat <= y2) return x1 + ((lat - y1) / (y2 - y1 || 1)) * (x2 - x1);
  }
  return -141;
}
export function countryOf(lon, lat) {
  if (lat < 14 || lat > 84 || lon > -50 || lon < -180) return 'XX';
  if (lat < 24) { // Hawaii, Puerto Rico
    if (lon < -154 && lon > -161) return 'US';
    if (lon > -67.4 && lon < -65.2 && lat > 17.8) return 'US';
    return 'XX';
  }
  if (lon <= -141) return lat > 50 ? 'US' : 'XX'; // Alaska (Aleutians included)
  if (lat >= 54.6 && lat <= 60.3 && lon < panhandleLonAt(lat)) return 'US'; // Alaska panhandle
  if (lat < 25.5 && lon > -98 && lon < -80) return 'US'; // Florida Keys / south Texas
  // Mexico (rough steps along the US-Mexico border; Tijuana-Mexicali segment interpolated)
  if (lon >= -117.2 && lon < -114.72 && lat < 32.534 + ((lon + 117.12) * 0.186) / 2.4) return 'XX';
  if ((lon < -117.2 && lat < 32.53) || (lon < -108.2 && lat < 31.33) || (lon < -106.5 && lat < 31.78) ||
      (lon < -100 && lat < 29.3) || (lon < -97.2 && lat < 26)) return 'XX';
  return lat > borderLatAt(lon) ? 'CA' : 'US';
}

export function geometryCountry(g) {
  const b = geometryBbox(g);
  if (!b) return 'XX';
  return countryOf((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
}

// ---- Douglas-Peucker simplification for polygon rings (tolerance in degrees; 0.0005° ≈ 50 m).
// Keeps rings closed with >= 4 points; rings that collapse below that keep their original vertices.
function dpRing(pts, tol) {
  if (pts.length <= 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0; t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx - px, qy = ay + t * dy - py, d = qx * qx + qy * qy;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > t2) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  // closed ring: first == last, so also keep the vertex farthest from the start to avoid degenerate output
  const out = pts.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : pts;
}
export function simplifyGeometry(g, tol = 0.0005) {
  if (!g || tol <= 0) return g;
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.coordinates.map((r) => dpRing(r, tol)) };
  if (g.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: g.coordinates.map((p) => p.map((r) => dpRing(r, tol))) };
  return g;
}

// Drop MultiPolygon parts whose outer ring is smaller than `minSpan` degrees on both axes (0.002° ≈ 200 m),
// e.g. hundreds of tiny islands in coastal NWS zones. Never drops every part.
export function dropTinyParts(g, minSpan = 0.002) {
  if (!g || g.type !== 'MultiPolygon') return g;
  const keep = g.coordinates.filter((p) => { const b = geometryBbox({ type: 'Polygon', coordinates: [p[0]] }); return b && (b[2] - b[0] >= minSpan || b[3] - b[1] >= minSpan); });
  if (!keep.length) return g;
  return keep.length === 1 ? { type: 'Polygon', coordinates: keep[0] } : { type: 'MultiPolygon', coordinates: keep };
}

// riskd (hz.c) rejects a polygon ring with fewer than 4 points. Simplification + rounding can collapse tiny parts (spot fires) to
// 1-3 points. Outer rings are kept as a closed 4-point ring at the same place (a fire is never dropped); collapsed holes are
// dropped (the hazard area only grows). Rings are closed.
export function fixRings(g) {
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return g;
  const close = (r) => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);
  const poly = (p) => {
    if (!p.length || !p[0].length) return null;
    let outer = close(p[0]);
    if (outer.length < 4) { const a = outer[0], b = outer[1] || a, c = outer[2] || b; outer = [a, b, c, a]; }
    return [outer, ...p.slice(1).map(close).filter((r) => r.length >= 4)];
  };
  if (g.type === 'Polygon') { const p = poly(g.coordinates); return p ? { type: 'Polygon', coordinates: p } : g; }
  const parts = g.coordinates.map(poly).filter(Boolean);
  return parts.length ? { type: 'MultiPolygon', coordinates: parts } : g;
}

// Countries a 1° tile may touch (release review W2: Canadian-only sources are not loaded for US-only tiles and the reverse).
// Samples a 5 x 5 grid over the tile widened by 0.5° on every side, so the approximate border (±~30 km) can only add a
// country, never drop one. Returns a Set of 'US' / 'CA' (empty for tiles outside both).
export const COUNTRY_MARGIN_DEG = 0.5;
export function tileCountries(t) {
  const [w, s, e, n] = t.bbox, m = COUNTRY_MARGIN_DEG, out = new Set();
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    const c = countryOf(w - m + ((e - w + 2 * m) * i) / 4, s - m + ((n - s + 2 * m) * j) / 4);
    if (c === 'US' || c === 'CA') out.add(c);
  }
  return out;
}
