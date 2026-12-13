/**
 * Synthesized demo session: four short stems (drums, bass, chords, lead)
 * generated procedurally so a new user can try SRI without their own audio.
 * These are synthesized *stems*, NOT the output of AI separation, and the UI
 * says so. Deterministic: same output every time.
 */

export interface DemoStem {
  name: string;
  channels: Float32Array[];
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export function generateDemo(sampleRate = 48000, bars = 8, bpm = 112): DemoStem[] {
  const beat = (60 / bpm) * sampleRate;
  const len = Math.round(beat * 4 * bars);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

  // ---- drums (stereo-ish: hats slightly right)
  const dL = new Float32Array(len);
  const dR = new Float32Array(len);
  const hit = (at: number, fn: (t: number, i: number) => [number, number], dur: number) => {
    const s = Math.round(at);
    const n = Math.min(len - s, Math.round(dur * sampleRate));
    for (let i = 0; i < n; i++) {
      const [l, r] = fn(i / sampleRate, i);
      dL[s + i] += l;
      dR[s + i] += r;
    }
  };
  for (let b = 0; b < bars * 4; b++) {
    const t0 = b * beat;
    if (b % 2 === 0 || b % 8 === 7) {
      hit(t0, (t) => {
        const f = 50 + 90 * Math.exp(-t * 30);
        const v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 7) * 0.9;
        return [v, v];
      }, 0.45);
    }
    if (b % 2 === 1) {
      hit(t0, (t) => {
        const v = (rnd() * 0.5 + Math.sin(2 * Math.PI * 190 * t) * 0.4) * Math.exp(-t * 14) * 0.6;
        return [v, v];
      }, 0.3);
    }
    for (const sub of [0, 0.5]) {
      hit(t0 + sub * beat, (t) => {
        const v = rnd() * Math.exp(-t * 60) * (sub ? 0.18 : 0.28);
        return [v * 0.7, v];
      }, 0.08);
    }
  }

  // ---- bass (mono): Am – F – C – G, one bar each
  const roots = [45, 41, 48, 43];
  const bass = new Float32Array(len);
  const pattern = [0, 0, 12, 0, 7, 0, 12, 10];
  for (let bar = 0; bar < bars; bar++) {
    for (let k = 0; k < 8; k++) {
      const s = Math.round(bar * 4 * beat + k * (beat / 2));
      const n = Math.round(beat / 2 * 0.92);
      const f = midi(roots[bar % 4] - 12 + pattern[k]);
      let ph = 0;
      for (let i = 0; i < n && s + i < len; i++) {
        ph += f / sampleRate;
        const saw = 2 * (ph - Math.floor(ph + 0.5));
        const env = Math.min(1, i / 120) * Math.exp(-i / sampleRate * 3);
        bass[s + i] += (Math.sin(2 * Math.PI * ph) * 0.6 + saw * 0.25) * env * 0.5;
      }
    }
  }
  // gentle one-pole low-pass
  for (let i = 1; i < len; i++) bass[i] = bass[i - 1] + 0.18 * (bass[i] - bass[i - 1]);

  // ---- chords (stereo pad)
  const chords = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];
  const pL = new Float32Array(len);
  const pR = new Float32Array(len);
  for (let bar = 0; bar < bars; bar++) {
    const s = Math.round(bar * 4 * beat);
    const n = Math.round(4 * beat);
    chords[bar % 4].forEach((note, vi) => {
      const f = midi(note);
      for (let i = 0; i < n && s + i < len; i++) {
        const t = i / sampleRate;
        const env = Math.min(1, t * 4) * Math.min(1, (n - i) / (sampleRate * 0.15));
        const v = (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 2.003 * t)) * env * 0.09;
        pL[s + i] += v * (vi === 0 ? 1 : 0.7);
        pR[s + i] += v * (vi === 2 ? 1 : 0.7);
      }
    });
  }

  // ---- lead (mono): arpeggio in the second half
  const lead = new Float32Array(len);
  const arp = [0, 3, 7, 12, 7, 3];
  for (let bar = Math.floor(bars / 2); bar < bars; bar++) {
    const base = chords[bar % 4][0] + 12;
    for (let k = 0; k < 8; k++) {
      const s = Math.round(bar * 4 * beat + k * (beat / 2));
      const n = Math.round(beat / 2);
      const f = midi(base + arp[k % arp.length]);
      for (let i = 0; i < n && s + i < len; i++) {
        const t = i / sampleRate;
        const vib = 1 + 0.003 * Math.sin(2 * Math.PI * 5.5 * t);
        const sq = Math.sign(Math.sin(2 * Math.PI * f * vib * t)) * 0.25 + Math.sin(2 * Math.PI * f * vib * t) * 0.5;
        lead[s + i] += sq * Math.exp(-t * 5) * Math.min(1, i / 60) * 0.32;
      }
    }
  }
  for (let i = 1; i < len; i++) lead[i] = lead[i - 1] + 0.35 * (lead[i] - lead[i - 1]);

  // Normalise each stem to a -3 dBFS peak so the mix has headroom.
  const norm = (chs: Float32Array[]) => {
    let pk = 0;
    for (const ch of chs) for (let i = 0; i < ch.length; i++) pk = Math.max(pk, Math.abs(ch[i]));
    const g = pk > 0 ? 0.708 / pk : 1;
    for (const ch of chs) for (let i = 0; i < ch.length; i++) ch[i] *= g;
    return chs;
  };
  [[dL, dR], [bass], [pL, pR], [lead]].forEach(norm);

  return [
    { name: 'Demo Drums', channels: [dL, dR] },
    { name: 'Demo Bass', channels: [bass] },
    { name: 'Demo Chords', channels: [pL, pR] },
    { name: 'Demo Lead', channels: [lead] },
  ];
}
