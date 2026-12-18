/**
 * AI separation workflow. Two engines (ADR 0006):
 *  - 'browser' (default): the built-in model runs in Web Workers in this page.
 *  - 'worker': the optional local Python worker (sri/ai), polled over HTTP.
 * Either way the finished stems become new assets with provenance and are
 * placed on synchronised tracks. Inference never runs on the page's main
 * thread, so playback keeps going.
 */
import { AiClient, AiError, isLocalUrl } from '../ai/client';
import { Cancelled, separateInBrowser, type SeparationReport } from '../ai/browserSeparator';
import { computePeaks } from '../core/peaks';
import { placeStems, STEM_LABELS } from '../core/separation';
import * as tl from '../core/timeline';
import type { AssetRef, Id } from '../core/types';
import { encodeWav } from '../core/wav';
import { importFile } from '../import/importer';
import { db } from '../storage/db';
import { ls, session, type AiConnection, type AiEngine, type AiJobView } from './session';

const POLL_MS = 600;

function conn(): AiConnection {
  return session.state.ai;
}
function setConn(patch: Partial<AiConnection>) {
  session.set({ ai: { ...conn(), ...patch } });
}
function client(): AiClient {
  const c = conn();
  return new AiClient(c.url, c.token || null);
}
function updateJob(id: string, patch: Partial<AiJobView>) {
  session.set({ aiJobs: session.state.aiJobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) });
}

const running = new Map<string, AbortController>();
let browserSeq = 0;

export const ai = {
  setEngine(engine: AiEngine) {
    ls.set('sri.aiEngine', engine);
    setConn({ engine });
  },
  setUrl(url: string) {
    ls.set('sri.aiUrl', url.trim());
    setConn({ url: url.trim(), status: 'idle', health: undefined, models: undefined, error: undefined, remoteConsent: false });
  },
  setToken(token: string) {
    setConn({ token: token.trim() });
  },
  setStems(stems: string[]) {
    ls.set('sri.aiStems', stems.join(','));
    session.set({ aiStems: stems });
  },
  setRemoteConsent(v: boolean) {
    setConn({ remoteConsent: v });
  },

  async check(): Promise<boolean> {
    setConn({ status: 'checking', error: undefined });
    try {
      const c = client();
      const [health, models] = await Promise.all([c.health(), c.models()]);
      setConn({ status: 'connected', health, models });
      return true;
    } catch (e) {
      setConn({ status: 'offline', health: undefined, models: undefined, error: (e as Error).message });
      return false;
    }
  },

  /** Separate one clip with the chosen engine. The source asset is read, never changed. */
  async separateClip(clipId: Id, stems: string[]) {
    const p = session.state.project;
    if (!p) return;
    const found = tl.findClip(p, clipId);
    if (!found) return session.toast('error', 'Choose a clip to separate.');
    const { track, clip } = found;
    if (session.state.missingAssets.includes(clip.assetId)) return session.toast('error', 'That clip’s audio is offline. Relink it first.');
    if (!stems.length) return session.toast('error', 'Choose at least one stem.');
    const c = conn();
    if (c.engine === 'worker' && !isLocalUrl(c.url) && !c.remoteConsent)
      return session.toast('error', 'The AI worker address is not on this computer. Confirm that you agree to send this audio there first.');
    const decoded = session.decoded.get(clip.assetId);
    if (!decoded) return session.toast('error', 'The clip’s audio is not loaded.');

    // The exact region the clip plays, read from the decoded source, which is never changed.
    const region = decoded.channels.map((ch) => ch.subarray(clip.sourceOffset, clip.sourceOffset + clip.length));
    const src: Source = { sourceOffset: clip.sourceOffset, length: clip.length, assetId: clip.assetId, gain: clip.gain, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut };
    const view: AiJobView = {
      id: c.engine === 'browser' ? `browser-${Date.now()}-${++browserSeq}` : `pending-${Date.now()}`,
      projectId: p.id,
      clipId,
      trackId: track.id,
      clipName: clip.name,
      start: clip.start,
      stems,
      engine: c.engine,
      state: 'queued',
      progress: 0,
      stage: c.engine === 'browser' ? 'Starting' : 'Sending audio to the worker',
      elapsed: 0,
      seconds: clip.length / p.sampleRate,
    };
    session.set({ aiJobs: [view, ...session.state.aiJobs] });

    if (c.engine === 'browser') return void runInBrowser(view.id, region, decoded.sampleRate, stems, src);

    // As 32-bit float WAV, so nothing is lost on the way to the worker.
    const wav = encodeWav(region, decoded.sampleRate, { bitDepth: 32 });
    try {
      const st = await client().submit(wav, stems);
      session.set({ aiJobs: session.state.aiJobs.map((j) => (j.id === view.id ? { ...j, id: st.id, state: st.state, stage: st.stage } : j)) });
      void poll(st.id, src);
    } catch (e) {
      updateJob(view.id, { state: 'failed', stage: 'Failed', error: (e as Error).message });
    }
  },

  async cancel(id: string) {
    const j = session.state.aiJobs.find((x) => x.id === id);
    if (!j) return;
    if (j.state === 'importing') return session.toast('info', 'The stems are already being added. Undo afterwards to remove them.');
    if (j.engine === 'browser') {
      running.get(id)?.abort();
      return;
    }
    try {
      await client().cancel(id);
      updateJob(id, { stage: 'Cancelling…' });
    } catch (e) {
      session.toast('error', (e as Error).message);
    }
  },

  dismiss(id: string) {
    const j = session.state.aiJobs.find((x) => x.id === id);
    session.set({ aiJobs: session.state.aiJobs.filter((x) => x.id !== id) });
    if (j?.engine === 'browser') running.get(id)?.abort();
    else if (!id.startsWith('pending-')) void client().remove(id).catch(() => undefined);
  },
};

interface Source {
  assetId: Id;
  sourceOffset: number;
  length: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
}

async function runInBrowser(id: string, region: Float32Array[], sampleRate: number, stems: string[], src: Source) {
  const ctrl = new AbortController();
  running.set(id, ctrl);
  const t0 = performance.now();
  const tick = setInterval(() => updateJob(id, { elapsed: (performance.now() - t0) / 1000 }), 500);
  updateJob(id, { state: 'running' });
  try {
    const { stems: out, report } = await separateInBrowser(region, sampleRate, {
      stems,
      signal: ctrl.signal,
      onProgress: (progress, stage) => updateJob(id, { progress, stage }),
    });
    clearInterval(tick);
    updateJob(id, { state: 'succeeded', progress: 0.99, stage: 'Separated', report, elapsed: (performance.now() - t0) / 1000 });
    await addStems(id, src, Object.keys(out), async (stem) => encodeWav(out[stem], sampleRate, { bitDepth: 32 }), report);
  } catch (e) {
    if (e instanceof Cancelled || ctrl.signal.aborted) updateJob(id, { state: 'cancelled', stage: 'Cancelled. Nothing was added.' });
    else updateJob(id, { state: 'failed', stage: 'Failed', error: (e as Error).message });
  } finally {
    clearInterval(tick);
    running.delete(id);
  }
}

async function poll(id: string, src: Source) {
  for (;;) {
    const view = session.state.aiJobs.find((j) => j.id === id);
    if (!view) return; // dismissed
    let st;
    try {
      st = await client().status(id);
    } catch (e) {
      const lost = e instanceof AiError && e.status === 404;
      updateJob(id, {
        state: 'failed',
        stage: 'Failed',
        error: lost ? 'The worker no longer has this job (it may have restarted).' : (e as Error).message,
      });
      return;
    }
    updateJob(id, { state: st.state, progress: st.progress, stage: st.stage, error: st.error ?? undefined, report: st.report, elapsed: st.elapsed });
    if (st.state === 'succeeded') {
      await addStems(id, src, st.outputs, (stem) => client().stem(id, stem), st.report ?? undefined);
      void client().remove(id).catch(() => undefined);
      return;
    }
    if (st.state === 'failed' || st.state === 'cancelled') return;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

type Report = NonNullable<AiJobView['report']> | SeparationReport;

/** Store finished stems as new assets with provenance and place them on new tracks. */
async function addStems(id: string, src: Source, outputs: string[], bytesOf: (stem: string) => Promise<ArrayBuffer | Uint8Array>, report?: Report) {
  const view = session.state.aiJobs.find((j) => j.id === id);
  if (!view) return;
  updateJob(id, { state: 'importing', stage: 'Adding stems to the project' });
  try {
    const p0 = session.state.project;
    if (!p0 || p0.id !== view.projectId) throw new Error('The project was closed before the stems arrived. Open it and separate again.');
    const ordered = view.stems.filter((s) => outputs.includes(s));
    const made: { asset: AssetRef; stem: string }[] = [];
    const base = p0.assets.find((a) => a.id === src.assetId)?.fileName.replace(/\.[^.]+$/, '') ?? 'audio';
    for (const stem of ordered) {
      const bytes = await bytesOf(stem);
      const file = new File([bytes as BlobPart], `${base} - ${stem} (${report?.model ?? 'ai'}).wav`, { type: 'audio/wav' });
      const r = await importFile(file, p0.sampleRate);
      if (r.decoded.sampleRate !== p0.sampleRate || r.asset.frames !== src.length)
        throw new Error(`The ${stem} stem came back with the wrong length (${r.asset.frames} frames, expected ${src.length}). It was not added.`);
      const q = report?.stems[stem];
      const asset: AssetRef = {
        ...r.asset,
        derivation: {
          kind: 'separation',
          sourceAssetId: src.assetId,
          sourceOffset: src.sourceOffset,
          length: src.length,
          stem,
          model: report?.model ?? 'unknown',
          modelVersion: report?.model_version ?? 'unknown',
          jobId: id,
          quality: {
            rating: q?.rating ?? 'fair',
            note: q?.note ?? 'No quality report was returned.',
            shareDb: q?.share_db ?? 0,
            rmsDbfs: q?.rms_dbfs ?? 0,
            residualDb: report?.reconstruction_residual_db ?? null,
          },
          createdAt: new Date().toISOString(),
        },
      };
      await db.putAsset({ id: asset.id, fileName: asset.fileName, bytes: r.bytes, sha256: asset.sha256 });
      session.decoded.set(asset.id, r.decoded);
      session.peaks.set(asset.id, computePeaks(r.decoded.channels));
      made.push({ asset, stem });
    }
    const p = session.state.project;
    if (!p || p.id !== view.projectId) throw new Error('The project was closed before the stems arrived.');
    const placed = placeStems(
      p,
      { sourceTrackId: view.trackId, clipName: view.clipName, start: view.start, gain: src.gain, fadeIn: src.fadeIn, fadeOut: src.fadeOut },
      made,
      { muteSource: true },
    );
    session.commit(placed.project);
    updateJob(id, { state: 'placed', stage: 'Stems added', placedTrackIds: placed.trackIds, progress: 1 });
    const names = ordered.map((s) => STEM_LABELS[s] ?? s).join(', ');
    session.toast('success', `${names} added on new tracks. The original track was muted, not changed. Undo removes the stems.`);
  } catch (e) {
    updateJob(id, { state: 'failed', stage: 'Failed', error: (e as Error).message });
  }
}
