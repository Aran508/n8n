# CLAUDE.md: instructions for Claude Code in the SRI project

The same rules apply to every coding agent. See AGENTS.md, the canonical copy, and keep the two in sync.

## Commands
```bash
cd sri/desktop && npm install
npm run dev          # Vite on :1420
npm test             # Vitest (unit + contract)
npm run build        # tsc + vite build
node e2e/smoke.mjs   # needs dev server running + Playwright
cd sri/core && cargo test
cd sri/ai && .venv/bin/python -m pytest   # AI worker (setup: see README)
node e2e/phase3.mjs  # separation end to end, starts the worker
node e2e/phase3-builtin.mjs  # built-in (browser) separation, needs dev server
node e2e/instruments.mjs     # instruments, note editor, copy/paste, needs dev server
node e2e/tabs-record.mjs     # project tabs, cross-project paste, mic recording (fake mic), needs dev server
cd sri/ai && .venv/bin/python -m sri_ai.export_onnx --out ../desktop/public/models/htdemucs  # built-in model files (not in git)
```

## Must follow
- Work only on the current phase in DEVELOPMENT_ROADMAP.md. Don't start later phases.
- Never change architecture, the manifest format, or a technology choice without writing an ADR (`docs/adr/NNNN-title.md`) and updating ARCHITECTURE.md and the relevant spec.
- `src/core/*` stays pure (no DOM, no Web Audio) and fully unit-tested.
- The UI reaches audio only through `engine/AudioEngine.ts`.
- Time is integer frames. Never store seconds in the model.
- Never fake data, results or controls. Unbuilt features are marked in `src/features.ts`.
- Never write to or re-encode original imported bytes.
- Report test results truthfully. A feature is done only when it is tested.
- Keep diffs small. Update docs in the same change.
