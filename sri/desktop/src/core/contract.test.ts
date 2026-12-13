/**
 * Cross-language contract: the manifest written by the TypeScript app must equal
 * the fixture that sri/core (Rust) parses in its tests.
 * Regenerate after an intentional format change: UPDATE_FIXTURE=1 npx vitest run
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serializeProject } from './manifest';
import { addAsset, addClipFromAsset, addTrack, createProject, splitClip } from './timeline';
import type { Project } from './types';

const FIXTURE = resolve(__dirname, '../../../core/fixtures/ts-manifest-v2.json');

function deterministic(): Project {
  let p = createProject('Contract', 48000);
  const asset = (id: string, frames: number) => ({ id, fileName: `${id}.wav`, sha256: '0'.repeat(64), format: 'wav' as const, byteLength: 44 + frames * 2, channels: 1, sampleRate: 48000, frames, importedAt: '2026-01-01T00:00:00.000Z' });
  p = addAsset(addAsset(p, asset('ast_vox', 96000)), asset('ast_vln', 48000));
  const a = addTrack(p, 'Vocals');
  const b = addTrack(a.project, 'Violin');
  const r = addClipFromAsset(b.project, a.trackId, 'ast_vox', 0);
  const c = addClipFromAsset(r.project, b.trackId, 'ast_vln', 24000);
  const s = splitClip(c.project, r.clipId, 48000)!;
  // Replace random ids/timestamps with stable ones.
  let n = 0;
  const json = serializeProject(s.project)
    .replace(/"(prj|trk|clp)_[a-z0-9]+"/g, (_m, k) => `"${k}_${++n}"`)
    .replace(/"(createdAt|modifiedAt)": "[^"]+"/g, '"$1": "2026-01-01T00:00:00.000Z"');
  return JSON.parse(json) as Project;
}

describe('manifest contract with sri-core', () => {
  it('matches the shared fixture', () => {
    const json = serializeProject(deterministic());
    if (process.env.UPDATE_FIXTURE || !existsSync(FIXTURE)) writeFileSync(FIXTURE, json + '\n');
    expect(json + '\n').toBe(readFileSync(FIXTURE, 'utf8'));
  });
});
