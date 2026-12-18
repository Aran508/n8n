/**
 * Built-in separation: HTDemucs running in this browser with ONNX Runtime Web
 * (ADR 0006). No install, no server: the model ships with the app as
 * models/htdemucs/*.json and is checked against its SHA-256 before use.
 *
 * Work is split into the same 7.8 s overlapping segments the Python worker
 * uses, spread over a small pool of Web Workers, and cross-faded back
 * together. The page's main thread only copies and adds arrays, so playback
 * and editing stay responsive.
 */
import { chunkInput, DEMUCS, DERIVED, normalisation, overlapAdd, segmentPlan, type StemQuality } from '../core/demucsDsp';
import type { WorkerReply, WorkerRequest } from './browserProtocol';

export interface BrowserModelManifest {
  model: string;
  model_version: string;
  sources: string[];
  sample_rate: number;
  segment_samples: number;
  bytes: number;
  sha256: string;
  parts: { file: string; bytes: number; sha256: string }[];
  weights: string;
  licence: { code: string; weights: string; commercial_ok: 'yes' | 'no' | 'review' };
}

export interface SeparationReport {
  model: string;
  model_version: string;
  engine: 'browser';
  workers: number;
  stems: Record<string, StemQuality>;
  reconstruction_residual_db: number | null;
  method: string;
}

export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export const BROWSER_STEMS = [...DEMUCS.sources, ...Object.keys(DERIVED)];

function modelBase(): string {
  return new URL('models/htdemucs/', document.baseURI).href;
}

let manifestPromise: Promise<BrowserModelManifest> | null = null;
export function loadManifest(): Promise<BrowserModelManifest> {
  manifestPromise ??= fetch(modelBase() + 'manifest.json').then(async (r) => {
    if (!r.ok) throw new Error(`The built-in model is missing from this build (HTTP ${r.status}).`);
    return (await r.json()) as BrowserModelManifest;
  });
  manifestPromise.catch(() => (manifestPromise = null));
  return manifestPromise;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array<ArrayBuffer> }).fromBase64;
  if (native) return native.call(Uint8Array, s);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let modelBytes: Promise<ArrayBuffer> | null = null;
/** Fetch and verify the model once per page load. `onProgress` gets 0..1 of bytes. */
export function loadModel(onProgress: (f: number) => void): Promise<ArrayBuffer> {
  modelBytes ??= (async () => {
    const man = await loadManifest();
    const all = new Uint8Array(man.bytes);
    let at = 0;
    for (const part of man.parts) {
      const r = await fetch(modelBase() + part.file);
      if (!r.ok) throw new Error(`Could not load the model file ${part.file} (HTTP ${r.status}).`);
      const j = (await r.json()) as { bytes: number; sha256: string; base64: string };
      const b = fromBase64(j.base64);
      if (b.length !== part.bytes || (await sha256Hex(b)) !== part.sha256)
        throw new Error(`The model file ${part.file} is damaged (checksum mismatch). Reload the page to fetch it again.`);
      all.set(b, at);
      at += b.length;
      onProgress(at / man.bytes);
    }
    if (at !== man.bytes) throw new Error('The model download is incomplete.');
    return all.buffer;
  })();
  modelBytes.catch(() => (modelBytes = null));
  return modelBytes;
}

/** Workers to run side by side: each is single-threaded (no cross-origin isolation here) and holds its own model copy. */
export function poolSize(): number {
  const cores = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(3, Math.floor(cores / 2)));
}

class Pool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private waiting: ((w: Worker) => void)[] = [];
  private nextId = 1;
  private fail: ((e: Error) => void)[] = [];
  private dead: Error | null = null;

  constructor(readonly size: number) {}

  async start(model: ArrayBuffer) {
    for (let i = 0; i < this.size; i++) {
      const w = new Worker(new URL('./demucs.worker.ts', import.meta.url), { type: 'module' });
      w.onerror = (e) => this.kill(new Error(`The separation worker stopped: ${e.message || 'out of memory?'}`));
      this.workers.push(w);
    }
    // Copy (not transfer) the model to each worker.
    await Promise.all(this.workers.map((w) => this.call(w, { type: 'init', id: 0, model, threads: 1 })));
    this.idle = [...this.workers];
  }

  private call(w: Worker, req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerReply> {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const onMsg = (e: MessageEvent<WorkerReply>) => {
        if (e.data.id !== id) return;
        w.removeEventListener('message', onMsg);
        this.fail = this.fail.filter((f) => f !== reject);
        if (e.data.type === 'error') reject(new Error(e.data.message));
        else resolve(e.data);
      };
      w.addEventListener('message', onMsg);
      this.fail.push(reject);
      w.postMessage({ ...req, id }, transfer);
    });
  }

  /** Run on the next free worker. */
  async run(req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerReply> {
    const w = this.idle.pop() ?? (await new Promise<Worker>((r) => this.waiting.push(r)));
    try {
      return await this.call(w, req, transfer);
    } finally {
      const next = this.waiting.shift();
      if (next) next(w);
      else this.idle.push(w);
    }
  }

  kill(reason: Error) {
    if (this.dead) return;
    this.dead = reason;
    for (const w of this.workers) w.terminate();
    for (const f of this.fail) f(reason);
    this.fail = [];
  }
}

export interface SeparateOptions {
  stems: string[];
  signal: AbortSignal;
  onProgress: (fraction: number, stage: string) => void;
}

/**
 * Separate `channels` (any rate, mono or stereo). Returns the requested stems at
 * the input's rate, channel count and exact length, plus a quality report.
 */
export async function separateInBrowser(
  channels: Float32Array[],
  sampleRate: number,
  opts: SeparateOptions,
): Promise<{ stems: Record<string, Float32Array[]>; report: SeparationReport }> {
  const { signal, onProgress } = opts;
  const n = channels[0]?.length ?? 0;
  if (!n) throw new Error('The clip is empty.');
  if (channels.length > 2) throw new Error('Multichannel (more than stereo) separation is not supported yet. Export a stereo mix first.');
  for (const ch of channels) for (let i = 0; i < ch.length; i++) if (!Number.isFinite(ch[i])) throw new Error('The audio contains invalid samples.');
  const stems = opts.stems.filter((s) => BROWSER_STEMS.includes(s));
  if (!stems.length) throw new Error('Choose at least one stem.');

  const man = await loadManifest();
  onProgress(0.01, 'Loading the AI model');
  const model = await loadModel((f) => onProgress(0.01 + 0.07 * f, 'Loading the AI model'));
  if (signal.aborted) throw new Cancelled();

  const pool = new Pool(poolSize());
  const abort = () => pool.kill(new Cancelled());
  signal.addEventListener('abort', abort);
  try {
    onProgress(0.08, 'Starting the AI model');
    await pool.start(model);

    // Model input: stereo at 44.1 kHz.
    onProgress(0.1, 'Preparing audio');
    const stereo = channels.length === 1 ? [channels[0], channels[0]] : channels;
    const at44 =
      sampleRate === DEMUCS.sampleRate
        ? stereo
        : await Promise.all(
            stereo.map(async (ch) => ((await pool.run({ type: 'resample', id: 0, data: ch.slice(), from: sampleRate, to: DEMUCS.sampleRate })) as { data: Float32Array }).data),
          );
    const len = at44[0].length;
    const { mean, std } = normalisation(at44);
    const norm = at44.map((ch) => ch.map((v) => (v - mean) / std));

    const plan = segmentPlan(len);
    const acc = DEMUCS.sources.map(() => [new Float32Array(len), new Float32Array(len)]);
    const weightSum = new Float32Array(len);
    let done = 0;
    const started = performance.now();
    const stage = () => {
      if (!done) return `Separating (${plan.length} segments)`;
      const left = ((performance.now() - started) / done) * (plan.length - done);
      return `Separating: ${done} of ${plan.length} segments, about ${Math.max(1, Math.round(left / 1000))} s left`;
    };
    onProgress(0.12, stage());
    await Promise.all(
      plan.map(async (item) => {
        const [left, right] = chunkInput(norm, item);
        const r = (await pool.run({ type: 'segment', id: 0, left, right }, [left.buffer, right.buffer])) as { stems: Float32Array[] };
        const seg = DEMUCS.sources.map((_, s) => [r.stems[2 * s], r.stems[2 * s + 1]]);
        overlapAdd(acc, weightSum, seg, item);
        done++;
        onProgress(0.12 + 0.78 * (done / plan.length), stage());
      }),
    );

    onProgress(0.92, 'Finishing stems');
    const index = (name: string) => DEMUCS.sources.indexOf(name as (typeof DEMUCS.sources)[number]);
    // One task per output stem and channel: sum its sources, undo weights and normalisation, resample back.
    const jobs = stems.flatMap((name) =>
      [0, 1].map((c) =>
        pool.run({
          type: 'finish',
          id: 0,
          parts: (DERIVED[name] ?? [name]).map((src) => acc[index(src)][c]),
          weightSum,
          mean,
          std,
          to: sampleRate,
        }),
      ),
    );
    // The quality check is queued last, so every finish task has already copied what it needs
    // (postMessage copies at once) and the accumulators can be moved, not copied.
    const quality = pool.run({ type: 'assess', id: 0, mix: at44, acc, weightSum, mean, std }, acc.flat().map((a) => a.buffer));
    const finished = (await Promise.all(jobs)) as { data: Float32Array }[];
    const q = (await quality) as { result: { stems: Record<string, StemQuality>; residualDb: number | null } };

    const out: Record<string, Float32Array[]> = {};
    stems.forEach((name, k) => {
      let [l, r] = [finished[2 * k].data, finished[2 * k + 1].data];
      const fit = (a: Float32Array) => {
        if (a.length === n) return a;
        const b = new Float32Array(n);
        b.set(a.subarray(0, n));
        return b;
      };
      l = fit(l);
      r = fit(r);
      out[name] = channels.length === 1 ? [l.map((v, i) => (v + r[i]) / 2)] : [l, r];
    });
    onProgress(0.98, 'Checking results');
    const report: SeparationReport = {
      model: man.model,
      model_version: man.model_version,
      engine: 'browser',
      workers: pool.size,
      stems: Object.fromEntries(stems.map((s) => [s, q.result.stems[s]])),
      reconstruction_residual_db: q.result.residualDb,
      method: 'reference-free proxy (no ground-truth stems); measured at 44.1 kHz',
    };
    return { stems: out, report };
  } catch (e) {
    if (signal.aborted) throw new Cancelled();
    throw e;
  } finally {
    signal.removeEventListener('abort', abort);
    pool.kill(new Error('finished'));
  }
}
