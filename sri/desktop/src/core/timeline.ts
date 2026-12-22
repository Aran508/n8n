/**
 * Pure, non-destructive timeline operations.
 * Every function returns a NEW project; inputs are never mutated and source
 * audio is never touched — clips only reference assets by id + offset.
 */
import { MANIFEST_VERSION, TRACK_COLORS, type AssetRef, type Clip, type Id, type LoopRegion, type Marker, type Project, type Track } from './types';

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
    patterns: [],
    assets: [],
    tracks: [],
    markers: [],
    loop: null,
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

/** Keep fades inside the clip after a length change. */
function clampFades(c: Clip): Clip {
  const fadeIn = Math.min(c.fadeIn, c.length);
  const fadeOut = Math.min(c.fadeOut, c.length - fadeIn);
  return fadeIn === c.fadeIn && fadeOut === c.fadeOut ? c : { ...c, fadeIn, fadeOut };
}

// ---------------------------------------------------------------- assets & tracks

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

/** Move a track up (-1) or down (+1) in the track list. */
export function moveTrack(p: Project, trackId: Id, dir: -1 | 1): Project {
  const i = p.tracks.findIndex((t) => t.id === trackId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= p.tracks.length) return p;
  const tracks = [...p.tracks];
  [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
  return touch({ ...p, tracks });
}

export type TrackPatch = Partial<Pick<Track, 'name' | 'gain' | 'pan' | 'mute' | 'solo' | 'locked' | 'color'>>;

export function updateTrack(p: Project, trackId: Id, patch: TrackPatch): Project {
  return mapTrack(p, trackId, (t) => ({ ...t, ...patch }));
}

// ---------------------------------------------------------------- single-clip ops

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
    fadeIn: 0,
    fadeOut: 0,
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

/**
 * Move several clips together by the same time delta and track offset.
 * The whole group is clamped so no clip goes before 0 or off the track list,
 * and the move is refused if any source or destination track is locked.
 */
export function moveClips(p: Project, clipIds: Id[], deltaFrames: number, deltaTracks = 0): Project {
  const items = clipIds.map((id) => ({ ...requireClip(p, id), ti: p.tracks.findIndex((t) => t.clips.some((c) => c.id === id)) }));
  if (!items.length) return p;
  const minStart = Math.min(...items.map((x) => x.clip.start));
  const d = Math.max(Math.round(deltaFrames), -minStart);
  const minTi = Math.min(...items.map((x) => x.ti));
  const maxTi = Math.max(...items.map((x) => x.ti));
  const dt = Math.min(Math.max(deltaTracks, -minTi), p.tracks.length - 1 - maxTi);
  if (items.some((x) => x.track.locked || p.tracks[x.ti + dt].locked)) return p;
  if (d === 0 && dt === 0) return p;
  const ids = new Set(clipIds);
  const tracks = p.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !ids.has(c.id)) }));
  for (const x of items) tracks[x.ti + dt].clips.push({ ...x.clip, start: x.clip.start + d });
  return touch({ ...p, tracks });
}

/** Split a clip at an absolute timeline frame. Returns ids of both halves. */
export function splitClip(p: Project, clipId: Id, atFrame: number): { project: Project; leftId: Id; rightId: Id } | undefined {
  const { track, clip } = requireClip(p, clipId);
  const at = Math.round(atFrame);
  if (track.locked || at <= clip.start || at >= clip.start + clip.length) return undefined;
  const leftLen = at - clip.start;
  const left = clampFades({ ...clip, length: leftLen, fadeOut: 0 });
  const right = clampFades({
    ...clip,
    id: newId('clp'),
    start: at,
    sourceOffset: clip.sourceOffset + leftLen,
    length: clip.length - leftLen,
    fadeIn: 0,
  });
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
  next = clampFades(next);
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? next : c)) }));
}

export type ClipPatch = Partial<Pick<Clip, 'name' | 'gain' | 'fadeIn' | 'fadeOut'>>;

/** Update clip properties. Fades are clamped so fadeIn + fadeOut never exceed the clip. */
export function updateClip(p: Project, clipId: Id, patch: ClipPatch): Project {
  const { track, clip } = requireClip(p, clipId);
  if (track.locked) return p;
  const next: Clip = { ...clip, ...patch };
  next.fadeIn = Math.max(0, Math.min(Math.round(next.fadeIn), next.length));
  next.fadeOut = Math.max(0, Math.min(Math.round(next.fadeOut), next.length - next.fadeIn));
  next.gain = Math.max(0, next.gain);
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? next : c)) }));
}

/** Duplicate a clip, placing the copy right after the original (or at `at`). */
export function duplicateClip(p: Project, clipId: Id, at?: number): { project: Project; clipId: Id } {
  const { track, clip } = requireClip(p, clipId);
  const copy: Clip = { ...clip, id: newId('clp'), start: Math.max(0, Math.round(at ?? clip.start + clip.length)) };
  return { project: mapTrack(p, track.id, (t) => ({ ...t, clips: [...t.clips, copy] })), clipId: copy.id };
}

/** Duplicate a group of clips as a block, placed right after the group's end. */
export function duplicateClips(p: Project, clipIds: Id[]): { project: Project; clipIds: Id[] } {
  const items = clipIds.map((id) => requireClip(p, id));
  if (!items.length) return { project: p, clipIds: [] };
  const start = Math.min(...items.map((x) => x.clip.start));
  const end = Math.max(...items.map((x) => x.clip.start + x.clip.length));
  let project = p;
  const ids: Id[] = [];
  for (const x of items) {
    const r = duplicateClip(project, x.clip.id, x.clip.start + (end - start));
    project = r.project;
    ids.push(r.clipId);
  }
  return { project, clipIds: ids };
}

export function deleteClip(p: Project, clipId: Id): Project {
  const { track } = requireClip(p, clipId);
  if (track.locked) return p;
  return mapTrack(p, track.id, (t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) }));
}

export function deleteClips(p: Project, clipIds: Id[]): Project {
  return clipIds.reduce((acc, id) => (findClip(acc, id) ? deleteClip(acc, id) : acc), p);
}

/**
 * Join clips on one track into a single clip. Only possible when they are
 * contiguous on the timeline AND contiguous in the same source (i.e. they were
 * split from each other) — otherwise joining would need a rendered
 * (consolidated) file, which is not implemented, so we refuse honestly.
 */
export function joinClips(p: Project, clipIds: Id[]): { project: Project; clipId: Id } | { error: string } {
  if (clipIds.length < 2) return { error: 'Select two or more clips to join.' };
  const items = clipIds.map((id) => requireClip(p, id));
  const track = items[0].track;
  if (items.some((x) => x.track.id !== track.id)) return { error: 'Clips must be on the same track to join.' };
  if (track.locked) return { error: 'Track is locked.' };
  const clips = items.map((x) => x.clip).sort((a, b) => a.start - b.start);
  for (let i = 1; i < clips.length; i++) {
    const a = clips[i - 1];
    const b = clips[i];
    if (a.assetId !== b.assetId || a.start + a.length !== b.start || a.sourceOffset + a.length !== b.sourceOffset)
      return { error: 'These clips are not continuous pieces of the same recording, so they cannot be joined without rendering a new file (planned).' };
  }
  const first = clips[0];
  const last = clips[clips.length - 1];
  const joined: Clip = { ...first, length: last.start + last.length - first.start, fadeOut: last.fadeOut };
  const ids = new Set(clipIds);
  const project = mapTrack(p, track.id, (t) => ({ ...t, clips: [...t.clips.filter((c) => !ids.has(c.id)), clampFades(joined)] }));
  return { project, clipId: first.id };
}

// ---------------------------------------------------------------- range ops

export interface TimeRange {
  start: number;
  end: number;
  trackIds: Id[];
}

/** Split every clip on the range's tracks at both range edges; return clips now fully inside. */
export function splitAtRange(p: Project, r: TimeRange): { project: Project; insideIds: Id[] } {
  let project = p;
  for (const edge of [r.start, r.end]) {
    for (const tid of r.trackIds) {
      const t = project.tracks.find((x) => x.id === tid);
      if (!t || t.locked) continue;
      for (const c of t.clips) {
        if (edge > c.start && edge < c.start + c.length) {
          const s = splitClip(project, c.id, edge);
          if (s) project = s.project;
        }
      }
    }
  }
  const insideIds = project.tracks
    .filter((t) => r.trackIds.includes(t.id) && !t.locked)
    .flatMap((t) => t.clips.filter((c) => c.start >= r.start && c.start + c.length <= r.end).map((c) => c.id));
  return { project, insideIds };
}

/** Remove everything inside the range on its tracks (no ripple; later clips keep their time). */
export function deleteRange(p: Project, r: TimeRange): Project {
  const { project, insideIds } = splitAtRange(p, r);
  return deleteClips(project, insideIds);
}

/** Clipboard: clips with positions relative to the copy origin and track offset. */
export interface ClipboardItem {
  trackOffset: number;
  clip: Clip;
}

export function copyRange(p: Project, r: TimeRange): ClipboardItem[] {
  const firstTi = Math.min(...r.trackIds.map((id) => p.tracks.findIndex((t) => t.id === id)));
  const out: ClipboardItem[] = [];
  p.tracks.forEach((t, ti) => {
    if (!r.trackIds.includes(t.id)) return;
    for (const c of t.clips) {
      const s = Math.max(c.start, r.start);
      const e = Math.min(c.start + c.length, r.end);
      if (e <= s) continue;
      const clip = clampFades({ ...c, start: s - r.start, sourceOffset: c.sourceOffset + (s - c.start), length: e - s, fadeIn: s === c.start ? c.fadeIn : 0, fadeOut: e === c.start + c.length ? c.fadeOut : 0 });
      out.push({ trackOffset: ti - firstTi, clip });
    }
  });
  return out;
}

export function copyClips(p: Project, clipIds: Id[]): ClipboardItem[] {
  const items = clipIds.map((id) => ({ ...requireClip(p, id), ti: p.tracks.findIndex((t) => t.clips.some((c) => c.id === id)) }));
  if (!items.length) return [];
  const origin = Math.min(...items.map((x) => x.clip.start));
  const firstTi = Math.min(...items.map((x) => x.ti));
  return items.map((x) => ({ trackOffset: x.ti - firstTi, clip: { ...x.clip, start: x.clip.start - origin } }));
}

/** Paste clipboard items at `at`, with the first row on `trackId`. Rows past the last track are dropped. */
export function pasteItems(p: Project, trackId: Id, items: ClipboardItem[], at: number): { project: Project; clipIds: Id[] } {
  const base = p.tracks.findIndex((t) => t.id === trackId);
  if (base < 0) throw new Error(`Track not found: ${trackId}`);
  const tracks = p.tracks.map((t) => ({ ...t, clips: [...t.clips] }));
  const ids: Id[] = [];
  for (const it of items) {
    asset(p, it.clip.assetId);
    const t = tracks[base + it.trackOffset];
    if (!t || t.locked) continue;
    const c: Clip = { ...it.clip, id: newId('clp'), start: Math.max(0, Math.round(at + it.clip.start)) };
    t.clips.push(c);
    ids.push(c.id);
  }
  return { project: touch({ ...p, tracks }), clipIds: ids };
}

/**
 * Where a paste at `at` can go without landing on top of existing clips: if
 * any pasted clip would overlap a clip already on its row, the whole block
 * moves right, just past the clip in the way. (Pasting straight after a copy,
 * with the playhead still on the original, puts the copy right after it.)
 */
export function freePasteStart(p: Project, trackId: Id, items: ClipboardItem[], at: number): number {
  const base = p.tracks.findIndex((t) => t.id === trackId);
  if (base < 0 || !items.length) return Math.max(0, Math.round(at));
  let start = Math.max(0, Math.round(at));
  for (let guard = 0; guard < 10000; guard++) {
    let next = start;
    for (const it of items) {
      const t = p.tracks[base + it.trackOffset];
      if (!t) continue;
      const s = start + it.clip.start;
      const e = s + it.clip.length;
      for (const c of t.clips) if (c.start < e && c.start + c.length > s) next = Math.max(next, c.start + c.length - it.clip.start);
    }
    if (next === start) return start;
    start = next;
  }
  return start;
}

/** Length of a clipboard block (frames), from its earliest start to its latest end. */
export function clipboardSpan(items: ClipboardItem[]): number {
  return items.length ? Math.max(...items.map((i) => i.clip.start + i.clip.length)) - Math.min(...items.map((i) => i.clip.start)) : 0;
}

/** Backwards-compatible single-clip paste. */
export function pasteClip(p: Project, trackId: Id, data: Clip, at: number): { project: Project; clipId: Id } {
  const r = pasteItems(p, trackId, [{ trackOffset: 0, clip: { ...data, start: 0 } }], at);
  return { project: r.project, clipId: r.clipIds[0] };
}

// ---------------------------------------------------------------- project-level

export function renameProject(p: Project, name: string): Project {
  return touch({ ...p, name });
}

export function setTempo(p: Project, tempo: number, timeSignature?: [number, number]): Project {
  const t = Math.min(300, Math.max(20, tempo));
  return touch({ ...p, tempo: Math.round(t * 100) / 100, timeSignature: timeSignature ?? p.timeSignature });
}

export function addMarker(p: Project, frame: number, name?: string): { project: Project; markerId: Id } {
  const m: Marker = { id: newId('mrk'), frame: Math.max(0, Math.round(frame)), name: name ?? `Marker ${p.markers.length + 1}` };
  const markers = [...p.markers, m].sort((a, b) => a.frame - b.frame);
  return { project: touch({ ...p, markers }), markerId: m.id };
}

export function updateMarker(p: Project, id: Id, patch: Partial<Pick<Marker, 'name' | 'frame'>>): Project {
  const markers = p.markers.map((m) => (m.id === id ? { ...m, ...patch, frame: Math.max(0, Math.round(patch.frame ?? m.frame)) } : m)).sort((a, b) => a.frame - b.frame);
  return touch({ ...p, markers });
}

export function removeMarker(p: Project, id: Id): Project {
  return touch({ ...p, markers: p.markers.filter((m) => m.id !== id) });
}

/** Set (or clear with null) the loop region. Regions shorter than 1 ms are refused. */
export function setLoop(p: Project, loop: LoopRegion | null): Project {
  if (loop) {
    const start = Math.max(0, Math.round(Math.min(loop.start, loop.end)));
    const end = Math.round(Math.max(loop.start, loop.end));
    if (end - start < p.sampleRate / 1000) return p;
    return touch({ ...p, loop: { start, end, enabled: loop.enabled } });
  }
  return touch({ ...p, loop: null });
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

/** Linear fade gain for frame index `i` (0-based within the clip). */
export function fadeGain(c: Clip, i: number): number {
  let g = 1;
  if (c.fadeIn > 0 && i < c.fadeIn) g = i / c.fadeIn;
  const fromEnd = c.length - i;
  if (c.fadeOut > 0 && fromEnd <= c.fadeOut) g = Math.min(g, fromEnd / c.fadeOut);
  return g;
}
