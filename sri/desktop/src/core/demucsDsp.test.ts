import { describe, expect, it } from 'vitest';
import {
  assess,
  chunkInput,
  DEMUCS,
  Fft,
  istftAdd,
  normalisation,
  overlapAdd,
  resample,
  segmentPlan,
  segmentWeight,
  stftInput,
} from './demucsDsp';
import ref from './fixtures/demucs-dsp.json';

/** Same formula as test_signal() in sri/ai/sri_ai/dsp_fixtures.py. */
function signalFor(n: number, sr: number): [Float32Array, Float32Array] {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const noise = ((t * 7919) % 1000) / 1000 - 0.5;
    l[t] = 0.3 * Math.sin((2 * Math.PI * 440 * t) / sr) + 0.2 * Math.sin((2 * Math.PI * 1234.5 * t) / sr + 0.3) + 0.05 * noise;
    r[t] = 0.25 * Math.sin((2 * Math.PI * 220 * t) / sr + 1.0) + 0.15 * Math.sin((2 * Math.PI * 3000 * t) / sr) - 0.04 * noise;
  }
  return [l, r];
}

/** Largest error at the sampled indices, relative to the reference RMS. */
function relErr(got: ArrayLike<number>, s: { index: number[]; value: number[]; rms: number }) {
  let worst = 0;
  s.index.forEach((i, k) => (worst = Math.max(worst, Math.abs(got[i] - s.value[k]))));
  return worst / s.rms;
}

describe('demucs DSP matches PyTorch', () => {
  const [l, r] = signalFor(DEMUCS.segment, 44100);
  const spec = stftInput(l, r);

  it('STFT input (demucs _spec, complex as channels)', () => {
    expect(ref.segment).toBe(DEMUCS.segment);
    expect(spec.length).toBe(ref.spec.size);
    expect(relErr(spec, ref.spec)).toBeLessThan(1e-4);
  });

  it('inverse STFT (demucs _ispec) for every source and channel', () => {
    const specOut = new Float32Array(4 * spec.length);
    for (let s = 0; s < 4; s++) for (let i = 0; i < spec.length; i++) specOut[s * spec.length + i] = spec[i] * (1 + 0.5 * s);
    const L = DEMUCS.segment;
    const flat = new Float32Array(4 * 2 * L);
    for (let s = 0; s < 4; s++) {
      const a = new Float32Array(L);
      const b = new Float32Array(L);
      istftAdd(specOut, s, a, b);
      flat.set(a, (s * 2) * L);
      flat.set(b, (s * 2 + 1) * L);
    }
    expect(flat.length).toBe(ref.istft.size);
    expect(relErr(flat, ref.istft)).toBeLessThan(1e-4);
  });

  it('STFT then inverse gives the signal back (away from the edges demucs drops)', () => {
    const a = new Float32Array(DEMUCS.segment);
    const b = new Float32Array(DEMUCS.segment);
    istftAdd(spec, 0, a, b);
    let e = 0;
    for (let i = DEMUCS.nfft; i < a.length - DEMUCS.nfft; i++) e = Math.max(e, Math.abs(a[i] - l[i]), Math.abs(b[i] - r[i]));
    expect(e).toBeLessThan(2e-3); // the dropped Nyquist bin carries a little of the test noise
  });

  it('resampling matches torchaudio (48 kHz to 44.1 kHz and back up)', () => {
    const down = resample(signalFor(3000, 48000)[0], 48000, 44100);
    expect(down.length).toBe(ref.resample_48000_44100.length);
    const up = resample(signalFor(3000, 44100)[1], 44100, 48000);
    expect(up.length).toBe(ref.resample_44100_48000.length);
    const worst = (a: Float32Array, b: number[]) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);
    expect(worst(down, ref.resample_48000_44100)).toBeLessThan(1e-5);
    expect(worst(up, ref.resample_44100_48000)).toBeLessThan(1e-5);
  });
});

describe('demucs DSP building blocks', () => {
  it('FFT round trip and a known bin', () => {
    const f = new Fft(16);
    const re = new Float64Array(16).map((_, i) => Math.cos((2 * Math.PI * 3 * i) / 16));
    const im = new Float64Array(16);
    f.transform(re, im);
    expect(re[3]).toBeCloseTo(8, 10);
    expect(re[13]).toBeCloseTo(8, 10);
    expect(Math.abs(re[5])).toBeLessThan(1e-12);
    f.transform(re, im, true);
    expect(re[1] / 16).toBeCloseTo(Math.cos((2 * Math.PI * 3) / 16), 12);
  });

  it('segment plan and cross-fade cover every sample exactly once in total weight', () => {
    const n = 800_000;
    const plan = segmentPlan(n);
    expect(plan.map((p) => p.offset)).toEqual([0, 257985, 515970, 773955]);
    expect(plan[3].chunkLength).toBe(n - 773955);
    // Overlap-adding a stem that equals the input returns the input (weights normalise out).
    const x = new Float32Array(n).map((_, i) => Math.sin(i / 50));
    const acc = [[new Float32Array(n)]];
    const wsum = new Float32Array(n);
    for (const item of plan) {
      const [chunk] = chunkInput([x], item);
      overlapAdd(acc, wsum, [[chunk]], item);
    }
    let e = 0;
    for (let i = 0; i < n; i++) e = Math.max(e, Math.abs(acc[0][0][i] / wsum[i] - x[i]));
    expect(e).toBeLessThan(1e-5);
    expect(segmentWeight()[Math.floor(DEMUCS.segment / 2) - 1]).toBe(1);
  });

  it('a short last chunk is padded with real audio around it, centred', () => {
    const n = 300_000; // shorter than one segment
    const x = new Float32Array(n).map((_, i) => i + 1);
    const [c] = chunkInput([x], { offset: 0, chunkLength: n });
    const pad = Math.floor((DEMUCS.segment - n) / 2);
    expect(c[pad - 1]).toBe(0);
    expect(c[pad]).toBe(1);
    expect(c[pad + n - 1]).toBe(n);
  });

  it('normalisation uses the mono reference with the unbiased std', () => {
    const { mean, std } = normalisation([new Float32Array([1, 2, 3, 4]), new Float32Array([3, 4, 5, 6])]);
    expect(mean).toBeCloseTo(3.5);
    expect(std).toBeCloseTo(Math.sqrt(5 / 3));
    expect(normalisation([new Float32Array(10)]).std).toBe(1);
  });

  it('quality checks flag silent stems and report the residual', () => {
    const mix = [new Float32Array(1000).map((_, i) => Math.sin(i / 7) * 0.5)];
    const half = [mix[0].map((v) => v / 2)];
    const q = assess(mix, { drums: half, bass: half, other: [new Float32Array(1000)], vocals: [new Float32Array(1000)] }, DEMUCS.sources);
    expect(q.residualDb).toBeLessThan(-100);
    expect(q.stems.drums.rating).toBe('good');
    expect(q.stems.vocals.rating).toBe('silent');
    expect(q.stems.vocals.near_silent).toBe(true);
  });
});

describe('streaming quality checks', () => {
  it('assessAccumulated agrees with assess on the same stems', async () => {
    const { assessAccumulated } = await import('./demucsDsp');
    const n = 2000;
    const mix = [0, 1].map((c) => new Float32Array(n).map((_, i) => Math.sin(i / (5 + c)) * 0.4));
    const w = new Float32Array(n).fill(0.5);
    const parts = [0.4, 0.3, 0.2, 0.1];
    const acc = parts.map((f) => mix.map((ch) => ch.map((v) => v * f * 0.5)));
    const stems: Record<string, Float32Array[]> = {};
    DEMUCS.sources.forEach((s, k) => (stems[s] = mix.map((ch) => ch.map((v) => v * parts[k]))));
    stems.instrumental = mix.map((ch) => ch.map((v) => v * 0.9));
    const a = assess(mix, stems, DEMUCS.sources);
    const b = assessAccumulated(mix, acc, w, 0, 1);
    expect(b.residualDb).toBeCloseTo(a.residualDb!, 1);
    for (const k of Object.keys(a.stems)) expect(b.stems[k].share_db).toBeCloseTo(a.stems[k].share_db, 1);
  });
});
