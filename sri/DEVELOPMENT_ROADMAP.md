# SRI Development Roadmap

Each phase has quality gates. A phase is **done** only when every gate passes in automated tests or on a written manual checklist. An existing UI does not count as done.

## Phase 1: Foundation  ·  *status: implemented with listed gaps*
Built: app shell, dashboard, project browser, new-project dialog, import (WAV/MP3/FLAC/OGG/M4A), real waveform, zoom and navigation, clip editing, playback (dev engine), WAV export, autosave and reopen, Rust core and manifest contract.

| Gate | Result |
|---|---|
| WAV/MP3/FLAC import | ✅ (WAV tested in e2e. MP3/FLAC rely on the Chromium decoder; add e2e fixtures) |
| Reliable playback | ✅ dev engine |
| Waveform = real audio | ✅ |
| Select and edit audio | ✅ clip-level |
| WAV export | ✅ 16/24/32f, header and length checked |
| MP3 export | ❌ open: blocked on encoder licence decision |
| Projects reopen | ✅ |

**Known limits:** browser storage quotas, files over 2 GB refused, no audio device selection, platform decoder resamples non-matching rates, no sub-clip range selection, no Tauri packaging yet.

## Phase 2: Professional timeline  ·  *status: web part implemented; desktop shell open*
Planned scope: range selection inside clips (select very short sections), join, loop, region and loop markers, track groups, folders, colours, tempo/time-signature editing, snap to zero crossing, vertical zoom, a clip gain envelope, multi-select. **Tauri shell + project folders + SQLite.**

Built: range selection across tracks (split, delete, copy, cut, paste, loop from a range), multi-select and group drag across tracks, locked-track protection, duplicate, join (contiguous pieces of one source only), clip fades and gain, loop region with gapless looped playback, named markers, tempo and time-signature editing with a bars:beats ruler, snap to grid and to zero crossings, vertical zoom, track colour and reordering, manifest v2 with v1 migration (TypeScript and Rust), demo session of synthesized stems, multi-file export as .zip.

| Gate | Result |
|---|---|
| Moving a clip never alters other tracks or source files | ✅ unit tests (example-based; property-based fuzz still open) |
| 10,000-step undo fuzz | ❌ open |
| 60 fps at 50 tracks × 3 min | ❌ not measured |
| Manifest v1 → v2 migration | ✅ TS + Rust tests, e2e |
| Range edit, multi-select, fades, markers, loop | ✅ unit + `e2e/phase2.mjs` (14 checks) |

**Not built yet:** track groups and folders, clip gain envelope (single gain only), time stretching, joining non-contiguous clips (needs a render), Tauri shell, project folders and SQLite (needs a Windows build host).

## Phase 3: Basic AI separation  ·  *status: implemented, experimental (benchmark gate open)*
Python worker (local), Demucs-class 4-stem model, job queue with progress, cancel and GPU/CPU, stems land on new synchronised tracks, stem export.
Gate: SDR measured on a MUSDB18-HQ test subset is recorded per model version. The UI never shows stems until the job succeeds. Playback stays glitch-free during inference.

Built: `sri/ai` worker (FastAPI on 127.0.0.1, Host and CORS checks, optional token), model registry and router (htdemucs, plus a derived "instrumental"), single-thread job queue with progress, cancellation and failure reporting, resampling to and from the model rate, output validation, a reference-free quality estimate per stem, an evaluation script (`python -m sri_ai.evaluate --musdb <dir>` or `--synthetic`). In the app: AI Tools page, **Separate stems…** on any clip, jobs list, stems on new tracks under the source (source muted, one undo removes all), provenance in manifest v3, an AI badge on stem tracks, `SEPARATION-NOTES.txt` in stem exports.

| Gate | Result |
|---|---|
| SDR on MUSDB18-HQ recorded per model version | ❌ **open.** The dataset is not available in the build environment (it is distributed on request, for research use). The script is ready: run `python -m sri_ai.evaluate --musdb <path>` and commit the report in `ai/reports/`. |
| Proxy measurement | ✅ recorded in `ai/reports/htdemucs-955717e8-synthetic.json` (synthetic songs: drums 15.1 dB, bass 6.0 dB). The synthetic "voice" is not recognised as singing (vocals 0 dB, it lands in "other"), so the proxy says nothing about vocal quality. |
| UI never shows stems until the job succeeds | ✅ tested: a cancelled job adds nothing; stems are added only after the worker reports success and every stem passes length and sample-rate checks |
| Playback keeps running during inference | ✅ tested in `e2e/phase3.mjs` and `e2e/phase3-builtin.mjs` (no stalls while the model runs; 95th-percentile UI frame 17 ms). Glitch-free audio on the native engine is re-tested in Phase 6 |
| Cancel, failure, worker offline | ✅ pytest + e2e |
| Original audio never modified | ✅ e2e compares the stored bytes' SHA-256 with the imported file |

Measured on the 4-core CPU build machine: about 0.4 × real time for the model, and 12.7 s from click to stems on the timeline for a 14 s clip.

**Built-in engine (ADR 0006):** the same model converted to ONNX runs in the browser with ONNX Runtime Web in parallel Web Workers, so one press of **Separate stems** works in the hosted app with nothing installed. It is the default engine; the worker is optional. Tested in `e2e/phase3-builtin.mjs`: browser stems match PyTorch within 39–61 dB SDR, no playback stalls, nothing fetched from outside the app, cancel adds nothing. Measured 20 s of audio in 40 s with 2 workers on 4 cores (about 2× the audio's length), and 12 s in 40 s inside the hosted viewer.

**Not built yet:** GPU path untested (no GPU in the build environment), WebGPU for the built-in engine, worker auto-start from the desktop shell (needs Tauri), streaming results for very long songs (whole clip in memory: fine for songs, heavy for hour-long files), BS-RoFormer vocal model (licence review first).

## Pulled forward from Phase 6: built-in instruments  ·  *status: implemented (ADR 0007)*
The product owner asked for this during Phase 3, to make their own music.
- 13 synthesised instruments (2 drum kits, synth and sub bass, electric piano, organ, pad, lead, strings, brass, plucked string, bell, marimba). No samples, so no third-party licences.
- Beat grid for drums, piano roll for melodic instruments, with key and scale shading and chord tools.
- 10 starter patterns.
- Loop preview while editing.
- Pattern clips behave like any clip (move, trim, split, copy/paste, export).
- Manifest v4.
- Copy/paste fix: pastes go to the next free spot instead of on top of the original, and the playhead advances. Right-click menu with Copy / Cut / **Paste here** / Duplicate / Split / Delete / Edit notes / Repeat.

| Check | Result |
|---|---|
| Every instrument and drum sound renders finite audio below 0 dBFS | ✅ `instruments.test.ts` |
| Melodic instruments play the requested pitch (within 35 cents) | ✅ autocorrelation pitch check per instrument |
| Pattern length = bars × beats at the project tempo; tempo changes resize whole-pattern clips | ✅ unit + `e2e/instruments.mjs` |
| v3 → v4 migration; Rust parses the TS v4 fixture | ✅ vitest + cargo |
| Grid click/paint/undo, piano-roll draw and chords, loop preview, paste placement, right-click menu, export contains the instruments without clipping, reopen re-renders | ✅ `e2e/instruments.mjs` (23 checks) |

Still open (Phase 6): MIDI file import/export, velocity lane, quantise, swing, per-instrument sound controls, sampled instruments, rendering off the UI thread.

## Requested during Phase 3: project tabs and microphone recording  ·  *status: implemented in the web app*
The product owner asked to copy stems from an imported song into a new project, and to record vocals.
- **Project tabs** across the top of the Studio, with new tab, open and close. Switching saves first. The clipboard survives switching.
- **Copy/paste between projects.** Clips carry their audio, the source recording of an AI-separated stem (so provenance stays valid), and an instrument clip's pattern. Asset ids are global and the stored original bytes are shared, so nothing is re-imported. Empty rows close up. A different sample rate is refused with an explanation rather than played at the wrong speed.
- **Microphone recording.** **R** or the red button records onto a new “Vocal take N” track, optionally while the song plays. Raw input, stored as 32-bit float WAV, latency-compensated, with a level meter and warnings for near-silent or too-hot takes.
- **Layout.** The Studio always fits the window (it no longer overflowed on laptop-height screens).

| Check | Result |
|---|---|
| Cross-project clipboard brings exactly the needed assets/patterns, keeps stem provenance valid, leaves the source untouched, refuses a rate mismatch, closes empty rows | ✅ `clipboard.test.ts` (5) |
| Tabs, copy stems into a new project, switch back and forth, the source is unchanged, pasted audio is found after reopening, record while playing (fake mic), meter moves, take length/position, stored as 32-bit float WAV with signal, undo, R key, closing a tab keeps the project | ✅ `e2e/tabs-record.mjs` (21 checks) |
| Studio, clip panel and note editor stay inside 1340×640 and 1024×600 windows | ✅ `e2e/instruments.mjs` |

Not done: recording in the native engine (Phase 6, with input device and buffer choice), punch-in, multiple takes per track, input monitoring through effects, and resampling when pasting between projects with different sample rates.

## Phase 4: Instrument intelligence
Multi-label classifier plus temporal activity detection (frame-level), families, confidence, an activity lane in the timeline, vocal layer hints.
Gate: per-class F1 and event-based onset/offset metrics on a held-out set. Results below the confidence threshold are labelled "uncertain".

## Phase 5: Advanced extraction
Instrument-conditioned separation and model routing, fine-grained clip extraction, sample library, quality assessment.
Gate: the router picks a model per request; a quality score is shown for every stem; samples keep their source references.

## Phase 6: Professional production
Native JUCE engine (replaces the dev engine), mixer, EQ/comp/limiter/reverb/delay/gate/filters, automation, MIDI import/export and the full piano roll (built-in instruments and a basic piano roll already exist, ADR 0007), FFmpeg export (MP3/FLAC/AAC/OGG/Opus/AIFF), resampling to 44.1–192 kHz.
Gate: native render matches the reference renderer (−120 dBFS null). Round-trip tests for each codec. Round-trip latency measured.

## Phase 7: Android
React Native UI built for touch, sri-core via JNI, Oboe audio, pinch zoom, trim handles, project portability with desktop.
Gate: a project made on Windows opens on Android with identical clip positions (contract tests plus a device test).

## Phase 8: Commercial
Installer and code signing, auto-update, crash reporting with consent, performance work, docs, licence audit, support, optional cloud processing and sync.
