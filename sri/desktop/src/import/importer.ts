/**
 * Import pipeline: read bytes -> verify/hash -> detect real format -> decode to
 * a 32-bit float working representation at the project sample rate.
 * The original bytes are stored untouched; only the working copy is decoded.
 */
import { detectFormat, PHASE1_DECODABLE } from '../core/formats';
import { newId } from '../core/timeline';
import type { AssetRef } from '../core/types';
import type { DecodedAsset } from '../core/render';
import { decodeWav } from '../core/wav';

export interface ImportResult {
  asset: AssetRef;
  decoded: DecodedAsset;
  bytes: ArrayBuffer;
  /** Human-readable notes, e.g. "resampled 44100 Hz -> 48000 Hz for playback". */
  notes: string[];
}

export class ImportError extends Error {}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function decodeBytes(
  bytes: ArrayBuffer,
  fileName: string,
  projectRate: number,
): Promise<{ decoded: DecodedAsset; format: AssetRef['format']; notes: string[]; sourceRate: number }> {
  const format = detectFormat(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength)), fileName);
  const notes: string[] = [];
  if (format === 'midi') throw new ImportError(`${fileName}: MIDI import is planned for Phase 6 (editable note data).`);
  if (format === 'aiff') throw new ImportError(`${fileName}: AIFF needs the native FFmpeg decoder (planned). Convert to WAV/FLAC for now.`);
  if (!PHASE1_DECODABLE.includes(format))
    throw new ImportError(`${fileName}: unrecognised or unsupported format. Supported in Phase 1: WAV, MP3, FLAC, OGG, M4A/AAC.`);

  // WAV at the project rate: decode ourselves, bit-accurate, no resampling.
  if (format === 'wav') {
    try {
      const w = decodeWav(bytes);
      if (w.sampleRate === projectRate) return { decoded: { sampleRate: w.sampleRate, channels: w.channels }, format, notes, sourceRate: w.sampleRate };
    } catch {
      /* fall through to the platform decoder (e.g. compressed WAV codecs) */
    }
  }

  // Platform decoder. decodeAudioData resamples to the context rate.
  const ctx = new OfflineAudioContext(1, 1, projectRate);
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(bytes.slice(0));
  } catch (e) {
    throw new ImportError(`${fileName}: the file could not be decoded (${(e as Error).message || 'corrupt or unsupported codec'}).`);
  }
  const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice());
  let sourceRate = projectRate;
  if (format === 'wav') {
    try {
      sourceRate = decodeWav(bytes).sampleRate;
    } catch {
      /* ignore */
    }
  }
  if (sourceRate !== projectRate) notes.push(`Resampled ${sourceRate} Hz → ${projectRate} Hz for the working copy; the original file is kept unmodified.`);
  if (format === 'mp3' || format === 'm4a' || format === 'ogg') notes.push('Lossy source: decoded by the platform decoder; sample-rate conversion (if any) is done by the platform.');
  return { decoded: { sampleRate: projectRate, channels }, format, notes, sourceRate };
}

export async function importFile(file: File, projectRate: number, signal?: AbortSignal): Promise<ImportResult> {
  if (file.size === 0) throw new ImportError(`${file.name}: file is empty.`);
  if (file.size > 2 * 1024 ** 3) throw new ImportError(`${file.name}: files over 2 GB need the native engine (planned).`);
  const bytes = await file.arrayBuffer();
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  if (bytes.byteLength !== file.size) throw new ImportError(`${file.name}: read ${bytes.byteLength} of ${file.size} bytes; file may be in use.`);
  const sha256 = await sha256Hex(bytes);
  const { decoded, format, notes } = await decodeBytes(bytes, file.name, projectRate);
  if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  const frames = decoded.channels[0]?.length ?? 0;
  if (frames === 0) throw new ImportError(`${file.name}: decoded to zero samples.`);
  const asset: AssetRef = {
    id: newId('ast'),
    fileName: file.name,
    sha256,
    format,
    byteLength: bytes.byteLength,
    channels: decoded.channels.length,
    sampleRate: decoded.sampleRate,
    frames,
    importedAt: new Date().toISOString(),
  };
  return { asset, decoded, bytes, notes };
}
