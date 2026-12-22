# SRI Architecture

## Principles
1. **Subsystems are separate.** UI, project engine, audio playback, audio processing, AI, import/export and storage talk through narrow interfaces.
2. **Real-time safety.** No allocation, file I/O, locks, network or AI inference on the audio thread.
3. **Non-destructive editing.** Clips reference immutable source assets as `(assetId, sourceOffset, length)` at `start`. Edits create new project states; undo restores earlier ones.
4. **Integer frame time.** All positions are sample frames at the project rate. Seconds are only for display.
5. **Honest UI.** Feature status comes from `desktop/src/features.ts`. Nothing is shown as working unless it is.

## Target system

```
┌────────────────────────── Desktop (Tauri) ───────────────────────────┐
│  React/TS UI  ──IPC──►  Rust host (sri-core + commands)              │
│      │                     │            │             │               │
│      │                     ▼            ▼             ▼               │
│      │             Project engine   Storage       Import/Export       │
│      │             (sri-core)       (SQLite +     (FFmpeg, libsndfile,│
│      │                              project dir)   resampler)         │
│      │                     │                                          │
│      ▼                     ▼                                          │
│  Waveform views   ◄──  Native audio engine (C++/JUCE, sidecar/FFI)    │
│                        WASAPI · ASIO* · Core Audio, RT thread          │
│                                                                       │
│                        AI worker (Python: FastAPI/IPC, PyTorch/ONNX)  │
│                        separate process, job queue, GPU/CPU           │
└───────────────────────────────────────────────────────────────────────┘
 Android: React Native UI + sri-core (JNI) + Oboe/JUCE engine; heavy AI on desktop/cloud (opt-in)
```
*ASIO is subject to Steinberg licensing (see ADR-0003).

## Phase 1 implementation (now)

```
desktop/src
├── core/        pure TS mirror of sri-core: types, timeline ops, history, render, wav, peaks, manifest
├── engine/      AudioEngine interface ◄─ WebAudioDevEngine (dev only)
├── import/      importer: bytes → sha256 → detectFormat → decode (own WAV decoder / platform decoder)
├── storage/     IndexedDB: projects, original asset bytes, export history
├── state/       Session store (useSyncExternalStore): project, history, decoded audio, peaks, jobs
└── pages/, components/   UI
core/ (Rust)     sri-core: manifest types, validation, move/split; contract test vs TS fixture
ai/ (Python)     sri_ai worker process (optional): HTTP on 127.0.0.1 → job queue thread → Demucs (PyTorch, CPU or CUDA);
                 also exports the model to ONNX for the built-in engine
```

**Phase 3 AI path.** `desktop/src/ai/client.ts` talks to the worker. `state/ai.ts` sends the exact region a clip plays as 32-bit float WAV, polls the job, then downloads the stems, checks their length and rate, stores them as new assets with a `derivation` record, and places them with the pure `core/separation.ts`. The worker is a separate OS process at lower priority, using half the CPU cores by default, so inference never runs on the UI or audio thread (ADR 0005).

**Built-in engine (default, ADR 0006).** `state/ai.ts` can instead hand the region to `ai/browserSeparator.ts`, which loads the ONNX model from the app's own files (`models/htdemucs/`, SHA-256-checked), starts a pool of `ai/demucs.worker.ts` Web Workers (ONNX Runtime Web, WebAssembly), sends them 7.8 s segments and cross-fades the results. The DSP around the network is pure TypeScript in `core/demucsDsp.ts`. Both engines end in the same `addStems` step, so provenance, checks and placement are identical.

**Built-in instruments (ADR 0007).** `core/instruments.ts` renders notes to samples with SRI's own deterministic synthesis (no samples, no Web Audio). `core/patterns.ts` holds the pure pattern edits. A pattern reaches the timeline through an asset with `derivation.kind = 'pattern'` that has no stored bytes: `state/session.ts` renders it into the same decoded-asset map as imported audio whenever its notes, the tempo or the metre change. Playback, editing and export therefore treat it like any clip. Note and loop previews go through `AudioEngine.audition()`. The note editor is `components/PatternEditor.tsx`.

**Why a webview dev engine first?** It lets Phase 1 deliver real import, edit, playback and export through the same `AudioEngine` interface the native engine will implement. The renderer in `core/render.ts` is the reference mixdown. The native engine must match its output within float tolerance (TESTING_STRATEGY.md). The dev engine is labelled in the UI and is not a production component (ADR-0002).

## Data flow: import → edit → export
1. `importFile` reads bytes, checks the length, hashes them (SHA-256) and finds the format from the leading bytes.
2. Original bytes are stored untouched (`assets` store). A float32 working copy is decoded at the project rate. Any resampling is reported to the user.
3. `computePeaks` builds a multi-resolution min/max pyramid. The timeline draws only the visible pixels.
4. Each edit is a pure function `Project → Project`. `History` keeps snapshots, and drags collapse into one undo step.
5. Autosave writes the manifest after 600 ms without changes.
6. Export calls `renderProject` (float mix) and then `encodeWav` (dither for 16-bit), and reports peak and clipping.

## Technology decisions (see docs/adr)
| Area | Choice | Status |
|---|---|---|
| Desktop shell | Tauri 2 + React + TS | UI done; shell integration next (needs a Windows build host) |
| Shared core | Rust `sri-core` | Started |
| Audio engine | C++ / JUCE (GPLv3 or commercial licence) | Spec'd (AUDIO_ENGINE_SPEC.md) |
| Decode/encode | FFmpeg (LGPL build, dynamic linking) | Planned; needs licence review |
| AI | ONNX Runtime Web in the app (built in); Python worker with PyTorch (optional) | Phase 3 built (ADR 0005, 0006) |
| Metadata DB | SQLite | Schema spec'd |
| Mobile | React Native + sri-core via JNI | Phase 7 |

## Key risks
| Risk | Mitigation |
|---|---|
| JUCE licence cost or GPL obligations | Budget the commercial licence before release, or keep the engine in a separate GPL process (legal review) |
| ASIO SDK licensing | Ship WASAPI exclusive mode first. ASIO only after the Steinberg agreement |
| Separation quality varies by instrument | Model routing, quality scoring, honest UI. Never promise perfect stems |
| Model or dataset licences (e.g. some weights are non-commercial) | Licence registry per model version. Block non-commercial weights in commercial builds |
| CPU-only users: slow separation | Background queue, chunked inference, ETA display, optional cloud with consent |
| Codec patents and licences (AAC, WMA) | Prefer OS codecs (Media Foundation) where possible. Legal review |
| Webview vs native output drift | Golden-file render tests shared by both engines |
| Mobile memory limits | Stream from disk, peak caches on disk, no full-song float buffers on low-RAM devices |
