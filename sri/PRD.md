# SRI: Product Requirements

## Vision
*Professional audio quality. Intelligent music analysis. Simple music creation.*
SRI is a full DAW that also understands music. It can find instruments and when they play, separate sources where that is technically possible, and turn those parts into clips you can edit and rearrange.

## Users
- **Beginner (Simple Mode):** uploads a song, sees its layers, drags sections around, exports. Needs no production vocabulary.
- **Producer (Studio Mode):** needs precise editing, multitrack arrangement, mixing, FX, MIDI, automation, and high-quality export.

## Platforms
Windows desktop first (Tauri). Android second (React Native), with its own touch UI rather than a shrunken desktop. macOS and iOS later. All platforms share one versioned project format through `sri-core`.

## Functional requirements (summary; specs hold the detail)
1. **Import:** WAV, FLAC, MP3, AAC/M4A, AIFF, OGG, Opus, WMA, MIDI (as notes). Picker, drag-and-drop, multi-file, folder, recording, project archives. Background work with progress, cancellation, integrity checks and missing-file detection. Originals are never modified. → IMPORT_EXPORT_SPEC.md
2. **Export:** WAV/FLAC/MP3/AAC/M4A/AIFF/OGG/Opus/MIDI, stems, project archive. 44.1–192 kHz; 16/24-bit integer and 32-bit float where the format allows. Only supported combinations are offered.
3. **Audio engine:** 32-bit float, low latency, device and buffer selection, WASAPI/ASIO/Core Audio, real-time-safe. → AUDIO_ENGINE_SPEC.md
4. **AI:** three separate capabilities: (a) multi-label instrument classification, (b) temporal activity detection with confidence, (c) source separation through model routing. A detection never implies a clean separation. → AI_ENGINE_SPEC.md
5. **Arrangement:** independent tracks; clip move/copy/cut/paste/duplicate/trim/split/join/loop/stretch; undo/redo; zoom, grid, snap, markers, groups, locks, colours, folders. All editing is non-destructive.
6. **Mixer:** fader, pan, mute/solo, routing, metering, EQ, compressor, limiter, reverb, delay, gate, filters, stereo, automation, presets; VST3 later.
7. **Sample library:** extract a selection with full source metadata and licence status.
8. **Simple / Studio modes:** switching never loses project data.
9. **Security and copyright:** local-first, no upload without consent, copyright-aware sample metadata, licence review of every dependency and model.

## Non-functional
- 16 GB RAM baseline, CPU fallback, optional NVIDIA GPU.
- AI work never blocks playback or the UI.
- Never fake waveforms, results or controls. Every unavailable feature is labelled *Planned* or *Experimental*.
- A feature is complete only when it works and its tests pass.

## Phase 1 acceptance criteria and status
| Criterion | Status |
|---|---|
| WAV, MP3, FLAC import works | ✅ WAV bit-exact at project rate. MP3/FLAC through the platform decoder (Chromium/WebView2) |
| Playback is reliable | ✅ for the dev engine (e2e-tested). Device selection and ASIO wait for the native engine |
| Waveform represents actual audio | ✅ (unit + e2e pixel checks) |
| Users can select and edit audio | ✅ clip-level editing. Sub-clip range selection comes with Phase 2 |
| WAV **and MP3** export work | ⚠️ WAV ✅. **MP3 not yet**: needs an encoder licence review (LAME is LGPL), planned with the FFmpeg pipeline |
| Projects reopen correctly | ✅ (e2e: reload → reopen → edits intact, SHA-256 verified) |
