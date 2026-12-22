import { describe, expect, it } from 'vitest';
import { DRUM_VOICES, INSTRUMENTS, midiToHz, patternGeometry, renderNote, renderPattern } from './instruments';
import { parseProject, serializeProject } from './manifest';
import * as pt from './patterns';
import * as tl from './timeline';
import type { Pattern } from './types';

const SR = 48000;
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
const peak = (x: Float32Array) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);

/** Fundamental by autocorrelation over a window (enough for pitched voices). */
function pitchOf(x: Float32Array, from: number, len: number): number {
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.floor(SR / 2000); lag < Math.floor(SR / 30); lag++) {
    let s = 0;
    for (let i = from; i < from + len; i++) s += x[i] * x[i + lag];
    if (s > best) [best, bestLag] = [s, lag];
  }
  return SR / bestLag;
}

describe('built-in instruments', () => {
  it('every instrument makes real, finite, non-clipping sound', () => {
    for (const def of INSTRUMENTS) {
      const pitches = def.kind === 'drums' ? DRUM_VOICES.map((v) => v.pitch) : [def.low, def.view + 12, def.high];
      for (const pitch of pitches) {
        const [l, r] = renderNote(def.id, pitch, 1, SR / 4, SR);
        expect(l.length, `${def.id} ${pitch}`).toBeGreaterThan(SR * 0.05);
        expect(l.every(Number.isFinite) && r.every(Number.isFinite), `${def.id} ${pitch} finite`).toBe(true);
        expect(rms(l) + rms(r), `${def.id} ${pitch} audible`).toBeGreaterThan(1e-3);
        expect(Math.max(peak(l), peak(r)), `${def.id} ${pitch} headroom`).toBeLessThan(1);
      }
    }
  });

  it('melodic instruments play the note asked for', () => {
    for (const def of INSTRUMENTS.filter((i) => i.kind === 'melodic' && i.id !== 'bell')) {
      const pitch = Math.max(def.low + 12, Math.min(def.view + 7, 72));
      const [l] = renderNote(def.id, pitch, 0.9, SR, SR);
      // after the slowest attack (pad: 0.45 s); plucked and mallet voices are measured early, while they ring
      const at = ['pluck', 'marimba', 'epiano'].includes(def.id) ? 0.05 : 0.6;
      const f = pitchOf(l, Math.round(SR * at), 2048);
      const want = midiToHz(pitch);
      // within a third of a semitone (or an octave error for sub-heavy voices, which autocorrelation can report)
      const cents = 1200 * Math.log2(f / want);
      const off = Math.min(Math.abs(cents), Math.abs(cents - 1200), Math.abs(cents + 1200));
      expect(off, `${def.id}: ${f.toFixed(1)} Hz vs ${want.toFixed(1)} Hz`).toBeLessThan(35);
    }
  });

  it('louder velocity is louder, and rendering is deterministic', () => {
    const soft = renderNote('kit-808', 38, 0.3, 1, SR)[0];
    const loud = renderNote('kit-808', 38, 1, 1, SR)[0];
    expect(rms(loud)).toBeGreaterThan(rms(soft) * 2);
    const again = renderNote('kit-808', 38, 1, 1, SR + 0)[0];
    expect(again).toBe(loud); // cached
    const pat: Pattern = { id: 'p', name: 'x', instrument: 'pluck', bars: 1, stepsPerBeat: 4, notes: [{ step: 0, length: 2, pitch: 60, velocity: 0.8 }] };
    expect(renderPattern(pat, 120, [4, 4], SR)[0]).toEqual(renderPattern(pat, 120, [4, 4], SR)[0]);
  });

  it('a pattern is exactly bars × beats long, notes land on their steps, and the tail wraps', () => {
    const g = patternGeometry({ bars: 2, stepsPerBeat: 4 }, 120, [4, 4], SR);
    expect(g.frames).toBe(SR * 4); // 2 bars of 4/4 at 120 BPM = 4 s
    expect(patternGeometry({ bars: 1, stepsPerBeat: 4 }, 90, [3, 4], SR).frames).toBe(SR * 2);
    const pat: Pattern = { id: 'p', name: 'x', instrument: 'kit-808', bars: 2, stepsPerBeat: 4, notes: [{ step: 8, length: 1, pitch: 36, velocity: 1 }, { step: 31, length: 1, pitch: 49, velocity: 1 }] };
    const [l] = renderPattern(pat, 120, [4, 4], SR);
    expect(l.length).toBe(SR * 4);
    const onset = SR * 1; // step 8 = beat 2 = 1 s
    expect(rms(l.subarray(onset - 2000, onset - 10))).toBeLessThan(1e-6 + rms(l.subarray(0, 100)) + 0.05);
    expect(peak(l.subarray(onset, onset + 2000))).toBeGreaterThan(0.1);
    // the crash on the last step rings past the end and wraps to the start
    expect(rms(l.subarray(200, 4000))).toBeGreaterThan(1e-3);
  });
});

describe('patterns in the project', () => {
  const base = () => tl.setTempo(tl.createProject('t', SR), 120);

  it('adds a track, asset and clip that play the pattern once', () => {
    const r = pt.addPatternTrack(base(), 'kit-808', { at: SR, notes: pt.PRESETS[0].notes });
    const a = r.project.assets.find((x) => x.id === r.assetId)!;
    expect(a.format).toBe('pattern');
    expect(a.derivation).toMatchObject({ kind: 'pattern', patternId: r.patternId });
    expect(a.frames).toBe(SR * 2); // 1 bar at 120
    const clip = tl.findClip(r.project, r.clipId)!.clip;
    expect([clip.start, clip.sourceOffset, clip.length]).toEqual([SR, 0, SR * 2]);
  });

  it('toggles notes, keeps them sorted and unique, and drops notes past the end when shortened', () => {
    let { project: p, patternId } = pt.addPatternTrack(base(), 'pad', { bars: 2 });
    p = pt.toggleNote(p, patternId, 20, 60, { length: 4 });
    p = pt.toggleNote(p, patternId, 2, 64);
    p = pt.toggleNote(p, patternId, 2, 64); // off again
    p = pt.toggleNote(p, patternId, 22, 60); // inside the long note: removes it
    expect(p.patterns[0].notes).toEqual([]);
    p = pt.updatePattern(p, patternId, { notes: [{ step: 30, pitch: 60, length: 1, velocity: 1 }, { step: 1, pitch: 62, length: 1, velocity: 1 }, { step: 1, pitch: 62, length: 3, velocity: 1 }] });
    expect(p.patterns[0].notes.map((n) => n.step)).toEqual([1, 30]);
    p = pt.updatePattern(p, patternId, { bars: 1 });
    expect(p.patterns[0].notes.map((n) => n.step)).toEqual([1]);
  });

  it('follows tempo and length changes, and only re-sizes clips that played the whole pattern', () => {
    const r = pt.addPatternTrack(base(), 'kit-tight', { bars: 1 });
    let p = tl.splitClip(r.project, r.clipId, SR / 2)!.project; // two partial clips
    const full = pt.addPatternTrack(p, 'kit-tight', { bars: 1 });
    p = full.project;
    p = pt.syncPatternAssets(tl.setTempo(p, 60)); // twice as long
    expect(p.assets.find((a) => a.id === full.assetId)!.frames).toBe(SR * 4);
    expect(tl.findClip(p, full.clipId)!.clip.length).toBe(SR * 4);
    const parts = p.tracks.find((t) => t.id === r.trackId)!.clips;
    expect(parts.map((c) => [c.sourceOffset, c.length])).toEqual([
      [0, SR / 2],
      [SR / 2, SR * 1.5],
    ]);
    p = pt.syncPatternAssets(tl.setTempo(p, 240)); // 1 s long: the right part is clamped
    expect(p.tracks.find((t) => t.id === r.trackId)!.clips.every((c) => c.sourceOffset + c.length <= SR)).toBe(true);
    expect(pt.syncPatternAssets(p)).toBe(p); // nothing more to change
  });

  it('round-trips through the manifest and migrates v3 files', () => {
    const r = pt.addPatternTrack(base(), 'epiano', { notes: pt.PRESETS.find((x) => x.id === 'chords-pop')!.notes, bars: 4 });
    const back = parseProject(serializeProject(r.project));
    expect(back).toEqual(r.project);
    const v3 = JSON.parse(serializeProject(tl.createProject('old', SR)));
    v3.manifestVersion = 3;
    delete v3.patterns;
    expect(parseProject(JSON.stringify(v3)).patterns).toEqual([]);
    const bad = JSON.parse(serializeProject(r.project));
    bad.assets[0].derivation.patternId = 'nope';
    expect(() => parseProject(JSON.stringify(bad))).toThrow(/derivation pattern/);
    const badNote = JSON.parse(serializeProject(r.project));
    badNote.patterns[0].notes[0].pitch = 300;
    expect(() => parseProject(JSON.stringify(badNote))).toThrow(/pitch/);
  });

  it('removes a pattern with its asset and clips, and leaves other tracks alone', () => {
    const a = pt.addPatternTrack(base(), 'organ');
    const b = pt.addPatternTrack(a.project, 'lead');
    const p = pt.removePattern(b.project, a.patternId);
    expect(p.patterns.map((x) => x.id)).toEqual([b.patternId]);
    expect(p.assets.map((x) => x.id)).toEqual([b.assetId]);
    expect(JSON.stringify(p.tracks.find((t) => t.id === b.trackId))).toBe(JSON.stringify(b.project.tracks.find((t) => t.id === b.trackId)));
  });

  it('repeats a clip end to end', () => {
    const r = pt.addPatternTrack(base(), 'kit-808', { at: 1000 });
    const out = pt.repeatClip(r.project, r.clipId, 3);
    const starts = out.project.tracks[0].clips.map((c) => c.start);
    expect(starts).toEqual([1000, 1000 + SR * 2, 1000 + SR * 4, 1000 + SR * 6]);
  });

  it('builds chords from the scale', () => {
    expect(pt.chordPitches(60, 'triad', 0, 'major')).toEqual([60, 64, 67]); // C major
    expect(pt.chordPitches(62, 'triad', 0, 'major')).toEqual([62, 65, 69]); // D minor in C major
    expect(pt.chordPitches(57, 'seventh', 9, 'minor')).toEqual([57, 60, 64, 67]); // Am7
    expect(pt.chordPitches(71, 'triad', 0, 'major')).toEqual([71, 74, 77]); // B diminished
    expect(pt.chordPitches(40, 'power', 0, 'major')).toEqual([40, 47, 52]);
    expect(pt.inScale(61, 0, 'major')).toBe(false);
    expect(pt.inScale(69, 9, 'minor')).toBe(true);
  });

  it('every preset is valid for its instrument', () => {
    for (const pr of pt.PRESETS) {
      const r = pt.addPatternTrack(base(), pr.instrument, { bars: pr.bars, notes: pr.notes });
      const steps = pr.bars * 16;
      expect(r.project.patterns[0].notes.length, pr.id).toBe(pr.notes.length);
      expect(pr.notes.every((n) => n.step + n.length <= steps), pr.id).toBe(true);
    }
  });
});

describe('paste', () => {
  it('goes to the next free spot instead of on top of the original, and the block keeps its shape', () => {
    const r = pt.addPatternTrack(tl.setTempo(tl.createProject('t', SR), 120), 'kit-808', { at: 0 });
    const items = tl.copyClips(r.project, [r.clipId]);
    expect(tl.freePasteStart(r.project, r.trackId, items, 0)).toBe(SR * 2);
    expect(tl.freePasteStart(r.project, r.trackId, items, SR * 5)).toBe(SR * 5); // free already
    expect(tl.clipboardSpan(items)).toBe(SR * 2);
    const once = tl.pasteItems(r.project, r.trackId, items, SR * 2).project;
    expect(tl.freePasteStart(once, r.trackId, items, 0)).toBe(SR * 4);
  });
});
