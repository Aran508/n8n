# AGENTS.md: rules for AI coding agents (Codex, Claude Code, others)

## Project map
- `desktop/src/core`: pure model and algorithms (timeline, render, wav, peaks, manifest). Mirror changes in `core/src/lib.rs`.
- `desktop/src/engine`: audio engine interface plus the dev engine. The native engine will replace the implementation, not the interface.
- `desktop/src/state/session.ts`: app state and commands. UI components call `session.*`.
- `desktop/src/features.ts`: availability of every capability. This is the only place that decides what is "live".
- `ai/sri_ai`: the local AI worker. `models.py` is the registry and router (every model with version and licence status); `separate.py` the pipeline; `jobs.py` the queue; `server.py` the HTTP API. Never return made-up stems: tests use a stand-in model only inside `tests/`.
- `desktop/src/ai/browserSeparator.ts`, `ai/demucs.worker.ts`, `core/demucsDsp.ts`: the built-in (in-browser) separation engine, ADR 0006. The DSP must keep matching PyTorch: regenerate `src/core/fixtures/demucs-dsp.json` with `python -m sri_ai.dsp_fixtures` if the model changes. Model files in `desktop/public/models/htdemucs` come from `python -m sri_ai.export_onnx` and are not in git.
- Specs: PRD, ARCHITECTURE, DATABASE_SCHEMA, AUDIO_ENGINE_SPEC, AI_ENGINE_SPEC, IMPORT_EXPORT_SPEC, TESTING_STRATEGY.

## Workflow
1. Read the relevant spec and the roadmap phase.
2. Make a small change on a feature branch.
3. Add or adjust tests. Run `npm test && npm run build`, plus `cargo test` if you touched `core/`, and `python -m pytest` in `ai/` if you touched the worker. Browser tests (dev server running): `node e2e/smoke.mjs`, `e2e/phase2.mjs`, `e2e/phase3-builtin.mjs`, `e2e/instruments.mjs` (instruments, note editor, copy/paste), `e2e/tabs-record.mjs` (project tabs, paste between projects, microphone recording with a fake mic).
4. Update docs if behaviour or architecture changed. Architecture changes need an ADR.
5. Summarise what changed, what was tested, and what remains.

## Hard rules
- No placeholder waveforms, mock AI results or non-functional buttons.
- No silent resampling, truncation or clipping. Report it.
- No allocations, I/O or AI on the real-time audio thread (native engine).
- No new dependency without a licence note. No paid API.
- Don't mark incomplete work complete. Don't implement several phases at once.
- Manifest changes: bump the version, add a migration, regenerate the contract fixture.
