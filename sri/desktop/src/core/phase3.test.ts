import { describe, expect, it } from 'vitest';
import { AiClient, AiError, isLocalUrl } from '../ai/client';
import { parseProject, serializeProject } from './manifest';
import { placeStems, separationNotes, trackDerivation } from './separation';
import * as tl from './timeline';
import { MANIFEST_VERSION, type AssetRef, type Derivation, type SeparationDerivation } from './types';
import { decodeWav } from './wav';

const SR = 48000;
const asset = (id: string, frames: number, derivation?: Derivation): AssetRef => ({
  id,
  fileName: `${id}.wav`,
  sha256: '0'.repeat(64),
  format: 'wav',
  byteLength: 44 + frames * 8,
  channels: 2,
  sampleRate: SR,
  frames,
  importedAt: '2026-01-01T00:00:00.000Z',
  ...(derivation ? { derivation } : {}),
});
const deriv = (stem: string, src = 'song', offset = 0, length = SR * 2): Derivation => ({
  kind: 'separation',
  sourceAssetId: src,
  sourceOffset: offset,
  length,
  stem,
  model: 'htdemucs',
  modelVersion: '4.0 · 955717e8',
  jobId: 'job1',
  quality: { rating: stem === 'other' ? 'fair' : 'good', note: 'n', shareDb: -6, rmsDbfs: -20, residualDb: -28 },
  createdAt: '2026-01-01T00:00:00.000Z',
});

function songProject() {
  let p = tl.createProject('Song', SR);
  p = tl.addAsset(p, asset('song', SR * 10));
  const t = tl.addTrack(p, 'Mix');
  const c = tl.addClipFromAsset(t.project, t.trackId, 'song', SR);
  // play seconds 3..5 of the song, starting at 1 s on the timeline, with fades and gain
  const trimmed = tl.updateClip(tl.trimClip(tl.trimClip(c.project, c.clipId, 'start', SR * 4), c.clipId, 'end', SR * 6), c.clipId, {
    gain: 0.5,
    fadeIn: 100,
    fadeOut: 200,
  });
  // A second, unrelated track must stay untouched.
  const other = tl.addTrack(trimmed, 'Keys');
  return { p: other.project, trackId: t.trackId, clipId: c.clipId, otherTrack: other.trackId };
}

describe('placing separated stems', () => {
  it('adds one synchronised track per stem under the source, copying gain and fades, and mutes the source only', () => {
    const { p, trackId, clipId, otherTrack } = songProject();
    const clip = tl.findClip(p, clipId)!.clip;
    expect([clip.start, clip.sourceOffset, clip.length]).toEqual([SR * 4, SR * 3, SR * 2]);
    const stems = ['vocals', 'drums'].map((s) => ({ asset: asset(`st_${s}`, SR * 2, deriv(s, 'song', SR * 3)), stem: s }));
    const before = JSON.stringify(p.tracks.find((t) => t.id === otherTrack));
    const r = placeStems(p, { sourceTrackId: trackId, clipName: clip.name, start: clip.start, gain: clip.gain, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut }, stems, {
      muteSource: true,
    });
    const names = r.project.tracks.map((t) => t.name);
    expect(names[0]).toBe('Mix');
    expect(names.slice(1, 3)).toEqual([`Vocals · ${clip.name}`, `Drums · ${clip.name}`]);
    expect(names[3]).toBe('Keys');
    for (const id of r.trackIds) {
      const t = r.project.tracks.find((x) => x.id === id)!;
      expect(t.clips).toHaveLength(1);
      const c = t.clips[0];
      expect([c.start, c.sourceOffset, c.length, c.gain, c.fadeIn, c.fadeOut]).toEqual([SR * 4, 0, SR * 2, 0.5, 100, 200]);
      expect(trackDerivation(r.project, t)?.model).toBe('htdemucs');
    }
    const src = r.project.tracks.find((t) => t.id === trackId)!;
    expect(src.mute).toBe(true);
    expect(src.clips).toEqual(p.tracks.find((t) => t.id === trackId)!.clips); // source clips unchanged
    expect(JSON.stringify(r.project.tracks.find((t) => t.id === otherTrack))).toBe(before);
    expect(trackDerivation(r.project, src)).toBeUndefined();
  });

  it('round-trips through the v3 manifest and rejects a derivation pointing nowhere', () => {
    const { p, trackId } = songProject();
    const r = placeStems(p, { sourceTrackId: trackId, clipName: 'x', start: 0, gain: 1, fadeIn: 0, fadeOut: 0 }, [{ asset: asset('st_v', SR * 2, deriv('vocals')), stem: 'vocals' }], {
      muteSource: false,
    });
    const back = parseProject(serializeProject(r.project));
    expect(back.manifestVersion).toBe(MANIFEST_VERSION);
    expect((back.assets.find((a) => a.id === 'st_v')?.derivation as SeparationDerivation).stem).toBe('vocals');
    const broken = JSON.parse(serializeProject(r.project));
    broken.assets[1].derivation.sourceAssetId = 'missing';
    expect(() => parseProject(JSON.stringify(broken))).toThrow(/derivation source/);
    const badRating = JSON.parse(serializeProject(r.project));
    badRating.assets[1].derivation.quality.rating = 'perfect';
    expect(() => parseProject(JSON.stringify(badRating))).toThrow(/quality/);
  });

  it('migrates a v2 manifest to v3 without changes', () => {
    const { p } = songProject();
    const v2 = { ...JSON.parse(serializeProject(p)), manifestVersion: 2 };
    const back = parseProject(JSON.stringify(v2));
    expect(back.manifestVersion).toBe(MANIFEST_VERSION);
    expect(back.tracks).toEqual(p.tracks);
  });

  it('writes separation notes only when exported tracks contain AI stems', () => {
    const { p, trackId } = songProject();
    expect(separationNotes(p, p.tracks.map((t) => t.id))).toBeNull();
    const r = placeStems(p, { sourceTrackId: trackId, clipName: 'x', start: 0, gain: 1, fadeIn: 0, fadeOut: 0 }, [{ asset: asset('st_o', SR * 2, deriv('other', 'song', SR * 3)), stem: 'other' }], {
      muteSource: true,
    });
    const notes = separationNotes(r.project, r.project.tracks.map((t) => t.id))!;
    expect(notes).toContain('htdemucs 4.0 · 955717e8');
    expect(notes).toContain('3.000 s to 5.000 s');
    expect(notes).toContain('Fair');
    expect(notes).toMatch(/not a measured SDR/);
    expect(notes).toMatch(/does not give you the right/);
  });
});

describe('float WAV from the worker', () => {
  it('decodes 32-bit float WAV with an 18-byte fmt chunk and a fact chunk, bit-exact', () => {
    // Same layout as sri_ai.wavio.write_wav_float32.
    const frames = 5;
    const samples = [0, 0.25, -0.5, 1.5, -1e-7, 0.125, 0.75, -0.75, 0.001, 0.333333];
    const buf = new ArrayBuffer(12 + 26 + 12 + 8 + samples.length * 4);
    const v = new DataView(buf);
    const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF');
    v.setUint32(4, buf.byteLength - 8, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 18, true);
    v.setUint16(20, 3, true);
    v.setUint16(22, 2, true);
    v.setUint32(24, 44100, true);
    v.setUint32(28, 44100 * 8, true);
    v.setUint16(32, 8, true);
    v.setUint16(34, 32, true);
    v.setUint16(36, 0, true);
    str(38, 'fact');
    v.setUint32(42, 4, true);
    v.setUint32(46, frames, true);
    str(50, 'data');
    v.setUint32(54, samples.length * 4, true);
    samples.forEach((s, i) => v.setFloat32(58 + i * 4, s, true));
    const w = decodeWav(buf);
    expect(w.sampleRate).toBe(44100);
    expect(w.channels).toHaveLength(2);
    expect(Array.from(w.channels[0])).toEqual([0, -0.5, -1e-7, 0.75, 0.001].map(Math.fround));
    expect(Array.from(w.channels[1])).toEqual([0.25, 1.5, 0.125, -0.75, 0.333333].map(Math.fround));
  });
});

describe('AI worker client', () => {
  const ok = (body: unknown, type = 'application/json') =>
    new Response(typeof body === 'string' || body instanceof ArrayBuffer ? (body as BodyInit) : JSON.stringify(body), { status: 200, headers: { 'content-type': type } });

  it('sends the token and the stems, and reads JSON and binary answers', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/stems/vocals')) return ok(new Uint8Array([1, 2, 3]).buffer, 'audio/wav');
      return ok({ id: 'j1', state: 'queued' });
    }) as unknown as typeof fetch;
    const c = new AiClient('http://127.0.0.1:8765/', 'tok', fake);
    const st = await c.submit(new Uint8Array([9]), ['vocals', 'drums']);
    expect(st.id).toBe('j1');
    expect(calls[0].url).toBe('http://127.0.0.1:8765/v1/jobs?stems=vocals%2Cdrums');
    expect((calls[0].init.headers as Record<string, string>)['X-SRI-Token']).toBe('tok');
    expect(calls[0].init.method).toBe('POST');
    const bytes = await c.stem('j1', 'vocals');
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('turns HTTP errors and network failures into readable messages', async () => {
    const err = (async () => new Response(JSON.stringify({ detail: 'No installed model separates violin.' }), { status: 422, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
    await expect(new AiClient('http://127.0.0.1:1', null, err).submit(new Uint8Array(), ['violin'])).rejects.toMatchObject({ message: /violin/, status: 422 });
    const down = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const e = await new AiClient('http://127.0.0.1:1', null, down).health().catch((x) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e.message).toMatch(/Cannot reach the AI worker/);
  });

  it('treats only this computer as local', () => {
    expect(isLocalUrl('http://127.0.0.1:8765')).toBe(true);
    expect(isLocalUrl('http://localhost:9000')).toBe(true);
    expect(isLocalUrl('http://192.168.1.20:8765')).toBe(false);
    expect(isLocalUrl('https://example.com')).toBe(false);
    expect(isLocalUrl('not a url')).toBe(false);
  });
});
