/* Kahu Ola Drive HMI — browser glue: WebSocket to hmi-bridge, hazard bundle fetch, ambient overlay (ambient.js),
 * detail view (the former dashboard), sound, language. Presentation only: levels come from riskd/alertd. */
(function () {
  const DATA = JSON.parse(document.getElementById("hmi-data").textContent);   // routes, basemap, labels, route names, ui config
  const $ = (id) => document.getElementById(id);
  const st = { snap: null, bundle: null, bundleKey: "", lang: "en", conn: "connecting", lastBeat: 0, track: alertTrackInit(),
               missed: new Set(), sound: false, ws: null, backoff: 500, ages: null, ui: { minimizedRank: -1 }, detail: false, lastBg: "", startup: startupInit(Date.now()), coverage: false, covCountry: "", idx: bundleIndex(null) };
  try { const l = localStorage.getItem("kahuola.lang"); if (l && I18N[l]) st.lang = l; } catch (e) {}
  for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
  const FRAME_BRIGHTNESS = Math.max(0.2, Math.min(1, Number(DATA.ui && DATA.ui.frame_brightness) || 1));

  function fitScreen() { const s = Math.min(innerWidth / 1280, innerHeight / 720); $("screen").style.transform = `scale(${s})`; }
  addEventListener("resize", fitScreen); fitScreen();

  let actx = null;
  function beep(kind) {                       /* a pattern from AMB_TONES (ambient.js): tone, urgent, evacuate */
    const pat = AMB_TONES[kind];
    if (!st.sound || !pat) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      pat.f.forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * pat.step;
        o.frequency.value = f; o.connect(g); g.connect(actx.destination);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + pat.len);
        o.start(t); o.stop(t + pat.len + 0.02);
      });
    } catch (e) {}
  }
  $("sound").onclick = () => { st.sound = true; $("sound").remove(); beep("tone"); };

  function trackAlerts(al) {                  /* once per alert record, across alertd restarts (alertTrack, ambient.js) */
    const r = alertTrack(st.track, al);
    if (r.renumbered) st.missed.clear();      /* missed ids belong to the old numbering */
    for (const id of r.missed) st.missed.add(id);
    if (r.sound !== "none") beep(r.sound);
  }

  async function maybeFetchBundle(hz) {
    const key = hz && hz.state !== "empty" ? `${hz.last_success}|${hz.generated}` : "";
    if (!key || key === st.bundleKey) return;
    st.bundleKey = key;
    try { const r = await fetch("/hazards.json", { cache: "no-store" }); if (r.ok) { st.bundle = await r.json(); st.idx = bundleIndex(st.bundle); render(); } } catch (e) { st.bundleKey = ""; }
  }

  const esc = ambEsc;

  function onAction(act) {
    const lvl = st.lastPresentation && st.lastPresentation.level;
    if (act === "details" || act === "map") st.detail = true;
    else if (act === "back") st.detail = false;
    else if (act === "minimize") st.ui = ambMinimize(st.ui, lvl);
    else if (act === "expand") st.ui = ambExpand(st.ui);
    else if (act === "startup-ok") st.startup = startupDismiss(st.startup);
    render();
  }
  $("overlay").onclick = (e) => { let t = e.target; while (t && t !== $("overlay")) { if (t.dataset && t.dataset.act) { onAction(t.dataset.act); return; } t = t.parentNode; } };
  $("back").onclick = () => onAction("back");
  $("startup").onclick = (e) => { const t = e.target; if (t && t.dataset && t.dataset.act === "startup-ok") onAction("startup-ok"); };
  setTimeout(() => render(), STARTUP_MS + 100);          /* the 20 s timeout also applies when nothing else re-renders */

  /* Rectangles in background-map coordinates (design px, map origin at x = 76). Measured from the layout when available
     (cards change height), otherwise fixed defaults (headless harness). */
  function designRect(el) {
    try {
      const s = $("screen").getBoundingClientRect(), r = el.getBoundingClientRect(), k = s.width / 1280 || 1;
      if (!r.width || !r.height) return null;
      return { x: Math.round((r.left - s.left) / k - 76), y: Math.round((r.top - s.top) / k), w: Math.round(r.width / k), h: Math.round(r.height / k) };
    } catch (e) { return null; }
  }
  function freeArea() {
    const mode = $("overlay").dataset.mode;
    const nav = designRect($("navcard")) || { x: 20, y: 20, w: 360, h: 120 };
    const media = designRect($("mediacard")) || { x: 20, y: 610, w: 360, h: 90 };
    const ovDefault = { pill: { x: 1204 - 24 - 320, y: 24, w: 320, h: 60 }, card: { x: 1204 - 30 - 420, y: 30, w: 420, h: 440 },
                        grey: { x: 1204 - 30 - 420, y: 30, w: 420, h: 360 }, panel: { x: 604, y: 0, w: 600, h: 720 } }[mode];
    const ov = designRect($("overlay").firstElementChild || {}) || ovDefault || null;
    const right = ov && ov.h > 200 ? ov.x - 20 : 1204 - 24;         /* a pill only needs its labels avoided */
    const A = { x: nav.x + nav.w + 20, y: 24, w: right - (nav.x + nav.w + 20), h: 720 - 48 };                  /* beside the cards */
    const B = { x: 20, y: nav.y + nav.h + 12, w: right - 20, h: media.y - 12 - (nav.y + nav.h + 12) };          /* between the cards */
    const view = A.w * A.h >= B.w * B.h ? A : B;
    return { view, avoid: [nav, media].concat(ov ? [ov] : []) };
  }

  const routeLen = {};
  function routeLength(id) {                 /* km along the planned route's polyline (route data), cached */
    const r = id && DATA.routes.byRouteId && DATA.routes.byRouteId[id];
    if (!r || !Array.isArray(r.pts)) return 0;
    if (routeLen[id] == null) { let k = 0; for (let i = 1; i < r.pts.length; i++) k += haversineKm(r.pts[i - 1], r.pts[i]); routeLen[id] = k; }
    return routeLen[id];
  }
  /* UI review: shorten an alert card or panel that does not fit, in the fixed order of OVERLAY_FIT_STEPS (ambient.js). */
  function fitOverlay(short) {
    const ov = $("overlay"), mid = ov.querySelector && ov.querySelector(".panel .mid"), card = ov.querySelector && ov.querySelector(".card");
    const box = mid || card, scr = $("screen");
    if (!box || typeof box.getBoundingClientRect !== "function" || !(box.clientHeight > 0)) return;      /* headless harness */
    const k = scr.getBoundingClientRect().width / 1280 || 1;
    const over = () => mid ? mid.scrollHeight - mid.clientHeight > 1 : card.getBoundingClientRect().bottom > scr.getBoundingClientRect().bottom - 12 * k;
    const done = [];
    for (const step of OVERLAY_FIT_STEPS) {
      if (!over()) break;
      if (step === "evt-short") { const e = ov.querySelector(".evt"); if (e && short) { e.textContent = short; done.push(step); } continue; }
      const els = [...ov.querySelectorAll(step)]; els.forEach((e) => { e.style.display = "none"; }); if (els.length) done.push(step);
    }
    ov.dataset.fit = done.join(" ");
  }
  /* Basemap for the map: the planned route's area; with no route (browser live page only) the area the page supplies. */
  function liveHook() { const L = typeof window !== "undefined" && window.KAHUOLA_LIVE; return L && typeof L === "object" ? L : null; }
  function mapArea(v) {
    if (v.noRoute) { const L = liveHook(); return L && L.area ? { id: `live:${L.areaKey || ""}`, area: L.area, labels: L.labels || [] } : { id: null, area: null, labels: [] }; }
    const id = DATA.routes.route_area[st.snap && st.snap.threat && st.snap.threat.route_planned] || null;
    return { id, area: id ? DATA.basemap.areas[id] : null, labels: id ? DATA.labels[id] : [] };
  }
  function renderBackground(v) {             /* MOCK infotainment: planned route and car on the offline basemap, no hazards */
    const ma = mapArea(v), areaId = ma.id;
    const names = DATA.route_names[st.snap && st.snap.threat && st.snap.threat.route_planned];
    $("navroute").textContent = navRouteText(names, st.heading ? st.heading.dir : "unknown", st.lang, v.noRoute);
    const A = v.T.amb;
    $("navsub").textContent = A.mockNav; $("navbig").textContent = navMockText(st.snap && st.snap.threat && st.snap.threat.route_km, routeLength(st.snap && st.snap.threat && st.snap.threat.route_planned), st.heading ? st.heading.dir : "unknown", A, v.noRoute); $("mnow").textContent = A.mockNow; $("mmedia").textContent = A.mockMedia; $("mtag").textContent = A.mockTag;
    const { view, avoid } = freeArea();
    const key = `${areaId}|${st.bundleKey}|${(v.map.features || []).length}|${v.map.car ? v.map.car.p.map((x) => x.toFixed(3)).join(",") : ""}|${JSON.stringify(view)}|${JSON.stringify(avoid)}`;
    if (key === st.lastBg) return;
    st.lastBg = key;
    $("bgmap").innerHTML = renderMap({ ...v.map, alt: null }, ma.area, ma.labels, 1204, 720, backgroundMapOpts(view, avoid));   /* hazards drawn so the driver sees where they are */
  }

  function renderDetail(v) {
    const T = v.T, b = v.banner;
    document.documentElement.lang = st.lang;
    const dx = { routeNames: DATA.route_names, optionNames: DATA.option_names, features: st.idx.features, sources: st.idx.sources, now: Date.now(), heading: st.heading ? st.heading.dir : "unknown" };
    /* 7a/7b: one headline + one supporting line; C: the hazard and its distance, like the ambient panel */
    const db = detailBanner(v, st.snap, dx);
    $("banner").className = db.cls + (db.urgent ? " urgent" : "");
    $("lvl").textContent = db.title; $("lk").textContent = db.lk ? `(${db.lk})` : "";
    $("msg").textContent = db.msg; $("why").textContent = db.why;
    $("unavail").className = b.dataUnavailable ? "show" : ""; $("unavail").firstChild.textContent = T.dataUnavailable;
    $("unavailWhy").textContent = b.dataReason;
    $("stale").className = !b.dataUnavailable && b.stale ? "show" : ""; $("stale").textContent = T.stale;
    $("degraded").className = v.degraded ? "show" : ""; $("degraded").textContent = v.degraded;
    $("hRoute").textContent = T.route; $("hHz").textContent = T.hazards; $("hLog").textContent = T.alerts;
    const rs = v.route.rawStatus;
    $("route").innerHTML = `<div class="st ${rs === "ALTERNATIVE" ? "alt" : rs === "BEST_AVAILABLE" ? "best" : ""}"></div><div class="lb"></div>`;
    $("route").innerHTML += v.route.notOfficial ? `<div class="no"></div>` : "";
    const dr = detailRoute(v, st.snap, dx);          /* C: names the recommended route, same text as the ambient panel */
    $("route").children[0].textContent = dr.action || v.route.status; $("route").children[1].textContent = dr.action ? "" : dr.label;
    if (v.route.notOfficial) $("route").children[2].textContent = v.route.notOfficial;
    const groups = groupHazardRows(hazardRows(v, st.idx, T, Date.now()));     /* one safety line per category */
    const rows = groups.length ? groups.map((g) => {
      const d = document.createElement("div"); d.className = "hzgrp";
      d.innerHTML = `<div class="nm">${catIcon(g.icon)}<span>${esc(g.catName)}</span></div><div class="sf">${esc(g.safety)}</div>` +
        g.items.map((h) => `<div class="hzit">${h.officialName ? `<div class="on">${esc(h.officialName)}</div>` : ""}` +
          `${h.issuerLine ? `<div class="is">${esc(h.issuerLine)}</div>` : ""}<div class="dt">${esc(h.detail)}</div></div>`).join("");
      return d; }) : [];
    if (v.fireNote && groups.length) { const d = document.createElement("div"); d.className = "note"; d.textContent = v.fireNote; rows.push(d); }
    const near = nearbySummary(v, T);           /* 7c: "none within the alert distances" + what the map shows beyond them */
    for (const [cls, text] of [["", near.none], ["beyond", near.beyond]]) if (text) {
      const d = document.createElement("div"); d.className = cls; d.textContent = text; rows.push(d); }
    $("hz").replaceChildren(...rows);
    fitHazardRows(T);
    const startIds = logStartupIds(st.snap && st.snap.alert && st.snap.alert.recent);      /* 7d: start-up reads as start-up */
    $("log").replaceChildren(...v.recent.map((a) => {
      const d = document.createElement("div"); d.className = st.missed.has(a.id) ? "missed" : "";
      d.textContent = `#${a.id} ${logEntryText(a, T, startIds.has(a.id))}${st.missed.has(a.id) ? " (" + T.missed + ")" : ""}`; return d; }));
    fitLog();
    fitSide(T);
    $("data").textContent = dataLine(v.data, T);
    $("proto").textContent = T.prototype; $("official").textContent = v.official;
    const evd = st.event ? eventDetail(st.event, st.lang, T) : "";
    $("eventd").className = evd ? "show" : ""; $("eventd").textContent = evd;
    $("conn").textContent = st.conn === "ok" ? "●" : st.conn === "lost" ? T.connLost : T.connecting; $("conn").className = st.conn === "lost" ? "lost" : "";
    $("lost").className = st.conn === "lost" ? "show" : ""; $("lost").textContent = T.connLost;
    $("back").textContent = T.amb.back;
    if ($("sound")) { $("sound").title = T.enableSound; $("sound").setAttribute && $("sound").setAttribute("aria-label", T.enableSound);
                      $("sound").style.display = st.detail ? "none" : ""; }
    for (const btn of document.querySelectorAll(".langs button[data-l]")) btn.className = btn.dataset.l === st.lang ? "on" : "";
    if (st.detail) {
      const ma = mapArea(v);
      const key = mapLegendHtml(v.map, T.legend), keyH = key ? 34 + 24 * mapLegendItems(v.map).length : 0;   /* 7c: map key */
      const mh = Math.round($("map").clientHeight) || 622;          /* the map row's real height (header 68 px, footer) */
      $("map").innerHTML = renderMap(v.map, ma.area, ma.labels, 800, mh,
        key ? { avoid: [{ x: 0, y: mh - 12 - keyH, w: 300, h: keyH + 12 }] } : undefined) + key;
    }
  }

  /* C: whole hazard rows only. If the side column overflows, keep the rows that fit (first = highest) and say how many
   * more are on the map; never a cut row and no nested scroll box. Group headers count with their first row. */
  function fitHazardRows(T) {
    const side = $("side"), hz = $("hz");
    if (!side || !hz || typeof hz.querySelectorAll !== "function" || !(side.clientHeight > 0)) return;   /* no layout (headless harness) */
    const items = [...hz.querySelectorAll(".hzit")], logCard = $("log") && $("log").parentElement;
    if (logCard) logCard.style.display = "";
    /* still too tall with one hazard row: the alert history gives way (the current alert stays in the banner) */
    const hideLog = () => { if (logCard && side.scrollHeight > side.clientHeight + 1) logCard.style.display = "none"; };
    if (side.scrollHeight <= side.clientHeight + 1) return;
    if (items.length < 2) return hideLog();
    const heights = items.map((it) => { const g = it.parentElement, first = g.querySelector(".hzit") === it;
      return it.offsetHeight + (first ? it.offsetTop - g.offsetTop : 0); });
    const total = heights.reduce((a, b) => a + b, 0);
    const avail = total - (side.scrollHeight - side.clientHeight) - 8;      /* group padding and borders */
    const more = document.createElement("div"); more.className = "more"; more.textContent = "+0"; hz.insertBefore(more, hz.querySelector(".beyond"));
    const fit = fitCount(heights, avail, more.offsetHeight); more.remove();
    if (!fit.more) return hideLog();
    items.slice(fit.show).forEach((it) => { const g = it.parentElement; it.remove(); if (!g.querySelector(".hzit")) g.remove(); });
    more.dataset.n = String(fit.more);
    more.textContent = T.amb.moreOnMap.replace("{N}", fit.more); hz.insertBefore(more, hz.querySelector(".beyond"));
    hideLog();
  }

  /* 7d: whole alert-log rows only. Rows are newest first; the oldest ones that do not fit completely are left out, and the
   * card goes away when none fits (the current alert is in the banner). No row is ever cut. */
  function fitLog() {
    const side = $("side"), log = $("log");
    if (!side || !log || typeof log.getBoundingClientRect !== "function" || !(side.clientHeight > 0)) return;   /* headless harness */
    const card = log.parentElement; if (!card || card.style.display === "none") return;
    /* UI review: the last row must end above the side column's and the card's bottom padding, or the card's edge is cut */
    const pad = (el) => (typeof getComputedStyle === "function" && parseFloat(getComputedStyle(el).paddingBottom)) || 0;
    const bottom = side.getBoundingClientRect().bottom - pad(side) - pad(card), rows = [...log.children];
    for (let i = rows.length - 1; i >= 0 && rows[i].getBoundingClientRect().bottom > bottom; i--) rows[i].remove();
    if (!log.children.length) card.style.display = "none";
  }
  /* UI review: last pass over the side column, whole items only: the alert log goes first, then the "beyond the alert
   * distances" line, then hazard rows from the end (the first row always stays; "+N more on the map" counts them), then the
   * satellite caveat. Nothing is ever cut at the bottom. */
  function fitSide(T) {
    const side = $("side"), hz = $("hz");
    if (!side || !hz || typeof hz.querySelectorAll !== "function" || !(side.clientHeight > 0)) return;   /* headless harness */
    const over = () => side.scrollHeight > side.clientHeight + 1;
    const logCard = $("log") && $("log").parentElement;
    if (over() && logCard) logCard.style.display = "none";
    const b = hz.querySelector(".beyond"); if (over() && b) b.remove();
    const items = [...hz.querySelectorAll(".hzit")]; let removed = 0;
    while (over() && items.length > 1) { const it = items.pop(), g = it.parentElement; it.remove(); removed++; if (!g.querySelector(".hzit")) g.remove(); }
    if (removed) {
      let more = hz.querySelector(".more");
      if (!more) { more = document.createElement("div"); more.className = "more"; more.dataset.n = "0"; hz.insertBefore(more, hz.querySelector(".note")); }
      more.dataset.n = String(Number(more.dataset.n || 0) + removed); more.textContent = T.amb.moreOnMap.replace("{N}", more.dataset.n);
    }
    const n = hz.querySelector(".note"); if (over() && n) n.remove();
  }
  function routeCountry() {
    const r = DATA.route_names[st.snap && st.snap.threat && st.snap.threat.route_planned], L = liveHook();
    return (r && r.country) || (L && (L.country === "CA" || L.country === "US") ? L.country : "US");
  }
  function renderCoverage(T) {
    $("covbtn").textContent = T.hz.covButton;
    $("coverage").className = st.coverage ? "open" : "";
    if (!st.coverage) return;
    const m = coverageModel(st.covCountry || routeCountry(), st.bundle, Date.now(), T);
    const gi = { monitored: '<svg class="gi" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10" fill="none" stroke="#3ddc84" stroke-width="3"/></svg>',
                 partial: '<svg class="gi" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#ffcc66" stroke-width="3"/><path d="M12 4a8 8 0 0 1 0 16z" fill="#ffcc66"/></svg>',
                 not: '<svg class="gi" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" stroke="#ff8a8a" stroke-width="3"/></svg>' };
    $("coverage").innerHTML = `<h2>${esc(m.title)}</h2>${m.event ? `<div class="evt">${esc(m.event)}</div>` : ""}<div class="ctry langs">${["US", "CA"].map((c) =>
        `<button data-c="${c}" class="${m.country === c ? "on" : ""}">${esc(T.hz.country[c])}</button>`).join("")} <button data-c="close">${esc(T.hz.close)}</button></div>` +
      m.groups.map((g) => `<h3>${gi[g.status]}${esc(g.title)}</h3>` + g.rows.map((r) => `<div class="cv">${catIcon(r.icon)}<span class="nm">${esc(r.name)}</span>` +
        `<span class="rs">${esc(r.reason)}</span>${r.sources.map((x) => `<span class="sr${r.sourceProblem ? " bad" : ""}">${esc(x)}</span>`).join("")}</div>`).join("")).join("") +
      `<h3>${esc(m.delayTitle)}</h3>${m.delays.map((x) => `<div class="dl">${esc(x)}</div>`).join("")}<div class="foot">${esc(m.footer)}</div>${m.licence ? `<div class="foot">${esc(m.licence)}</div>` : ""}`;
  }
  $("covbtn").onclick = () => { st.coverage = !st.coverage; render(); };
  $("coverage").onclick = (e) => { const c = e.target && e.target.dataset && e.target.dataset.c; if (!c) return;
    if (c === "close") st.coverage = false; else st.covCountry = c; render(); };

  function render() {
    const L = liveHook();
    const nav = { heading: st.heading ? st.heading.dir : "unknown", livePos: L ? L.pos : null };
    const v = buildView(st.snap, st.bundle, DATA.routes, st.lang, st.conn, I18N, st.ages, nav);
    st.ui = ambTrack(st.ui, v.banner.level);
    st.event = eventOf(st.bundle, st.snap);          /* recorded real past event: "hazard data is real ...; drive simulated" */
    const p = presentation(v, st.snap, st.conn, st.ui, { routeNames: DATA.route_names, optionNames: DATA.option_names, features: st.idx.features, sources: st.idx.sources, now: Date.now(), event: st.event, heading: nav.heading });
    st.lastPresentation = p;
    const gs = greySound(st.lastMode, p.mode); st.lastMode = p.mode; if (gs !== "none") beep(gs);   /* one tone when the screen turns grey */
    const ov = $("overlay");
    ov.dataset.mode = p.mode; ov.dataset.level = p.level; ov.dataset.variant = p.variant || ""; ov.dataset.reason = p.reason || "";
    ov.dataset.compact = p.compact ? "1" : "";
    ov.innerHTML = overlayHtml(p);
    fitOverlay(eventShort(st.event, v.T));
    st.startup = startupTrack(st.startup, p, Date.now());
    $("startup").className = st.startup.visible && !st.detail ? "show" : "";
    $("startup").innerHTML = st.startup.visible ? startupHtml(startupContent(v.T, st.event, st.lang)) : "";
    const fr = $("frame");
    if (p.frame) {
      fr.style.borderWidth = `${p.frame.width}px`; fr.style.borderStyle = p.frame.dashed ? "dashed" : "solid";
      fr.style.borderColor = p.frame.color; fr.style.opacity = String(FRAME_BRIGHTNESS);
      fr.dataset.width = String(p.frame.width); fr.dataset.style = p.frame.dashed ? "dashed" : "solid";
    } else { fr.style.borderWidth = "0px"; fr.dataset.width = "0"; fr.dataset.style = ""; }
    $("detail").className = st.detail ? "open" : "";
    renderBackground(v);
    renderDetail(v);
    renderCoverage(v.T);
  }

  /* UI review: language buttons only ([data-l]); "What we monitor" shares the .langs styling and kept losing its handler */
  for (const btn of document.querySelectorAll(".langs button[data-l]")) btn.onclick = () => { st.lang = btn.dataset.l; try { localStorage.setItem("kahuola.lang", st.lang); } catch (e) {} st.lastBg = ""; render(); };

  function connect() {
    const ws = new WebSocket(`ws://${location.host}/ws`); st.ws = ws;
    let failed = false;
    /* One exit path for every way a connection can die (error without close, close, connect timeout, heartbeat loss). */
    const fail = () => {
      if (failed || st.ws !== ws) return;
      failed = true; st.ws = null;
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch (e) {}
      st.conn = "lost"; render(); retry();
    };
    ws.fail = fail;
    /* The link is up, but the screen stays as it is (lost or connecting) until the bridge's first message: the snapshot held
     * from before is not shown as current (it would flash the old level between two greys, and end a stay in grey). */
    ws.onopen = () => { if (st.ws !== ws) return; st.backoff = 500; st.lastBeat = Date.now(); };
    ws.onmessage = (e) => {
      if (st.ws !== ws) return;
      const m = JSON.parse(e.data); st.lastBeat = Date.now();
      if (m.ages_ms) st.ages = { ...m.ages_ms, state_available: m.type === "heartbeat" ? m.state_available !== false : true };
      if (m.type === "heartbeat") render();
      if (m.type === "state") { st.snap = m.data; st.heading = routeHeading(st.heading, m.data && m.data.threat && m.data.threat.route_km); trackAlerts(m.data.alert); maybeFetchBundle(m.data.hazards); if (st.conn !== "ok") st.conn = "ok"; render(); }
      else if (m.type === "heartbeat" && st.conn !== "ok") { st.conn = "ok"; render(); }
    };
    ws.onerror = fail; ws.onclose = fail;
    setTimeout(() => { if (st.ws === ws && ws.readyState === 0) fail(); }, 5000);       // stuck connecting
  }
  function retry() { setTimeout(connect, st.backoff); st.backoff = Math.min(st.backoff * 2, 2000); }   // local link: retry at least every 2 s
  setInterval(() => { const ws = st.ws; if (ws && ws.readyState === 1 && Date.now() - st.lastBeat > 4000) ws.fail(); }, 1000);   // heartbeat watchdog
  render(); connect();
})();
