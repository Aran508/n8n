/**
 * Pure helpers for AI-separated stems: placing them on the timeline and
 * describing their provenance and limits. No I/O here.
 */
import * as tl from './timeline';
import type { AssetRef, SeparationDerivation, Id, Project, Track } from './types';

export const STEM_LABELS: Record<string, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  other: 'Other',
  instrumental: 'Instrumental',
};

export const STEM_HELP: Record<string, string> = {
  vocals: 'Lead and backing vocals together. Choir and harmonies are not split out.',
  drums: 'Drum kit and most percussion.',
  bass: 'Bass guitar, synth bass and other low-pitched bass parts.',
  other: 'Everything that is not vocals, drums or bass: guitars, keys, strings, synths, brass…',
  instrumental: 'Drums + bass + other added together: the song without vocals.',
};

/** Where the stems go: mirrors the clip that was separated. */
export interface PlaceRequest {
  sourceTrackId: Id;
  clipName: string;
  start: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
}

/**
 * Adds one new track per stem, each holding one clip that starts exactly where
 * the separated clip started, so the stems stay synchronised with it. Clip gain
 * and fades are copied, so the stems together sound like the original clip.
 * The source track is muted (not changed otherwise) when `muteSource` is set.
 */
export function placeStems(
  p: Project,
  req: PlaceRequest,
  stems: { asset: AssetRef; stem: string }[],
  opts: { muteSource: boolean },
): { project: Project; trackIds: Id[] } {
  let next = p;
  const trackIds: Id[] = [];
  const srcIndex = next.tracks.findIndex((t) => t.id === req.sourceTrackId);
  for (const { asset, stem } of stems) {
    if (!next.assets.some((a) => a.id === asset.id)) next = tl.addAsset(next, asset);
    const added = tl.addTrack(next, `${STEM_LABELS[stem] ?? stem} · ${req.clipName}`);
    next = added.project;
    const placed = tl.addClipFromAsset(next, added.trackId, asset.id, req.start);
    next = tl.updateClip(placed.project, placed.clipId, {
      gain: req.gain,
      fadeIn: req.fadeIn,
      fadeOut: req.fadeOut,
      name: `${STEM_LABELS[stem] ?? stem} (AI)`,
    });
    trackIds.push(added.trackId);
  }
  // Keep the new tracks together, right under the source track.
  if (srcIndex >= 0) {
    const fresh = next.tracks.filter((t) => trackIds.includes(t.id));
    const rest = next.tracks.filter((t) => !trackIds.includes(t.id));
    const at = rest.findIndex((t) => t.id === req.sourceTrackId) + 1;
    next = { ...next, tracks: [...rest.slice(0, at), ...fresh, ...rest.slice(at)] };
  }
  if (opts.muteSource && srcIndex >= 0) next = tl.updateTrack(next, req.sourceTrackId, { mute: true });
  return { project: next, trackIds };
}

/** The separation shared by every clip on a track, if the whole track is AI-separated audio. */
export function trackDerivation(p: Project, t: Track): SeparationDerivation | undefined {
  if (t.clips.length === 0) return undefined;
  const ds = t.clips.map((c) => p.assets.find((a) => a.id === c.assetId)?.derivation);
  if (ds.some((d) => d?.kind !== 'separation')) return undefined;
  return ds[0] as SeparationDerivation;
}

const RATING_TEXT = { good: 'Good', fair: 'Fair', poor: 'Poor', silent: 'Nearly silent' } as const;

export function ratingLabel(r: SeparationDerivation['quality']['rating']): string {
  return RATING_TEXT[r];
}

/**
 * Plain-text notes that travel with exported stems, so whoever receives them
 * knows how they were made and what to expect. Returns null if no exported
 * track uses generated audio.
 */
export function separationNotes(p: Project, trackIds: Id[]): string | null {
  const lines: string[] = [];
  const seen = new Set<Id>();
  for (const id of trackIds) {
    const t = p.tracks.find((x) => x.id === id);
    if (!t) continue;
    for (const c of t.clips) {
      const a = p.assets.find((x) => x.id === c.assetId);
      const d = a?.derivation;
      if (!a || d?.kind !== 'separation' || seen.has(a.id)) continue;
      seen.add(a.id);
      const src = p.assets.find((x) => x.id === d.sourceAssetId);
      const sec = (f: number) => (f / p.sampleRate).toFixed(3);
      lines.push(
        `- Track "${t.name}": ${STEM_LABELS[d.stem] ?? d.stem} stem separated by ${d.model} ${d.modelVersion}` +
          ` from "${src?.fileName ?? 'unknown source'}" (${sec(d.sourceOffset)} s to ${sec(d.sourceOffset + d.length)} s of the source).` +
          ` Quality estimate: ${ratingLabel(d.quality.rating)} (${d.quality.note})`,
      );
    }
  }
  if (lines.length === 0) return null;
  return [
    'SRI separation notes',
    '====================',
    '',
    'Some of these stems were produced by an AI source-separation model running on this computer.',
    '',
    ...lines,
    '',
    'Limits:',
    '- Separation is never perfect. Expect some bleed from other instruments and some artefacts.',
    '- The quality estimate is a reference-free proxy computed by SRI, not a measured SDR score.',
    '- "Other" holds every instrument that is not vocals, drums or bass.',
    '- Stems keep the original timing: each file starts at the same timeline position as the export range.',
    '- Separating a recording does not give you the right to reuse it. Check the rights of the original recording before publishing.',
    '',
  ].join('\n');
}
