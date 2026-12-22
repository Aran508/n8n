import { MANIFEST_VERSION, type Project } from './types';

/** Serialise a project to its portable manifest JSON (sri-project.json). */
export function serializeProject(p: Project): string {
  return JSON.stringify(p, null, 2);
}

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;
/** migrations[n] upgrades manifest version n -> n+1. */
const migrations: Record<number, Migration> = {
  // v1 -> v2: clip fades and the project loop region were added.
  1: (raw) => ({
    ...raw,
    loop: null,
    tracks: (raw.tracks as Record<string, unknown>[]).map((t) => ({
      ...t,
      clips: (t.clips as Record<string, unknown>[]).map((c) => ({ ...c, fadeIn: 0, fadeOut: 0 })),
    })),
  }),
  // v2 -> v3: assets may carry an optional `derivation` (AI-separated stems). Nothing to change.
  2: (raw) => ({ ...raw }),
  // v3 -> v4: instrument patterns; assets may be rendered from a pattern.
  3: (raw) => ({ ...raw, patterns: [] }),
};

export function parseProject(json: string): Project {
  let raw = JSON.parse(json) as Record<string, unknown>;
  if (typeof raw !== 'object' || raw === null) throw new Error('Project manifest must be an object');
  let v = Number(raw.manifestVersion);
  if (!Number.isInteger(v) || v < 1) throw new Error('Project manifest has no valid manifestVersion');
  if (v > MANIFEST_VERSION) throw new Error(`Project was saved by a newer SRI (manifest v${v}); please update SRI.`);
  while (v < MANIFEST_VERSION) {
    const m = migrations[v];
    if (!m) throw new Error(`No migration from manifest v${v}`);
    raw = m(raw);
    v++;
    raw.manifestVersion = v;
  }
  validate(raw);
  return raw as unknown as Project;
}

function validate(raw: Record<string, unknown>) {
  const need = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(`Invalid project manifest: ${msg}`);
  };
  need(typeof raw.id === 'string', 'id');
  need(typeof raw.name === 'string', 'name');
  need(Number.isInteger(raw.sampleRate) && (raw.sampleRate as number) > 0, 'sampleRate');
  need(Array.isArray(raw.assets), 'assets');
  need(Array.isArray(raw.tracks), 'tracks');
  need(Array.isArray(raw.patterns), 'patterns');
  const patternIds = new Set<string>();
  for (const pt of raw.patterns as Record<string, unknown>[]) {
    const id = String(pt.id);
    need(typeof pt.id === 'string' && !patternIds.has(id), `pattern id ${id}`);
    patternIds.add(id);
    need(typeof pt.name === 'string' && typeof pt.instrument === 'string', `pattern ${id} name/instrument`);
    need(Number.isInteger(pt.bars) && (pt.bars as number) >= 1 && (pt.bars as number) <= 64, `pattern ${id}.bars`);
    need(Number.isInteger(pt.stepsPerBeat) && (pt.stepsPerBeat as number) >= 1 && (pt.stepsPerBeat as number) <= 16, `pattern ${id}.stepsPerBeat`);
    need(Array.isArray(pt.notes), `pattern ${id}.notes`);
    for (const n of pt.notes as Record<string, unknown>[]) {
      need(Number.isInteger(n.step) && (n.step as number) >= 0, `pattern ${id} note step`);
      need(Number.isInteger(n.length) && (n.length as number) >= 1, `pattern ${id} note length`);
      need(Number.isInteger(n.pitch) && (n.pitch as number) >= 0 && (n.pitch as number) <= 127, `pattern ${id} note pitch`);
      need(typeof n.velocity === 'number' && (n.velocity as number) >= 0 && (n.velocity as number) <= 1, `pattern ${id} note velocity`);
    }
  }
  const assetIds = new Set((raw.assets as { id: string }[]).map((a) => a.id));
  for (const a of raw.assets as Record<string, unknown>[]) {
    need(typeof a.id === 'string', 'asset id');
    const d = a.derivation as Record<string, unknown> | undefined;
    if (d === undefined) continue;
    need(typeof d === 'object' && d !== null && (d.kind === 'separation' || d.kind === 'pattern'), `asset ${String(a.id)} derivation kind`);
    if (d.kind === 'pattern') {
      need(patternIds.has(d.patternId as string), `asset ${String(a.id)} derivation pattern`);
      continue;
    }
    need(assetIds.has(d.sourceAssetId as string) && d.sourceAssetId !== a.id, `asset ${String(a.id)} derivation source`);
    need(Number.isInteger(d.sourceOffset) && (d.sourceOffset as number) >= 0, `asset ${String(a.id)} derivation.sourceOffset`);
    need(Number.isInteger(d.length) && (d.length as number) > 0, `asset ${String(a.id)} derivation.length`);
    for (const k of ['stem', 'model', 'modelVersion', 'jobId', 'createdAt']) need(typeof d[k] === 'string', `asset ${String(a.id)} derivation.${k}`);
    const q = d.quality as Record<string, unknown> | undefined;
    need(q && ['good', 'fair', 'poor', 'silent'].includes(q.rating as string), `asset ${String(a.id)} derivation.quality`);
  }
  for (const t of raw.tracks as { id: unknown; clips: unknown }[]) {
    need(typeof t.id === 'string' && Array.isArray(t.clips), 'track');
    for (const c of t.clips as Record<string, unknown>[]) {
      need(typeof c.id === 'string', 'clip id');
      need(assetIds.has(c.assetId as string), `clip ${String(c.id)} references unknown asset`);
      for (const k of ['start', 'sourceOffset', 'length'])
        need(Number.isInteger(c[k]) && (c[k] as number) >= 0, `clip ${String(c.id)}.${k}`);
      need((c.length as number) > 0, `clip ${String(c.id)}.length must be > 0`);
      for (const k of ['fadeIn', 'fadeOut']) need(Number.isInteger(c[k]) && (c[k] as number) >= 0, `clip ${String(c.id)}.${k}`);
      need((c.fadeIn as number) + (c.fadeOut as number) <= (c.length as number), `clip ${String(c.id)} fades longer than clip`);
    }
  }
}
