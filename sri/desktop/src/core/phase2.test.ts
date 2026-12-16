import { MANIFEST_VERSION } from './types';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateDemo } from './demo';
import { parseProject } from './manifest';
import { renderProject, type DecodedAsset } from './render';
import {
  addAsset,
  addClipFromAsset,
  addMarker,
  addTrack,
  copyClips,
  copyRange,
  createProject,
  deleteRange,
  duplicateClips,
  fadeGain,
  findClip,
  joinClips,
  moveClips,
  moveTrack,
  pasteItems,
  setLoop,
  setTempo,
  splitAtRange,
  splitClip,
  trimClip,
  updateClip,
  updateMarker,
  updateTrack,
} from './timeline';
import type { AssetRef } from './types';
import { nearestZeroCrossing } from './zero';
import { crc32, createZip } from './zip';

const SR = 48000;
const ref = (id: string, frames: number): AssetRef => ({ id, fileName: `${id}.wav`, sha256: 'x', format: 'wav', byteLength: 0, channels: 1, sampleRate: SR, frames, importedAt: '' });

function setup() {
  let p = createProject('P2', SR);
  p = addAsset(addAsset(p, ref('a', 10000)), ref('b', 10000));
  const t1 = addTrack(p, 'One');
  const t2 = addTrack(t1.project, 'Two');
  const t3 = addTrack(t2.project, 'Three');
  const c1 = addClipFromAsset(t3.project, t1.trackId, 'a', 0);
  const c2 = addClipFromAsset(c1.project, t2.trackId, 'b', 2000);
  return { p: c2.project, t1: t1.trackId, t2: t2.trackId, t3: t3.trackId, c1: c1.clipId, c2: c2.clipId };
}

describe('multi-clip editing', () => {
  it('moves a group together and clamps at zero', () => {
    const { p, c1, c2 } = setup();
    const m = moveClips(p, [c1, c2], -5000);
    expect(findClip(m, c1)!.clip.start).toBe(0); // clamped by c1 at 0
    expect(findClip(m, c2)!.clip.start).toBe(2000);
    const m2 = moveClips(p, [c1, c2], 1000, 1);
    expect(findClip(m2, c1)!.track.name).toBe('Two');
    expect(findClip(m2, c2)!.track.name).toBe('Three');
    expect(findClip(m2, c2)!.clip.start).toBe(3000);
    const m3 = moveClips(p, [c1, c2], 0, 5); // clamped to stay on the track list
    expect(findClip(m3, c2)!.track.name).toBe('Three');
  });

  it('refuses group moves touching locked tracks', () => {
    const { p, t3, c1, c2 } = setup();
    const locked = updateTrack(p, t3, { locked: true });
    expect(moveClips(locked, [c1, c2], 0, 1)).toBe(locked);
  });

  it('duplicates a group as a block after its end', () => {
    const { p, c1, c2 } = setup();
    const d = duplicateClips(p, [c1, c2]);
    const starts = d.clipIds.map((id) => findClip(d.project, id)!.clip.start).sort((a, b) => a - b);
    expect(starts).toEqual([12000, 14000]);
  });
});

describe('join', () => {
  it('joins split halves back into one clip', () => {
    const { p, c1 } = setup();
    const s = splitClip(p, c1, 4000)!;
    const s2 = splitClip(s.project, s.rightId, 7000)!;
    const j = joinClips(s2.project, [s.leftId, s2.leftId, s2.rightId]);
    expect('error' in j).toBe(false);
    if ('error' in j) return;
    const c = findClip(j.project, j.clipId)!.clip;
    expect([c.start, c.sourceOffset, c.length]).toEqual([0, 0, 10000]);
  });

  it('refuses non-contiguous sources', () => {
    const { p, c1 } = setup();
    const s = splitClip(p, c1, 4000)!;
    const moved = trimClip(s.project, s.rightId, 'start', 5000); // gap now
    const j = joinClips(moved, [s.leftId, s.rightId]);
    expect('error' in j && j.error).toMatch(/not continuous/);
  });
});

describe('range operations', () => {
  it('splits at range edges and finds the inside clips', () => {
    const { p, t1, t2 } = setup();
    const r = splitAtRange(p, { start: 3000, end: 6000, trackIds: [t1, t2] });
    expect(r.insideIds.length).toBe(2);
    for (const id of r.insideIds) {
      const c = findClip(r.project, id)!.clip;
      expect([c.start, c.length]).toEqual([3000, 3000]);
    }
  });

  it('delete range removes only the inside on selected tracks, without ripple', () => {
    const { p, t1, c2 } = setup();
    const d = deleteRange(p, { start: 3000, end: 6000, trackIds: [t1] });
    const one = d.tracks[0].clips.map((c) => [c.start, c.length]).sort((a, b) => a[0] - b[0]);
    expect(one).toEqual([
      [0, 3000],
      [6000, 4000],
    ]);
    expect(findClip(d, c2)!.clip).toEqual(findClip(p, c2)!.clip); // other track untouched
  });

  it('copy range + paste keeps relative time and tracks', () => {
    const { p, t1, t2, t3 } = setup();
    const items = copyRange(p, { start: 1000, end: 3000, trackIds: [t1, t2] });
    expect(items.map((i) => [i.trackOffset, i.clip.start, i.clip.sourceOffset, i.clip.length])).toEqual([
      [0, 0, 1000, 2000],
      [1, 1000, 0, 1000],
    ]);
    const pasted = pasteItems(p, t2, items, 20000);
    expect(pasted.clipIds.length).toBe(2);
    const where = pasted.clipIds.map((id) => [findClip(pasted.project, id)!.track.id, findClip(pasted.project, id)!.clip.start]);
    expect(where).toEqual([
      [t2, 20000],
      [t3, 21000],
    ]);
  });

  it('copyClips keeps relative positions', () => {
    const { p, c1, c2 } = setup();
    expect(copyClips(p, [c1, c2]).map((i) => [i.trackOffset, i.clip.start])).toEqual([
      [0, 0],
      [1, 2000],
    ]);
  });
});

describe('fades, markers, loop, tempo, tracks', () => {
  it('fades are clamped and rendered linearly', () => {
    const { p, c1, t2 } = setup();
    let q = updateClip(p, c1, { fadeIn: 1000, fadeOut: 20000 });
    const c = findClip(q, c1)!.clip;
    expect([c.fadeIn, c.fadeOut]).toEqual([1000, 9000]);
    q = updateClip(q, c1, { fadeOut: 1000 });
    q = updateTrack(q, t2, { mute: true });
    const assets = new Map<string, DecodedAsset>([
      ['a', { sampleRate: SR, channels: [new Float32Array(10000).fill(1)] }],
      ['b', { sampleRate: SR, channels: [new Float32Array(10000).fill(1)] }],
    ]);
    const r = renderProject(q, assets, { outputChannels: 1 }).channels[0];
    expect(r[0]).toBe(0);
    expect(r[500]).toBeCloseTo(0.5);
    expect(r[5000]).toBe(1);
    expect(r[9500]).toBeCloseTo(0.5);
    expect(fadeGain(findClip(q, c1)!.clip, 9999)).toBeCloseTo(0.001);
  });

  it('split carries fades to the correct halves', () => {
    const { p, c1 } = setup();
    const q = updateClip(p, c1, { fadeIn: 2000, fadeOut: 2000 });
    const s = splitClip(q, c1, 1000)!;
    const L = findClip(s.project, s.leftId)!.clip;
    const R = findClip(s.project, s.rightId)!.clip;
    expect([L.fadeIn, L.fadeOut, R.fadeIn, R.fadeOut]).toEqual([1000, 0, 0, 2000]);
  });

  it('markers stay sorted; loop validated; tempo clamped; track reorder', () => {
    const { p, t1 } = setup();
    let q = addMarker(p, 5000, 'Chorus').project;
    const v = addMarker(q, 1000, 'Verse');
    q = updateMarker(v.project, v.markerId, { frame: 9000 });
    expect(q.markers.map((m) => m.name)).toEqual(['Chorus', 'Verse']);
    expect(setLoop(q, { start: 100, end: 110, enabled: true })).toBe(q); // < 1 ms refused
    expect(setLoop(q, { start: 9000, end: 1000, enabled: true }).loop).toEqual({ start: 1000, end: 9000, enabled: true });
    expect(setTempo(q, 999).tempo).toBe(300);
    expect(moveTrack(q, t1, 1).tracks.map((t) => t.name)).toEqual(['Two', 'One', 'Three']);
    expect(moveTrack(q, t1, -1)).toBe(q);
  });
});

describe('manifest migration', () => {
  it('upgrades v1 manifests (no fades, no loop)', () => {
    const v1 = {
      manifestVersion: 1, id: 'p', name: 'Old', createdAt: '', modifiedAt: '', sampleRate: SR, tempo: 120, timeSignature: [4, 4],
      assets: [ref('a', 100)], markers: [],
      tracks: [{ id: 't', name: 't', color: '#fff', gain: 1, pan: 0, mute: false, solo: false, locked: false, clips: [{ id: 'c', assetId: 'a', start: 0, sourceOffset: 0, length: 100, gain: 1, name: 'c' }] }],
    };
    const p = parseProject(JSON.stringify(v1));
    expect(p.manifestVersion).toBe(MANIFEST_VERSION);
    expect(p.loop).toBeNull();
    expect(p.tracks[0].clips[0].fadeIn).toBe(0);
  });
});

describe('zero crossing', () => {
  it('finds the nearest sign change', () => {
    const ch = new Float32Array(1000);
    for (let i = 0; i < 1000; i++) ch[i] = Math.sin((2 * Math.PI * i) / 100 + 0.3);
    const z = nearestZeroCrossing([ch], 240, 50);
    expect(Math.abs(Math.sin((2 * Math.PI * z) / 100 + 0.3))).toBeLessThan(0.07);
    expect(nearestZeroCrossing([new Float32Array(1000).fill(0.5)], 240, 50)).toBe(240);
  });
});

describe('zip', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789')).toString(16)).toBe('cbf43926');
  });

  it('produces an archive that unzip/python can verify', () => {
    const dir = mkdtempSync(join(tmpdir(), 'srizip-'));
    const f = join(dir, 't.zip');
    writeFileSync(f, createZip([
      { name: 'a.txt', data: new TextEncoder().encode('hello') },
      { name: 'stems/b.bin', data: new Uint8Array(1000).map((_, i) => i & 255) },
    ]));
    const out = execFileSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip(), z.namelist(), z.read("a.txt"))', f]).toString();
    expect(out.trim()).toBe("None ['a.txt', 'stems/b.bin'] b'hello'");
  });
});

describe('demo generator', () => {
  it('is deterministic, in range, and non-silent', () => {
    const a = generateDemo(SR, 2);
    const b = generateDemo(SR, 2);
    expect(a.map((s) => s.name)).toEqual(['Demo Drums', 'Demo Bass', 'Demo Chords', 'Demo Lead']);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].channels[0]).toEqual(b[i].channels[0]);
      let peak = 0;
      for (const ch of a[i].channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
      if (a[i].name !== 'Demo Lead') expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThan(1);
    }
  });
});
