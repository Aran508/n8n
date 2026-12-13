# SRI — AI Music Creation Studio

SRI is a music production environment (DAW) that adds AI music deconstruction: import a song, find its instruments, separate its layers, rearrange them on independent tracks, mix, and export.

> **Status: Phase 1 (Foundation): working, with known limits.** AI features (separation, instrument recognition) are **planned** and the app labels them that way. See [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## What works today (Phase 1)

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
| Stem separation, instrument recognition, sample library, mixer FX | ⏳ Phases 3–6 | Shown as *Planned* |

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

Use Chrome or Edge (Chromium) for development: they decode MP3, FLAC, OGG and AAC. Tauri on Windows uses WebView2, which is Chromium too.

## Keyboard shortcuts (Arrangement Studio)

| Key | Action |
|---|---|
| Space | Play / pause |
| S | Split at range edges, or selected clips at the playhead |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy / cut / paste (clips or range) at the playhead |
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

## Artwork

The robot crew (hero, card art, eight avatars) was generated with Canva's AI image generator for this project. The files in `public/art/` are upscaled **previews**: this build environment could not download Canva's full-resolution files. To swap in full resolution, open each image in Canva (media IDs are in `public/art/CREDITS.md`), download it, and replace the file with the same name.

## Documentation

[PRD](PRD.md) · [Architecture](ARCHITECTURE.md) · [Roadmap](DEVELOPMENT_ROADMAP.md) · [Database](DATABASE_SCHEMA.md) · [Audio engine](AUDIO_ENGINE_SPEC.md) · [AI engine](AI_ENGINE_SPEC.md) · [Import/Export](IMPORT_EXPORT_SPEC.md) · [Testing](TESTING_STRATEGY.md) · [Contributing](CONTRIBUTING.md) · [CLAUDE.md](CLAUDE.md) · [AGENTS.md](AGENTS.md)
