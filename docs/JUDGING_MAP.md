# Judging map — Kahu Ola Drive, QNX Global Hackathon (2026-12-05)

**Source:** the hackathon's Official Rules, <https://qnx.devpost.com/rules>, as saved from a browser on 2026-12-05 (a
private copy is kept outside the public export). Section numbers (§) below refer to that page. The Overview and
Resources pages (<https://qnx.devpost.com/>, <https://qnx.devpost.com/resources>) were not available as text when this
map was written. Anything they add (for example tutorial format guidance) is **not covered yet**; check them before
submitting. Where the Overview and the Rules differ, the Rules prevail (§11).

**Rule for this map:** no new product features. Every change below is to `docs/DEVPOST.md`, `docs/VIDEO_SHOT_LIST.md`
or `docs/TUTORIAL.md`, or is an owner action.

## Key facts (§1, §4, §6, §8)

| Item | What the rules say | For us |
|---|---|---|
| Deadline | Submissions close December 15, 2026, 2:00 pm Eastern Time (shown on the page as 9:00 am HST) (§1) | Submit by 15 December 2026, 9:00 am in Hawaii |
| Judging | January 15–29, 2027; public voting in the same period; winners on or around February 4, 2027 (§1) | The repository and the video must stay public and working until judging ends (§4 "Testing") |
| What to create | "a working software project that runs on or targets QNX 8.0 (QNX Everywhere)", on any target QNX supports, "including QEMU" (§4) | Fits: six C services on QNX 8.0 in QEMU |
| New project | Created between November 2, 2026 and December 15, 2026, or significantly updated in that period (§4) | Started on 30 November 2026 (SETUP.md log); say so in the description. Worker (checked 2026-12-05 in the private repository's history, 197 commits): the first commit is dated 2026-12-01 and every file under `worker/` was first added between 2026-12-01 and 2026-12-05; `worker/src` imports only its own files and has no runtime dependency (wrangler is a development tool, `package-lock.json` is npm's record of it); `worker/fixtures/` holds recorded public source data (NOTICE). Git cannot show how files were written before their first commit, and the public export has a single commit, so the description makes no "no code reused" claim |
| Category | Select exactly one of five (§4) | **Automotive & Mobility**: "software-defined vehicle and other mobility applications" |
| Bonus prizes | Best Codelab/Tutorial and Best Use of QNX-specific Technologies, open to every eligible submission (§6, §8) | Aim at both, but only one can be won: "one (1) Overall prize, one (1) Bonus prize, and one (1) Community Choice prize" (§8) |
| Judging | Stage One pass/fail: fits the theme and "reasonably applies the required APIs/SDKs". Stage Two: four equally weighted criteria (§6) | Ties go to the higher score in the first criterion, Technological Implementation (§6 "Tie Breaking") |
| Judges may not run it | "Judges are not required to test the Project and may choose to judge based solely on the text description, images, and video" (§4 "Testing") | The description, images and video must carry the whole case |

## Required submission items (§4 "Submission Requirements")

| # | Requirement (quoted or close to the rules) | What we have | Gap | Smallest change |
|---|---|---|---|---|
| R1 | Public repository on GitHub, GitLab or Bitbucket, with all source, assets and instructions; open source licence file "detectable and visible at the top of the repository page (in the About section)" | `scripts/export_public.sh` makes a one-commit public tree; `LICENSE` is the verbatim Apache-2.0 text, which GitHub detects | Repository decided: https://github.com/kahuola/kahuola-drive (organization "kahuola"); the export is pushed there before submitting | **Owner action:** push the export (`git remote add origin https://github.com/kahuola/kahuola-drive.git && git push -u origin main` in the export folder); check that "Apache-2.0" shows in About. DEVPOST: repository field filled |
| R2 | The repository "must show that the project genuinely builds for or runs on QNX 8.0, not merely that QNX 8.0 is named in the README" | `target/Makefile` (qcc), QNX APIs in `kahuolafs.c`, `alertd.c`, `ksupervisor.c`; the C tests run on the target | Not pointed out in one place | DEVPOST: new section "Evidence of QNX use" with files and functions (also R8) |
| R3 | Select one category | — | — | DEVPOST: state "Category: Automotive & Mobility" in the submission block |
| R4 | Build and run instructions "specifying the QNX version, the target (hardware or QEMU), and the toolchain used" | README §3, SETUP, TUTORIAL steps 1–2 | Version, target and toolchain are not stated together | TUTORIAL: a "Before you start" box. DEVPOST: a short "Build and run on QNX 8.0" section. Both state QNX SDP 8.0, the QNX 8.0.0 Quick Start image for QEMU (x86_64), `qcc` with GCC 12.2.0 (`gcc_ntox86_64`), and an Ubuntu 24.04 host (WSL2 works) |
| R5 | A text description of features and functionality | `docs/DEVPOST.md` | — | Keep; changes below |
| R6 | Demo video: "less than three (3) minutes"; "footage that shows the Project functioning on the device for which it was built"; public on YouTube; no third-party trademarks or copyrighted music without permission | `docs/VIDEO_SHOT_LIST.md`, 13 shots, ends at 2:50: QNX proof (`uname -a`, `pidin`), the QNX run, then the site (https://demo.kahuola.org) | — | Done: public on YouTube, https://youtu.be/ZpfgO7JSEbA (2:50); linked in docs/DEVPOST.md and on the site (site/config.json) |
| R7 | Best Codelab/Tutorial: the URL of "a codelab or tutorial authored during the Submission Period that teaches the reader how to perform a task on or for QNX 8.0" | `docs/TUTORIAL.md`, written in December 2026, eight steps on QNX 8.0 | Still marked "Draft"; it does not say when it was written or which QNX tasks it teaches | TUTORIAL: date line and a "what you will learn on QNX 8.0" list; DEVPOST: tutorial URL in the submission block |
| R8 | Evidence of QNX use: "Entrants should identify the relevant files, functions, output, or demonstration in their submission description so that reviewers can verify the QNX connection" | Spread over DEVPOST "How we built it" | Files and functions not named | DEVPOST: the "Evidence of QNX use" section (R2) |
| R9 | English, or an English translation of all materials (§4 "Language Requirements") | All in English; the HMI also has French and Spanish | — | — |
| R10 | Third-party SDKs, APIs and data used with authorisation (§4 "Third Party Integrations"); open source used per its licence (§4 "Intellectual Property") | `NOTICE` lists every data source, font and basemap with its licence | — | — |
| R11 | Project free to test until judging ends (§4 "Testing") | Open source; the replay site needs no QNX; the "Try it live" page (`/live/`) lets anyone test the decision code with live data for any place in the US and Canada | — (both pages deployed at `demo.kahuola.org` and the Worker at `hazards.kahuola.org`, 2026-12-05; checked: headers, the replay calls no other host, the live page calls only `hazards.kahuola.org`) | Done: DEVPOST links https://demo.kahuola.org ("Try it without QNX") and https://demo.kahuola.org/live/ ("Try it live"); the two pages link to each other |

## Judging criteria (§6, Stage Two, equally weighted)

| Criterion (rules wording, shortened) | What we already show | Gap | Smallest change |
|---|---|---|---|
| **Technological Implementation:** "How well is the project built, and how effectively does it use QNX 8.0? … a working, non-trivial implementation that genuinely builds for or runs on QNX" | Six services; a resource manager with ionotify; SCHED_FIFO alert path; supervisor with heartbeats; about 2,000 C checks on host and target; fuzzing; fault matrix (18 cases); supervisor cases S1–S8 | Judges must find the QNX parts themselves; this criterion also breaks ties | DEVPOST: "Evidence of QNX use" (files, functions, what to look at in the video). VIDEO: the `pidin` shot (alertd at priority 63, FIFO; services waiting in RECEIVE) |
| **Design:** "a complete, coherent product experience not just a technical proof of concept" | Calm screen states (pill, card, panel, grey "cannot confirm"), EN/FR/ES, recommended routes, "What we monitor", a replay site, and a "Try it live" page where judges choose any place and see the real screen with live data (decision code compiled unchanged to WebAssembly; clearly labelled as not the QNX system) | The description lists screen states but never shows the whole experience | DEVPOST: a "Try it" line (video, replay site, live page, tutorial); a submission checklist item for gallery images (one per screen state). VIDEO: unchanged story, tighter timing |
| **Potential Impact:** "a credible, specific case for solving a real problem in a market QNX serves … and … why a “real-time” foundation like QNX is the right choice" | Inspiration names the problem (public hazard data spread over many feeds, delays, false comfort) | No "why QNX" argument; no named market | DEVPOST: a "Why QNX" paragraph. Market: in-vehicle software, where QNX already runs. Reasons: the alert path keeps its priority under load (SCHED_FIFO, shown with a CPU hog); services are isolated processes that restart alone; state is a device any process can read. Wording rule: QNX's features are described concretely; our system is never called "real-time" |
| **Innovation & AI Creativity:** "a creative, non-obvious use of QNX and … genuine understanding of the problem space" | `cat` the whole car state from `/dev/kahuola`; "unknown is never shown as safe"; direction-aware rules after turning back; privacy by 1° tiles | Not stated as innovation. The rules do not define "AI Creativity"; the product uses no AI | DEVPOST: under "Accomplishments", name the non-obvious QNX use (the resource manager as the car's single source of truth). Say plainly that the alert decisions use documented, deterministic rules and no machine learning, as a safety choice. Whether to mention AI-assisted development is an owner decision (below) |

## Target categories

| Category | What we already show | Gap | Smallest change |
|---|---|---|---|
| **Automotive & Mobility** (§4 category; §8 "Best of", $4,000, and Runner-Up, $2,000) | A driver hazard alert system for a car computer: simulated drive, real past wildfire, car screen | The rules' words "software-defined vehicle" are not used | DEVPOST: the category line in the submission block; tagline stays. "Why QNX" names the in-vehicle market |
| **Best use of QNX-specific Technologies** (§6 bonus, $3,500): "native message passing, resource managers, microkernel architecture, startup and boot customization, “real-time” services, and security policies" | Resource manager `/dev/kahuola` with ionotify; alertd at SCHED_FIFO; ksupervisor heartbeats and restarts | Message passing and the microkernel are used but never named; startup/boot customisation and security policies are not used (E10: services do not start at boot, by design; non-root services planned after the hackathon) | DEVPOST and TUTORIAL step 4: say that each open, read and write on `/dev/kahuola` reaches kahuolafs as a QNX message. TUTORIAL step 6: each service is a separate process on the microkernel, so one crash cannot corrupt another. VIDEO: `pidin` shows the services in RECEIVE. Do not claim boot customisation or security policies |
| **Best Codelab / Tutorial** (§6 bonus, $3,500): a tutorial "authored during the Submission Period that teaches the reader how to perform a task on or for QNX 8.0"; judged on the same criteria | `docs/TUTORIAL.md`: set up QNX 8.0 in QEMU, cross-compile with qcc, HTTPS with libcurl, a resource manager with ionotify, SCHED_FIFO, supervision, a WebSocket bridge | "Draft" status; no version/toolchain box; no list of QNX tasks learned; screenshots still to do | TUTORIAL: "Before you start" box (R4); date and "what you will learn on QNX 8.0" list; message passing and microkernel sentences; to-do list updated (screenshots stay an owner task) |

## Submission roles (decided 2026-12-05)

- **Submitting on Devpost:** the owner (team lead) submits the project, as the team's submitter, and pushes the public
  export to https://github.com/kahuola/kahuola-drive.
- **Claude Code:** prepares files and commits in the private repository only; it does not push, deploy or submit.

## Owner decisions raised by the rules (not applied)

1. **Public repository (R1):** the rules require a public GitHub, GitLab or Bitbucket repository. That reverses the
   decision "no remote, no push" for the export, at submission time.
2. **AI-assisted development:** one criterion is named "Innovation & AI Creativity". The product uses no AI. The
   repository's commits record AI-assisted development in Co-Authored-By lines, and so does the export's single commit.
   **Decided 2026-12-05:** stated plainly in DEVPOST "How we built it", in the owner's exact wording: "Developed with AI
   coding assistance (Claude Code). The product uses deterministic, rule-based logic: no AI model makes alert or safety
   decisions." The Rules have no clause on entrants' use of AI
   tools; the closest is §4 "Intellectual Property" on technical assistance and ownership.
3. **Names and likeness:** the Sponsor and Devpost may use "the name, likeness, voice and image of all individuals
   contributing" in promotion, for three years (§7, §10). The repository says "the team"; Devpost profiles show names.
4. **QNX licence:** the rules point entrants to free QNX SDP 8.0 access through QNX Everywhere (§4). That answers part of
   DEVPOST's open question "prize vs non-commercial use". It is not a reading of the licence itself; the other points
   (benchmarks, PLMS) stay as they are: no timing figures, PLMS only as a stub.
5. **Images:** judges may judge from "the text description, images, and video" alone (§4). Choose the gallery images
   (one per screen state, labelled recording / simulated drive) when filling in the form.
