# ADR-0002: Web Audio development engine for Phase 1
Status: accepted · 2026-12-12

## Context
The production engine is native C++/JUCE (AUDIO_ENGINE_SPEC.md). Building it with Tauri IPC, device handling and licensing before any editing works would delay feedback on the core product.

## Decision
Phase 1 ships `WebAudioDevEngine` behind the `AudioEngine` interface, plus a pure-TS reference renderer (`core/render.ts`) used for export. The UI does not depend on Web Audio directly.

## Consequences
- Import, edit, playback and export run today in Chromium and WebView2.
- Limits: no device or buffer selection, no ASIO, and the platform decoder resamples non-matching rates (reported to the user).
- The reference renderer becomes the golden oracle for the native engine (null test at −120 dBFS).
- The dev engine is labelled in the UI and must not ship as the production engine.
