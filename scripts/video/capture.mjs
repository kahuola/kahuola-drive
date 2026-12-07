// Headless Chrome capture for the submission video (docs/VIDEO_BUILD.md). Runs with Node.js on Windows (Chrome is the
// Windows build); talks to Chrome over the DevTools protocol. A fresh, empty Chrome profile in the temp folder each run.
//   node capture.mjs video  --url URL --out DIR --seconds N [--cmd FILE]   every frame Chrome paints (screencast), with
//        its timestamp, into DIR/frames/NNNNNN.jpg + DIR/frames.jsonl; actions from FILE (one JSON line each:
//        {"frame":"main"|"child","js":"..."}) are run as they are appended and logged to DIR/actions.jsonl
//        Every tone the HMI starts (its own Web Audio oscillators) is logged with its wall-clock time to DIR/tones.jsonl
//        (headless capture records no sound; the tones are rendered and placed in the edit, see "tones").
//   node capture.mjs stills --list FILE.json                                [{url, out, transparent, wait}] -> PNG
//   node capture.mjs tones  --url URL --out DIR     renders each HMI tone pattern offline (the page at URL runs the HMI's
//        own beep() code on an OfflineAudioContext) into DIR/<kind>.wav, 48 kHz mono 32-bit float
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const args = process.argv.slice(2), sub = args[0];
const opt = (k, d) => { const i = args.indexOf("--" + k); return i > 0 ? args[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const port = 9400 + Math.floor(Math.random() * 400);
  const prof = mkdtempSync(join(tmpdir(), "kahuola-video-"));
  const ch = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--window-size=1920,1080",
    "--hide-scrollbars", "--force-device-scale-factor=1", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-sync", "--disable-extensions", "--disable-component-update", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--disable-site-isolation-trials",
    "--disable-features=IsolateOrigins,site-per-process,Translate,MediaRouter,OptimizationHints,AutofillServerCommunication",
    "about:blank"], { stdio: "ignore" });
  let ver;
  for (let i = 0; i < 60 && !ver; i++) { await sleep(250); ver = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null); }
  if (!ver) throw new Error("Chrome did not start");
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), handlers = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { const { res, rej } = pend.get(d.id); pend.delete(d.id); d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result); }
    else if (d.method) for (const h of handlers) h(d);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const s = (m, p) => send(m, p, sessionId);
  await s("Page.enable"); await s("Runtime.enable");
  await s("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  const close = async () => { try { await send("Browser.close"); } catch {} await sleep(800); try { ch.kill(); } catch {} try { rmSync(prof, { recursive: true, force: true }); } catch {} };
  return { s, on: (h) => handlers.push(h), close };
}

async function navigate(b, url, extraWait = 1500) {
  let loaded = false; b.on((d) => { if (d.method === "Page.loadEventFired") loaded = true; });
  await b.s("Page.navigate", { url });
  for (let i = 0; i < 80 && !loaded; i++) await sleep(100);
  await b.s("Runtime.evaluate", { expression: "document.fonts && document.fonts.ready.then(()=>1)", awaitPromise: true }).catch(() => {});
  await sleep(extraWait);
}

async function evalIn(b, frame, js) {
  let contextId;
  if (frame === "child") {
    const { frameTree } = await b.s("Page.getFrameTree");
    const child = (frameTree.childFrames || [])[0];
    if (!child) throw new Error("no child frame");
    ({ executionContextId: contextId } = await b.s("Page.createIsolatedWorld", { frameId: child.frame.id, worldName: "capture", grantUniveralAccess: true }));
  }
  const r = await b.s("Runtime.evaluate", { expression: js, contextId, awaitPromise: true, returnByValue: true });
  return r.exceptionDetails ? "error: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) : r.result?.value;
}

// Logs every oscillator the page starts: wall-clock start time (ms), frequency, and the time of the call that made it (one
// beep() call starts all its oscillators in the same call). Injected before any page script, in every frame.
const TONE_HOOK = `(function(){var A=window.AudioContext||window.webkitAudioContext;if(!A||A.__kh)return;A.__kh=1;
var co=A.prototype.createOscillator;A.prototype.createOscillator=function(){var o=co.call(this),c=this,st=o.start;
o.start=function(t){var now=Date.now(),at=(t===undefined?c.currentTime:t);console.debug("kahuola-tone",JSON.stringify({call:now,
start:now+(at-c.currentTime)*1000,f:o.frequency.value}));return st.apply(this,arguments)};return o};})();`;

if (sub === "video") {
  const out = opt("out"), secs = Number(opt("seconds", "10")), cmd = opt("cmd");
  mkdirSync(join(out, "frames"), { recursive: true });
  const b = await launch();
  await b.s("Page.addScriptToEvaluateOnNewDocument", { source: TONE_HOOK });
  b.on((d) => {
    if (d.method !== "Runtime.consoleAPICalled") return;
    const a = d.params.args || [];
    if (a[0] && a[0].value === "kahuola-tone" && a[1]) appendFileSync(join(out, "tones.jsonl"), a[1].value + "\n");
  });
  await navigate(b, opt("url"), 500);
  let n = 0;
  b.on((d) => {
    if (d.method !== "Page.screencastFrame") return;
    const p = d.params, name = String(++n).padStart(6, "0") + ".jpg";
    writeFileSync(join(out, "frames", name), Buffer.from(p.data, "base64"));
    appendFileSync(join(out, "frames.jsonl"), JSON.stringify({ f: name, ts: p.metadata.timestamp }) + "\n");
    b.s("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
  });
  const t0 = Date.now() / 1000;
  writeFileSync(join(out, "meta.json"), JSON.stringify({ url: opt("url"), t0, seconds: secs }));
  await b.s("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  let done = 0;
  while (Date.now() / 1000 - t0 < secs) {
    if (cmd && existsSync(cmd)) {
      const lines = readFileSync(cmd, "utf8").split("\n").filter(Boolean);
      for (; done < lines.length; done++) {
        const a = JSON.parse(lines[done]);
        const r = await evalIn(b, a.frame || "main", a.js).catch((e) => "error: " + e.message);
        appendFileSync(join(out, "actions.jsonl"), JSON.stringify({ t: Date.now() / 1000, frame: a.frame, js: a.js, result: r }) + "\n");
      }
    }
    await sleep(200);
  }
  await b.s("Page.stopScreencast").catch(() => {});
  writeFileSync(join(out, "meta.json"), JSON.stringify({ url: opt("url"), t0, t1: Date.now() / 1000, seconds: secs, frames: n }));
  await b.close();
  console.log(`captured ${n} frames`);
} else if (sub === "stills") {
  const list = JSON.parse(readFileSync(opt("list"), "utf8"));
  const b = await launch();
  for (const it of list) {
    await b.s("Emulation.setDefaultBackgroundColorOverride", it.transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
    await navigate(b, it.url, it.wait ?? 600);
    const { data } = await b.s("Page.captureScreenshot", { format: "png" });
    writeFileSync(it.out, Buffer.from(data, "base64"));
  }
  await b.close();
  console.log(`wrote ${list.length} stills`);
} else if (sub === "tones") {
  const out = opt("out"); mkdirSync(out, { recursive: true });
  const b = await launch();
  await navigate(b, opt("url"), 300);
  const r = await b.s("Runtime.evaluate", { expression: "renderAll()", awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  for (const [kind, v] of Object.entries(r.result.value)) {
    const pcm = Buffer.from(v.b64, "base64"), h = Buffer.alloc(44);
    h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12); h.writeUInt32LE(16, 16);
    h.writeUInt16LE(3, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(v.rate, 24); h.writeUInt32LE(v.rate * 4, 28); h.writeUInt16LE(4, 32);
    h.writeUInt16LE(32, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
    writeFileSync(join(out, kind + ".wav"), Buffer.concat([h, pcm]));
  }
  writeFileSync(join(out, "tones.json"), JSON.stringify(Object.fromEntries(Object.entries(r.result.value).map(([k, v]) => [k, { rate: v.rate, pattern: v.pattern, samples: v.samples }])), null, 1));
  await b.close();
  console.log("rendered " + Object.keys(r.result.value).join(", "));
} else {
  console.log("usage: node capture.mjs video|stills|tones ..."); process.exit(2);
}
