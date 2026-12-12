import { describe, expect, it } from 'vitest';
import { History } from './history';
import { detectFormat } from './formats';
import { parseProject, serializeProject } from './manifest';
import { computePeaks, pickLevel, rangeMinMax } from './peaks';
import { balanceGains, panGains, renderProject, type DecodedAsset } from './render';
import {
  addAsset,
  addClipFromAsset,
  addTrack,
  createProject,
  deleteClip,
  duplicateClip,
  findClip,
  moveClip,
  projectLength,
  splitClip,
  trimClip,
  updateTrack,
} from './timeline';
import type { AssetRef, Project } from './types';
import { decodeWav, encodeWav } from './wav';

const SR = 48000;

function ramp(n: number, scale = 1): Float32Array {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = ((i % 1000) / 1000 - 0.5) * scale;
  return a;
}

function assetRef(id: string, frames: number, channels = 1): AssetRef {
  return { id, fileName: `${id}.wav`, sha256: 'x', format: 'wav', byteLength: 0, channels, sampleRate: SR, frames, importedAt: '' };
}

function twoTrackProject() {
  let p = createProject('Test', SR);
  p = addAsset(p, assetRef('vox', 10000));
  p = addAsset(p, assetRef('vln', 8000));
  const a = addTrack(p, 'Vocals');
  const b = addTrack(a.project, 'Violin');
  const c1 = addClipFromAsset(b.project, a.trackId, 'vox', 0);
  const c2 = addClipFromAsset(c1.project, b.trackId, 'vln', 1000);
  return { p: c2.project, vocals: a.trackId, violin: b.trackId, voxClip: c1.clipId, vlnClip: c2.clipId };
}

describe('timeline (non-destructive editing)', () => {
  it('moving one clip changes only that clip', () => {
    const { p, voxClip, vlnClip } = twoTrackProject();
    const before = structuredClone(p);
    const moved = moveClip(p, vlnClip, 5000);
    expect(findClip(moved, vlnClip)!.clip.start).toBe(5000);
    expect(findClip(moved, voxClip)!.clip).toEqual(findClip(p, voxClip)!.clip);
    expect(moved.assets).toBe(p.assets); // source references untouched
    expect(p).toEqual(before); // input not mutated
  });

  it('split produces contiguous halves referencing the same source', () => {
    const { p, voxClip } = twoTrackProject();
    const r = splitClip(p, voxClip, 4000)!;
    const L = findClip(r.project, r.leftId)!.clip;
    const R = findClip(r.project, r.rightId)!.clip;
    expect(L.length).toBe(4000);
    expect(R.start).toBe(4000);
    expect(R.sourceOffset).toBe(4000);
    expect(L.length + R.length).toBe(10000);
    expect(splitClip(p, voxClip, 0)).toBeUndefined();
  });

  it('trim is bounded by source extent', () => {
    const { p, vlnClip } = twoTrackProject();
    const t1 = trimClip(p, vlnClip, 'start', 3000);
    const c = findClip(t1, vlnClip)!.clip;
    expect([c.start, c.sourceOffset, c.length]).toEqual([3000, 2000, 6000]);
    const t2 = trimClip(t1, vlnClip, 'start', 0); // cannot go before source start
    expect(findClip(t2, vlnClip)!.clip.start).toBe(1000);
    const t3 = trimClip(p, vlnClip, 'end', 1e9);
    expect(findClip(t3, vlnClip)!.clip.length).toBe(8000);
  });

  it('duplicate/delete and project length', () => {
    const { p, vlnClip } = twoTrackProject();
    const d = duplicateClip(p, vlnClip);
    expect(findClip(d.project, d.clipId)!.clip.start).toBe(9000);
    expect(projectLength(d.project)).toBe(17000);
    expect(findClip(deleteClip(d.project, d.clipId), d.clipId)).toBeUndefined();
  });

  it('locked tracks reject edits', () => {
    const { p, violin, vlnClip } = twoTrackProject();
    const locked = updateTrack(p, violin, { locked: true });
    expect(moveClip(locked, vlnClip, 9999)).toBe(locked);
  });
});

describe('history', () => {
  it('undo/redo restores exact states', () => {
    const { p, vlnClip } = twoTrackProject();
    const h = new History<Project>(p);
    h.push(moveClip(p, vlnClip, 7000));
    expect(h.undo()).toBe(p);
    expect(findClip(h.redo(), vlnClip)!.clip.start).toBe(7000);
  });
});

describe('render', () => {
  it('mixes clips at exact sample positions with mute/solo', () => {
    const { p, violin, vocals } = twoTrackProject();
    const assets = new Map<string, DecodedAsset>([
      ['vox', { sampleRate: SR, channels: [new Float32Array(10000).fill(0.25)] }],
      ['vln', { sampleRate: SR, channels: [new Float32Array(8000).fill(0.5)] }],
    ]);
    const r = renderProject(p, assets, { outputChannels: 1 });
    expect(r.channels[0].length).toBe(10000 - 0 > 9000 ? 10000 : 9000);
    expect(r.channels[0][500]).toBeCloseTo(0.25);
    expect(r.channels[0][1500]).toBeCloseTo(0.75);
    const solo = renderProject(updateTrack(p, violin, { solo: true }), assets, { outputChannels: 1 });
    expect(solo.channels[0][1500]).toBeCloseTo(0.5);
    const muted = renderProject(updateTrack(p, vocals, { mute: true }), assets, { outputChannels: 1 });
    expect(muted.channels[0][500]).toBe(0);
  });

  it('reports clipping instead of hiding it', () => {
    const { p } = twoTrackProject();
    const assets = new Map<string, DecodedAsset>([
      ['vox', { sampleRate: SR, channels: [new Float32Array(10000).fill(0.8)] }],
      ['vln', { sampleRate: SR, channels: [new Float32Array(8000).fill(0.8)] }],
    ]);
    const r = renderProject(p, assets, { outputChannels: 1 });
    expect(r.peak).toBeCloseTo(1.6);
    expect(r.clippedSamples).toBeGreaterThan(0);
  });

  it('pan laws', () => {
    const [l, r] = panGains(0);
    expect(l * l + r * r).toBeCloseTo(1);
    expect(balanceGains(0)).toEqual([1, 1]);
    expect(balanceGains(-1)).toEqual([1, 0]);
  });

  it('refuses mismatched sample rates rather than resampling silently', () => {
    const { p } = twoTrackProject();
    const assets = new Map<string, DecodedAsset>([
      ['vox', { sampleRate: 44100, channels: [new Float32Array(10000)] }],
      ['vln', { sampleRate: SR, channels: [new Float32Array(8000)] }],
    ]);
    expect(() => renderProject(p, assets)).toThrow(/44100/);
  });
});

describe('wav', () => {
  it('32-bit float round-trips bit-exact', () => {
    const src = [ramp(4096), ramp(4096, -0.7)];
    const d = decodeWav(encodeWav(src, SR, { bitDepth: 32 }));
    expect(d.sampleRate).toBe(SR);
    expect(d.isFloat).toBe(true);
    expect(Array.from(d.channels[1])).toEqual(Array.from(src[1]));
  });

  it('24-bit round-trips within 1 LSB', () => {
    const src = [ramp(4096)];
    const d = decodeWav(encodeWav(src, SR, { bitDepth: 24, dither: false }));
    for (let i = 0; i < src[0].length; i++) expect(Math.abs(d.channels[0][i] - src[0][i])).toBeLessThan(1.5 / 8388608);
  });

  it('16-bit with TPDF dither stays within 2 LSB and clamps', () => {
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const src = [Float32Array.from([0, 0.5, -0.5, 1.5, -1.5])];
    const d = decodeWav(encodeWav(src, 44100, { bitDepth: 16, random }));
    expect(Math.abs(d.channels[0][1] - 0.5)).toBeLessThan(2.5 / 32768);
    expect(d.channels[0][3]).toBeCloseTo(32767 / 32768);
    expect(d.channels[0][4]).toBe(-1);
  });
});

describe('peaks', () => {
  it('reflect real sample extremes at every level', () => {
    const ch = new Float32Array(100000);
    ch[54321] = 0.9;
    ch[777] = -0.6;
    const cache = computePeaks([ch]);
    for (const lvl of cache.levels) {
      const [mn, mx] = rangeMinMax(lvl, 0, 100000);
      expect(mx).toBeCloseTo(0.9);
      expect(mn).toBeCloseTo(-0.6);
    }
    const lvl = pickLevel(cache, 1000);
    expect(lvl.framesPerBucket).toBeLessThanOrEqual(1000);
    expect(rangeMinMax(lvl, 0, 50000)[1]).toBe(0);
  });
});

describe('formats', () => {
  const b = (s: string, extra: number[] = []) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)).concat(extra));
  it('detects by magic bytes', () => {
    expect(detectFormat(b('RIFF\0\0\0\0WAVE'))).toBe('wav');
    expect(detectFormat(b('fLaC'))).toBe('flac');
    expect(detectFormat(b('ID3\x04'))).toBe('mp3');
    expect(detectFormat(Uint8Array.from([0xff, 0xfb, 0x90, 0]))).toBe('mp3');
    expect(detectFormat(b('OggS'))).toBe('ogg');
    expect(detectFormat(b('FORM\0\0\0\0AIFF'))).toBe('aiff');
    expect(detectFormat(b('\0\0\0\x20ftypM4A '))).toBe('m4a');
    expect(detectFormat(b('MThd'))).toBe('midi');
    expect(detectFormat(b('hello.wav'), 'fake.wav')).toBe('unknown');
  });
});

describe('manifest', () => {
  it('round-trips and validates references', () => {
    const { p } = twoTrackProject();
    expect(parseProject(serializeProject(p))).toEqual(p);
    const broken = JSON.parse(serializeProject(p));
    broken.tracks[0].clips[0].assetId = 'nope';
    expect(() => parseProject(JSON.stringify(broken))).toThrow(/unknown asset/);
    expect(() => parseProject(JSON.stringify({ ...p, manifestVersion: 99 }))).toThrow(/newer SRI/);
  });
});
