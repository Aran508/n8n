/**
 * Offline mixdown in 32-bit float. This is the reference renderer used for
 * export and for tests; the native engine must produce bit-comparable output
 * (within float tolerance) for the same project.
 */
import { audibleTracks, fadeGain, projectLength } from './timeline';
import type { Id, Project } from './types';

export interface DecodedAsset {
  sampleRate: number;
  channels: Float32Array[];
}

export interface RenderOptions {
  from?: number;
  to?: number;
  /** Restrict to these track ids (still honours mute/solo among them). */
  trackIds?: Id[];
  outputChannels?: 1 | 2;
}

export interface RenderResult {
  sampleRate: number;
  channels: Float32Array[];
  peak: number;
  clippedSamples: number;
}

/** Equal-power pan law (-3 dB at centre). Returns [left, right] gains. */
export function panGains(pan: number): [number, number] {
  const p = Math.min(1, Math.max(-1, pan));
  const angle = ((p + 1) / 2) * (Math.PI / 2);
  return [Math.cos(angle), Math.sin(angle)];
}

/** Balance law for stereo sources: attenuates the opposite side, unity at centre. */
export function balanceGains(pan: number): [number, number] {
  const p = Math.min(1, Math.max(-1, pan));
  return [Math.min(1, 1 - p), Math.min(1, 1 + p)];
}

export function renderProject(project: Project, assets: Map<Id, DecodedAsset>, opts: RenderOptions = {}): RenderResult {
  const from = Math.max(0, opts.from ?? 0);
  const to = Math.max(from, opts.to ?? projectLength(project));
  const len = to - from;
  const outCh = opts.outputChannels ?? 2;
  const out = Array.from({ length: outCh }, () => new Float32Array(len));

  let tracks = audibleTracks(project);
  if (opts.trackIds) tracks = tracks.filter((t) => opts.trackIds!.includes(t.id));

  for (const track of tracks) {
    const [pl, pr] = panGains(track.pan);
    const [bl, br] = balanceGains(track.pan);
    for (const clip of track.clips) {
      const src = assets.get(clip.assetId);
      if (!src) throw new Error(`Missing decoded audio for asset ${clip.assetId}`);
      if (src.sampleRate !== project.sampleRate) {
        throw new Error(`Asset ${clip.assetId} is ${src.sampleRate} Hz but project is ${project.sampleRate} Hz`);
      }
      const cStart = Math.max(clip.start, from);
      const cEnd = Math.min(clip.start + clip.length, to);
      if (cEnd <= cStart) continue;
      const g = track.gain * clip.gain;
      const L = src.channels[0];
      const R = src.channels[1] ?? src.channels[0];
      const mono = src.channels.length === 1;
      for (let f = cStart; f < cEnd; f++) {
        const si = clip.sourceOffset + (f - clip.start);
        if (si >= L.length) break;
        const o = f - from;
        const fg = clip.fadeIn || clip.fadeOut ? g * fadeGain(clip, f - clip.start) : g;
        if (outCh === 1) {
          out[0][o] += mono ? L[si] * fg : ((L[si] + R[si]) / 2) * fg;
        } else if (mono) {
          out[0][o] += L[si] * fg * pl;
          out[1][o] += L[si] * fg * pr;
        } else {
          // Stereo source: pan acts as a balance control (centre = unity, never boosts).
          out[0][o] += L[si] * fg * bl;
          out[1][o] += R[si] * fg * br;
        }
      }
    }
  }

  let peak = 0;
  let clipped = 0;
  for (const ch of out) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
      if (a > 1) clipped++;
    }
  }
  return { sampleRate: project.sampleRate, channels: out, peak, clippedSamples: clipped };
}
