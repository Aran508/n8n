/**
 * Find the zero crossing nearest to `frame` within ±radius frames (summing channels).
 * Returns `frame` unchanged if none exists in the window. Used to make splits
 * and trims click-free.
 */
export function nearestZeroCrossing(channels: Float32Array[], frame: number, radius: number): number {
  const n = channels[0]?.length ?? 0;
  const f = Math.round(frame);
  if (n < 2) return f;
  const v = (i: number) => {
    let s = 0;
    for (const ch of channels) s += ch[i];
    return s;
  };
  for (let d = 0; d <= radius; d++) {
    for (const i of d === 0 ? [f] : [f - d, f + d]) {
      if (i < 1 || i >= n) continue;
      const a = v(i - 1);
      const b = v(i);
      if (b === 0 || (a < 0 && b > 0) || (a > 0 && b < 0)) return i;
    }
  }
  return f;
}
