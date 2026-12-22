# SRI — AI Music Creation Studio

SRI is a music production environment (DAW) that adds AI music deconstruction: import a song, find its instruments, separate its layers, rearrange them on independent tracks, mix, and export.

> **Status: Phases 1–2 working; Phase 3 (AI stem separation) working as an experimental feature; built-in instruments with a beat grid and piano roll (pulled forward from Phase 6).** Separation is built in: one click runs Demucs v4 inside the browser, with nothing to install (an optional Python worker is faster). Its quality has not yet been measured on the MUSDB18-HQ benchmark, so it is labelled *Beta*. Instrument recognition and later features are **planned**, and the app labels them that way. See [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## What works today

| Capability | State | Notes |
|---|---|---|
| Dashboard, project browser, autosave, reopen | ✅ | IndexedDB in the webview; project folder + SQLite comes with the native shell |
| Import WAV / MP3 / FLAC / OGG / M4A (picker, multi-file, drag-and-drop) | ✅ | Format found from the file's first bytes, SHA-256 kept, original bytes stored unmodified |
| Real multi-resolution waveform | ✅ | Computed from decoded samples, never placeholder data |
| Multitrack timeline: move (also across tracks), trim, split, duplicate, copy/cut/paste, delete, undo/redo, lock | ✅ | Non-destructive: clips only reference source audio |
| Track gain / pan / mute / solo | ✅ | |
| Playback, meters | ✅ (dev engine) | Web Audio *development* engine; native JUCE engine planned |
| Export WAV 16-bit (TPDF dither) / 24-bit / 32-bit float, mono/stereo, full mix or aligned stems | ✅ | Clipping is reported, not hidden |
| MP3/FLAC/AAC/OGG/AIFF export, other export sample rates | ⏳ Phase 6 | Needs the FFmpeg + resampler pipeline. Not offered in the UI |
| AIFF / WMA / MIDI import | ⏳ | Native FFmpeg decoder (AIFF/WMA), MIDI importer (Phase 6) |
| Range editing, multi-select, join, fades, loop, markers, tempo grid (Phase 2) | ✅ | See the shortcuts below |
| AI stem separation: vocals, drums, bass, other, instrumental (Phase 3) | 🧪 Beta | Demucs v4 (`htdemucs`) built in: runs in the browser (ONNX Runtime Web, ADR 0006), one press of **Separate stems** on a clip. Optional local Python worker for speed and GPUs. Background jobs with progress and cancel, stems on synchronised tracks with provenance and a quality estimate |
| Project tabs: several projects open side by side; copy/paste clips and stems between them | ✅ | Tabs across the top of the Studio. Pasted stems keep their link to the original song |
| Microphone recording onto a new vocal track | ✅ | Red button or **R**. Plays the song while you sing if “Play while recording” is on (use headphones). The claude.ai viewer may block the microphone; it works when SRI runs on your computer |
| Built-in instruments: 2 drum kits, basses, keys, organ, pad, lead, strings, brass, pluck, bell, marimba | ✅ | **Instruments** page or the **Instrument** button in the Studio. Beat grid and piano roll with key/scale shading and one-click chords, 10 starter patterns, loop preview. All sounds are synthesised by SRI (ADR 0007) |
| Instrument recognition, single-instrument separation, sample library, mixer FX, MIDI files | ⏳ Phases 4–6 | Shown as *Planned* |

## Repository layout

```
sri/
├── desktop/            React + TypeScript UI (Vite). Becomes the Tauri desktop frontend.
│   ├── src/core/       Pure project model, timeline ops, renderer, WAV codec, peaks (unit-tested)
│   ├── src/engine/     AudioEngine interface + Web Audio dev engine
│   ├── src/import/     Import pipeline
│   ├── src/storage/    Local persistence
│   ├── src/pages/      Home (dashboard), Projects, Arrangement Studio, Settings, Planned
│   ├── public/art/     Robot crew artwork (generated with Canva)
│   └── e2e/            Playwright smoke test + fixtures
├── ai/                 Python AI worker (FastAPI + PyTorch + Demucs), runs locally on 127.0.0.1
│   ├── sri_ai/         models (registry/router), separate, jobs, server, evaluate, synth
│   ├── tests/          pytest (fast tests use a stand-in model; one test runs the real model)
│   └── reports/        evaluation reports per model version
├── core/               Rust crate `sri-core`: shared manifest + timeline ops (desktop + Android)
└── docs/adr/           Architecture decision records
```

## Quick start (Windows 11 / macOS / Linux)

Requirements: Node.js 20+ (22 recommended). Rust is needed only for `core/`.

```bash
cd sri/desktop
npm install
npm run dev          # http://localhost:1420
npm test             # unit + contract tests (Vitest)
npm run build        # typecheck + production bundle

cd ../core
cargo test           # Rust core tests (incl. cross-language manifest contract)
```

End-to-end smoke test (needs Playwright with Chromium installed: `npm i -D playwright && npx playwright install chromium`):

```bash
cd sri/desktop
npm run dev &                       # keep running
node e2e/smoke.mjs                  # imports, edits, exports, reloads, plays
```

### Built-in separation model

The app loads the model from `desktop/public/models/htdemucs/` (about 121 MB of JSON parts with SHA-256 checks). These files are build output, not in git. Make them once with the AI venv (see below):

```bash
cd sri/ai && .venv/bin/python -m sri_ai.export_onnx --out ../desktop/public/models/htdemucs --check
```

Without them, AI Tools says the built-in model is missing; the hosted app always has them. End-to-end test: `node e2e/phase3-builtin.mjs` (needs the dev server; compares the browser's stems with PyTorch).

### AI worker (optional, faster stem separation)

Requirements: Python 3.10+. About 1 GB of disk for CPU PyTorch, plus 80 MB for the model on first use.

```bash
cd sri/ai
python -m venv .venv
.venv\Scripts\activate                      # macOS/Linux: source .venv/bin/activate
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements-dev.txt
pip install demucs==4.1.0 --no-deps
python -m sri_ai.server                     # http://127.0.0.1:8765, audio never leaves this computer
python -m pytest                            # worker tests
```

With an NVIDIA GPU, install the CUDA build of PyTorch instead; the worker uses the GPU automatically. In the app, open **AI Tools** and choose **Local AI worker** as the engine. End-to-end test: `node e2e/phase3.mjs` (starts the worker itself).

The hosted web preview may not be allowed to reach a worker on your computer; the built-in engine works there.

Use Chrome or Edge (Chromium) for development: they decode MP3, FLAC, OGG and AAC. Tauri on Windows uses WebView2, which is Chromium too.

## Keyboard shortcuts (Arrangement Studio)

| Key | Action |
|---|---|
| Space | Play / pause |
| S | Split at range edges, or selected clips at the playhead |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy / cut / paste (clips or range) at the playhead, or just after the clips already there. The playhead moves past the paste, so repeated Ctrl+V lays copies end to end. Works between project tabs: copy stems in one song's tab, switch tabs, paste |
| R | Record from the microphone onto a new vocal track (press again or Space to stop) |
| Right-click a clip or track | Copy, Cut, Paste here (at the mouse), Duplicate, Split, Delete; for instrument clips Edit notes and Repeat |
| Ctrl+D | Duplicate selection |
| Ctrl+A | Select all clips |
| J | Join contiguous clips |
| L | Loop from selection / toggle loop |
| M | Add marker at playhead |
| [ / ] | Previous / next marker |
| Delete / Backspace | Delete selection or range |
| Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) | Undo / redo |
| Home | Playhead to start |
| + / − , Ctrl+wheel | Zoom (wheel zooms at the cursor) |
| Alt+wheel | Track height |
| Shift+drag on ruler | Set loop region |
| Shift+click | Add a clip to the selection |
| Alt while dragging | Bypass snap |

Phase 2 e2e: `node e2e/phase2.mjs` (with the dev server running).

### Note editor (instrument tracks)
Beat grid: click a square to add a hit, click again to remove it, drag to paint. Piano roll: click to add a note (or a chord, see **Click adds**), drag right while adding to make it longer, drag a note to move it, drag its right edge to resize, click it to remove it. Shift+click = accent, Alt+click = soft. **Play loop** previews the pattern while you edit. e2e: `node e2e/instruments.mjs`.

## Artwork

The robot crew (hero, card art, eight avatars) was generated with Canva's AI image generator for this project. The files in `public/art/` are upscaled **previews**: this build environment could not download Canva's full-resolution files. To swap in full resolution, open each image in Canva (media IDs are in `public/art/CREDITS.md`), download it, and replace the file with the same name.

## Documentation

[PRD](PRD.md) · [Architecture](ARCHITECTURE.md) · [Roadmap](DEVELOPMENT_ROADMAP.md) · [Database](DATABASE_SCHEMA.md) · [Audio engine](AUDIO_ENGINE_SPEC.md) · [AI engine](AI_ENGINE_SPEC.md) · [Import/Export](IMPORT_EXPORT_SPEC.md) · [Testing](TESTING_STRATEGY.md) · [Contributing](CONTRIBUTING.md) · [CLAUDE.md](CLAUDE.md) · [AGENTS.md](AGENTS.md)
