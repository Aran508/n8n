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

## Phase 3: Basic AI separation
Python worker (local), Demucs-class 4-stem model, job queue with progress, cancel and GPU/CPU, stems land on new synchronised tracks, stem export.
Gate: SDR measured on a MUSDB18-HQ test subset is recorded per model version. The UI never shows stems until the job succeeds. Playback stays glitch-free during inference.

## Phase 4: Instrument intelligence
Multi-label classifier plus temporal activity detection (frame-level), families, confidence, an activity lane in the timeline, vocal layer hints.
Gate: per-class F1 and event-based onset/offset metrics on a held-out set. Results below the confidence threshold are labelled "uncertain".

## Phase 5: Advanced extraction
Instrument-conditioned separation and model routing, fine-grained clip extraction, sample library, quality assessment.
Gate: the router picks a model per request; a quality score is shown for every stem; samples keep their source references.

## Phase 6: Professional production
Native JUCE engine (replaces the dev engine), mixer, EQ/comp/limiter/reverb/delay/gate/filters, automation, MIDI import and piano roll, FFmpeg export (MP3/FLAC/AAC/OGG/Opus/AIFF), resampling to 44.1–192 kHz.
Gate: native render matches the reference renderer (−120 dBFS null). Round-trip tests for each codec. Round-trip latency measured.

## Phase 7: Android
React Native UI built for touch, sri-core via JNI, Oboe audio, pinch zoom, trim handles, project portability with desktop.
Gate: a project made on Windows opens on Android with identical clip positions (contract tests plus a device test).

## Phase 8: Commercial
Installer and code signing, auto-update, crash reporting with consent, performance work, docs, licence audit, support, optional cloud processing and sync.
