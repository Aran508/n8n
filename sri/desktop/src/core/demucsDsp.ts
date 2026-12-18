/**
 * Signal processing around the HTDemucs network, so separation can run in the
 * browser (ADR 0006). Everything here is pure and matches the PyTorch code it
 * replaces sample for sample (within float rounding):
 *
 *  - stftInput / istftAdd: demucs `HTDemucs._spec` / `_ispec` (torch.stft and
 *    torch.istft, normalized, periodic Hann, n_fft 4096, hop 1024)
 *  - resample: torchaudio `resample` with sinc_interp_kaiser, width 64,
 *    rolloff 0.9475 (what the Python worker uses)
 *  - segmentPlan / chunkInput / overlapAdd: demucs `apply_model(split=True,
 *    overlap=0.25, shifts=0)` with its triangle cross-fade
 *  - assess: the worker's reference-free quality checks
 *
 * Tests: demucsDsp.test.ts compares against values computed by PyTorch.
 */

export const DEMUCS = {
  sampleRate: 44100,
  segment: 343980, // 7.8 s, the length the model was trained on
  nfft: 4096,
  hop: 1024,
  bins: 2048, // n_fft/2, the Nyquist bin is dropped
  frames: 336, // ceil(segment / hop)
  overlap: 0.25,
  sources: ['drums', 'bass', 'other', 'vocals'] as const,
};

// ---------------------------------------------------------------- FFT

/** In-place iterative radix-2 complex FFT of a fixed power-of-two size. */
export class Fft {
  readonly rev: Uint32Array;
  readonly cos: Float64Array;
  readonly sin: Float64Array;
  constructor(readonly n: number) {
    if (n & (n - 1)) throw new Error('FFT size must be a power of two');
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
  }
  /** Forward (e^-j) when inverse is false; unscaled either way. */
  transform(re: Float64Array, im: Float64Array, inverse = false) {
    const { n, rev, cos, sin } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    const sgn = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step];
          const wi = sgn * sin[k * step];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}

/** Periodic Hann window (torch.hann_window default). */
export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

function reflect(i: number, n: number): number {
  if (i < 0) return -i;
  if (i >= n) return 2 * (n - 1) - i;
  return i;
}

let cached: { fft: Fft; win: Float64Array } | null = null;
function tools() {
  if (!cached) cached = { fft: new Fft(DEMUCS.nfft), win: hann(DEMUCS.nfft) };
  return cached;
}

// ---------------------------------------------------------------- STFT

/**
 * The model's `spec` input for one stereo segment: demucs `_spec` then
 * complex-as-channels, laid out (4, 2048, 336) as ch0 re, ch0 im, ch1 re, ch1 im.
 * Both channels go through one complex FFT (x0 + j·x1) and are split after.
 */
export function stftInput(left: Float32Array, right: Float32Array): Float32Array {
  const { nfft, hop, bins, frames } = DEMUCS;
  const n = left.length;
  const pad = (hop / 2) * 3; // 1536, as in demucs
  const { fft, win } = tools();
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const out = new Float32Array(4 * bins * frames);
  const scale = 1 / Math.sqrt(nfft); // normalized=True
  const plane = bins * frames;
  for (let t = 0; t < frames; t++) {
    // Frame t+2 of torch.stft(center=True) over the reflect-padded signal starts
    // at padded index t*hop, which never reaches stft's own centre padding.
    const base = t * hop - pad;
    for (let k = 0; k < nfft; k++) {
      const xi = reflect(base + k, n);
      re[k] = left[xi] * win[k];
      im[k] = right[xi] * win[k];
    }
    fft.transform(re, im);
    for (let f = 0; f < bins; f++) {
      const g = (nfft - f) & (nfft - 1);
      // X0 = (Z[f] + conj Z[N-f]) / 2, X1 = (Z[f] - conj Z[N-f]) / 2j
      const x0r = (re[f] + re[g]) / 2;
      const x0i = (im[f] - im[g]) / 2;
      const x1r = (im[f] + im[g]) / 2;
      const x1i = (re[g] - re[f]) / 2;
      const idx = f * frames + t;
      out[idx] = x0r * scale;
      out[plane + idx] = x0i * scale;
      out[2 * plane + idx] = x1r * scale;
      out[3 * plane + idx] = x1i * scale;
    }
  }
  return out;
}

/**
 * demucs `_ispec` for both channels of one source, added into `dst0`/`dst1`
 * (length = segment). `spec` is the model's spec_out, `s` the source index.
 */
export function istftAdd(spec: Float32Array, s: number, dst0: Float32Array, dst1: Float32Array) {
  const { nfft, hop, bins, frames } = DEMUCS;
  const length = dst0.length;
  const pad = (hop / 2) * 3;
  const allFrames = frames + 4; // two zero frames each side
  const le = hop * Math.ceil(length / hop) + 2 * pad;
  const total = nfft + hop * (allFrames - 1);
  const { fft, win } = tools();
  const acc0 = new Float64Array(total);
  const acc1 = new Float64Array(total);
  const env = new Float64Array(total);
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const plane = bins * frames;
  const srcBase = s * 4 * plane;
  const scale = 1 / Math.sqrt(nfft); // normalized=True: c2r by 1/sqrt(n)
  for (let fr = 0; fr < allFrames; fr++) {
    const at = fr * hop;
    for (let k = 0; k < nfft; k++) env[at + k] += win[k] * win[k];
    const t = fr - 2;
    if (t < 0 || t >= frames) continue; // zero frame
    // C = A + jB with A, B the Hermitian spectra of channel 0 and 1; ifft(C) = a + jb.
    re.fill(0);
    im.fill(0);
    for (let f = 0; f < bins; f++) {
      const idx = srcBase + f * frames + t;
      const ar = spec[idx];
      const br = spec[2 * plane + idx];
      // c2r ignores the imaginary part of DC
      const ai = f === 0 ? 0 : spec[plane + idx];
      const bi = f === 0 ? 0 : spec[3 * plane + idx];
      re[f] = ar - bi;
      im[f] = ai + br;
      if (f > 0) {
        // bin N-f holds conj(A) + j conj(B)
        const g = nfft - f;
        re[g] = ar + bi;
        im[g] = br - ai;
      }
    }
    // Nyquist bin (2048) is zero: demucs pads it back as zero.
    fft.transform(re, im, true);
    for (let k = 0; k < nfft; k++) {
      acc0[at + k] += re[k] * scale * win[k];
      acc1[at + k] += im[k] * scale * win[k];
    }
  }
  const start = nfft / 2 + pad; // istft centre trim, then demucs' [pad : pad+length]
  if (start + length > total || le < pad + length) throw new Error('istft length mismatch');
  for (let j = 0; j < length; j++) {
    const e = env[start + j];
    if (e > 1e-11) {
      dst0[j] += acc0[start + j] / e;
      dst1[j] += acc1[start + j] / e;
    }
  }
}

/**
 * Turn one model run into stems: stem = time branch + iSTFT(spectral branch).
 * Returns [source][channel] arrays of length `segment`.
 */
export function segmentStems(specOut: Float32Array, timeOut: Float32Array): Float32Array[][] {
  const L = DEMUCS.segment;
  return DEMUCS.sources.map((_, s) => {
    const c0 = timeOut.slice((s * 2) * L, (s * 2 + 1) * L);
    const c1 = timeOut.slice((s * 2 + 1) * L, (s * 2 + 2) * L);
    istftAdd(specOut, s, c0, c1);
    return [c0, c1];
  });
}

// ---------------------------------------------------------------- segments

export interface SegmentPlanItem {
  offset: number; // where the chunk starts in the song
  chunkLength: number; // samples of real audio it covers (<= segment)
}

/** demucs apply_model(split=True): offsets every 0.75 segment. */
export function segmentPlan(length: number): SegmentPlanItem[] {
  const L = DEMUCS.segment;
  const stride = Math.floor((1 - DEMUCS.overlap) * L);
  const out: SegmentPlanItem[] = [];
  for (let offset = 0; offset < length; offset += stride) out.push({ offset, chunkLength: Math.min(L, length - offset) });
  return out;
}

/** TensorChunk.padded(segment): a short last chunk is centred in real surrounding audio, zeros past the ends. */
export function chunkInput(channels: Float32Array[], item: SegmentPlanItem): Float32Array[] {
  const L = DEMUCS.segment;
  const total = channels[0].length;
  const delta = L - item.chunkLength;
  const start = item.offset - Math.floor(delta / 2);
  return channels.map((ch) => {
    const out = new Float32Array(L);
    const a = Math.max(0, start);
    const b = Math.min(total, start + L);
    if (b > a) out.set(ch.subarray(a, b), a - start);
    return out;
  });
}

let triangle: Float32Array | null = null;
/** Triangle cross-fade weight, max 1 in the middle (transition_power 1). */
export function segmentWeight(): Float32Array {
  if (!triangle) {
    const L = DEMUCS.segment;
    const h = Math.floor(L / 2);
    triangle = new Float32Array(L);
    for (let i = 0; i < L; i++) triangle[i] = (i < h ? i + 1 : L - i) / h;
  }
  return triangle;
}

/** Add one chunk's stems into the song-length accumulators (center_trim, then weighted add). */
export function overlapAdd(acc: Float32Array[][], weightSum: Float32Array, stems: Float32Array[][], item: SegmentPlanItem) {
  const w = segmentWeight();
  const trim = Math.floor((DEMUCS.segment - item.chunkLength) / 2);
  for (let s = 0; s < stems.length; s++)
    for (let c = 0; c < stems[s].length; c++) {
      const dst = acc[s][c];
      const src = stems[s][c];
      for (let i = 0; i < item.chunkLength; i++) dst[item.offset + i] += w[i] * src[trim + i];
    }
  for (let i = 0; i < item.chunkLength; i++) weightSum[item.offset + i] += w[i];
}

// ---------------------------------------------------------------- normalisation

/** Zero-mean, unit-std on the mono reference, as the Demucs CLI and the Python worker do. */
export function normalisation(channels: Float32Array[]): { mean: number; std: number } {
  const n = channels[0].length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const ch of channels) v += ch[i];
    sum += v / channels.length;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const ch of channels) v += ch[i];
    const d = v / channels.length - mean;
    sq += d * d;
  }
  let std = n > 1 ? Math.sqrt(sq / (n - 1)) : 1;
  if (!Number.isFinite(std) || std < 1e-8) std = 1;
  return { mean, std };
}

// ---------------------------------------------------------------- resampling

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 200; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * torchaudio.functional.resample(lowpass_filter_width=64, rolloff=0.9475,
 * resampling_method="sinc_interp_kaiser", beta=14.769656459379492).
 */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  const g = gcd(from, to);
  const orig = from / g;
  const neu = to / g;
  const lpw = 64;
  const beta = 14.769656459379492;
  const base = Math.min(orig, neu) * 0.9475;
  const width = Math.ceil((lpw * orig) / base);
  const K = 2 * width + orig;
  const kernel = new Float32Array(neu * K);
  const i0b = besselI0(beta);
  const scale = base / orig;
  for (let p = 0; p < neu; p++)
    for (let k = 0; k < K; k++) {
      let t = (-p / neu + (k - width) / orig) * base;
      t = Math.max(-lpw, Math.min(lpw, t));
      const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - (t / lpw) ** 2))) / i0b;
      const a = t * Math.PI;
      kernel[p * K + k] = (a === 0 ? 1 : Math.sin(a) / a) * win * scale;
    }
  const n = x.length;
  const padded = new Float32Array(n + 2 * width + orig);
  padded.set(x, width);
  const target = Math.ceil((neu * n) / orig);
  const out = new Float32Array(target);
  for (let j = 0, o = 0; o < target; j++) {
    const at = j * orig;
    for (let p = 0; p < neu && o < target; p++, o++) {
      let acc = 0;
      const kb = p * K;
      for (let k = 0; k < K; k++) acc += padded[at + k] * kernel[kb + k];
      out[o] = acc;
    }
  }
  return out;
}

// ---------------------------------------------------------------- quality

export type Rating = 'good' | 'fair' | 'poor' | 'silent';
export interface StemQuality {
  rms_dbfs: number;
  peak: number;
  share_db: number;
  near_silent: boolean;
  rating: Rating;
  note: string;
}

const dbOf = (x: number) => (x > 1e-20 ? 10 * Math.log10(x) : -200);
const r2 = (x: number) => Math.round(x * 100) / 100;

function meanSquare(chs: Float32Array[]): number {
  let s = 0;
  let n = 0;
  for (const c of chs) {
    for (let i = 0; i < c.length; i++) s += c[i] * c[i];
    n += c.length;
  }
  return n ? s / n : 0;
}

/** Port of sri_ai.separate.assess: reference-free checks, labelled as a proxy in the UI. */
export function assess(
  mix: Float32Array[],
  stems: Record<string, Float32Array[]>,
  modelSources: readonly string[],
): { stems: Record<string, StemQuality>; residualDb: number | null } {
  const mixE = meanSquare(mix);
  let residualDb: number | null = null;
  const parts = modelSources.filter((s) => stems[s]);
  if (parts.length) {
    let s = 0;
    let n = 0;
    for (let c = 0; c < mix.length; c++)
      for (let i = 0; i < mix[c].length; i++) {
        let tot = 0;
        for (const p of parts) tot += stems[p][c][i];
        const d = mix[c][i] - tot;
        s += d * d;
        n++;
      }
    residualDb = mixE > 0 ? dbOf(s / n) - dbOf(mixE) : null;
  }
  const out: Record<string, StemQuality> = {};
  for (const [name, chs] of Object.entries(stems)) {
    const e = meanSquare(chs);
    const rms = dbOf(e);
    const share = mixE > 0 ? dbOf(e) - dbOf(mixE) : -200;
    let peak = 0;
    for (const c of chs) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
    const silent = rms < -60 || share < -40;
    let rating: Rating;
    let note: string;
    if (silent) [rating, note] = ['silent', 'Almost nothing was found for this stem. It is probably not present in this audio.'];
    else if (residualDb !== null && residualDb > -15) [rating, note] = ['poor', 'The stems do not add back up to the original well. Expect artefacts.'];
    else if (share < -25) [rating, note] = ['fair', 'Quiet stem. Low-level stems often carry bleed from other instruments.'];
    else [rating, note] = ['good', 'Model output looks consistent. Listen for bleed from other instruments.'];
    out[name] = { rms_dbfs: r2(rms), peak: Math.round(peak * 1e4) / 1e4, share_db: r2(share), near_silent: silent, rating, note };
  }
  return { stems: out, residualDb: residualDb === null ? null : r2(residualDb) };
}

/**
 * assess() on overlap-add accumulators without building every stem in memory:
 * stem[s][c][i] = acc[s][c][i] / weightSum[i] * std + mean / sources.
 */
export function assessAccumulated(
  mix: Float32Array[],
  acc: Float32Array[][],
  weightSum: Float32Array,
  mean: number,
  std: number,
): { stems: Record<string, StemQuality>; residualDb: number | null } {
  const S = DEMUCS.sources.length;
  const names = [...DEMUCS.sources, 'instrumental'];
  const energy = new Float64Array(names.length);
  const peak = new Float64Array(names.length);
  let mixE = 0;
  let resE = 0;
  let count = 0;
  const v = new Float64Array(S);
  for (let c = 0; c < mix.length; c++)
    for (let i = 0; i < mix[c].length; i++) {
      let total = 0;
      for (let s = 0; s < S; s++) {
        v[s] = (acc[s][c][i] / weightSum[i]) * std + mean / S;
        total += v[s];
        energy[s] += v[s] * v[s];
        peak[s] = Math.max(peak[s], Math.abs(v[s]));
      }
      const inst = v[0] + v[1] + v[2];
      energy[S] += inst * inst;
      peak[S] = Math.max(peak[S], Math.abs(inst));
      const x = mix[c][i];
      mixE += x * x;
      resE += (x - total) * (x - total);
      count++;
    }
  if (!count) return { stems: {}, residualDb: null };
  const mE = mixE / count;
  const residualDb = mE > 0 ? dbOf(resE / count) - dbOf(mE) : null;
  const stems: Record<string, StemQuality> = {};
  names.forEach((name, k) => {
    const e = energy[k] / count;
    const rms = dbOf(e);
    const share = mE > 0 ? dbOf(e) - dbOf(mE) : -200;
    const silent = rms < -60 || share < -40;
    let rating: Rating;
    let note: string;
    if (silent) [rating, note] = ['silent', 'Almost nothing was found for this stem. It is probably not present in this audio.'];
    else if (residualDb !== null && residualDb > -15) [rating, note] = ['poor', 'The stems do not add back up to the original well. Expect artefacts.'];
    else if (share < -25) [rating, note] = ['fair', 'Quiet stem. Low-level stems often carry bleed from other instruments.'];
    else [rating, note] = ['good', 'Model output looks consistent. Listen for bleed from other instruments.'];
    stems[name] = { rms_dbfs: r2(rms), peak: Math.round(peak[k] * 1e4) / 1e4, share_db: r2(share), near_silent: silent, rating, note };
  });
  return { stems, residualDb: residualDb === null ? null : r2(residualDb) };
}

/** Stems the app can ask for, and how derived ones are built (matches models.py). */
export const DERIVED: Record<string, readonly string[]> = { instrumental: ['drums', 'bass', 'other'] };
