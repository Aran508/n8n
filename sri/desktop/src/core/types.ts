/**
 * SRI project model — manifest version 3 (v1 and v2 files are migrated on load).
 * Mirrors sri/core (Rust) `ProjectManifest`. Any change here must be made in
 * both places and in IMPORT_EXPORT_SPEC.md / DATABASE_SCHEMA.md.
 *
 * All positions are integer sample frames at `project.sampleRate`, never
 * seconds, so edits are exact and reproducible across platforms.
 */

export const MANIFEST_VERSION = 3;

export type Id = string;

export interface AssetRef {
  id: Id;
  /** Original file name as imported. The original bytes are stored unmodified. */
  fileName: string;
  /** SHA-256 of the original bytes (hex). Used for integrity checks and relinking. */
  sha256: string;
  format: AudioFormat;
  byteLength: number;
  /** Properties of the decoded working representation. */
  channels: number;
  /** Sample rate of the working representation (equals project sample rate in Phase 1). */
  sampleRate: number;
  /** Length of the working representation in frames. */
  frames: number;
  importedAt: string;
  /** Set when this asset was produced by SRI from another asset (manifest v3). */
  derivation?: Derivation;
}

export type QualityRating = 'good' | 'fair' | 'poor' | 'silent';

/**
 * Provenance of a generated asset, e.g. an AI-separated stem. Keeps the link to
 * the original recording and the exact region that was processed.
 */
export interface Derivation {
  kind: 'separation';
  /** The asset that was processed. Its bytes are never modified. */
  sourceAssetId: Id;
  /** Region of the source asset that was processed (frames). */
  sourceOffset: number;
  length: number;
  /** Stem name as produced by the model (vocals, drums, bass, other, instrumental). */
  stem: string;
  model: string;
  modelVersion: string;
  /** Worker job id, for support and logs. */
  jobId: string;
  /** Reference-free quality proxy from the worker. Not an SDR measurement. */
  quality: {
    rating: QualityRating;
    note: string;
    shareDb: number;
    rmsDbfs: number;
    residualDb: number | null;
  };
  createdAt: string;
}

export type AudioFormat =
  | 'wav'
  | 'flac'
  | 'mp3'
  | 'ogg'
  | 'aiff'
  | 'm4a'
  | 'midi'
  | 'unknown';

export interface Clip {
  id: Id;
  assetId: Id;
  /** Timeline start (frames). */
  start: number;
  /** Offset into the source asset (frames). */
  sourceOffset: number;
  /** Clip length (frames). */
  length: number;
  /** Linear clip gain. */
  gain: number;
  /** Linear fade-in length (frames), from clip start. Added in manifest v2. */
  fadeIn: number;
  /** Linear fade-out length (frames), to clip end. Added in manifest v2. */
  fadeOut: number;
  name: string;
}

export interface Track {
  id: Id;
  name: string;
  color: string;
  /** Linear gain, 0..~4 (+12 dB). */
  gain: number;
  /** -1 (left) .. +1 (right). */
  pan: number;
  mute: boolean;
  solo: boolean;
  locked: boolean;
  clips: Clip[];
}

export interface Marker {
  id: Id;
  frame: number;
  name: string;
}

export interface LoopRegion {
  start: number;
  end: number;
  enabled: boolean;
}

export interface Project {
  manifestVersion: number;
  id: Id;
  name: string;
  createdAt: string;
  modifiedAt: string;
  sampleRate: number;
  tempo: number;
  timeSignature: [number, number];
  assets: AssetRef[];
  tracks: Track[];
  markers: Marker[];
  /** Loop region (manifest v2). null = none defined. */
  loop: LoopRegion | null;
}

export const TRACK_COLORS = [
  '#ff6b5a',
  '#f2a65a',
  '#e9d16c',
  '#6cd6a8',
  '#5ab8f2',
  '#8f8cf2',
  '#d27cf2',
  '#f27ca8',
];
