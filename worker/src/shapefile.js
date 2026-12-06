// Minimal ESRI Shapefile reader: .shp polygon records (type 5, 15, 25) + .dbf attributes.
// Enough for CWFIS perimeters; not a general-purpose library.

export function readDbf(buf) {
  const dv = new DataView(buf);
  const n = dv.getUint32(4, true), headerLen = dv.getUint16(8, true), recLen = dv.getUint16(10, true);
  const bytes = new Uint8Array(buf);
  const dec = new TextDecoder('latin1');
  const fields = [];
  for (let o = 32; bytes[o] !== 0x0d && o < headerLen; o += 32) {
    const name = dec.decode(bytes.subarray(o, o + 11)).replace(/\0.*$/, '');
    fields.push({ name, type: String.fromCharCode(bytes[o + 11]), len: bytes[o + 16] });
  }
  const rows = [];
  for (let i = 0; i < n; i++) {
    const base = headerLen + i * recLen;
    if (bytes[base] === 0x2a) { rows.push(null); continue; } // deleted record
    let p = base + 1;
    const row = {};
    for (const f of fields) {
      const s = dec.decode(bytes.subarray(p, p + f.len)).trim();
      row[f.name] = (f.type === 'N' || f.type === 'F') ? (s === '' ? null : Number(s)) : s;
      p += f.len;
    }
    rows.push(row);
  }
  return { fields, rows };
}

// Signed area (shoelace). Shapefile outer rings are clockwise (negative), holes counter-clockwise.
function ringArea(r) {
  let s = 0;
  // Sum over edges (prev -> cur) of (x_cur - x_prev) * (y_cur + y_prev): > 0 => clockwise in a y-up system
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[i][0] - r[j][0]) * (r[i][1] + r[j][1]);
  return s / 2;
}

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Returns [{ geometry: GeoJSON Polygon|MultiPolygon in source CRS, recordIndex }]
export function readShpPolygons(buf, project = (x, y) => [x, y]) {
  const dv = new DataView(buf);
  const fileLen = dv.getInt32(24, false) * 2;
  const out = [];
  let o = 100, idx = 0;
  while (o + 8 <= fileLen && o + 8 <= buf.byteLength) {
    const contentLen = dv.getInt32(o + 4, false) * 2;
    const c = o + 8;
    const type = dv.getInt32(c, true);
    if (type === 5 || type === 15 || type === 25) {
      const numParts = dv.getInt32(c + 36, true), numPoints = dv.getInt32(c + 40, true);
      const parts = [];
      for (let i = 0; i < numParts; i++) parts.push(dv.getInt32(c + 44 + 4 * i, true));
      const pts = c + 44 + 4 * numParts;
      const rings = [];
      for (let i = 0; i < numParts; i++) {
        const start = parts[i], end = i + 1 < numParts ? parts[i + 1] : numPoints;
        const ring = [];
        for (let k = start; k < end; k++) ring.push([dv.getFloat64(pts + 16 * k, true), dv.getFloat64(pts + 16 * k + 8, true)]);
        rings.push(ring);
      }
      // Assign holes to outer rings (in source CRS, before projection).
      const polys = [];
      const holes = [];
      for (const r of rings) (ringArea(r) >= 0 ? polys.push([r]) : holes.push(r));
      for (const h of holes) {
        const owner = polys.find((p) => pointInRing(h[0], p[0]));
        if (owner) owner.push(h); else polys.push([h]); // orphan ring: treat as its own polygon
      }
      const proj = polys.map((p) => p.map((r) => r.map(([x, y]) => project(x, y))));
      if (proj.length) {
        out.push({
          recordIndex: idx,
          geometry: proj.length === 1 ? { type: 'Polygon', coordinates: proj[0] } : { type: 'MultiPolygon', coordinates: proj },
        });
      }
    }
    idx++;
    o = c + contentLen;
  }
  return out;
}
