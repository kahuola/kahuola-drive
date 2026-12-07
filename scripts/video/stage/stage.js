// Video stage layouts (docs/VIDEO_BUILD.md). Query: mode=hmi|site|term|card|caption and per-mode parameters.
(function () {
  const q = new URLSearchParams(location.search), root = document.getElementById("root");
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; root.appendChild(e); return e; };
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const mode = q.get("mode") || "hmi";
  if (mode === "hmi") {
    const f = el("iframe", "abs"); f.id = "hmi"; f.src = q.get("src") || "http://localhost:8080/";
    const pane = el("div", "abs"); pane.id = "pane";
    const strip = el("div", "abs strip", `<div class="l1">${esc(q.get("l1") || "")}</div><div class="l2">${esc(q.get("l2") || "")}</div>`);
    // The pane shows only what the stage server read from the target (/pane.json); a failed read says so.
    const tick = () => fetch("/pane.json", { cache: "no-store" }).then((r) => r.json()).then((s) => {
      pane.innerHTML = `<span class="p">demo $</span> demo pane\n\n` + (s.ok ? esc(s.text) : "(no read from the target)");
    }).catch(() => {});
    tick(); setInterval(tick, 500);
  } else if (mode === "site") {
    const a = el("div", "abs"); a.id = "addr"; a.innerHTML = `<span>${esc(q.get("addr") || "")}</span>`;
    const f = el("iframe", "abs"); f.id = "site"; f.src = q.get("src");
    window.setAddr = (t) => { a.firstChild.textContent = t; };
  } else if (mode === "term") {
    const t = el("div", "abs"); t.id = "term";
    const P = '<span class="p">demo $</span> ';
    fetch("/term.json", { cache: "no-store" }).then((r) => r.json()).then(async (steps) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      let html = ""; await sleep(Number(q.get("wait") || 1200));
      for (const s of steps) {
        let typed = "";
        for (const ch of s.cmd) { typed += ch; t.innerHTML = html + P + esc(typed) + "▌"; await sleep(28); }
        html += P + esc(s.cmd) + "\n"; t.innerHTML = html; await sleep(450);
        html += esc(s.out.replace(/\s+$/, "")) + "\n\n"; t.innerHTML = html + P + "▌"; await sleep(Number(s.pause || 2600));
      }
      t.innerHTML = html + P + "▌";
    });
  } else if (mode === "card") {
    if (q.get("card") === "end") {
      el("div", "abs card", `<div class="k">Kahu Ola Drive</div>
        <h1>Prototype — not for real<br>driving decisions.</h1>
        <div class="w">Official evacuation orders take priority.</div>
        <div class="links">Code and tutorial: https://github.com/kahuola/kahuola-drive<br>Replay and try it live: https://demo.kahuola.org</div>`);
    } else {
      el("div", "abs card", `<div class="k">Hackathon prototype · QNX 8.0</div>
        <h1>Kahu Ola Drive</h1>
        <div class="s">Hazard alerts on QNX 8.0.</div>
        <div class="w">Prototype.</div>`);
    }
  } else if (mode === "caption") {
    document.documentElement.className = document.body.className = "caption";
    el("div", "abs cap", `<span>${esc(q.get("text") || "")}</span>`);
  }
})();
