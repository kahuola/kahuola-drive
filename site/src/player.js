/* Kahu Ola Drive replay site — scene picker, gallery chapters, restart, language, labels.
 * Loads the HMI page (hmi.html) and every recording once; after that nothing is fetched (works offline). Each play
 * loads the HMI into the iframe from memory (srcdoc) with window.KAHUOLA_PLAY set for replay.js inside it. */
(function () {
  "use strict";
  const D = JSON.parse(document.getElementById("site-data").textContent);
  const $ = (id) => document.getElementById(id);
  const UI = {
    en: { restart: "Restart", ended: "End of the recording. Press Restart to watch it again.", next: "Next category in a moment…", chapter: "Category {N} of {M}: {C}", loading: "Loading the recordings…", failed: "The recordings could not be loaded. Reload the page to try again." },
    fr: { restart: "Recommencer", ended: "Fin de l'enregistrement. Appuyez sur Recommencer pour le revoir.", next: "Catégorie suivante dans un moment…", chapter: "Catégorie {N} sur {M} : {C}", loading: "Chargement des enregistrements…", failed: "Les enregistrements n'ont pas pu être chargés. Rechargez la page pour réessayer." },
    es: { restart: "Reiniciar", ended: "Fin de la grabación. Pulse Reiniciar para verla de nuevo.", next: "Siguiente categoría en un momento…", chapter: "Categoría {N} de {M}: {C}", loading: "Cargando las grabaciones…", failed: "No se pudieron cargar las grabaciones. Recargue la página para intentarlo de nuevo." },
  };
  const st = { lang: "en", scene: D.scenes[0], chapter: 0, recs: {}, html: "", ready: false, advance: null };
  const fmt = (s, o) => s.replace(/\{(\w)\}/g, (m, k) => (o[k] != null ? o[k] : m));
  const date = (iso) => { try { return new Intl.DateTimeFormat(st.lang === "en" ? "en-GB" : st.lang, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso + "T12:00:00Z")); } catch (e) { return iso; } };
  const recsOf = (sc) => (sc.recordings === "gallery" ? D.gallery.map((g) => g.rec) : sc.recordings);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function renderLabel() {
    const sc = st.scene, L = D.labels, l = st.lang, name = recsOf(sc)[st.chapter], info = D.recs[name] || {};
    const parts = [`<span class="src">${esc(fmt(L.rec[l], { D: date(info.recorded) }))}</span>`];
    if (sc.data === "event") parts.push(`<span>${esc(fmt(L.event[l], { E: sc.event[l] }))}</span>`);
    else if (sc.data === "recorded") parts.push(`<span>${esc(fmt(L.recorded[l], { D: date(info.data_date) }))}</span>`);
    else parts.push(`<span>${esc(fmt(L.synthetic[l], { D: date(info.recorded) }))}</span>`);
    parts.push(`<span>${esc(L.drive[l])}</span>`, `<span>${esc(L.proto[l])}</span>`);
    if (sc.extra) parts.push(`<span>${esc(sc.extra[l])}</span>`);
    if (sc.data === "synthetic") parts.push(`<span>${esc(L.syntheticNote[l])}</span>`);
    $("label").innerHTML = parts.join("");
    $("what").textContent = sc.what[l];
    const g = sc.recordings === "gallery";
    $("chapters").hidden = !g;
    if (g) { const c = D.gallery[st.chapter]; $("chapter").textContent = fmt(UI[l].chapter, { N: st.chapter + 1, M: D.gallery.length, C: (D.categories[c.category] || {})[l] || c.category }); }
  }
  function renderControls() {
    $("scenes").innerHTML = D.scenes.map((sc) => `<button type="button" role="tab" data-s="${sc.id}" aria-selected="${sc === st.scene}">${esc(sc.title[st.lang])}</button>`).join("");
    for (const b of $("scenes").children) b.onclick = () => { st.scene = D.scenes.find((s) => s.id === b.dataset.s); st.chapter = 0; st.lang = st.scene.lang; history.replaceState(null, "", "#" + st.scene.id); play(); };
    for (const b of document.querySelectorAll(".right .langs button")) b.className = b.dataset.l === st.lang ? "on" : "";
    $("restart").textContent = UI[st.lang].restart;
    document.documentElement.lang = st.lang;
  }
  function hmiLang(l) {          /* the HMI's own language buttons: the real code path */
    try { const b = $("hmi").contentDocument.querySelector(`.langs button[data-l="${l}"]`); if (b) b.click(); } catch (e) {}
  }
  function play() {
    clearTimeout(st.advance); $("status").textContent = "";
    renderControls(); renderLabel();
    if (!st.ready) return;
    const sc = st.scene, name = recsOf(sc)[st.chapter];
    try { localStorage.setItem("kahuola.lang", st.lang); } catch (e) {}
    window.KAHUOLA_PLAY = { rec: st.recs[name], synthetic: sc.data === "synthetic" ? { line: D.labels.syntheticLine, alert: D.labels.syntheticAlert, short: D.labels.syntheticShort } : null, onEnd: () => ended(sc) };
    const f = $("hmi");
    f.onload = () => {
      try { for (const b of f.contentDocument.querySelectorAll(".langs button[data-l]")) b.addEventListener("click", () => { if (b.dataset.l !== st.lang) { st.lang = b.dataset.l; renderControls(); renderLabel(); } }); } catch (e) {}
    };
    f.srcdoc = st.html;
  }
  function ended(sc) {
    if (sc !== st.scene) return;
    if (sc.recordings === "gallery" && st.chapter < D.gallery.length - 1) {
      $("status").textContent = UI[st.lang].next;
      st.advance = setTimeout(() => { st.chapter++; play(); }, 2500);
    } else $("status").textContent = UI[st.lang].ended;
  }
  $("restart").onclick = () => { if (st.scene.recordings === "gallery") st.chapter = 0; play(); };
  $("prev").onclick = () => { if (st.chapter > 0) { st.chapter--; play(); } };
  $("next").onclick = () => { if (st.chapter < D.gallery.length - 1) { st.chapter++; play(); } };
  for (const b of document.querySelectorAll(".right .langs button")) b.onclick = () => { st.lang = b.dataset.l; renderControls(); renderLabel(); hmiLang(st.lang); };

  const fromHash = D.scenes.find((s) => "#" + s.id === location.hash);
  if (fromHash) { st.scene = fromHash; st.lang = fromHash.lang; }
  renderControls(); renderLabel();
  (async () => {
    try {
      const names = [...new Set(D.scenes.flatMap(recsOf))];
      st.html = await (await fetch("hmi.html")).text();
      let n = 0;
      await Promise.all(names.map(async (nm) => { st.recs[nm] = await (await fetch(`rec/${nm}.json`)).json(); $("loading").textContent = `${UI[st.lang].loading} ${++n}/${names.length}`; }));
      st.ready = true; $("loading").hidden = true; play();
    } catch (e) { $("loading").textContent = UI[st.lang].failed; }
  })();
})();
