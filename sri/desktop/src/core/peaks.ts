/**
 * Multi-resolution min/max peak cache computed from REAL decoded samples.
 * Level 0 = `baseBlock` frames per bucket; each level above halves resolution.
 */
export interface PeakLevel {
  framesPerBucket: number;
  /** Interleaved [min0, max0, min1, max1, ...] across all channels mixed to the max |abs|. */
  data: Float32Array;
}

export interface PeakCache {
  frames: number;
  levels: PeakLevel[];
}

export function computePeaks(channels: Float32Array[], baseBlock = 64): PeakCache {
  const frames = channels[0]?.length ?? 0;
  const n0 = Math.ceil(frames / baseBlock);
  const l0 = new Float32Array(n0 * 2);
  for (let b = 0; b < n0; b++) {
    let mn = Infinity;
    let mx = -Infinity;
    const end = Math.min(frames, (b + 1) * baseBlock);
    for (const ch of channels) {
      for (let i = b * baseBlock; i < end; i++) {
        const v = ch[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    l0[b * 2] = mn === Infinity ? 0 : mn;
    l0[b * 2 + 1] = mx === -Infinity ? 0 : mx;
  }
  const levels: PeakLevel[] = [{ framesPerBucket: baseBlock, data: l0 }];
  let prev = l0;
  let fpb = baseBlock;
  while (prev.length / 2 > 1) {
    const n = Math.ceil(prev.length / 4);
    const d = new Float32Array(n * 2);
    for (let b = 0; b < n; b++) {
      const i = b * 4;
      const hasSecond = i + 2 < prev.length;
      d[b * 2] = hasSecond ? Math.min(prev[i], prev[i + 2]) : prev[i];
      d[b * 2 + 1] = hasSecond ? Math.max(prev[i + 1], prev[i + 3]) : prev[i + 1];
    }
    fpb *= 2;
    levels.push({ framesPerBucket: fpb, data: d });
    prev = d;
  }
  return { frames, levels };
}

/** Choose the coarsest level that still has at least one bucket per pixel. */
export function pickLevel(cache: PeakCache, framesPerPixel: number): PeakLevel {
  let chosen = cache.levels[0];
  for (const l of cache.levels) {
    if (l.framesPerBucket <= framesPerPixel) chosen = l;
    else break;
  }
  return chosen;
}

/** Min/max of source frames [from, to) using the cache. */
export function rangeMinMax(level: PeakLevel, from: number, to: number): [number, number] {
  const b0 = Math.max(0, Math.floor(from / level.framesPerBucket));
  const b1 = Math.min(level.data.length / 2, Math.max(b0 + 1, Math.ceil(to / level.framesPerBucket)));
  let mn = 0;
  let mx = 0;
  for (let b = b0; b < b1; b++) {
    const a = level.data[b * 2];
    const c = level.data[b * 2 + 1];
    if (a < mn) mn = a;
    if (c > mx) mx = c;
  }
  return [mn, mx];
}
