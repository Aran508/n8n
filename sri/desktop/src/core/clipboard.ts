/**
 * A clipboard that can move clips between projects (project tabs). Besides the
 * clips it carries everything they depend on: their assets, the source asset of
 * an AI-separated stem (provenance must stay valid), and the pattern behind an
 * instrument clip. Asset ids are global, and the stored original bytes are
 * shared by id, so nothing is re-imported or re-encoded. Pure: no DOM.
 */
import { addTrack, type ClipboardItem } from './timeline';
import type { AssetRef, Id, Pattern, Project } from './types';

export interface Clipboard {
  projectId: Id;
  projectName: string;
  sampleRate: number;
  items: ClipboardItem[];
  /** Source track name per clipboard row (trackOffset), used when rows must be created. */
  rowNames: string[];
  assets: AssetRef[];
  patterns: Pattern[];
}

export function makeClipboard(p: Project, items: ClipboardItem[]): Clipboard {
  const assets = new Map<Id, AssetRef>();
  const patterns = new Map<Id, Pattern>();
  const need = (id: Id) => {
    if (assets.has(id)) return;
    const a = p.assets.find((x) => x.id === id);
    if (!a) return;
    assets.set(id, a);
    const d = a.derivation;
    if (d?.kind === 'separation') need(d.sourceAssetId);
    if (d?.kind === 'pattern') {
      const pat = p.patterns.find((x) => x.id === d.patternId);
      if (pat) patterns.set(pat.id, pat);
    }
  };
  items.forEach((it) => need(it.clip.assetId));
  const rows = Math.max(0, ...items.map((i) => i.trackOffset + 1));
  // Name each row after the source track of its first clip.
  const rowNames = Array.from({ length: rows }, (_, r) => {
    const it = items.find((x) => x.trackOffset === r);
    return (it && p.tracks.find((t) => t.clips.some((c) => c.id === it.clip.id))?.name) || `Track ${r + 1}`;
  });
  return { projectId: p.id, projectName: p.name, sampleRate: p.sampleRate, items, rowNames, assets: [...assets.values()], patterns: [...patterns.values()] };
}

/**
 * Close up empty rows (copying tracks 2 and 4 gives rows 0 and 2). Used when
 * pasting into another project, where an empty gap track would mean nothing;
 * within one project the original track layout is kept.
 */
export function compactRows(cb: Clipboard): Clipboard {
  const used = [...new Set(cb.items.map((i) => i.trackOffset))].sort((a, b) => a - b);
  if (used.every((r, i) => r === i)) return cb;
  const to = new Map(used.map((r, i) => [r, i]));
  return { ...cb, items: cb.items.map((i) => ({ ...i, trackOffset: to.get(i.trackOffset)! })), rowNames: used.map((r) => cb.rowNames[r]) };
}

/** Why the clipboard cannot be pasted into `p`, or null if it can. */
export function pasteProblem(p: Project, cb: Clipboard): string | null {
  if (cb.sampleRate !== p.sampleRate)
    return `These clips come from “${cb.projectName}” at ${cb.sampleRate / 1000} kHz, but this project runs at ${p.sampleRate / 1000} kHz. Paste them into a project with the same sample rate (resampling between projects is not built yet).`;
  return null;
}

/** Add the clipboard's assets and patterns that `p` does not have yet (same ids, unchanged). */
export function bringDependencies(p: Project, cb: Clipboard): Project {
  const haveA = new Set(p.assets.map((a) => a.id));
  const haveP = new Set(p.patterns.map((x) => x.id));
  const assets = cb.assets.filter((a) => !haveA.has(a.id));
  const patterns = cb.patterns.filter((x) => !haveP.has(x.id));
  if (!assets.length && !patterns.length) return p;
  // Order matters for validation only in that every reference exists; append all at once.
  return { ...p, assets: [...p.assets, ...assets], patterns: [...p.patterns, ...patterns] };
}

/**
 * Make sure every clipboard row has a track to land on, starting at `trackId`
 * (or a new track when `trackId` is missing or the project has none).
 */
export function ensureRows(p: Project, trackId: Id | undefined, cb: Clipboard): { project: Project; trackId: Id } {
  let out = p;
  let base = trackId ? out.tracks.findIndex((t) => t.id === trackId) : -1;
  if (base < 0) {
    const t = addTrack(out, cb.rowNames[0] ?? 'Pasted');
    out = t.project;
    base = out.tracks.length - 1;
  }
  for (let r = 1; r < cb.rowNames.length; r++) {
    if (!out.tracks[base + r]) out = addTrack(out, cb.rowNames[r]).project;
  }
  return { project: out, trackId: out.tracks[base].id };
}
