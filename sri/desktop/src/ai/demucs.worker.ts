/// <reference lib="webworker" />
/**
 * One in-browser separation worker (ADR 0006). Holds one ONNX Runtime session
 * of the HTDemucs network and runs segments; the coordinator
 * (browserSeparator.ts) splits the song, runs several of these in parallel and
 * overlap-adds the results. Nothing here touches the page or the audio engine,
 * so playback keeps running while it works.
 */
import * as ort from 'onnxruntime-web/wasm';
import { assessAccumulated, DEMUCS, resample, segmentStems, stftInput } from '../core/demucsDsp';
import type { WorkerRequest, WorkerReply } from './browserProtocol';

let session: ort.InferenceSession | null = null;

const post = (m: WorkerReply, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      // Without cross-origin isolation the browser allows no shared memory, so one thread per worker;
      // parallelism comes from running several workers.
      ort.env.wasm.numThreads = self.crossOriginIsolated ? m.threads : 1;
      ort.env.wasm.proxy = false;
      session = await ort.InferenceSession.create(new Uint8Array(m.model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return post({ type: 'ready', id: m.id });
    }
    if (m.type === 'segment') {
      if (!session) throw new Error('The model is not loaded in this worker.');
      const L = DEMUCS.segment;
      const mix = new Float32Array(2 * L);
      mix.set(m.left, 0);
      mix.set(m.right, L);
      const spec = stftInput(m.left, m.right);
      const out = await session.run({
        mix: new ort.Tensor('float32', mix, [1, 2, L]),
        spec: new ort.Tensor('float32', spec, [1, 4, DEMUCS.bins, DEMUCS.frames]),
      });
      const stems = segmentStems(out.spec_out.data as Float32Array, out.time_out.data as Float32Array);
      for (const k of Object.keys(out)) out[k].dispose?.();
      const flat = stems.flat();
      for (const a of flat) if (!a.every(Number.isFinite)) throw new Error('The model produced invalid samples.');
      return post({ type: 'segment', id: m.id, stems: flat }, flat.map((a) => a.buffer));
    }
    if (m.type === 'resample') {
      const data = resample(m.data, m.from, m.to);
      return post({ type: 'resample', id: m.id, data }, [data.buffer]);
    }
    if (m.type === 'finish') {
      // Sum the model sources that make up this output, undo the cross-fade weights and the normalisation, resample back.
      const n = m.weightSum.length;
      const y = new Float32Array(n);
      for (const part of m.parts) for (let i = 0; i < n; i++) y[i] += part[i];
      const meanShare = (m.mean / DEMUCS.sources.length) * m.parts.length;
      for (let i = 0; i < n; i++) y[i] = (y[i] / m.weightSum[i]) * m.std + meanShare;
      const data = resample(y, DEMUCS.sampleRate, m.to);
      for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) throw new Error('A stem contains invalid samples. The result was discarded.');
      return post({ type: 'finish', id: m.id, data }, [data.buffer]);
    }
    if (m.type === 'assess') {
      return post({ type: 'assess', id: m.id, result: assessAccumulated(m.mix, m.acc, m.weightSum, m.mean, m.std) });
    }
  } catch (err) {
    post({ type: 'error', id: m.id, message: (err as Error)?.message ?? String(err) });
  }
};
