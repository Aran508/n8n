# SRI Testing Strategy

## Layers
| Layer | Tool | Where | What |
|---|---|---|---|
| Unit | Vitest | `desktop/src/**/*.test.ts` | timeline ops, history, renderer, WAV codec, peaks, format detection, manifest |
| Contract | Vitest + cargo test | `core/fixtures/ts-manifest-v1.json` | TS-written manifest parses identically in Rust |
| Rust unit | cargo test | `core/src` | manifest validation, move/split invariants |
| End-to-end | Playwright | `desktop/e2e/smoke.mjs` | import → waveform pixels → drag → split → undo/redo → export header → resample notice → reload/reopen → playback |
| Audio golden | (Phase 6) | `tests/golden/` | native render nulls against the TS reference to −120 dBFS |
| Performance | (Phase 2+) | bench scripts | 50 tracks × 3 min at 60 fps; CPU/RAM budgets |
| Soak | (Phase 6) | manual + scripted | 2 h playback with an AI job running, zero dropouts |
| AI quality | (Phase 3+) | eval harness | SDR per stem, event F1, stored per model version |

## Current results (Phase 3)
- `npm test`: 52 tests pass (core, Phase 2, Phase 3, contract, and the built-in engine's DSP against PyTorch reference values).
- `cargo test`: 9 tests pass (incl. the v3 contract fixture and v1/v2 migrations).
- `cd ai && python -m pytest`: 13 tests pass. 12 use a stand-in model that returns the true stems, so the pipeline is tested exactly; 1 runs the real htdemucs model.
- `node e2e/smoke.mjs`: 11 checks pass. `node e2e/phase2.mjs`: 14 checks pass. `node e2e/phase3.mjs`: 22 checks pass with the real worker and model. `node e2e/phase3-builtin.mjs`: 17 checks pass with the built-in engine (one press in the Studio, cancel, no playback stalls, nothing fetched from outside the app, stems match PyTorch within 39–61 dB SDR; 20 s of audio in 40 s on 4 cores). `node e2e/instruments.mjs`: 27 checks pass (instruments page, beat-grid click/paint/undo, piano-roll draw and power chord, loop preview, tempo change resizes pattern clips, Ctrl+V and toolbar paste land in the next free spot end to end, right-click Paste here / Repeat / Edit notes, exported mix contains the instruments without clipping, reopen re-renders the patterns, and short 1340×640 / 1024×600 windows keep the Studio, clip panel and note editor visible). `node e2e/tabs-record.mjs`: 21 checks pass (project tabs, copying stems into a new project, recording with Chromium's fake microphone). Unit: `instruments.test.ts` checks every instrument and drum sound for finite output below 0 dBFS, pitch accuracy per melodic instrument, pattern timing and tail wrap-around, the v3→v4 migration, chord building and paste placement. No console errors.

## AI evaluation
- `python -m sri_ai.evaluate --musdb <MUSDB18-HQ test dir>` writes `ai/reports/<model>-<version>-musdb18hq.json` (median SDR of 1 s frames per stem). This is the Phase 3 gate. It has not been run yet because the dataset is not in the build environment.
- `--synthetic` runs on generated songs with known stems. This only proves the pipeline works; synthetic audio says little about real-music quality.
- The quality label shown in the app is a reference-free estimate (stems re-adding to the mix, near-silent stems). It is never presented as SDR.

## Objective audio checks
- 32-bit float WAV round trip is **bit-exact**.
- 24-bit round trip is within 1 LSB. 16-bit with dither is within 2 LSB.
- Mixing places samples at exact frames. Mute/solo verified numerically.
- Clipping is counted and reported. Mismatched sample rates throw instead of resampling silently.
- Peak pyramid keeps true extremes at every level.

## Quality gates
A phase is complete only when its gates in DEVELOPMENT_ROADMAP.md pass in CI or on a signed manual checklist. A feature does not pass because its UI exists. New behaviour needs a test in the same PR.

## Manual checklist (each release)
- [ ] Import one real-world MP3, FLAC, M4A and OGG file; listen through the full song
- [ ] Drag and drop a folder (expect a clear "planned" message)
- [ ] 1-hour WAV import; scroll and zoom stay responsive
- [ ] Edit, close the browser or app, reopen, and confirm the edits are intact
- [ ] Export 16/24/32f and check in another DAW (sample rate, length, alignment of stems)
