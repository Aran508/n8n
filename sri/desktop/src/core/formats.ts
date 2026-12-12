import type { AudioFormat } from './types';

/** Detect a file's real format from its leading bytes (never trust the extension alone). */
export function detectFormat(bytes: Uint8Array, fileName = ''): AudioFormat {
  const s = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n));
  if (bytes.length >= 12 && s(0, 4) === 'RIFF' && s(8, 4) === 'WAVE') return 'wav';
  if (bytes.length >= 4 && s(0, 4) === 'fLaC') return 'flac';
  if (bytes.length >= 4 && s(0, 4) === 'OggS') return 'ogg';
  if (bytes.length >= 12 && s(0, 4) === 'FORM' && (s(8, 4) === 'AIFF' || s(8, 4) === 'AIFC')) return 'aiff';
  if (bytes.length >= 4 && s(0, 4) === 'MThd') return 'midi';
  if (bytes.length >= 8 && s(4, 4) === 'ftyp') return 'm4a';
  if (bytes.length >= 3 && s(0, 3) === 'ID3') return 'mp3';
  // MPEG audio frame sync (11 bits set) with layer III
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) === 0x02) return 'mp3';
  const ext = fileName.toLowerCase().split('.').pop();
  if (ext === 'aac' && bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return 'm4a';
  return 'unknown';
}

/**
 * Formats the Phase 1 development engine can decode. MP3/FLAC/OGG/M4A rely on the
 * host webview's decoder; WAV is decoded natively by SRI. AIFF, WMA, Opus-in-other
 * containers and MIDI are planned (native FFmpeg engine / MIDI importer).
 */
export const PHASE1_DECODABLE: AudioFormat[] = ['wav', 'mp3', 'flac', 'ogg', 'm4a'];

export const ACCEPT_ATTR = '.wav,.flac,.mp3,.ogg,.oga,.opus,.m4a,.aac,.aif,.aiff,.mid,.midi,.wma,audio/*';
