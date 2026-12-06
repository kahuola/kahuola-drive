/* Kahu Ola Drive "Try it live" page: location picker, the real HMI in a frame, data status. Presentation only: the live
 * engine (live_engine.js) runs the C decision core (core.js + kahuola_core.wasm) and feeds the frame (livefeed.js).
 * The chosen position stays in this page: it is not stored, not put in the address, and not sent anywhere. */
(function () {
  "use strict";
  const D = window.KAHUOLA_LIVE_DATA, TX = D.text, $ = (id) => document.getElementById(id);
  const COVER = D.cover;                         /* [w, s, e, n] of the picker map and of the basemap chunks */
  const st = { lang: "en", engine: null, area: null, areaKey: "", chunks: new Map(), frameReady: false, status: null };
  try { const l = localStorage.getItem("kahuola.lang"); st.lang = TX[l] ? l : (navigator.language || "en").slice(0, 2); } catch (e) {}
  if (!TX[st.lang]) st.lang = "en";
  const T = () => TX[st.lang];
  const fmt = (s, o) => s.replace(/\{(\w)\}/g, (_, k) => (o[k] != null ? o[k] : ""));
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ---- texts ---- */
  function renderTexts() {
    document.documentElement.lang = st.lang;
    for (const el of document.querySelectorAll("[data-t]")) { const v = T()[el.dataset.t]; if (typeof v === "string") el.textContent = v; }
    $("repo").innerHTML = D.repo ? `<a href="${esc(D.repo)}" rel="noopener">${esc(T().repo)}</a>` : esc(T().repoLater);
    $("how").innerHTML = T().how.map((x) => `<li>${esc(x)}</li>`).join("");
    $("limits").innerHTML = T().limits.map((x) => `<li>${esc(x)}</li>`).join("");
    for (const b of document.querySelectorAll(".langs button")) b.className = b.dataset.l === st.lang ? "on" : "";
    $("presets").innerHTML = D.presets.map((p, i) => `<button type="button" data-i="${i}">${esc(p.name)}</button>`).join("");
    for (const b of $("presets").querySelectorAll("button")) b.onclick = () => { const p = D.presets[+b.dataset.i]; choose(p.lat, p.lon); };
    renderStatus();
  }
  for (const b of document.querySelectorAll(".langs button")) b.onclick = () => {
    st.lang = b.dataset.l; try { localStorage.setItem("kahuola.lang", st.lang); } catch (e) {}
    renderTexts();
    try { const h = $("hmi").contentDocument.querySelector(`.langs button[data-l="${st.lang}"]`); if (h) h.click(); } catch (e) {}   /* the HMI's own buttons */
  };

  /* ---- picker map (Natural Earth overview, equirectangular, scaled by cos 50°) ---- */
  const K = Math.cos(50 * Math.PI / 180), PW = 1000, PH = Math.round(PW * (COVER[3] - COVER[1]) / ((COVER[2] - COVER[0]) * K));
  const px = (lon, lat) => [((lon - COVER[0]) * K) * PW / ((COVER[2] - COVER[0]) * K), (COVER[3] - lat) * PH / (COVER[3] - COVER[1])];
  const unpx = (x, y) => [COVER[0] + x / PW * (COVER[2] - COVER[0]), COVER[3] - y / PH * (COVER[3] - COVER[1])];
  const path = (pts, close) => pts.map((p, i) => { const [x, y] = px(p[0], p[1]); return (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1); }).join("") + (close ? "Z" : "");
  function renderOverview(ov) {
    const o = [`<svg viewBox="0 0 ${PW} ${PH}" role="img" aria-label="map"><rect width="${PW}" height="${PH}" fill="#1b2329"/>`];
    for (const l of ov.lakes) o.push(`<path d="${path(l, true)}" fill="#2a5478"/>`);
    for (const c of ov.coast) o.push(`<path d="${path(c)}" fill="none" stroke="#6fa3cc" stroke-width="2"/>`);
    for (const a of ov.admin) o.push(`<path d="${path(a)}" fill="none" stroke="#8a96a3" stroke-width="1.3" stroke-dasharray="5 4"/>`);
    for (const p of ov.places) { const [x, y] = px(p.p[0], p.p[1]); o.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#cfd8de"/>`); }
    o.push(`<g id="mark"></g></svg>`);
    $("overview").innerHTML = o.join("");
  }
  function mark() {
    const g = document.getElementById("mark"); if (!g) return;
    const p = st.engine && st.engine.position();
    if (!p) { g.innerHTML = ""; return; }
    const [x, y] = px(p[0], p[1]);
    g.innerHTML = `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="#4aa3ff" stroke="#fff" stroke-width="3"/>`;
  }
  $("overview").addEventListener("click", (e) => {
    const svg = $("overview").querySelector("svg"); if (!svg) return;
    const r = svg.getBoundingClientRect(), [lon, lat] = unpx((e.clientX - r.left) * PW / r.width, (e.clientY - r.top) * PH / r.height);
    choose(lat, lon);
  });

  /* ---- choosing a place ---- */
  function inCover(lat, lon) { return lat >= COVER[1] && lat <= COVER[3] && lon >= COVER[0] && lon <= COVER[2]; }
  function choose(lat, lon) {
    if (!st.engine) return;                      /* still loading the core */
    if (!(isFinite(lat) && isFinite(lon) && inCover(lat, lon))) { $("geoMsg").textContent = T().badCoords; return; }
    $("lat").value = lat.toFixed(4); $("lon").value = lon.toFixed(4); $("geoMsg").textContent = "";
    loadArea(lat, lon);
    if (!st.frameReady) startFrame();
    st.engine.setLocation(lat, lon);
    mark(); renderStatus();
  }
  $("coords").onsubmit = (e) => { e.preventDefault(); choose(parseFloat($("lat").value.replace(",", ".")), parseFloat($("lon").value.replace(",", "."))); };
  $("geo").onclick = () => {
    if (!navigator.geolocation) { $("geoMsg").textContent = T().geoNo; return; }
    $("geoMsg").textContent = T().geoAsk;
    navigator.geolocation.getCurrentPosition((p) => choose(p.coords.latitude, p.coords.longitude),
      () => { $("geoMsg").textContent = T().geoNo; }, { enableHighAccuracy: false, maximumAge: 600000, timeout: 15000 });
  };

  /* ---- basemap around the place: 2° chunks from this site (Natural Earth), joined into one HMI area ---- */
  async function loadArea(lat, lon) {
    const dLat = 1.3, dLon = 1.3 / Math.cos(lat * Math.PI / 180) * 1.7;           /* the screen is wider than tall */
    const ids = [];
    for (let w = Math.floor((lon - dLon) / 2) * 2; w < lon + dLon; w += 2)
      for (let s = Math.floor((lat - dLat) / 2) * 2; s < lat + dLat; s += 2) ids.push(`${w}_${s}`);
    const key = ids.join(","); if (key === st.areaKey) return;
    st.areaKey = key;
    const parts = await Promise.all(ids.map(async (id) => {
      if (!st.chunks.has(id)) st.chunks.set(id, fetch(`basemap/${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
      return st.chunks.get(id);
    }));
    if (key !== st.areaKey) return;
    const a = { bbox: [lon - dLon, lat - dLat, lon + dLon, lat + dLat], roads: [], admin: [], coast: [], rivers: [], lakes: [], places: [] };
    for (const p of parts) if (p) for (const k of ["roads", "admin", "coast", "rivers", "lakes", "places"]) a[k].push(...(p[k] || []));
    st.area = a;
  }
  /* rough default tab for "What we monitor" (the panel has US/CA buttons) */
  function country(lat, lon) {
    if (lon < -141 && lat > 51) return "US";                                         /* Alaska */
    if (lat >= 49 && lon >= -141) return "CA";
    if (lon > -84 && lat >= 45 && !(lon > -71.1 && lat < 47.5)) return "CA";
    return "US";
  }

  /* ---- the car screen ---- */
  function startFrame() {
    st.frameReady = true;
    window.KAHUOLA_LIVE_PAGE = {
      engine: st.engine, text: Object.fromEntries(Object.entries(TX).filter(([k]) => k !== "_note").map(([l, v]) => [l, v.hmi])),
      hook: () => { const p = st.engine.position(); return p ? { pos: p, area: st.area, areaKey: st.areaKey, labels: [], country: country(p[1], p[0]) } : null; },
    };
    try { localStorage.setItem("kahuola.lang", st.lang); } catch (e) {}
    const f = $("hmi");
    f.onload = () => {
      $("placeholder").hidden = true;
      try { for (const b of f.contentDocument.querySelectorAll(".langs button[data-l]")) b.addEventListener("click", () => { if (b.dataset.l !== st.lang) { st.lang = b.dataset.l; renderTexts(); } }); } catch (e) {}
    };
    f.src = "hmi.html";
  }
  /* the HMI's own "What we monitor" panel sits in its detail view: open Details (the HMI's own button), then the panel */
  $("monitor").onclick = () => {
    try {
      const d = $("hmi").contentDocument;
      if (!d.getElementById("detail").classList.contains("open")) { const b = d.querySelector("#overlay [data-act=details]"); if (b) b.click(); }
      if (!d.getElementById("coverage").classList.contains("open")) d.getElementById("covbtn").click();
    } catch (e) {}
  };

  /* ---- data status ---- */
  function dur(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? fmt(T().sec, { N: s }) : fmt(T().min, { N: Math.round(s / 60) });
  }
  const SRC = { nws: "NWS", firms: "NASA FIRMS", hms: "NOAA HMS", airnow: "AirNow", eccc: "ECCC", cwfis: "CWFIS", wfigs: "NIFC WFIGS", nifc: "NIFC", bcws: "BC Wildfire Service", aqhi: "AQHI", goes: "GOES (NASA FIRMS)" };
  function renderStatus() {
    const s = st.status, t = T();
    if (!s || !s.pos) { $("data").innerHTML = `<dt>${esc(t.dState)}</dt><dd>${esc(t.sNone)}</dd>`; $("sources").innerHTML = ""; $("state").textContent = ""; return; }
    const f = s.fetch.state;
    const stateText = s.inflight && f !== "ok" ? t.sLoading
      : f === "limited" ? fmt(t.sLimited, { S: dur(s.fetch.retryAt - Date.now()) })
      : f === "failed" ? t.sFailed : f === "rejected" ? t.sRejected
      : f === "none" ? t.sLoading
      : !s.covered ? t.sOutside
      : s.data !== "fresh" ? t.sStale : t.sOk;
    const age = s.ageS < 0 ? "—" : s.ageS < 60 ? t.lt1 : fmt(t.min, { N: Math.floor(s.ageS / 60) });
    const next = !isFinite(s.nextMs) ? "—" : s.nextMs <= 0 ? t.now : fmt(t.inT, { T: dur(s.nextMs) });
    const [a, b] = (s.requested || "").split("+");
    const rows = [[t.dState, stateText, f === "ok" && s.covered && s.data === "fresh" ? "" : "warn"], [t.dAge, age], [t.dNext, next],
      [t.dReq, fmt(t.perMin, { N: s.sentLastMin, M: D.capPerMin })], ...(a ? [[t.dTiles, fmt(t.tiles, { A: a, B: b })]] : []), [t.dCount, String(s.features)]];
    $("data").innerHTML = rows.map(([k, v, c]) => `<dt>${esc(k)}</dt><dd${c ? ` class="${c}"` : ""}>${esc(v)}</dd>`).join("");
    const src = (s.summary && s.summary.sources) || {};
    $("sources").innerHTML = Object.keys(src).length ? `<h3>${esc(t.sourcesTitle)}</h3>` + Object.entries(src).map(([k, v]) => {
      const cls = v === "ok" ? "ok" : v === "cached" ? "cached" : v === "skipped" ? "not" : v === "stale" ? "stale" : "bad";   /* Worker bundle.js */
      const label = { ok: t.srcOk, cached: t.srcCached, not: t.srcNot, stale: t.srcStale, bad: t.srcProblem }[cls];
      return `<span class="src ${cls}">${esc(SRC[k] || k)}: ${esc(label)}</span>`; }).join("") : "";
    const grey = s.alertData !== "ok";
    $("state").className = "state" + (grey ? " grey" : "");
    $("state").textContent = !s.level ? "" : grey ? t.stateGrey : fmt(t.stateLine, { L: t.levels[s.level] || s.level });
  }

  /* ---- start ---- */
  renderTexts();
  (async () => {
    const [wasm, ov] = await Promise.all([fetch("kahuola_core.wasm").then((r) => r.arrayBuffer()), fetch("basemap/overview.json").then((r) => r.json())]);
    renderOverview(ov);
    const core = await KahuolaCore.loadCore(wasm);
    st.engine = KahuolaLiveEngine.createEngine({
      core, workerUrl: D.workerUrl, fetch: (u, o) => fetch(u, o), visible: () => document.visibilityState !== "hidden",
      mono: () => performance.now(), now: () => Date.now(), random32: () => crypto.getRandomValues(new Uint32Array(1))[0],
      onChange: (s) => { st.status = s; renderStatus(); },
    });
    st.engine.start();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") st.engine.refresh(); });
  })().catch(() => { $("placeholder").textContent = T().startFail; });
})();
