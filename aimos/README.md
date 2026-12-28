# AIMOS

One pipeline, two channels: engineering **YouTube Shorts**, and **Instagram Reels** by a clearly labelled AI presenter
with affiliate links. It is built so that nothing in it can charge you: there is no code for any paid AI service.

    topic > your note > script > fact check > video > quality gate > your approval > schedule > live > numbers

Setup is in [docs/SETUP.md](docs/SETUP.md). Platform rules and what is still unverified: [docs/PLATFORM-RULES.md](docs/PLATFORM-RULES.md).

## Your 15 minutes a day

Run `uv run aimos run` and leave the window open. Your browser opens the dashboard: watch finished videos, approve them,
answer topics, see the calendar and numbers. It is served from your PC to your PC only, through a private link that
changes at every start.

On your phone, use Telegram: you get topics to answer with one sentence, then finished
videos with Approve, Fix and Reject buttons. Everything also works from the
command line: `aimos --help`.

## What does the work

| Agent | File | How it works |
|---|---|---|
| Niche Scout | `engine/scout.py` | Free YouTube Data API: views, channel sizes, crowding |
| Product Scout | `engine/products.py` | Ranks fact sheets you enter. Does not scrape shops |
| Script Writer | `engine/writer.py` | The `write-script` skill in your Claude Code (default), or a local Ollama model |
| Fact Checker | `engine/checker.py` | Opens every source and looks for the exact quoted words; two websites per claim |
| Producer | `engine/producer.py`, `video/` | Local voice, original synthesised music, Remotion animation, FFmpeg |
| Quality Gate | `engine/gate.py` | Fixed rules: similarity, banned topics, disclosure, length, loudness |
| Publisher | `engine/publisher.py` | Manual export folder, or the official APIs |
| Analyst | `engine/analyst.py` | Views, retention, sales CSV, weekly report |

The order of work is plain code in `engine/pipeline.py`, not an AI manager.

## Safety

- `dry_run: true` is the default. Approved videos are saved to `export/` for you to post by hand.
- Your approval covers one exact file and caption. If anything changes, it will not be posted.
- `/pause` stops all posting.
- An interrupted upload resumes, or stops and asks you. It is never blindly repeated.
- Sign-in happens on Google's and Meta's own pages. Tokens are encrypted; `aimos disconnect` revokes them.

## Free, with conditions

- **Remotion** is free for individuals and companies of up to 3 people. Larger companies need a licence.
- **The listener** (`engine/listen.py`) runs sherpa-onnx (Apache-2.0) with NVIDIA's parakeet-tdt-0.6b-v2 speech model (CC-BY-4.0). It times captions, picture cuts and sounds to the real voice and checks that every word in a finished story can be understood. Install: `uv sync --extra voice --extra listen`, then `aimos setup-listener` (480 MB, free).
- **Kokoro, Ollama, FFmpeg, espeak-ng** run on your PC. They need disk space and electricity, not payment.
- **YouTube, Instagram and Telegram** APIs have free limits; the engine stays inside YouTube's daily quota.
- **Claude Code** is optional and uses the plan you already have, within its limits.

## Tests

    uv run pytest            # about 5 seconds
    uv run pytest -m slow    # renders a real video, about 2 minutes

Not tested yet: Windows and the live YouTube, Instagram and Telegram services (simulated in
tests). The scripts in `samples/` show the drawing format. Their sources have not been checked against the live pages.

## Who Survives? battle videos

`uv run aimos battle-video 3` makes round 3: four characters, hammers, crushers, lasers, bombs and saws, real physics, one survivor.
It takes about a minute, costs nothing and never changes the result; exits play in slow motion. It is not yet connected to the approval and
publishing steps.

### The 30-day plan

Sixty 3D videos: three knockout cups with all 16 fighters, and a friendly country battle in every group of four videos. A scheduled cloud session runs these steps:

1. `./cloud.sh` prepares a fresh machine and checks that it can push.
2. `uv run aimos next-battle FOLDER` makes the next video, `sheet.png` to check it, and `request.json`.
3. YouTube opens an upload address through the owner's own connection, using `request.json`.
4. `uv run aimos send-battle FOLDER ADDRESS` uploads the video and writes `published/log.json`, which is then pushed.

The log decides what comes next. A video that is in it is never posted again, and posts are at least 2 hours apart.

### Stories in 3D

`engine/story.py` turns a script from `stories/` into a narrated Short: voice, monster voice, music, sound effects and captions, drawn by `stage/story.js`. `stories/GUIDE.md` explains how to write one.
From 29 December 2026 the channel posts two new stories a day. They replace the duels, which stop after duel 4.

### Weapon Duel in 3D 

`engine/duel.py` simulates the fight and `stage/` draws it with Three.js (MIT licence). Run `npm install` in `stage/` once; it also needs Playwright with Chromium.
It has all 16 fighters, each with a weapon, and four arenas (lava, ice, swamp, neon). `node render.cjs duel.json OUT -1` draws the line-up.
