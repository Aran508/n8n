# SRI Database & Project Format

## Storage model
A project is a **folder** (or a `.sriproj` zip archive for transport):

```
MySong.sri/
├── sri-project.json      manifest (source of truth for arrangement; versioned)
├── project.db            SQLite: analysis results, jobs, samples, history, caches index
├── media/                original imported files, byte-identical, named <sha256>.<ext>
├── stems/                AI outputs (WAV float32), referenced by separated_stems
├── cache/peaks/          peak pyramids (regenerable)
└── backups/              rolling manifest snapshots (autosave/recovery)
```
A global `library.db` holds the project list, the sample library and settings.
*Phase 1 (webview) uses IndexedDB stores `projects`, `assets` and `exports` with the same manifest JSON.*

## Manifest (v4)
See `core/src/lib.rs` and `desktop/src/core/types.ts`. They are kept identical by the contract test `core/fixtures/ts-manifest-v4.json` (older fixtures test the migrations). Rules:
- `manifestVersion` must be an integer. Readers refuse newer versions and run stepwise migrations `n → n+1` for older ones.
- Version history: v1 (Phase 1); v2 adds clip `fadeIn`/`fadeOut` and project `loop` (ADR 0004); v3 adds the optional asset `derivation` (ADR 0005); v4 adds `patterns` and the `pattern` derivation kind (ADR 0007).
- `patterns[]` (built-in instruments): `id`, `name`, `instrument`, `bars` (1–64), `stepsPerBeat` (1–16), `notes[{step, length ≥ 1, pitch 0–127, velocity 0–1}]`. Stored in the `midi_events` table in the SQLite schema (tick = step × PPQ / stepsPerBeat).
- `derivation {kind: 'pattern', patternId, createdAt}`: an asset with `format: 'pattern'` and no stored bytes. Its audio is rendered from the pattern; `frames` equals the pattern length at the project tempo.
- `derivation` (AI stems, `kind: 'separation'`): `sourceAssetId` (must exist, must not be itself), `sourceOffset`/`length` in source frames, `stem`, `model`, `modelVersion`, `jobId`, `quality {rating good|fair|poor|silent, note, shareDb, rmsDbfs, residualDb}`, `createdAt`. It maps to the `separated_stems` table in the SQLite schema.
- All time values are integer frames at `sampleRate`.
- Each clip must reference an existing asset, and `sourceOffset + length ≤ asset.frames`.

## SQLite schema (project.db / library.db)

```sql
PRAGMA foreign_keys = ON;
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);

CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, manifest_version INTEGER NOT NULL,
  sample_rate INTEGER NOT NULL CHECK (sample_rate > 0), tempo REAL NOT NULL DEFAULT 120,
  ts_num INTEGER NOT NULL DEFAULT 4, ts_den INTEGER NOT NULL DEFAULT 4,
  folder_path TEXT NOT NULL, owner_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL, modified_at TEXT NOT NULL);
CREATE INDEX idx_projects_modified ON projects(modified_at DESC);

CREATE TABLE project_versions (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  manifest_json TEXT NOT NULL, reason TEXT NOT NULL,  -- autosave | manual | pre-migration
  created_at TEXT NOT NULL);
CREATE INDEX idx_versions_project ON project_versions(project_id, created_at DESC);

CREATE TABLE audio_files (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL, stored_path TEXT NOT NULL, sha256 TEXT NOT NULL,
  format TEXT NOT NULL, codec TEXT, byte_length INTEGER NOT NULL,
  source_sample_rate INTEGER, source_bit_depth INTEGER, channels INTEGER NOT NULL,
  frames INTEGER NOT NULL, metadata_json TEXT, licence_status TEXT NOT NULL DEFAULT 'unknown',
  status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online','missing','corrupt')),
  imported_at TEXT NOT NULL, UNIQUE(project_id, sha256));

CREATE TABLE tracks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_folder_id TEXT REFERENCES tracks(id), kind TEXT NOT NULL CHECK (kind IN ('audio','midi','folder','bus')),
  name TEXT NOT NULL, color TEXT NOT NULL, position INTEGER NOT NULL,
  gain REAL NOT NULL DEFAULT 1, pan REAL NOT NULL DEFAULT 0 CHECK (pan BETWEEN -1 AND 1),
  mute INTEGER NOT NULL DEFAULT 0, solo INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0,
  output_track_id TEXT REFERENCES tracks(id), instrument_id TEXT REFERENCES instruments(id));
CREATE INDEX idx_tracks_project ON tracks(project_id, position);

CREATE TABLE clips (
  id TEXT PRIMARY KEY, track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  audio_file_id TEXT REFERENCES audio_files(id), stem_id TEXT REFERENCES separated_stems(id),
  start_frame INTEGER NOT NULL CHECK (start_frame >= 0),
  source_offset INTEGER NOT NULL CHECK (source_offset >= 0),
  length_frames INTEGER NOT NULL CHECK (length_frames > 0),
  gain REAL NOT NULL DEFAULT 1, name TEXT NOT NULL,
  CHECK ((audio_file_id IS NULL) <> (stem_id IS NULL)));
CREATE INDEX idx_clips_track_start ON clips(track_id, start_frame);

CREATE TABLE instrument_families (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE instruments (
  id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES instrument_families(id),
  name TEXT NOT NULL UNIQUE);

CREATE TABLE model_versions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, task TEXT NOT NULL CHECK (task IN ('classify','detect','separate')),
  version TEXT NOT NULL, sha256 TEXT NOT NULL, licence TEXT NOT NULL,
  commercial_ok INTEGER NOT NULL, metrics_json TEXT, UNIQUE(name, version));

CREATE TABLE ai_jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  audio_file_id TEXT NOT NULL REFERENCES audio_files(id), model_version_id TEXT REFERENCES model_versions(id),
  kind TEXT NOT NULL, params_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  progress REAL NOT NULL DEFAULT 0, device TEXT, error TEXT,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT);
CREATE INDEX idx_jobs_status ON ai_jobs(status, created_at);

CREATE TABLE instrument_events (
  id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES ai_jobs(id) ON DELETE CASCADE,
  audio_file_id TEXT NOT NULL REFERENCES audio_files(id), instrument_id TEXT NOT NULL REFERENCES instruments(id),
  start_frame INTEGER NOT NULL, end_frame INTEGER NOT NULL CHECK (end_frame > start_frame),
  confidence REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1));
CREATE INDEX idx_events_file_time ON instrument_events(audio_file_id, start_frame);
CREATE INDEX idx_events_instrument ON instrument_events(instrument_id);

CREATE TABLE separated_stems (
  id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES ai_jobs(id) ON DELETE CASCADE,
  audio_file_id TEXT NOT NULL REFERENCES audio_files(id), target TEXT NOT NULL,
  stored_path TEXT NOT NULL, sha256 TEXT NOT NULL, sample_rate INTEGER NOT NULL, frames INTEGER NOT NULL,
  quality_score REAL, quality_notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE samples (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, instrument_id TEXT REFERENCES instruments(id),
  source_audio_file_sha256 TEXT NOT NULL, source_project_id TEXT, source_stem_id TEXT,
  source_start_frame INTEGER NOT NULL, source_end_frame INTEGER NOT NULL,
  sample_rate INTEGER NOT NULL, stored_path TEXT NOT NULL,
  tempo REAL, musical_key TEXT, tags_json TEXT NOT NULL DEFAULT '[]',
  quality_json TEXT, licence_status TEXT NOT NULL DEFAULT 'unknown', created_at TEXT NOT NULL);
CREATE INDEX idx_samples_instrument ON samples(instrument_id);

CREATE TABLE effects (
  id TEXT PRIMARY KEY, track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, type TEXT NOT NULL, params_json TEXT NOT NULL, bypass INTEGER NOT NULL DEFAULT 0);

CREATE TABLE automation (
  id TEXT PRIMARY KEY, track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  target TEXT NOT NULL, points_json TEXT NOT NULL);

CREATE TABLE markers (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  frame INTEGER NOT NULL, end_frame INTEGER, kind TEXT NOT NULL DEFAULT 'marker', name TEXT NOT NULL);

CREATE TABLE midi_events (
  id TEXT PRIMARY KEY, clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  tick INTEGER NOT NULL, duration_ticks INTEGER NOT NULL, note INTEGER CHECK (note BETWEEN 0 AND 127),
  velocity INTEGER CHECK (velocity BETWEEN 0 AND 127), channel INTEGER NOT NULL DEFAULT 0, type TEXT NOT NULL);
CREATE INDEX idx_midi_clip_tick ON midi_events(clip_id, tick);

CREATE TABLE export_jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  format TEXT NOT NULL, sample_rate INTEGER NOT NULL, bit_depth INTEGER, bitrate INTEGER, channels INTEGER NOT NULL,
  scope_json TEXT NOT NULL, output_path TEXT, peak REAL, clipped_samples INTEGER,
  status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL);
```

## Rules
- IDs are prefixed random strings (`prj_`, `trk_`, `clp_`, `ast_`). Move to UUIDv7 with the native shell.
- The manifest owns the arrangement. SQLite owns analysis, jobs, samples and history. When they disagree, the manifest wins, and SQLite rows referencing missing clips are kept and shown as orphaned.
- Every clip and every sample keeps a source reference (sha256 + frames), so provenance survives relinking.
- Migrations are numbered, run in a transaction, and preceded by a `project_versions` snapshot.
