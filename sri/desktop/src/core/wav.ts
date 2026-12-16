/**
 * WAV (RIFF/WAVE) encoder and decoder.
 * Encoder: PCM 16/24-bit (TPDF dither, optional) and IEEE float 32-bit.
 * Decoder: PCM 8/16/24/32 and float 32/64 — used for integrity tests and as a
 * native-rate WAV path that avoids browser resampling.
 */

export type WavBitDepth = 16 | 24 | 32;

export interface EncodeOptions {
  bitDepth: WavBitDepth;
  /** Apply TPDF dither when reducing to integer PCM. Default true for 16-bit. */
  dither?: boolean;
  /** Deterministic RNG for tests. */
  random?: () => number;
}

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export function encodeWav(channels: Float32Array[], sampleRate: number, opts: EncodeOptions): ArrayBuffer {
  const nCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const isFloat = opts.bitDepth === 32;
  const bps = opts.bitDepth / 8;
  const dataLen = frames * nCh * bps;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, isFloat ? 3 : 1, true);
  v.setUint16(22, nCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nCh * bps, true);
  v.setUint16(32, nCh * bps, true);
  v.setUint16(34, opts.bitDepth, true);
  str(36, 'data');
  v.setUint32(40, dataLen, true);

  const rnd = opts.random ?? Math.random;
  const dither = !isFloat && (opts.dither ?? opts.bitDepth === 16);
  let o = 44;
  if (isFloat && LITTLE_ENDIAN) {
    // Fast path: interleave straight into a typed view (WAV is little-endian, like every SRI target).
    const out = new Float32Array(buf, 44, frames * nCh);
    for (let c = 0; c < nCh; c++) {
      const src = channels[c];
      for (let f = 0, i = c; f < frames; f++, i += nCh) out[i] = src[f];
    }
    return buf;
  }
  if (isFloat) {
    for (let f = 0; f < frames; f++)
      for (let c = 0; c < nCh; c++) {
        v.setFloat32(o, channels[c][f], true);
        o += 4;
      }
    return buf;
  }
  const max = opts.bitDepth === 16 ? 32767 : 8388607;
  const min = -max - 1;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < nCh; c++) {
      let s = channels[c][f] * max;
      if (dither) s += rnd() - rnd(); // TPDF, ±1 LSB
      let q = Math.round(s);
      if (q > max) q = max;
      else if (q < min) q = min;
      if (opts.bitDepth === 16) {
        v.setInt16(o, q, true);
        o += 2;
      } else {
        v.setUint8(o, q & 0xff);
        v.setUint8(o + 1, (q >> 8) & 0xff);
        v.setUint8(o + 2, (q >> 16) & 0xff);
        o += 3;
      }
    }
  }
  return buf;
}

export interface DecodedWav {
  sampleRate: number;
  bitDepth: number;
  isFloat: boolean;
  channels: Float32Array[];
}

export function decodeWav(buffer: ArrayBuffer): DecodedWav {
  const v = new DataView(buffer);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buffer.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a RIFF/WAVE file');
  let o = 12;
  let fmt: { format: number; nCh: number; rate: number; bits: number } | undefined;
  let dataOff = -1;
  let dataLen = 0;
  while (o + 8 <= buffer.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      if (format === 0xfffe && size >= 40) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, nCh: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(size, buffer.byteLength - body);
    }
    o = body + size + (size & 1);
  }
  if (!fmt) throw new Error('WAV has no fmt chunk');
  if (dataOff < 0) throw new Error('WAV has no data chunk');
  const { format, nCh, rate, bits } = fmt;
  const isFloat = format === 3;
  if (!(format === 1 || format === 3)) throw new Error(`Unsupported WAV codec ${format}`);
  const bps = bits / 8;
  const frames = Math.floor(dataLen / (bps * nCh));
  const ch = Array.from({ length: nCh }, () => new Float32Array(frames));
  let p = dataOff;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < nCh; c++) {
      let s: number;
      if (isFloat) s = bits === 64 ? v.getFloat64(p, true) : v.getFloat32(p, true);
      else if (bits === 8) s = (v.getUint8(p) - 128) / 128;
      else if (bits === 16) s = v.getInt16(p, true) / 32768;
      else if (bits === 24) {
        let x = v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getUint8(p + 2) << 16);
        if (x & 0x800000) x |= ~0xffffff;
        s = x / 8388608;
      } else if (bits === 32) s = v.getInt32(p, true) / 2147483648;
      else throw new Error(`Unsupported PCM bit depth ${bits}`);
      ch[c][f] = s;
      p += bps;
    }
  }
  return { sampleRate: rate, bitDepth: bits, isFloat, channels: ch };
}
