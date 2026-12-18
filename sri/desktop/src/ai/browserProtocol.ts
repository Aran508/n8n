/** Messages between browserSeparator.ts and demucs.worker.ts. */
import type { StemQuality } from '../core/demucsDsp';

export type WorkerRequest =
  | { type: 'init'; id: number; model: ArrayBuffer; threads: number }
  | { type: 'segment'; id: number; left: Float32Array; right: Float32Array }
  | { type: 'resample'; id: number; data: Float32Array; from: number; to: number }
  | { type: 'finish'; id: number; parts: Float32Array[]; weightSum: Float32Array; mean: number; std: number; to: number }
  | { type: 'assess'; id: number; mix: Float32Array[]; acc: Float32Array[][]; weightSum: Float32Array; mean: number; std: number };

export type WorkerReply =
  | { type: 'ready'; id: number }
  | { type: 'segment'; id: number; stems: Float32Array[] }
  | { type: 'resample'; id: number; data: Float32Array }
  | { type: 'finish'; id: number; data: Float32Array }
  | { type: 'assess'; id: number; result: { stems: Record<string, StemQuality>; residualDb: number | null } }
  | { type: 'error'; id: number; message: string };
