/**
 * Pure, non-destructive timeline operations.
 * Every function returns a NEW project; inputs are never mutated and source
 * audio is never touched — clips only reference assets by id + offset.
 */
import { MANIFEST_VERSION, TRACK_COLORS, type AssetRef, type Clip, type Id, type Project, type Track } from './types';

let counter = 0;
export function newId(prefix: string): Id {
  counter = (counter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

export function createProject(name: string, sampleRate = 48000): Project {
  const now = new Date().toISOString();
  return {
    manifestVersion: MANIFEST_VERSION,
    id: newId('prj'),
    name,
    createdAt: now,
    modifiedAt: now,
    sampleRate,
    tempo: 120,
    timeSignature: [4, 4],
    assets: [],
    tracks: [],
    markers: [],
  };
}

function touch(p: Project): Project {
  return { ...p, modifiedAt: new Date().toISOString() };
}

function mapTrack(p: Project, trackId: Id, fn: (t: Track) => Track): Project {
  let found = false;
  const tracks = p.tracks.map((t) => {
    if (t.id !== trackId) return t;
    found = true;
    return fn(t);
  });
  if (!found) throw new Error(`Track not found: ${trackId}`);
  return touch({ ...p, tracks });
}

export function findClip(p: Project, clipId: Id): { track: Track; clip: Clip } | undefined {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  return undefined;
}

function requireClip(p: Project, clipId: Id) {
  const r = findClip(p, clipId);
  if (!r) throw new Error(`Clip not found: ${clipId}`);
  return r;
}

function asset(p: Project, assetId: Id): AssetRef {
  const a = p.assets.find((x) => x.id === assetId);
  if (!a) throw new Error(`Asset not found: ${assetId}`);
  return a;
}

export function addAsset(p: Project, a: AssetRef): Project {
  if (p.assets.some((x) => x.id === a.id)) return p;
  return touch({ ...p, assets: [...p.assets, a] });
}

export function addTrack(p: Project, name: string): { project: Project; trackId: Id } {
  const track: Track = {
    id: newId('trk'),
    name,
    color: TRACK_COLORS[p.tracks.length % TRACK_COLORS.length],
    gain: 1,
    pan: 0,
    mute: false,
    solo: false,
    locked: false,
    clips: [],
  };
  return { project: touch({ ...p, tracks: [...p.tracks, track] }), trackId: track.id };
}

export function removeTrack(p: Project, trackId: Id): Project {
  return touch({ ...p, tracks: p.tracks.filter((t) => t.id !== trackId) });
}

export type TrackPatch = Partial<Pick<Track, 'name' | 'gain' | 'pan' | 'mute' | 'solo' | 'locked' | 'color'>>;

export function updateTrack(p: Project, trackId: Id, patch: TrackPatch): Project {
  return mapTrack(p, trackId, (t) => ({ ...t, ...patch }));
}

/** Place a whole asset as a clip on a track. */
export function addClipFromAsset(p: Project, trackId: Id, assetId: Id, start = 0): { project: Project; clipId: Id } {
  const a = asset(p, assetId);
  const clip: Clip = {
    id: newId('clp'),
    assetId,
    start: Math.max(0, Math.round(start)),
    sourceOffset: 0,
    length: a.frames,
    gain: 1,
    name: a.fileName.replace(/\.[^.]+$/, ''),
  };
  return { project: mapTrack(p, trackId, (t) => ({ ...t, clips: [...t.clips, clip] })), clipId: clip.id };
}

/** Move a clip in time (and optionally to another track). Only that clip changes. */
export function moveClip(p: Project, clipId: Id, newStart: number, toTrackId?: Id): Project {
  const { track, clip } = requireClip(p, clipId);
  if (track.locked) return p;
  const moved: Clip = { ...clip, start: Math.max(0, Math.round(newStart)) };
  const target = toTrackId ?? track.id;
  if (target === track.id) {
    return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? moved : c)) }));
  }
  const dest = p.tracks.find((t) => t.id === target);
  if (!dest || dest.locked) return p;
  const removed = mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) }));
  return mapTrack(removed, target, (t) => ({ ...t, clips: [...t.clips, moved] }));
}

/** Split a clip at an absolute timeline frame. Returns ids of both halves. */
export function splitClip(p: Project, clipId: Id, atFrame: number): { project: Project; leftId: Id; rightId: Id } | undefined {
  const { track, clip } = requireClip(p, clipId);
  const at = Math.round(atFrame);
  if (track.locked || at <= clip.start || at >= clip.start + clip.length) return undefined;
  const leftLen = at - clip.start;
  const left: Clip = { ...clip, length: leftLen };
  const right: Clip = {
    ...clip,
    id: newId('clp'),
    start: at,
    sourceOffset: clip.sourceOffset + leftLen,
    length: clip.length - leftLen,
  };
  const project = mapTrack(p, track.id, (t) => ({
    ...t,
    clips: t.clips.flatMap((c) => (c.id === clipId ? [left, right] : [c])),
  }));
  return { project, leftId: left.id, rightId: right.id };
}

/**
 * Trim a clip edge. `edge='start'` moves the left edge to `frame` (source offset follows);
 * `edge='end'` moves the right edge. Bounded by the source asset's extent.
 */
export function trimClip(p: Project, clipId: Id, edge: 'start' | 'end', frame: number): Project {
  const { track, clip } = requireClip(p, clipId);
  if (track.locked) return p;
  const a = asset(p, clip.assetId);
  const f = Math.round(frame);
  let next: Clip;
  if (edge === 'start') {
    const minStart = clip.start - clip.sourceOffset; // can't go before source start
    const maxStart = clip.start + clip.length - 1;
    const s = Math.min(Math.max(f, minStart, 0), maxStart);
    const delta = s - clip.start;
    next = { ...clip, start: s, sourceOffset: clip.sourceOffset + delta, length: clip.length - delta };
  } else {
    const maxEnd = clip.start + (a.frames - clip.sourceOffset);
    const e = Math.min(Math.max(f, clip.start + 1), maxEnd);
    next = { ...clip, length: e - clip.start };
  }
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? next : c)) }));
}

/** Duplicate a clip, placing the copy right after the original (or at `at`). */
export function duplicateClip(p: Project, clipId: Id, at?: number): { project: Project; clipId: Id } {
  const { track, clip } = requireClip(p, clipId);
  const copy: Clip = { ...clip, id: newId('clp'), start: Math.max(0, Math.round(at ?? clip.start + clip.length)) };
  return { project: mapTrack(p, track.id, (t) => ({ ...t, clips: [...t.clips, copy] })), clipId: copy.id };
}

/** Paste a clipboard clip (copied Clip data) onto a track at a frame. */
export function pasteClip(p: Project, trackId: Id, data: Clip, at: number): { project: Project; clipId: Id } {
  asset(p, data.assetId); // validate reference
  const copy: Clip = { ...data, id: newId('clp'), start: Math.max(0, Math.round(at)) };
  return { project: mapTrack(p, trackId, (t) => ({ ...t, clips: [...t.clips, copy] })), clipId: copy.id };
}

export function deleteClip(p: Project, clipId: Id): Project {
  const { track } = requireClip(p, clipId);
  if (track.locked) return p;
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) }));
}

export function renameProject(p: Project, name: string): Project {
  return touch({ ...p, name });
}

/** End of the last clip, in frames. */
export function projectLength(p: Project): number {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length);
  return end;
}

/** Tracks that should be audible, honouring mute and solo. */
export function audibleTracks(p: Project): Track[] {
  const anySolo = p.tracks.some((t) => t.solo);
  return p.tracks.filter((t) => !t.mute && (!anySolo || t.solo));
}
