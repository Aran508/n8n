/**
 * Single source of truth for what is actually available. The UI must read
 * status from here — never show a planned capability as working.
 */
import type { Page } from './state/session';

export type Status = 'available' | 'experimental' | 'planned';

export interface CrewMember {
  id: string;
  name: string;
  role: string;
  avatar: string;
  status: Status;
  phase: number;
  page: Page;
}

/** The SRI robot crew: each robot persona fronts one subsystem. Art generated in Canva. */
export const CREW: CrewMember[] = [
  { id: 'wave', name: 'Wavey', role: 'Import, waveform & editing', avatar: 'art/avatar-1.jpg', status: 'available', phase: 1, page: 'studio' },
  { id: 'export', name: 'Bitrate', role: 'WAV & stem export', avatar: 'art/avatar-8.jpg', status: 'available', phase: 1, page: 'studio' },
  { id: 'split', name: 'Splitter', role: 'Vocal / drums / bass / other separation', avatar: 'art/avatar-7.jpg', status: 'planned', phase: 3, page: 'ai' },
  { id: 'ident', name: 'Strings', role: 'Instrument recognition & timing', avatar: 'art/avatar-3.jpg', status: 'planned', phase: 4, page: 'analysis' },
  { id: 'brass', name: 'Brassica', role: 'Instrument-conditioned extraction', avatar: 'art/avatar-2.jpg', status: 'planned', phase: 5, page: 'ai' },
  { id: 'mix', name: 'Fader', role: 'Mixer, EQ, dynamics, FX', avatar: 'art/avatar-4.jpg', status: 'planned', phase: 6, page: 'mixer' },
  { id: 'keys', name: 'Keys', role: 'MIDI & piano roll', avatar: 'art/avatar-5.jpg', status: 'planned', phase: 6, page: 'mixer' },
  { id: 'sample', name: 'Riff', role: 'Sample library', avatar: 'art/avatar-6.jpg', status: 'planned', phase: 5, page: 'samples' },
];

export const PLANNED_PAGES: Partial<Record<Page, { title: string; phase: number; summary: string; bullets: string[] }>> = {
  analysis: {
    title: 'Music Analysis',
    phase: 4,
    summary: 'Multi-label instrument recognition with start/end times and confidence per event.',
    bullets: [
      'Instrument + family classification (strings, woodwinds, brass, percussion, keys, electronic, vocals)',
      'Temporal activity detection: “Violin 00:40–00:48 (0.82)”',
      'Confidence shown on every result; uncertain results are labelled as such',
      'Detection ≠ separation: a detected instrument may not be cleanly extractable',
    ],
  },
  mixer: {
    title: 'Mixer',
    phase: 6,
    summary: 'Channel strips with EQ, compressor, limiter, reverb, delay, gate and automation in the native engine.',
    bullets: ['Phase 1 already supports per-track gain, pan, mute and solo in the Arrangement Studio', 'Effects arrive only with real DSP — no decorative controls', 'VST3 hosting after the engine is stable'],
  },
  samples: {
    title: 'Sample Library',
    phase: 5,
    summary: 'Extract any selection as a tagged sample that keeps a reference to its source and original position.',
    bullets: ['Name, instrument, tags, tempo/key where detected', 'Copyright / licence status recorded per sample', 'Original audio is never modified'],
  },
  ai: {
    title: 'AI Tools',
    phase: 3,
    summary: 'Local, open-source source separation (Demucs / BS-RoFormer candidates) via a background Python worker.',
    bullets: [
      'Phase 3: vocals, drums, bass, other — CPU fallback, optional NVIDIA GPU',
      'Phase 5: instrument-conditioned separation with model routing',
      'Results appear only after a real model has processed the audio, with quality notes',
      'Nothing is uploaded without explicit consent',
    ],
  },
};
