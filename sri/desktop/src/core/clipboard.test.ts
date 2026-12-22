import { describe, expect, it } from 'vitest';
import { bringDependencies, compactRows, ensureRows, makeClipboard, pasteProblem } from './clipboard';
import { parseProject, serializeProject } from './manifest';
import { addPatternTrack } from './patterns';
import { placeStems } from './separation';
import * as tl from './timeline';
import type { AssetRef, Project } from './types';

const SR = 48000;
const wav = (id: string, frames: number): AssetRef => ({ id, fileName: `${id}.wav`, sha256: 'f'.repeat(64), format: 'wav', byteLength: 0, channels: 2, sampleRate: SR, frames, importedAt: '' });

/** A song project with a separated vocal stem, like an imported song after Separate stems. */
function songProject(): { p: Project; vocalClip: string } {
  let p = tl.addAsset(tl.createProject('Song', SR), wav('ast_song', SR * 10));
  const t = tl.addTrack(p, 'Song');
  p = tl.addClipFromAsset(t.project, t.trackId, 'ast_song', 0).project;
  const stem: AssetRef = {
    ...wav('ast_vox', SR * 10),
    derivation: { kind: 'separation', sourceAssetId: 'ast_song', sourceOffset: 0, length: SR * 10, stem: 'vocals', model: 'htdemucs', modelVersion: '4', jobId: 'j', quality: { rating: 'good', note: '', shareDb: -6, rmsDbfs: -20, residualDb: null }, createdAt: '' },
  };
  const placed = placeStems(p, { sourceTrackId: t.trackId, clipName: 'Song', start: 0, gain: 1, fadeIn: 0, fadeOut: 0 }, [{ asset: stem, stem: 'vocals' }], { muteSource: true });
  const vocalClip = placed.project.tracks.find((x) => x.id === placed.trackIds[0])!.clips[0].id;
  return { p: placed.project, vocalClip };
}

describe('clipboard across projects', () => {
  it('carries a separated stem with its source recording, so provenance stays valid in the new project', () => {
    const { p, vocalClip } = songProject();
    const before = JSON.stringify(p);
    const cb = makeClipboard(p, tl.copyClips(p, [vocalClip]));
    expect(cb.assets.map((a) => a.id).sort()).toEqual(['ast_song', 'ast_vox']);
    expect(cb.rowNames[0]).toMatch(/Vocals/);
    let target = tl.createProject('My new song', SR);
    expect(pasteProblem(target, cb)).toBeNull();
    target = bringDependencies(target, cb);
    const rows = ensureRows(target, undefined, cb);
    expect(rows.project.tracks.map((t) => t.name)).toEqual([cb.rowNames[0]]);
    const r = tl.pasteItems(rows.project, rows.trackId, cb.items, SR * 2);
    const back = parseProject(serializeProject(r.project)); // validates the derivation source exists
    expect(back.tracks[0].clips[0]).toMatchObject({ start: SR * 2, assetId: 'ast_vox', length: SR * 10 });
    expect(JSON.stringify(p)).toBe(before); // the source project is untouched
  });

  it('carries an instrument pattern with its clip', () => {
    const a = addPatternTrack(tl.createProject('Beat', SR), 'kit-808', { notes: [{ step: 0, length: 1, pitch: 36, velocity: 1 }] });
    const cb = makeClipboard(a.project, tl.copyClips(a.project, [a.clipId]));
    expect(cb.patterns.map((x) => x.id)).toEqual([a.patternId]);
    const target = bringDependencies(tl.createProject('Other', SR), cb);
    expect(target.patterns).toHaveLength(1);
    const rows = ensureRows(target, undefined, cb);
    const r = tl.pasteItems(rows.project, rows.trackId, cb.items, 0);
    expect(() => parseProject(serializeProject(r.project))).not.toThrow();
  });

  it('does not duplicate what the target already has, and adds tracks only for missing rows', () => {
    const { p, vocalClip } = songProject();
    const songClip = p.tracks[0].clips[0].id;
    const cb = makeClipboard(p, tl.copyClips(p, [songClip, vocalClip])); // two rows
    expect(cb.rowNames).toHaveLength(2);
    const once = bringDependencies(p, cb);
    expect(once).toBe(p); // same project: nothing to add
    let other = tl.addTrack(tl.createProject('x', SR), 'Mine').project;
    other = bringDependencies(other, cb);
    const rows = ensureRows(other, other.tracks[0].id, cb);
    expect(rows.project.tracks.map((t) => t.name)).toEqual(['Mine', cb.rowNames[1]]);
  });

  it('closes up empty rows for another project', () => {
    let p = tl.createProject('s', SR);
    for (const n of ['A', 'B', 'C']) p = tl.addTrack(p, n).project;
    p = tl.addAsset(p, wav('ast_a', SR));
    p = tl.addClipFromAsset(p, p.tracks[0].id, 'ast_a', 0).project;
    p = tl.addClipFromAsset(p, p.tracks[2].id, 'ast_a', 0).project;
    const cb = makeClipboard(p, tl.copyClips(p, [p.tracks[0].clips[0].id, p.tracks[2].clips[0].id]));
    expect(cb.rowNames).toEqual(['A', 'Track 2', 'C']);
    const c = compactRows(cb);
    expect(c.rowNames).toEqual(['A', 'C']);
    expect(c.items.map((i) => i.trackOffset).sort()).toEqual([0, 1]);
  });

  it('refuses a sample-rate mismatch instead of playing at the wrong speed', () => {
    const { p, vocalClip } = songProject();
    const cb = makeClipboard(p, tl.copyClips(p, [vocalClip]));
    expect(pasteProblem(tl.createProject('44k', 44100), cb)).toMatch(/48 kHz.*44.1 kHz/);
  });
});
