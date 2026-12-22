/**
 * Patterns: loops of notes played by a built-in instrument (ADR 0007).
 *
 * A pattern is placed on the timeline through an asset of format 'pattern'
 * with derivation { kind: 'pattern' }. The asset has no stored bytes; its
 * audio is rendered from the notes whenever needed, and `frames` always equals
 * the pattern's length at the project's tempo (`syncPatternAssets`).
 * Pure: no DOM, no Web Audio.
 */
import { instrument, patternGeometry, DRUM_VOICES } from './instruments';
import { addTrack, newId } from './timeline';
import type { AssetRef, Clip, Id, Pattern, PatternNote, Project } from './types';

const touch = (p: Project): Project => ({ ...p, modifiedAt: new Date().toISOString() });

export function patternFrames(p: Project, pat: Pick<Pattern, 'bars' | 'stepsPerBeat'>): number {
  return patternGeometry(pat, p.tempo, p.timeSignature, p.sampleRate).frames;
}

export function patternAsset(p: Project, patternId: Id): AssetRef | undefined {
  return p.assets.find((a) => a.derivation?.kind === 'pattern' && a.derivation.patternId === patternId);
}

/**
 * Create a pattern on a new track, with one clip at `at` that plays it once.
 * Returns the ids so the UI can open the editor.
 */
export function addPatternTrack(
  p: Project,
  instrumentId: string,
  opts: { at?: number; bars?: number; notes?: PatternNote[]; name?: string } = {},
): { project: Project; patternId: Id; trackId: Id; clipId: Id; assetId: Id } {
  const def = instrument(instrumentId);
  const pattern: Pattern = {
    id: newId('pat'),
    name: opts.name ?? def.name,
    instrument: def.id,
    bars: opts.bars ?? (def.kind === 'drums' ? 1 : 2),
    stepsPerBeat: 4,
    notes: opts.notes ? normaliseNotes(opts.notes) : [],
  };
  const frames = patternFrames(p, pattern);
  const asset: AssetRef = {
    id: newId('ast'),
    fileName: `${pattern.name}.pattern`,
    sha256: '',
    format: 'pattern',
    byteLength: 0,
    channels: 2,
    sampleRate: p.sampleRate,
    frames,
    importedAt: new Date().toISOString(),
    derivation: { kind: 'pattern', patternId: pattern.id, createdAt: new Date().toISOString() },
  };
  const t = addTrack({ ...p, patterns: [...p.patterns, pattern], assets: [...p.assets, asset] }, pattern.name);
  const clip: Clip = { id: newId('clp'), assetId: asset.id, start: Math.max(0, Math.round(opts.at ?? 0)), sourceOffset: 0, length: frames, gain: 1, fadeIn: 0, fadeOut: 0, name: pattern.name };
  const project = touch({ ...t.project, tracks: t.project.tracks.map((x) => (x.id === t.trackId ? { ...x, clips: [clip] } : x)) });
  return { project, patternId: pattern.id, trackId: t.trackId, clipId: clip.id, assetId: asset.id };
}

/** Sort notes and drop exact duplicates, so equal patterns serialise equally. */
export function normaliseNotes(notes: PatternNote[]): PatternNote[] {
  const seen = new Set<string>();
  const out: PatternNote[] = [];
  for (const n of [...notes].sort((a, b) => a.step - b.step || a.pitch - b.pitch)) {
    const k = `${n.step}:${n.pitch}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ step: Math.max(0, Math.round(n.step)), length: Math.max(1, Math.round(n.length)), pitch: Math.min(127, Math.max(0, Math.round(n.pitch))), velocity: Math.min(1, Math.max(0, n.velocity)) });
  }
  return out;
}

export type PatternPatch = Partial<Pick<Pattern, 'name' | 'instrument' | 'bars' | 'notes'>>;

/** Edit a pattern. Its asset and the clips that play it follow (see syncPatternAssets). */
export function updatePattern(p: Project, patternId: Id, patch: PatternPatch): Project {
  const pat = p.patterns.find((x) => x.id === patternId);
  if (!pat) throw new Error(`Pattern not found: ${patternId}`);
  const next: Pattern = { ...pat, ...patch, notes: patch.notes ? normaliseNotes(patch.notes) : pat.notes };
  if (patch.bars !== undefined) next.bars = Math.min(64, Math.max(1, Math.round(patch.bars)));
  const steps = next.bars * p.timeSignature[0] * next.stepsPerBeat;
  next.notes = next.notes.filter((n) => n.step < steps);
  let out: Project = { ...p, patterns: p.patterns.map((x) => (x.id === patternId ? next : x)) };
  if (patch.name !== undefined || patch.instrument !== undefined) {
    const a = patternAsset(out, patternId);
    if (a) out = { ...out, assets: out.assets.map((x) => (x.id === a.id ? { ...x, fileName: `${next.name}.pattern` } : x)) };
  }
  return touch(syncPatternAssets(out));
}

/** Toggle one cell of the beat grid / piano roll. */
export function toggleNote(p: Project, patternId: Id, step: number, pitch: number, opts: { length?: number; velocity?: number } = {}): Project {
  const pat = p.patterns.find((x) => x.id === patternId);
  if (!pat) throw new Error(`Pattern not found: ${patternId}`);
  // A note covering this cell (piano roll notes can span several steps) is removed.
  const hit = pat.notes.find((n) => n.pitch === pitch && step >= n.step && step < n.step + n.length);
  const notes = hit ? pat.notes.filter((n) => n !== hit) : [...pat.notes, { step, pitch, length: opts.length ?? 1, velocity: opts.velocity ?? 0.8 }];
  return updatePattern(p, patternId, { notes });
}

/** Change one note's length (piano roll drag). */
export function resizeNote(p: Project, patternId: Id, step: number, pitch: number, length: number): Project {
  const pat = p.patterns.find((x) => x.id === patternId);
  if (!pat) throw new Error(`Pattern not found: ${patternId}`);
  const steps = pat.bars * p.timeSignature[0] * pat.stepsPerBeat;
  const notes = pat.notes.map((n) => (n.step === step && n.pitch === pitch ? { ...n, length: Math.max(1, Math.min(Math.round(length), steps - n.step)) } : n));
  return updatePattern(p, patternId, { notes });
}

/** Remove a pattern, its asset and every clip that plays it. */
export function removePattern(p: Project, patternId: Id): Project {
  const a = patternAsset(p, patternId);
  return touch({
    ...p,
    patterns: p.patterns.filter((x) => x.id !== patternId),
    assets: p.assets.filter((x) => x !== a),
    tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.assetId !== a?.id) })),
  });
}

/**
 * Keep pattern assets the length of their pattern at the current tempo, and
 * keep clips inside them. A clip that played the whole pattern keeps playing
 * the whole pattern; others are clamped. Call after tempo, metre or pattern
 * length changes. Returns `p` itself when nothing changed.
 */
export function syncPatternAssets(p: Project): Project {
  let changed = false;
  const resized = new Map<Id, { from: number; to: number }>();
  const assets = p.assets.map((a) => {
    if (a.derivation?.kind !== 'pattern') return a;
    const patId = a.derivation.patternId;
    const pat = p.patterns.find((x) => x.id === patId);
    if (!pat) return a;
    const frames = patternFrames(p, pat);
    if (frames === a.frames && a.sampleRate === p.sampleRate) return a;
    changed = true;
    resized.set(a.id, { from: a.frames, to: frames });
    return { ...a, frames, sampleRate: p.sampleRate };
  });
  if (!changed) return p;
  const tracks = p.tracks.map((t) => ({
    ...t,
    clips: t.clips.flatMap((c) => {
      const r = resized.get(c.assetId);
      if (!r) return [c];
      if (c.sourceOffset === 0 && c.length === r.from) return [{ ...c, length: r.to, fadeIn: Math.min(c.fadeIn, r.to), fadeOut: Math.min(c.fadeOut, Math.max(0, r.to - c.fadeIn)) }];
      if (c.sourceOffset >= r.to) return [{ ...c, sourceOffset: 0, length: Math.min(c.length, r.to), fadeIn: 0, fadeOut: 0 }];
      const length = Math.min(c.length, r.to - c.sourceOffset);
      const fadeIn = Math.min(c.fadeIn, length);
      return [{ ...c, length, fadeIn, fadeOut: Math.min(c.fadeOut, length - fadeIn) }];
    }),
  }));
  return { ...p, assets, tracks };
}

/** Put `count` more copies of a pattern clip straight after it, end to end. */
export function repeatClip(p: Project, clipId: Id, count: number): { project: Project; clipIds: Id[] } {
  const t = p.tracks.find((x) => x.clips.some((c) => c.id === clipId));
  const c = t?.clips.find((x) => x.id === clipId);
  if (!t || !c) throw new Error(`Clip not found: ${clipId}`);
  if (t.locked) return { project: p, clipIds: [] };
  const copies: Clip[] = [];
  for (let i = 1; i <= count; i++) copies.push({ ...c, id: newId('clp'), start: c.start + c.length * i });
  return { project: touch({ ...p, tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, clips: [...x.clips, ...copies] } : x)) }), clipIds: copies.map((x) => x.id) };
}

// ---------------------------------------------------------------- scales and chords

export const SCALES: Record<string, { name: string; steps: number[] }> = {
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  pentaMajor: { name: 'Major pentatonic', steps: [0, 2, 4, 7, 9] },
  pentaMinor: { name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
  chromatic: { name: 'Chromatic (all notes)', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export function inScale(pitch: number, root: number, scale: string): boolean {
  const s = SCALES[scale] ?? SCALES.chromatic;
  return s.steps.includes((((pitch - root) % 12) + 12) % 12);
}

export const CHORDS: Record<string, { name: string; intervals: number[] }> = {
  single: { name: 'Single note', intervals: [0] },
  triad: { name: 'Triad (in scale)', intervals: [] }, // built from the scale: 1-3-5
  seventh: { name: 'Seventh (in scale)', intervals: [] }, // 1-3-5-7
  power: { name: 'Power chord', intervals: [0, 7, 12] },
  octave: { name: 'Octave', intervals: [0, 12] },
};

/** Pitches to place for a click on `pitch` with the chosen chord tool. */
export function chordPitches(pitch: number, chord: string, root: number, scale: string): number[] {
  const c = CHORDS[chord] ?? CHORDS.single;
  if (c.intervals.length) return c.intervals.map((i) => pitch + i).filter((x) => x <= 127);
  const s = (SCALES[scale] ?? SCALES.major).steps;
  if (s.length < 7) return [pitch, pitch + 4, pitch + 7].filter((x) => x <= 127); // pentatonic etc.: plain major triad shape
  // Stack scale thirds on the clicked degree (outside the scale: the degree below, shifted to the clicked note).
  const rel = (((pitch - root) % 12) + 12) % 12;
  let deg = s.indexOf(rel);
  if (deg < 0) deg = Math.max(0, s.findIndex((x) => x > rel) - 1);
  const base = pitch - rel;
  const shift = pitch - (base + s[deg]);
  const out: number[] = [];
  for (let k = 0; k < (chord === 'seventh' ? 4 : 3); k++) {
    const d = deg + 2 * k;
    out.push(base + s[d % 7] + 12 * Math.floor(d / 7) + shift);
  }
  return out.filter((x) => x <= 127);
}

// ---------------------------------------------------------------- starter presets (note data only)

export interface Preset {
  id: string;
  name: string;
  instrument: string;
  bars: number;
  notes: PatternNote[];
}

const hits = (pitch: number, steps: number[], velocity = 0.85): PatternNote[] => steps.map((step) => ({ step, length: 1, pitch, velocity }));
const range = (from: number, to: number, by: number) => Array.from({ length: Math.floor((to - from) / by) }, (_, i) => from + i * by);
const seq = (items: [number, number, number][], velocity = 0.8): PatternNote[] => items.map(([step, pitch, length]) => ({ step, pitch, length, velocity }));
const chord = (step: number, length: number, pitches: number[], velocity = 0.7): PatternNote[] => pitches.map((pitch) => ({ step, pitch, length, velocity }));

export const PRESETS: Preset[] = [
  {
    id: 'four-floor', name: 'Four on the floor', instrument: 'kit-tight', bars: 1,
    notes: [...hits(36, [0, 4, 8, 12], 0.95), ...hits(39, [4, 12], 0.8), ...hits(42, [2, 6, 10, 14], 0.7), ...hits(46, [14], 0.6)],
  },
  {
    id: 'boom-bap', name: 'Boom bap', instrument: 'kit-808', bars: 1,
    notes: [...hits(36, [0, 7, 10], 0.95), ...hits(38, [4, 12], 0.9), ...hits(42, range(0, 16, 2), 0.6), ...hits(42, [3, 11], 0.35)],
  },
  {
    id: 'trap', name: 'Trap hats', instrument: 'kit-808', bars: 2,
    notes: [...hits(36, [0, 11, 16, 22, 27], 0.95), ...hits(39, [8, 24], 0.9), ...hits(42, range(0, 32, 1).filter((s) => s % 8 !== 7), 0.5), ...hits(42, [7, 15, 23, 31], 0.8)],
  },
  {
    id: 'rock', name: 'Rock beat', instrument: 'kit-tight', bars: 1,
    notes: [...hits(36, [0, 6, 8], 0.95), ...hits(38, [4, 12], 0.9), ...hits(42, range(0, 16, 2), 0.65), ...hits(49, [0], 0.7)],
  },
  {
    id: 'bass-octaves', name: 'Octave bass (A minor)', instrument: 'synth-bass', bars: 2,
    notes: seq([[0, 33, 2], [2, 45, 2], [4, 33, 2], [6, 45, 2], [8, 33, 2], [10, 45, 2], [12, 31, 2], [14, 43, 2], [16, 29, 2], [18, 41, 2], [20, 29, 2], [22, 41, 2], [24, 31, 2], [26, 43, 2], [28, 31, 2], [30, 43, 2]]),
  },
  {
    id: 'sub-808', name: '808 sub line', instrument: 'sub-bass', bars: 2,
    notes: seq([[0, 33, 6], [7, 33, 3], [10, 36, 6], [16, 29, 6], [23, 31, 3], [26, 28, 6]], 0.9),
  },
  {
    id: 'chords-pop', name: 'Pop chords I–V–vi–IV (C)', instrument: 'epiano', bars: 4,
    notes: [...chord(0, 16, [60, 64, 67]), ...chord(16, 16, [59, 62, 67]), ...chord(32, 16, [57, 60, 64]), ...chord(48, 16, [57, 60, 65])],
  },
  {
    id: 'pad-minor', name: 'Minor pad progression (A)', instrument: 'pad', bars: 4,
    notes: [...chord(0, 16, [57, 60, 64]), ...chord(16, 16, [53, 57, 60]), ...chord(32, 16, [48, 52, 55]), ...chord(48, 16, [55, 59, 62])],
  },
  {
    id: 'lead-riff', name: 'Pentatonic lead riff', instrument: 'lead', bars: 2,
    notes: seq([[0, 69, 2], [2, 72, 2], [4, 74, 1], [5, 76, 3], [8, 74, 2], [10, 72, 2], [12, 69, 4], [16, 67, 2], [18, 69, 2], [20, 72, 4], [24, 74, 2], [26, 72, 1], [27, 69, 5]]),
  },
  {
    id: 'pluck-arp', name: 'Plucked arpeggio (Am–F)', instrument: 'pluck', bars: 2,
    notes: seq([57, 60, 64, 69, 64, 60, 57, 60, 53, 57, 60, 65, 60, 57, 53, 57].flatMap((pitch, i) => [[i * 2, pitch, 2] as [number, number, number]])),
  },
];

/** The drum grid rows for a drum kit (top to bottom). */
export const DRUM_ROWS = DRUM_VOICES;
