# ADR 0004: Manifest v2 and multi-file export as .zip

Status: accepted (Phase 2)

## Context
Phase 2 adds clip fades and a project loop region. Both must survive save, reopen and the move between desktop and Android, so they belong in the project manifest. Stem export produces several files at once, and some hosts (the hosted web preview) only accept a limited set of download types.

## Decision
- `manifestVersion` becomes **2**. Clips gain integer `fadeIn` and `fadeOut` (frames, `fadeIn + fadeOut <= length`). Projects gain `loop: {start, end, enabled} | null`.
- Migration `1 → 2` sets fades to 0 and `loop` to null. It is implemented in both `desktop/src/core/manifest.ts` and `core/src/lib.rs` and covered by tests and the `core/fixtures/ts-manifest-v1.json` / `ts-manifest-v2.json` contract fixtures.
- Several exported files, or a file type the host will not save, are bundled into an uncompressed (STORE) .zip written by `src/core/zip.ts`. STORE keeps the audio bytes unchanged. No ZIP64: bundles over 4 GB are refused.

## Consequences
Older SRI builds refuse v2 files with a "newer SRI" message. The Tauri build will write stems straight to a folder instead of a zip.
