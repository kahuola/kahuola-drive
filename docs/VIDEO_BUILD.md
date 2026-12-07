# How the submission video was built (2026-12-06)

The video follows [VIDEO_SHOT_LIST.md](VIDEO_SHOT_LIST.md): 13 shots, 2:50, 1920×1080, 30 fps, H.264 with AAC stereo
sound. The sound is the narration and the product's alert tones, and nothing else (no music). The narration is burned in
as captions; `captions.srt` is the same text for YouTube. The video and sound files are kept in `internal/video/` (not
in the repository). The scripts that made them are in `scripts/video/`.

## What is real and what is a card

| Shots | What it is | How it was made |
|---|---|---|
| 1, 13 | Title and end cards | HTML pages in the project's fonts (Barlow) and colours, filmed as stills. |
| 2 | The public site, https://demo.kahuola.org | Filmed live in headless Chrome: the page, then the architecture diagram, sized to fit the view whole. Before the zoom on the QNX box, everything not wholly inside that box fades out, so no word is ever cut by the edge of the frame. |
| 3 | Terminal on the QNX target | Real output of `ssh qnx uname -a` and `ssh qnx pidin -p alertd` / `-p kahuolafs`, taken while the US scene was running. It is shown typed out in a plain terminal-style page with the prompt `demo $`. |
| 4–7 | US scene (Chelan Hills Fire) | Real capture: the HMI at `localhost:8080`, driven by the QNX 8.0 target in QEMU through `target/scripts/demo.sh stop` and then `demo.sh us`, filmed while it ran. |
| 8–11 | Canada scene, then the resilience steps | Real capture of `demo.sh ca`, with French on screen, the EN/FR/ES switch, `unplug`, `kill-riskd`, `plug` and "What we monitor". |
| 12 | The site, replay and then `/live/` (Kelowna, BC) | Filmed live in the same headless Chrome. "Continue" is tapped on the car screen's start-up notice, and the page's own notice (prototype, runs in your browser, not the QNX system) stays in view. |

On the right of the HMI is the `/dev/kahuola` pane. The stage server read `ssh qnx cat /dev/kahuola` once a second during
the same run and formatted the reads with `target/scripts/demo_pane.py`. Every read is logged with its time
(`pane.jsonl`), and every tap the script made in the HMI is logged too (`actions.jsonl`). No alert state was drawn by
hand. The footage was only cut and trimmed to fit the shot times, never sped up. The drive itself is time-compressed by
the demo, as the strip under the HMI says.

The US run starts with `demo.sh stop`. Without it, the previous supervisor's last "stopped" status can reach
`/dev/kahuola` after the new supervisor's first "running" status. It then stays in the pane until the next status
update, which comes after the quiet start.

Under the HMI, a strip says where the footage comes from: "Captured from QNX 8.0 running in QEMU, (date) · Prototype — not
for real driving decisions", and the scene's event line. Where an address is shown, it sits in a plain strip holding only
that address; no browser chrome is shown.

## Sound

**Narration.** The narration is a synthetic voice, made by the team with a text-to-speech tool from the script in the
shot list (one clip per shot, read word for word). Each clip is trimmed of silence at both ends. It starts 0.3 s into its
shot and ends at least 0.2 s before the shot ends; every clip fitted, so none was sped up. Each clip is set to the same
loudness (−16 LUFS), and a peak limiter keeps the programme below −1 dBTP.

**Alert tones.** The alert tones are the product's own sound. Headless capture has no audio, so they were added in the
edit. During the capture, the HMI's sound was switched on and every tone the page started was logged with its time
(`tones.jsonl`). The tones were then rendered offline in headless Chrome from the HMI's own code:
- `AMB_TONES` comes from `target/web/src/ambient.js`;
- `beep()` is copied unchanged from `target/web/src/app.js` and run on an `OfflineAudioContext`.

Each tone is placed where the run logged a tone-bearing alert change: WATCH, WARNING and EVACUATE in the US scene, and
WARNING and the grey "cannot confirm" screen in the Canada scene.

In the Canada run, the page was opened while the previous scene was still running. When `demo.sh ca` restarted alertd,
the alert numbers started again from 1, but the page kept the previous scene's number. It therefore repeated the tone on
every update while the same alert stayed current. This defect was found during the recording and fixed afterwards in
commit 997844c (alertd keeps or renews its numbering with an epoch, and the page plays a tone once per alert; tests in
`target/web/tests/tones.test.mjs`). The footage predates the fix, so only the first tone of each alert change is used. The sound-on press, which plays
one tone itself, is left out.

The tones sit about 6 LU below the narration, so they stay audible where they overlap it. The draft file
(`kahuola-drive-draft.mp4`) has the tones alone; the final file (`kahuola-drive-final.mp4`) adds the narration.

## The pieces

- `scripts/video/record.sh us|ca|shot3|site2|site12|all`: runs one capture session. It needs the target running in QEMU
  (`demo.sh preflight` passes) and Chrome and Node.js on Windows.
- `scripts/video/capture.mjs`: drives headless Chrome over the DevTools protocol. Viewport 1920×1080, a fresh temporary
  profile, screencast frames with their times, and a log of the tones the page starts. `capture.mjs tones` renders the
  HMI's tones offline.
- `scripts/video/stage_server.py` and `scripts/video/stage/`: the stage page. It lays out the HMI and the pane, the site
  with its address strip, the terminal page, the cards and the captions. `stage/tones.html` is the offline tone render.
- `scripts/video/make_video.py`: cuts the captures to the shot times in VIDEO_SHOT_LIST.md, overlays the captions (timed
  to the voice), places the tones, checks and levels the narration clips (`internal/video/voice/01.mp3` … `13.mp3`) and
  mixes them. It writes the MP4s with their metadata stripped, plus `captions.srt`, `voice-script.txt`,
  `voice-report.txt` (per clip: length, silence, peaks, loudness, start time) and a contact sheet (one frame every
  2 seconds in `internal/video/frames/`). It needs ffmpeg on the PATH.
- `scripts/video/frame_at.py`: finds the captured frame at a given time, for checking cuts.

## Privacy

No frame shows an e-mail address, a personal name, the PC's name or user name, a path on the PC, or a `workers.dev`
address. The file's metadata holds no title, author or path, and no tag from the voice files. After every build, check
the contact sheet and the file's metadata again.
