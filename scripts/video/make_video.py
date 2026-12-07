#!/usr/bin/env python3
"""Assembles the submission video from the real captures (docs/VIDEO_BUILD.md). Run scripts/video/record.sh first.
   python3 -I scripts/video/make_video.py   -> internal/video/kahuola-drive-draft.mp4 (picture, captions, alert tones),
        kahuola-drive-final.mp4 (the same with the narration, if internal/video/voice/01.mp3 ... 13.mp3 exist),
        captions.srt, voice-script.txt, voice-report.txt, frames/ (one frame every 2 s of the final file + review sheets)
Shot times and narration come from docs/VIDEO_SHOT_LIST.md (the table); the cuts into each capture are in SHOTS below.
Real footage is only cut, never sped up. Alert tones: headless capture records no sound, so the HMI's own tones are
rendered offline from its code (capture.mjs tones) and placed where the run logged each tone-bearing alert change.
Uses ffmpeg and Chrome on Windows (already installed for the UI review)."""
import json, math, os, re, shutil, struct, subprocess, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
V = os.path.join(ROOT, "internal", "video"); CAP = os.path.join(V, "capture"); WORK = os.path.join(V, "work")
FFMPEG = os.environ.get("FFMPEG") or shutil.which("ffmpeg.exe") or "ffmpeg.exe"
CAPJS = os.path.join(ROOT, "scripts", "video", "capture.mjs")
FPS = 30
RATE = 48000
VOICE_LUFS = -16.0        # every narration clip is set to this loudness, so the programme is about -16 LUFS
TP_MAX = -1.0             # true-peak ceiling of the final programme (dBTP)
VOICE_PEAK = -2.0         # peak limit on each narration clip (dBFS at 4x the sample rate), margin for the AAC encode
TONE_BELOW_VOICE = 6.0    # the alert tones sit this many LU below the narration (they overlap it in shots 5, 6, 8, 10)
VOICE_LEAD, VOICE_TAIL = 0.3, 0.2   # each clip starts 0.3 s into its shot and ends at least 0.2 s before the shot ends
MAX_SPEEDUP = 0.08        # a clip up to 8 % too long is sped up (pitch kept); longer: stop, the clip is regenerated

# Shot -> what fills it. ("cap", session, from_s, to_s) cuts a real capture (seconds from the capture start);
# ("card", name) is a title/end card. Durations must add up to the shot's length in VIDEO_SHOT_LIST.md.
SHOTS = {
    1: [("card", "title")],
    2: [("cap", "site2", 2.0, 18.0)],                                   # demo.kahuola.org, the diagram, fade + zoom on QNX
    3: [("cap", "shot3", 0.3, 14.3)],                                   # real target output (uname -a, pidin), typed out
    4: [("cap", "us", 1.7, 16.7)],                                      # quiet pill, every service running (notice tapped)
    5: [("cap", "us", 16.7, 21.7), ("cap", "us", 37.7, 42.7), ("cap", "us", 50.2, 55.2)],   # ADVISORY, WATCH, WARNING
    6: [("cap", "us", 172.5, 186.5)],                                   # EVACUATE near Chelan Falls
    7: [("cap", "us", 234.8, 246.8)],                                   # way back: lowering after a hold, then WARNING
    8: [("cap", "ca", 140.0, 144.0), ("cap", "ca", 148.0, 156.0)],      # French WATCH -> WARNING; FR/EN/ES/FR/EN in Details
    9: [("cap", "ca", 168.5, 181.5)],                                   # internet cut: cache, online False
    10: [("cap", "ca", 181.5, 195.5)],                                  # riskd killed (brief grey), restarted; WARNING kept
    11: [("cap", "ca", 205.5, 214.5)],                                  # What we monitor
    12: [("cap", "site12", 4.5, 9.0), ("cap", "site12", 12.0, 14.0), ("cap", "site12", 17.5, 23.0)],  # replay -> live; Kelowna; notice + Continue
    13: [("card", "end")],
}

def win(p):
    return subprocess.run(["wslpath", "-w", p], capture_output=True, text=True, check=True).stdout.strip()

def ff(*args):
    r = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True, text=True)
    if r.returncode: sys.exit("ffmpeg failed: " + r.stderr[-2000:])

def node(*args):
    r = subprocess.run(["powershell.exe", "-NoProfile", "-Command", "node " + " ".join(f"'{a}'" for a in args)], capture_output=True, text=True)
    if r.returncode: sys.exit("capture.mjs failed: " + r.stdout + r.stderr)

def ff_info(*args):
    """ffmpeg with its info output (stderr) returned, for the loudness meter."""
    r = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-y", *args], capture_output=True, text=True)
    if r.returncode: sys.exit("ffmpeg failed: " + r.stderr[-2000:])
    return r.stderr

def pcm(path, rate=None, channels=1):
    """Decoded samples (float) of an audio file."""
    a = [FFMPEG, "-hide_banner", "-loglevel", "error", "-i", win(path), "-ac", str(channels)]
    if rate: a += ["-ar", str(rate)]
    raw = subprocess.run(a + ["-f", "f32le", "-"], capture_output=True, check=True).stdout
    return struct.unpack(f"<{len(raw) // 4}f", raw)

def loudness(path):
    """(integrated LUFS, true peak dBTP) by the EBU R128 meter."""
    e = ff_info("-i", win(path), "-af", "ebur128=peak=true", "-f", "null", "-")
    summ = e[e.rfind("Summary:"):]
    return float(re.search(r"I:\s+(-?[\d.]+) LUFS", summ).group(1)), float(re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", summ).group(1))

def max_momentary(path):
    """Highest momentary loudness (LUFS, 400 ms window) in a file."""
    e = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-v", "verbose", "-i", win(path), "-af", "ebur128=framelog=verbose",
                        "-f", "null", "-"], capture_output=True, text=True).stderr
    return max(float(m) for m in re.findall(r"TARGET:-?\d+ LUFS\s+M:\s*(-?[\d.]+)", e))

def windows_db(x, rate, win_s=0.01):
    n = int(rate * win_s); out = []
    for i in range(0, len(x) - n + 1, n):
        seg = x[i:i + n]; ms = sum(v * v for v in seg) / n
        out.append(10 * math.log10(ms) if ms > 1e-12 else -120.0)
    return out

def voice_clips(table):
    """Checks, trims and levels the 13 narration clips (internal/video/voice/NN.mp3). Returns {shot: info} or None."""
    vd = os.path.join(V, "voice")
    if not all(os.path.exists(os.path.join(vd, f"{n:02}.mp3")) for n in range(1, 14)): return None
    info, too_long = {}, []
    for n in range(1, 14):
        src = os.path.join(vd, f"{n:02}.mp3"); a, b, _ = table[n]
        pr = json.loads(subprocess.run([FFMPEG.replace("ffmpeg.exe", "ffprobe.exe"), "-v", "error", "-show_entries",
             "stream=sample_rate,channels,codec_name:format=duration", "-of", "json", win(src)], capture_output=True, text=True, check=True).stdout)
        st0 = pr["streams"][0]; rate = int(st0["sample_rate"])
        x = pcm(src); db = windows_db(x, rate)
        loud = [i for i, d in enumerate(db) if d > -50.0]           # 10 ms windows above -50 dBFS = sound
        lead, trail = loud[0] * 0.01, (len(db) - 1 - loud[-1]) * 0.01
        start, end = max(0.0, lead - 0.02), min(len(x) / rate, (loud[-1] + 1) * 0.01 + 0.03)   # keep 20/30 ms of air
        dur = end - start; room = (b - a) - VOICE_LEAD - VOICE_TAIL
        pauses, run = [], 0                                          # inner pauses (>= 0.2 s below -45 dBFS), for captions
        for i in range(loud[0], loud[-1] + 1):
            if db[i] < -45.0: run += 1
            else:
                if run >= 20: pauses.append(((i - run / 2) * 0.01) - start)
                run = 0
        peak = max(abs(v) for v in x); clipped = sum(1 for v in x if abs(v) >= 0.999)
        tempo = 1.0
        if dur > room:
            over = dur / room - 1
            if over > MAX_SPEEDUP: too_long.append((n, dur - room, over))
            tempo = math.ceil(dur / room * 1000) / 1000
        info[n] = dict(src=src, codec=st0["codec_name"], rate=rate, channels=int(st0["channels"]), raw=float(pr["format"]["duration"]),
                       lead=lead, trail=trail, start=start, dur=dur, room=room, tempo=tempo, peak_db=20 * math.log10(peak) if peak else -120,
                       clipped=clipped, pauses=[p / tempo for p in pauses])
    if too_long:
        sys.exit("narration clips too long for their shots (more than 8 %), regenerate: " +
                 "; ".join(f"shot {n}: {d:.2f} s over ({o * 100:.1f} %)" for n, d, o in too_long))
    for n, c in info.items():   # trimmed, sped up if needed, 48 kHz stereo, set to VOICE_LUFS
        tmp = os.path.join(WORK, f"voice{n:02}-trim.wav"); out = os.path.join(WORK, f"voice{n:02}.wav")
        af = f"atrim=start={c['start']:.3f}:duration={c['dur']:.3f},asetpts=PTS-STARTPTS" + (f",atempo={c['tempo']}" if c["tempo"] != 1 else "")
        ff("-i", win(c["src"]), "-af", af + f",aresample={RATE}:resampler=swr:filter_size=64,pan=stereo|c0=c0|c1=c0",
           "-c:a", "pcm_f32le", "-map_metadata", "-1", win(tmp))
        i0, tp0 = loudness(tmp); g = VOICE_LUFS - i0
        # gain to VOICE_LUFS, then a peak limiter at 4x the rate (close to true peak) at VOICE_PEAK, so the programme stays
        # under TP_MAX after the AAC encode; it touches only the few loudest peaks
        lim = f"aresample={RATE * 4},alimiter=limit={10 ** (VOICE_PEAK / 20):.4f}:level=0:attack=1:release=40,aresample={RATE}"
        ff("-i", win(tmp), "-af", f"volume={g:.2f}dB,{lim}", "-c:a", "pcm_f32le", "-map_metadata", "-1", win(out))
        i1, tp1 = loudness(out)
        c.update(wav=out, len=c["dur"] / c["tempo"], lufs_in=i0, gain=g, lufs=i1, tp=tp1, at=table[n][0] + VOICE_LEAD)
    return info

def tone_events(table):
    """Where the run's HMI started a tone for an alert change: (time in the video, kind). From each capture's tones.jsonl
    (every oscillator the page started); one beep() call = the oscillators started in the same call. The sound-on press
    (logged in actions.jsonl) is not an alert and is left out; so are repeats while the same alert stays current (the
    page kept the previous scene's alert number across the restart of alertd, see docs/VIDEO_BUILD.md): one tone per
    tone-bearing alert change, matched to the alert number in the real /dev/kahuola reads."""
    pats = json.load(open(os.path.join(V, "tones", "tones.json")))
    kind_of = {tuple(round(f) for f in v["pattern"]["f"]): k for k, v in pats.items()}
    events, out = {}, []
    for n in range(1, 14):
        o = table[n][0]
        for seg in SHOTS[n]:
            if seg[0] != "cap": o += table[n][1] - table[n][0]; continue
            name, a, b = seg[1], seg[2], seg[3]
            if name not in events: events[name] = session_tones(name, kind_of)
            for t, k in events[name]:
                if a <= t < b: out.append((round(o + (t - a), 3), k, name, round(t, 2)))
            o += b - a
    return out

def session_tones(name, kind_of):
    d = os.path.join(CAP, name); f = os.path.join(d, "tones.jsonl")
    if not os.path.exists(f): return []
    t0 = json.load(open(os.path.join(d, "meta.json")))["t0"]
    calls = {}
    for l in open(f): e = json.loads(l); calls.setdefault(e["call"], []).append(e)
    taps = [json.loads(l) for l in open(os.path.join(d, "actions.jsonl"))]
    sound_on = [x["t"] for x in taps if "#sound" in x["js"]]
    reads = [json.loads(l) for l in open(os.path.join(d, "pane.jsonl"))]
    def alert_no(t):   # the alert number in the first real read at least 1.2 s after t (reads come once a second)
        for r in reads:
            if r["t"] >= t + 1.2 and "text" in r:
                m = re.search(r"alert\s+#(\d+)", r["text"]); return int(m.group(1)) if m else None
    res, last = [], None
    for call, os_ in sorted(calls.items()):
        k = kind_of.get(tuple(round(e["f"]) for e in sorted(os_, key=lambda e: e["start"])))
        if k is None: sys.exit(f"{name}: a tone at {call} matches no HMI pattern")
        t = min(e["start"] for e in os_) / 1000
        if any(abs(t - s) < 1.5 for s in sound_on): continue
        key = ("grey", t) if k == "grey" else alert_no(t)
        if key == last and k != "grey": continue
        last = key; res.append((t - t0, k))
    return res

def shot_table():
    t = open(os.path.join(ROOT, "docs", "VIDEO_SHOT_LIST.md"), encoding="utf-8").read()
    out = {}
    for m in re.finditer(r"^\| (\d+) \| (\d+):(\d\d)–(\d+):(\d\d) \|.*\| \[\d+\] \"(.*)\" \|\s*$", t, re.M):
        n, a, b = int(m.group(1)), int(m.group(2)) * 60 + int(m.group(3)), int(m.group(4)) * 60 + int(m.group(5))
        out[n] = (a, b, m.group(6))
    return out

def chunks(text, limit=84):
    """Caption chunks of at most two lines: split at sentence ends, then at ':' ';' ',' if still too long."""
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    out = []
    for p in parts:
        while len(p) > limit:
            cut = max((p.rfind(c, 0, limit) for c in (": ", "; ", ", ")), default=-1)
            if cut <= 0: cut = p.rfind(" ", 0, limit)
            out.append(p[:cut + 1].strip()); p = p[cut + 1:].strip()
        if p: out.append(p)
    merged = []
    for c in out:   # join very short pieces with the previous one when it still fits
        if merged and len(merged[-1]) + 1 + len(c) <= limit and (len(c) < 28 or len(merged[-1]) < 28): merged[-1] += " " + c
        else: merged.append(c)
    return merged

def words(s):
    return len(re.findall(r"[\w'’./-]+", s))

def srt_time(t):
    ms = int(round(t * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"

def session_video(name):
    """A constant-30-fps video of one capture, time 0 = capture start (frames held until the next one Chrome painted)."""
    d = os.path.join(CAP, name); meta = json.load(open(os.path.join(d, "meta.json")))
    fr = [json.loads(l) for l in open(os.path.join(d, "frames.jsonl"))]
    t0, t1 = meta["t0"], meta.get("t1", meta["t0"] + meta["seconds"])
    lines = []
    for i, f in enumerate(fr):
        start = t0 if i == 0 else f["ts"]
        end = fr[i + 1]["ts"] if i + 1 < len(fr) else t1
        lines += [f"file 'frames/{f['f']}'", f"duration {max(end - start, 0.001):.4f}"]
    lines.append(f"file 'frames/{fr[-1]['f']}'")
    lst = os.path.join(d, "concat.txt"); open(lst, "w").write("\n".join(lines) + "\n")
    out = os.path.join(WORK, f"{name}.mp4")
    if os.path.exists(out) and os.path.getmtime(out) > os.path.getmtime(os.path.join(d, "frames.jsonl")): return out   # up to date
    ff("-f", "concat", "-safe", "0", "-i", win(lst), "-fps_mode", "cfr", "-r", str(FPS), "-vf", "scale=1920:1080,format=yuv420p",
       "-c:v", "libx264", "-preset", "medium", "-crf", "14", win(out))
    return out

AUDIO_OUT = ["-c:a", "aac", "-b:a", "192k", "-ar", str(RATE), "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1",
             "-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact", "-metadata:s:v", "handler_name=",
             "-metadata:s:a", "handler_name=", "-movflags", "+faststart"]

def mix_audio(voice, tones, tone_db, total, out):
    """The programme: narration clips at their start times and the HMI tones at theirs, nothing else."""
    ins, fc, labs = [], [], []
    for n, c in sorted((voice or {}).items()):
        ins += ["-i", win(c["wav"])]; k = len(ins) // 2 - 1
        fc.append(f"[{k}:a]adelay=delays={int(round(c['at'] * 1000))}:all=1[a{k}]"); labs.append(f"[a{k}]")
    for t, kind, *_ in tones:
        ins += ["-i", win(os.path.join(V, "tones", f"{kind}.wav"))]; k = len(ins) // 2 - 1
        fc.append(f"[{k}:a]aresample={RATE},pan=stereo|c0=c0|c1=c0,volume={tone_db:.2f}dB,adelay=delays={int(round(t * 1000))}:all=1[a{k}]")
        labs.append(f"[a{k}]")
    base = len(labs)   # a silent base track of the full length, so the mix is exactly as long as the video
    ins += ["-f", "lavfi", "-t", str(total), "-i", f"anullsrc=r={RATE}:cl=stereo"]
    fc.append("".join(labs) + f"[{base}:a]amix=inputs={base + 1}:duration=longest:normalize=0,atrim=0:{total},apad=whole_dur={total}[out]")
    f = os.path.join(WORK, os.path.basename(out) + ".filter.txt"); open(f, "w").write(";\n".join(fc))
    ff(*ins, "-/filter_complex", win(f), "-map", "[out]", "-ar", str(RATE), "-c:a", "pcm_f32le", win(out))

def write_voice_report(voice, tones, tone_db, prog, fin):
    with open(os.path.join(V, "voice-report.txt"), "w", encoding="utf-8") as f:
        f.write("shot file    codec rate ch  raw_s  lead_s trail_s clip_s room_s tempo start_s peak_dBFS clipped in_LUFS gain_dB LUFS  TP_dBTP\n")
        for n, c in sorted(voice.items()):
            f.write(f"{n:4} {n:02}.mp3  {c['codec']:5} {c['rate']} {c['channels']}  {c['raw']:6.2f} {c['lead']:6.2f} {c['trail']:6.2f} "
                    f"{c['len']:6.2f} {c['room']:6.2f} {c['tempo']:5.3f} {c['at']:7.2f} {c['peak_db']:8.2f} {c['clipped']:7} "
                    f"{c['lufs_in']:7.1f} {c['gain']:7.2f} {c['lufs']:5.1f} {c['tp']:7.2f}\n")
        f.write(f"\ntones (HMI's own, rendered offline; gain {tone_db:+.2f} dB on the HMI's own level; loudest tone {TONE_BELOW_VOICE} LU "
                f"below the narration's {VOICE_LUFS} LUFS, momentary):\n")
        for t, k, name, ts in tones: f.write(f"  {t:7.2f} s  {k:8}  ({name} capture at {ts} s)\n")
        f.write(f"\nprogramme before level: {prog[0]:.1f} LUFS, {prog[1]:.2f} dBTP; gain {prog[2]:+.2f} dB\n")
        f.write(f"final file (AAC, measured from the MP4): {fin[0]:.1f} LUFS integrated, {fin[1]:.2f} dBTP true peak\n")

def main():
    os.makedirs(WORK, exist_ok=True)
    table = shot_table()
    assert sorted(table) == list(range(1, 14)), f"VIDEO_SHOT_LIST.md: expected shots 1-13, found {sorted(table)}"
    total = table[13][1]
    for n, segs in SHOTS.items():
        a, b, _ = table[n]
        got = sum(s[3] - s[2] for s in segs if s[0] == "cap") + sum(b - a for s in segs if s[0] == "card")
        assert abs(got - (b - a)) < 0.01, f"shot {n}: segments {got} s, shot list {b - a} s"

    voice = voice_clips(table)
    # 1. stills: cards and caption images, rendered by Chrome from the stage page with the project's fonts. With the
    #    narration, each caption starts with its words: chunks are split in proportion to their words and each boundary
    #    moves to the nearest pause in the clip (within 0.8 s).
    caps, stills = [], []
    for n in range(1, 14):
        a, b, text = table[n]
        cs = chunks(text); w = [words(c) for c in cs]
        if voice:
            v = voice[n]; t0, L = v["at"], v["len"]; bounds = [0.0]
            for i in range(1, len(cs)):
                est = L * sum(w[:i]) / sum(w)
                near = [p for p in v["pauses"] if abs(p - est) <= 0.8 and p > bounds[-1] + 0.5]
                bounds.append(min(near, key=lambda p: abs(p - est)) if near else est)
            bounds.append(L)
            for i, c in enumerate(cs):
                s0 = t0 + bounds[i] - (0.1 if i == 0 else 0); e0 = t0 + bounds[i + 1] - 0.05 if i + 1 < len(cs) else min(b - 0.05, t0 + L + 0.5)
                caps.append((round(s0, 3), round(e0, 3), c, n))
        else:
            span = (b - a) - 0.3; t = a + 0.15
            for i, c in enumerate(cs):
                d = span * w[i] / sum(w); caps.append((t, t + d - 0.05, c, n)); t += d
    stage = "http://localhost:8123/stage.html"
    from urllib.parse import quote
    for k, (s, e, c, n) in enumerate(caps):
        stills.append({"url": f"{stage}?mode=caption&text={quote(c)}", "out": win(os.path.join(WORK, f"cap{k:03}.png")), "transparent": True, "wait": 300})
    for card in ("title", "end"):
        stills.append({"url": f"{stage}?mode=card&card={card}", "out": win(os.path.join(WORK, f"card-{card}.png")), "wait": 800})
    json.dump(stills, open(os.path.join(WORK, "stills.json"), "w"))
    srv = subprocess.Popen([sys.executable, "-I", os.path.join(ROOT, "scripts", "video", "stage_server.py"), "--port", "8123"])
    try:
        import time; time.sleep(1.5); node(win(CAPJS), "stills", "--list", win(os.path.join(WORK, "stills.json")))
    finally:
        srv.terminate()

    # 1b. the HMI's tones, rendered offline from its own code (internal/video/tones/<kind>.wav, 0.25 peak as in the HMI)
    td = os.path.join(V, "tones"); os.makedirs(td, exist_ok=True)
    srv = subprocess.Popen([sys.executable, "-I", os.path.join(ROOT, "scripts", "video", "stage_server.py"), "--port", "8123"])
    try:
        import time; time.sleep(1.5); node(win(CAPJS), "tones", "--url", f"{stage.rsplit('/', 1)[0]}/tones.html", "--out", win(td))
    finally:
        srv.terminate()
    tones = tone_events(table)

    # 2. constant-frame-rate video of each real capture
    vids = {s: session_video(s) for s in sorted({seg[1] for segs in SHOTS.values() for seg in segs if seg[0] == "cap"})}

    # 3. one ffmpeg run: cut the shots, join them, burn in the captions, add a silent AAC track, strip metadata
    inputs = []
    for s, p in vids.items(): inputs += ["-i", win(p)]
    for card in ("title", "end"):
        a, b, _ = table[1 if card == "title" else 13]
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", str(b - a), "-i", win(os.path.join(WORK, f"card-{card}.png"))]
    for k in range(len(caps)): inputs += ["-i", win(os.path.join(WORK, f"cap{k:03}.png"))]
    order = [inputs[i + 1] for i in range(len(inputs)) if inputs[i] == "-i"]   # input number = position among the -i
    num = {p: k for k, p in enumerate(order)}
    fc, labels = [], []
    for n in range(1, 14):
        for j, seg in enumerate(SHOTS[n]):
            lab = f"s{n}_{j}"
            if seg[0] == "cap":
                src = num[win(vids[seg[1]])]
                fc.append(f"[{src}:v]trim=start={seg[2]}:end={seg[3]},setpts=PTS-STARTPTS,fps={FPS},format=yuv420p[{lab}]")
            else:
                src = num[win(os.path.join(WORK, f"card-{seg[1]}.png"))]; a, b, _ = table[n]; d = b - a
                fade = "fade=t=in:st=0:d=0.6" if seg[1] == "title" else f"fade=t=out:st={d - 0.8}:d=0.8"
                fc.append(f"[{src}:v]scale=1920:1080,fps={FPS},format=yuv420p,trim=duration={d},setpts=PTS-STARTPTS,{fade}[{lab}]")
            labels.append(f"[{lab}]")
    fc.append(f"{''.join(labels)}concat=n={len(labels)}:v=1:a=0[v0]")
    last = "v0"
    for k, (s, e, c, n) in enumerate(caps):
        src = num[win(os.path.join(WORK, f"cap{k:03}.png"))]
        fc.append(f"[{last}][{src}:v]overlay=0:0:enable='between(t,{s:.3f},{e:.3f})'[v{k + 1}]"); last = f"v{k + 1}"
    fc.append(f"[{last}]scale=out_range=tv,format=yuv420p[vout]")   # standard (limited) range; the JPEG frames are full range
    open(os.path.join(WORK, "filter.txt"), "w").write(";\n".join(fc))
    out = os.path.join(V, "kahuola-drive-draft.mp4")
    # audio of the draft: the alert tones alone, at the level they have in the final mix
    # one gain for all tones (they keep the HMI's relative levels), set by measurement: the loudest tone's momentary
    # loudness (EBU R128, 400 ms) sits TONE_BELOW_VOICE LU under the narration's target loudness
    tone_wav = os.path.join(WORK, "tones-track.wav"); mix_audio([], tones, 0.0, total, tone_wav)
    tone_db = (VOICE_LUFS - TONE_BELOW_VOICE) - max_momentary(tone_wav)
    mix_audio([], tones, tone_db, total, tone_wav)
    ff(*inputs, "-i", win(tone_wav),
       "-/filter_complex", win(os.path.join(WORK, "filter.txt")), "-map", "[vout]", "-map", f"{len(order)}:a",
       "-t", str(total), "-r", str(FPS), "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", "-color_range", "tv",
       *AUDIO_OUT, win(out))
    final = None
    if voice:
        prog = os.path.join(WORK, "programme.wav"); mix_audio(voice, tones, tone_db, total, prog)
        i, tp = loudness(prog); g = VOICE_LUFS - i
        if tp + g > TP_MAX - 0.5: sys.exit(f"programme true peak {tp + g:.2f} dBTP after the loudness gain: above the ceiling")
        prog2 = os.path.join(WORK, "programme-level.wav"); ff("-i", win(prog), "-af", f"volume={g:.2f}dB", "-c:a", "pcm_f32le", win(prog2))
        final = os.path.join(V, "kahuola-drive-final.mp4")
        ff("-i", win(out), "-i", win(prog2), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-t", str(total), *AUDIO_OUT, win(final))
        fi, ftp = loudness(final)
        if ftp > TP_MAX: sys.exit(f"final file true peak {ftp:.2f} dBTP, above {TP_MAX}")
        write_voice_report(voice, tones, tone_db, (i, tp, g), (fi, ftp))

    # 4. captions.srt (YouTube) and voice-script.txt (narration per shot, and how to mix a recorded voice in)
    with open(os.path.join(V, "captions.srt"), "w", encoding="utf-8") as f:
        for k, (s, e, c, n) in enumerate(caps, 1): f.write(f"{k}\n{srt_time(s)} --> {srt_time(e)}\n{c}\n\n")
    with open(os.path.join(V, "voice-script.txt"), "w", encoding="utf-8") as f:
        f.write("Kahu Ola Drive - narration per shot (2:50). The voice reads these words; the captions show the same words.\n"
                "Times: the shot, then (when the narration clips are in) when the voice speaks in kahuola-drive-final.mp4.\n\n")
        for n in range(1, 14):
            a, b, text = table[n]
            sp = f"   voice {voice[n]['at']:.1f}-{voice[n]['at'] + voice[n]['len']:.1f} s" if voice else ""
            f.write(f"Shot {n:2}  {a // 60}:{a % 60:02}-{b // 60}:{b % 60:02}  ({words(text)} words){sp}\n  {text}\n\n")
        f.write("The final file is built by scripts/video/make_video.py from internal/video/voice/01.mp3 ... 13.mp3 (one clip per\n"
                "shot). To use one recorded voice file instead (voice.wav or voice.m4a, starting at 0:00), mix it with the draft,\n"
                "whose sound is the alert tones alone (ffmpeg on Windows; the captions are in the picture and stay):\n\n"
                "  ffmpeg -i kahuola-drive-draft.mp4 -i voice.wav -filter_complex \"[1:a]aresample=48000,apad[v];[0:a][v]amix=inputs=2:"
                "duration=first:normalize=0[a]\" -map 0:v -map \"[a]\" -c:v copy -c:a aac -b:a 192k -map_metadata -1 -fflags +bitexact "
                "-movflags +faststart kahuola-drive-final.mp4\n")

    # 5. contact sheet: one frame every 2 s, and 2x2 review sheets
    fd = os.path.join(V, "frames"); shutil.rmtree(fd, ignore_errors=True); os.makedirs(os.path.join(fd, "sheets"))
    sheet_of = final or out
    ff("-i", win(sheet_of), "-vf", "fps=1/2", "-q:v", "3", win(os.path.join(fd, "f%03d.jpg")))
    for k, f in enumerate(sorted(x for x in os.listdir(fd) if x.endswith(".jpg"))):
        os.rename(os.path.join(fd, f), os.path.join(fd, f"t{(k) * 2:03}s.jpg"))
    ff("-i", win(sheet_of), "-vf", "fps=1/2,scale=960:540,tile=2x2", "-q:v", "3", win(os.path.join(fd, "sheets", "sheet%02d.jpg")))
    print(f"wrote {out}{' and ' + final if final else ''}; {len(caps)} captions; {len(tones)} tones")

if __name__ == "__main__":
    main()
