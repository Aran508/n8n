# Contributing to SRI

1. **Branch per change.** Use `feat/…`, `fix/…`, `docs/…`. Keep PRs small and reviewable.
2. **Read the specs first.** Architecture changes need an ADR in `docs/adr/` and updates to the affected spec, in the same PR.
3. **Tests travel with code.** `npm test`, `npm run build`, and `cargo test` must pass. Run `node e2e/smoke.mjs` when you touch import, timeline or export.
4. **Honesty rules** (non-negotiable): no fake waveforms, results or buttons. No silent quality loss. Never overwrite originals. Label unfinished work *Planned* or *Experimental* in `src/features.ts`.
5. **Dependencies:** before adding one, record its licence, maintenance status and size in the PR description. Avoid GPL in the app bundle unless an ADR approves it. No paid APIs without approval.
6. **Model format changes:** update `core/src/lib.rs` and `desktop/src/core/types.ts` together, bump `MANIFEST_VERSION` with a migration if the change breaks compatibility, and regenerate the contract fixture (`UPDATE_FIXTURE=1 npx vitest run`).
7. **Commit messages:** imperative mood, with the scope first, e.g. `timeline: add join clips`.
