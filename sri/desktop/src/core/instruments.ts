/**
 * Built-in instruments (ADR 0007). Every sound is synthesised from code: no
 * sample files, so nothing here has a third-party licence. Rendering is
 * offline and deterministic (seeded noise), so the same pattern always gives
 * the same audio on every device, and a pattern's notes are its only source
 * of truth. Pure: no DOM, no Web Audio.
 */
import type { Pattern } from './types';

export type Family = 'drums' | 'bass' | 'keys' | 'synth' | 'strings' | 'brass' | 'mallets' | 'plucked';

export interface InstrumentDef {
  id: string;
  name: string;
  family: Family;
  kind: 'drums' | 'melodic';
  description: string;
  /** Playable MIDI range (melodic). */
  low: number;
  high: number;
  /** Lowest note shown when the piano roll opens. */
  view: number;
}

export const INSTRUMENTS: InstrumentDef[] = [
  { id: 'kit-808', name: '808-style drum kit', family: 'drums', kind: 'drums', description: 'Boomy electronic kick, snappy snare, clap, hats, toms, cymbals', low: 36, high: 70, view: 36 },
  { id: 'kit-tight', name: 'Tight drum kit', family: 'drums', kind: 'drums', description: 'Short, punchy electronic kit for pop and house', low: 36, high: 70, view: 36 },
  { id: 'synth-bass', name: 'Synth bass', family: 'bass', kind: 'melodic', description: 'Saw and square through a plucky filter', low: 24, high: 67, view: 31 },
  { id: 'sub-bass', name: 'Sub bass', family: 'bass', kind: 'melodic', description: 'Deep, clean low end (808-style)', low: 21, high: 60, view: 26 },
  { id: 'epiano', name: 'Electric piano', family: 'keys', kind: 'melodic', description: 'FM electric piano, bell-like attack', low: 33, high: 100, view: 52 },
  { id: 'organ', name: 'Drawbar organ', family: 'keys', kind: 'melodic', description: 'Additive organ with key click', low: 33, high: 100, view: 48 },
  { id: 'pad', name: 'Warm pad', family: 'synth', kind: 'melodic', description: 'Wide detuned pad, slow attack', low: 33, high: 96, view: 48 },
  { id: 'lead', name: 'Square lead', family: 'synth', kind: 'melodic', description: 'Bright lead with vibrato', low: 45, high: 100, view: 60 },
  { id: 'strings', name: 'Synth strings', family: 'strings', kind: 'melodic', description: 'Ensemble strings (synthesised, not recorded)', low: 33, high: 96, view: 52 },
  { id: 'brass', name: 'Synth brass', family: 'brass', kind: 'melodic', description: 'Brassy swell (synthesised, not recorded)', low: 36, high: 88, view: 48 },
  { id: 'pluck', name: 'Plucked string', family: 'plucked', kind: 'melodic', description: 'Physical-model plucked string (Karplus–Strong)', low: 36, high: 96, view: 52 },
  { id: 'bell', name: 'FM bell', family: 'mallets', kind: 'melodic', description: 'Glassy bell that rings on', low: 48, high: 108, view: 64 },
  { id: 'marimba', name: 'Marimba', family: 'mallets', kind: 'melodic', description: 'Wooden mallet tone (synthesised)', low: 45, high: 100, view: 57 },
];

export function instrument(id: string): InstrumentDef {
  return INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];
}

/** Drum sounds, top row to bottom row of the beat grid (most used first). Pitches follow General MIDI. */
export const DRUM_VOICES: { pitch: number; name: string }[] = [
  { pitch: 36, name: 'Kick' },
  { pitch: 38, name: 'Snare' },
  { pitch: 39, name: 'Clap' },
  { pitch: 37, name: 'Rim' },
  { pitch: 42, name: 'Closed hat' },
  { pitch: 46, name: 'Open hat' },
  { pitch: 70, name: 'Shaker' },
  { pitch: 56, name: 'Cowbell' },
  { pitch: 45, name: 'Low tom' },
  { pitch: 47, name: 'Mid tom' },
  { pitch: 50, name: 'High tom' },
  { pitch: 51, name: 'Ride' },
  { pitch: 49, name: 'Crash' },
];

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(pitch: number): string {
  return `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
}
export function midiToHz(pitch: number): number {
  return 440 * 2 ** ((pitch - 69) / 12);
}

// ---------------------------------------------------------------- building blocks

/** Small deterministic PRNG (mulberry32) so noise is the same on every render. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RBJ biquad filter. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(
    private type: 'lowpass' | 'highpass' | 'bandpass',
    private sr: number,
    freq: number,
    private q = 0.707,
  ) {
    this.set(freq);
  }
  set(freq: number, q = this.q) {
    const f = Math.min(Math.max(freq, 10), this.sr * 0.45);
    const w = (2 * Math.PI * f) / this.sr;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    if (this.type === 'lowpass') {
      this.b0 = (1 - cos) / 2 / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else if (this.type === 'highpass') {
      this.b0 = (1 + cos) / 2 / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Band-limited (polyBLEP) oscillators. `phase` in 0..1, `dt` = f/sr. */
function blep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}
const saw = (ph: number, dt: number) => 2 * ph - 1 - blep(ph, dt);
const square = (ph: number, dt: number) => (ph < 0.5 ? 1 : -1) + blep(ph, dt) - blep((ph + 0.5) % 1, dt);

/** ADSR level at frame i for a note held `hold` frames. Times in seconds. */
function adsr(i: number, hold: number, sr: number, a: number, d: number, s: number, r: number): number {
  const t = i / sr;
  const level = (tt: number) => (tt < a ? tt / a : tt < a + d ? 1 - ((1 - s) * (tt - a)) / d : s);
  if (i < hold) return level(t);
  const atRelease = level(hold / sr);
  const tr = (i - hold) / sr;
  return tr >= r ? 0 : atRelease * (1 - tr / r);
}

type Voice = (pitch: number, vel: number, hold: number, sr: number) => { out: [Float32Array, Float32Array] };

function make(len: number): [Float32Array, Float32Array] {
  return [new Float32Array(len), new Float32Array(len)];
}
function panInto(out: [Float32Array, Float32Array], mono: Float32Array, pan: number, gain: number) {
  const th = ((pan + 1) * Math.PI) / 4;
  const gl = Math.cos(th) * Math.SQRT2 * gain;
  const gr = Math.sin(th) * Math.SQRT2 * gain;
  for (let i = 0; i < mono.length; i++) {
    out[0][i] += mono[i] * gl;
    out[1][i] += mono[i] * gr;
  }
}

// ---------------------------------------------------------------- drums

function drum(pitch: number, vel: number, sr: number, tight: boolean): [Float32Array, Float32Array] {
  const rand = rng(pitch * 7919 + (tight ? 1 : 0));
  const noise = () => rand() * 2 - 1;
  const k = tight ? 0.55 : 1;
  const dur = { 49: 2.2, 51: 1.6, 46: 0.7, 36: tight ? 0.4 : 0.8 }[pitch] ?? 0.5;
  const n = Math.round(dur * sr);
  const m = new Float32Array(n);
  const metal = (t: number) => {
    let s = 0;
    for (const f of [317, 425.6, 390.3, 524.1, 618.9, 682.3]) s += (t * f * 1.6) % 1 < 0.5 ? 1 : -1;
    return s / 6;
  };
  let pan = 0;
  let ph = 0;
  switch (pitch) {
    case 36: {
      // kick: sine with a fast downward pitch sweep and a click
      const f0 = tight ? 55 : 46;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const f = f0 + (165 - f0) * Math.exp(-t / 0.035);
        ph += f / sr;
        m[i] = Math.sin(2 * Math.PI * ph) * Math.exp(-t / (0.3 * k)) + noise() * 0.25 * Math.exp(-t / 0.003);
      }
      break;
    }
    case 38: {
      const hp = new Biquad('highpass', sr, 1400);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const tone = (Math.sin(2 * Math.PI * 185 * t) + 0.5 * Math.sin(2 * Math.PI * 330 * t)) * Math.exp(-t / 0.05);
        m[i] = 0.55 * tone + 0.75 * hp.run(noise()) * Math.exp(-t / (0.14 * k));
      }
      break;
    }
    case 37: {
      const bp = new Biquad('bandpass', sr, 2200, 3);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        m[i] = (Math.sin(2 * Math.PI * 1700 * t) * 0.6 + bp.run(noise()) * 2) * Math.exp(-t / 0.012);
      }
      break;
    }
    case 39: {
      const bp = new Biquad('bandpass', sr, 1250, 0.9);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let e = Math.exp(-t / (0.11 * k)) * (t > 0.03 ? 1 : 0);
        for (const b of [0, 0.011, 0.022]) if (t >= b) e += Math.exp(-(t - b) / 0.006);
        m[i] = bp.run(noise()) * e * 1.6;
      }
      pan = -0.1;
      break;
    }
    case 42:
    case 46:
    case 70: {
      const hp = new Biquad('highpass', sr, pitch === 70 ? 6000 : 7500);
      const tau = pitch === 46 ? 0.22 * (tight ? 0.6 : 1) : pitch === 70 ? 0.05 : 0.03 * (tight ? 0.7 : 1);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const att = pitch === 70 ? Math.min(1, t / 0.012) : 1;
        const src = pitch === 70 ? noise() : 0.6 * noise() + 0.6 * metal(t);
        m[i] = hp.run(src) * Math.exp(-t / tau) * att * 0.8;
      }
      pan = pitch === 70 ? 0.3 : 0.2;
      break;
    }
    case 45:
    case 47:
    case 50: {
      const f0 = pitch === 45 ? 98 : pitch === 47 ? 135 : 185;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        ph += (f0 * (1 + 0.5 * Math.exp(-t / 0.05))) / sr;
        m[i] = (Math.sin(2 * Math.PI * ph) + noise() * 0.08 * Math.exp(-t / 0.01)) * Math.exp(-t / (0.22 * k));
      }
      pan = pitch === 45 ? -0.35 : pitch === 47 ? 0 : 0.35;
      break;
    }
    case 49:
    case 51: {
      const hp = new Biquad('highpass', sr, pitch === 49 ? 4500 : 5500);
      const tau = (pitch === 49 ? 0.9 : 0.55) * (tight ? 0.7 : 1);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const src = pitch === 49 ? 0.8 * noise() + 0.5 * metal(t) : 0.3 * noise() + 0.6 * metal(t * 1.3) + 0.2 * Math.sin(2 * Math.PI * 3100 * t);
        m[i] = hp.run(src) * Math.exp(-t / tau) * (pitch === 49 ? 0.55 : 0.95);
      }
      pan = pitch === 49 ? -0.25 : 0.3;
      break;
    }
    case 56: {
      const bp = new Biquad('bandpass', sr, 2600, 1.2);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const s = ((t * 562) % 1 < 0.5 ? 1 : -1) + ((t * 845) % 1 < 0.5 ? 1 : -1);
        m[i] = bp.run(s) * Math.exp(-t / 0.09) * 0.5;
      }
      pan = 0.15;
      break;
    }
    default:
      break; // unknown drum pitch: silence (the grid only offers the voices above)
  }
  const out = make(n);
  panInto(out, m, pan, 0.5 * vel);
  return out;
}

// ---------------------------------------------------------------- melodic voices

const TAIL: Record<string, number> = {
  'synth-bass': 0.08, 'sub-bass': 0.1, epiano: 0.4, organ: 0.08, pad: 1.2, lead: 0.15, strings: 0.5, brass: 0.15, pluck: 0.25, bell: 2.5, marimba: 0.8,
};

const MELODIC: Record<string, Voice> = {
  'synth-bass': (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL['synth-bass'] * sr);
    const m = new Float32Array(n);
    const lp = new Biquad('lowpass', sr, 800, 1.1);
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 31) === 0) lp.set(170 + 2300 * vel * Math.exp(-t / 0.12));
      p1 = (p1 + f / sr) % 1;
      p2 = (p2 + f / 2 / sr) % 1;
      m[i] = lp.run(0.6 * saw(p1, f / sr) + 0.5 * square(p2, f / 2 / sr)) * adsr(i, hold, sr, 0.003, 0.25, 0.6, TAIL['synth-bass']);
    }
    const out = make(n);
    panInto(out, m, 0, 0.42 * (0.4 + 0.6 * vel));
    return { out };
  },
  'sub-bass': (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL['sub-bass'] * sr);
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      m[i] = (Math.sin(2 * Math.PI * f * t) + 0.15 * Math.sin(4 * Math.PI * f * t)) * adsr(i, hold, sr, 0.005, 0.1, 0.9, TAIL['sub-bass']);
    }
    const out = make(n);
    panInto(out, m, 0, 0.55 * (0.4 + 0.6 * vel));
    return { out };
  },
  epiano: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.epiano * sr);
    const out = make(n);
    for (let c = 0; c < 2; c++) {
      const fc = f * (c ? 1.0015 : 0.9985); // slight stereo detune
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const idx = (0.6 + 2.2 * vel) * Math.exp(-t / 0.35) + 0.25;
        const car = Math.sin(2 * Math.PI * fc * t + idx * Math.sin(2 * Math.PI * fc * t));
        const tine = Math.sin(2 * Math.PI * 14 * fc * t) * Math.exp(-t / 0.02) * 0.1 * vel;
        const env = (i < hold ? Math.exp(-t / 1.8) : Math.exp(-hold / sr / 1.8) * Math.max(0, 1 - (i - hold) / sr / TAIL.epiano)) * Math.min(1, t / 0.002);
        out[c][i] = (car + tine) * env * 0.3 * (0.35 + 0.65 * vel);
      }
    }
    return { out };
  },
  organ: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.organ * sr);
    const m = new Float32Array(n);
    const bars: [number, number][] = [[0.5, 0.5], [1, 1], [1.5, 0.4], [2, 0.6], [3, 0.3], [4, 0.25], [6, 0.12]];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let s = 0;
      for (const [h, a] of bars) if (f * h < sr / 2) s += a * Math.sin(2 * Math.PI * f * h * t);
      s += 0.35 * Math.sin(2 * Math.PI * f * 3 * t) * Math.exp(-t / 0.15); // percussion
      m[i] = s * adsr(i, hold, sr, 0.005, 0, 1, TAIL.organ);
    }
    const out = make(n);
    panInto(out, m, 0, 0.11 * (0.5 + 0.5 * vel));
    return { out };
  },
  pad: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.pad * sr);
    const out = make(n);
    const detune = [
      [-14, -5, 3],
      [-3, 6, 13],
    ];
    for (let c = 0; c < 2; c++) {
      const lp = new Biquad('lowpass', sr, 1800, 0.8);
      const ph = [0.1, 0.5, 0.8];
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        if ((i & 63) === 0) lp.set(1500 + 700 * Math.sin(2 * Math.PI * 0.25 * t + c));
        let s = 0;
        for (let k = 0; k < 3; k++) {
          const fk = f * 2 ** (detune[c][k] / 1200);
          ph[k] = (ph[k] + fk / sr) % 1;
          s += saw(ph[k], fk / sr);
        }
        out[c][i] = lp.run(s) * adsr(i, hold, sr, 0.45, 0.5, 0.8, TAIL.pad) * 0.12 * (0.5 + 0.5 * vel);
      }
    }
    return { out };
  },
  strings: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.strings * sr);
    const out = make(n);
    for (let c = 0; c < 2; c++) {
      const lp = new Biquad('lowpass', sr, 3200, 0.7);
      const ph = [0, 0.33, 0.66];
      const det = c ? [-9, 2, 7] : [-6, 0, 10];
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const vib = 1 + 0.003 * Math.min(1, Math.max(0, (t - 0.2) / 0.3)) * Math.sin(2 * Math.PI * 5.5 * t + c);
        let s = 0;
        for (let k = 0; k < 3; k++) {
          const fk = f * vib * 2 ** (det[k] / 1200);
          ph[k] = (ph[k] + fk / sr) % 1;
          s += saw(ph[k], fk / sr);
        }
        out[c][i] = lp.run(s) * adsr(i, hold, sr, 0.18, 0.3, 0.85, TAIL.strings) * 0.14 * (0.5 + 0.5 * vel);
      }
    }
    return { out };
  },
  lead: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.lead * sr);
    const m = new Float32Array(n);
    const lp = new Biquad('lowpass', sr, 4500, 1.2);
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const vib = 1 + 0.004 * Math.min(1, Math.max(0, (t - 0.25) / 0.2)) * Math.sin(2 * Math.PI * 5 * t);
      const fa = f * vib;
      p1 = (p1 + fa / sr) % 1;
      p2 = (p2 + (fa * 1.004) / sr) % 1;
      m[i] = lp.run(0.5 * square(p1, fa / sr) + 0.3 * saw(p2, (fa * 1.004) / sr)) * adsr(i, hold, sr, 0.008, 0.15, 0.75, TAIL.lead);
    }
    const out = make(n);
    panInto(out, m, 0, 0.32 * (0.5 + 0.5 * vel));
    return { out };
  },
  brass: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.brass * sr);
    const m = new Float32Array(n);
    const lp = new Biquad('lowpass', sr, 600, 1);
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 31) === 0) lp.set(450 + 3000 * vel * Math.min(1, t / 0.08) * (0.65 + 0.35 * Math.exp(-t / 0.3)));
      p1 = (p1 + f / sr) % 1;
      p2 = (p2 + (f * 1.003) / sr) % 1;
      m[i] = lp.run(saw(p1, f / sr) + saw(p2, (f * 1.003) / sr)) * adsr(i, hold, sr, 0.04, 0.2, 0.8, TAIL.brass);
    }
    const out = make(n);
    panInto(out, m, 0, 0.16 * (0.5 + 0.5 * vel));
    return { out };
  },
  pluck: (pitch, vel, hold, sr) => {
    // Karplus–Strong with a fractional delay, so it stays in tune.
    const f = midiToHz(pitch);
    const n = Math.max(hold, Math.round(0.05 * sr)) + Math.round(TAIL.pluck * sr);
    const period = sr / f;
    const size = Math.ceil(period) + 2;
    const buf = new Float32Array(size);
    const rand = rng(pitch * 31 + 7);
    const lp = new Biquad('lowpass', sr, 1500 + 6000 * vel);
    for (let i = 0; i < size; i++) buf[i] = lp.run(rand() * 2 - 1);
    const decay = 0.996 - Math.max(0, pitch - 60) * 0.0004;
    const m = new Float32Array(n);
    let w = 0;
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const rp = (w - period + size * 4) % size;
      const i0 = Math.floor(rp);
      const fr = rp - i0;
      const x = buf[i0 % size] * (1 - fr) + buf[(i0 + 1) % size] * fr;
      const y = decay * 0.5 * (x + prev);
      prev = x;
      buf[w] = y;
      w = (w + 1) % size;
      const rel = i < hold ? 1 : Math.max(0, 1 - (i - hold) / sr / TAIL.pluck);
      m[i] = y * rel;
    }
    const out = make(n);
    panInto(out, m, 0.05, 0.6 * (0.4 + 0.6 * vel));
    return { out };
  },
  bell: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = hold + Math.round(TAIL.bell * sr);
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const idx = 3 * vel * Math.exp(-t / 0.8) + 0.3;
      m[i] = Math.sin(2 * Math.PI * f * t + idx * Math.sin(2 * Math.PI * f * 3.5 * t)) * Math.exp(-t / 1.6) * Math.min(1, t / 0.001);
    }
    // release only after the hold: let the bell ring through the tail, then end smoothly
    for (let i = Math.max(hold, n - Math.round(0.05 * sr)); i < n; i++) m[i] *= Math.max(0, (n - i) / Math.round(0.05 * sr));
    const out = make(n);
    panInto(out, m, 0.1, 0.25 * (0.4 + 0.6 * vel));
    return { out };
  },
  marimba: (pitch, vel, hold, sr) => {
    const f = midiToHz(pitch);
    const n = Math.round(TAIL.marimba * sr) + Math.min(hold, Math.round(0.2 * sr));
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const s =
        Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.35) +
        0.4 * Math.sin(2 * Math.PI * 4 * f * t) * Math.exp(-t / 0.05) +
        (10 * f < sr / 2 ? 0.1 * Math.sin(2 * Math.PI * 10 * f * t) * Math.exp(-t / 0.012) : 0);
      m[i] = s * Math.min(1, t / 0.0015) * Math.min(1, (n - i) / (0.02 * sr));
    }
    const out = make(n);
    panInto(out, m, -0.05, 0.4 * (0.4 + 0.6 * vel));
    return { out };
  },
};

// ---------------------------------------------------------------- notes and patterns

/** Applied to every rendered note (see renderNote). */
export const OUTPUT_TRIM = 0.6;

const noteCache = new Map<string, [Float32Array, Float32Array]>();

/**
 * One note as stereo audio: `hold` frames held, plus the instrument's release.
 * Results are cached, so editing a pattern only renders the notes that changed.
 */
export function renderNote(instrumentId: string, pitch: number, velocity: number, hold: number, sr: number): [Float32Array, Float32Array] {
  const def = instrument(instrumentId);
  const vel = Math.min(1, Math.max(0, velocity));
  const key = `${def.id}|${pitch}|${vel.toFixed(3)}|${def.kind === 'drums' ? 0 : hold}|${sr}`;
  const hit = noteCache.get(key);
  if (hit) return hit;
  const out = def.kind === 'drums' ? drum(pitch, vel, sr, def.id === 'kit-tight') : MELODIC[def.id](pitch, vel, Math.max(1, hold), sr).out;
  // Headroom: about -4.4 dB on every voice, so a beat, a bass line and chords
  // played together stay under 0 dBFS at track gain 1.
  for (const ch of out) for (let i = 0; i < ch.length; i++) ch[i] *= OUTPUT_TRIM;
  noteCache.set(key, out);
  if (noteCache.size > 600) noteCache.delete(noteCache.keys().next().value!);
  return out;
}

export interface PatternGeometry {
  /** Steps in the whole pattern. */
  steps: number;
  /** Frames per step (not rounded). */
  stepFrames: number;
  /** Rendered length in frames (integer). */
  frames: number;
  stepsPerBar: number;
}

/** Where steps fall in frames, from the project's tempo and time signature. */
export function patternGeometry(pat: Pick<Pattern, 'bars' | 'stepsPerBeat'>, tempo: number, timeSig: [number, number], sr: number): PatternGeometry {
  const beatSec = (60 / tempo) * (4 / timeSig[1]);
  const stepFrames = (beatSec * sr) / pat.stepsPerBeat;
  const stepsPerBar = timeSig[0] * pat.stepsPerBeat;
  const steps = pat.bars * stepsPerBar;
  return { steps, stepFrames, frames: Math.round(steps * stepFrames), stepsPerBar };
}

/**
 * Render a pattern as one seamless loop: exactly `frames` long, and the
 * release of notes near the end wraps around to the start, so the loop
 * repeats without gaps or clicks.
 */
export function renderPattern(pat: Pattern, tempo: number, timeSig: [number, number], sr: number): [Float32Array, Float32Array] {
  const g = patternGeometry(pat, tempo, timeSig, sr);
  const out = make(g.frames);
  for (const note of pat.notes) {
    if (note.step >= g.steps) continue;
    const start = Math.round(note.step * g.stepFrames);
    const hold = Math.max(1, Math.round(Math.min(note.length, g.steps - note.step) * g.stepFrames));
    const [l, r] = renderNote(pat.instrument, note.pitch, note.velocity, hold, sr);
    for (let i = 0; i < l.length; i++) {
      const j = (start + i) % g.frames;
      out[0][j] += l[i];
      out[1][j] += r[i];
    }
  }
  return out;
}
