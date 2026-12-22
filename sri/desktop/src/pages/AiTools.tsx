import { useEffect, useMemo, useState } from 'react';
import { loadManifest, poolSize, type BrowserModelManifest } from '../ai/browserSeparator';
import { isLocalUrl } from '../ai/client';
import { IAI, IStudio, IX } from '../components/Icons';
import { ratingLabel, STEM_HELP, STEM_LABELS } from '../core/separation';
import * as tl from '../core/timeline';
import { ai } from '../state/ai';
import { session, useSession, type AiJobView } from '../state/session';
import { fmtDuration } from '../util';

const ALL_STEMS = ['vocals', 'drums', 'bass', 'other', 'instrumental'];
/** Measured with the built-in engine; see TESTING_STRATEGY.md. */
export const SPEED_HINT = 'Expect about twice the clip’s length on a 4-core computer (measured: 20 s of audio in 40 s), longer on slower machines.';

export function AiTools() {
  const s = useSession();
  const p = s.project;
  const c = s.ai;
  const [url, setUrl] = useState(c.url);
  const stems = s.aiStems;
  const clips = useMemo(
    () =>
      p
        ? p.tracks.flatMap((t) =>
            t.clips.map((clip) => ({ clip, track: t, derived: p.assets.find((a) => a.id === clip.assetId)?.derivation?.kind === 'separation' })),
          )
        : [],
    [p],
  );
  const [clipId, setClipId] = useState<string>('');

  // Preselect: the clip sent from the Studio, else the selected clip, else the first original clip.
  useEffect(() => {
    if (!p) return setClipId('');
    const want = s.aiSource ?? s.selected[s.selected.length - 1];
    if (want && tl.findClip(p, want)) setClipId(want);
    else if (!clipId || !tl.findClip(p, clipId)) setClipId(clips.find((x) => !x.derived)?.clip.id ?? clips[0]?.clip.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.id, s.aiSource]);

  useEffect(() => {
    if (c.engine === 'worker' && c.status === 'idle') void ai.check();
  }, [c.status, c.engine]);

  const [man, setMan] = useState<BrowserModelManifest | null>(null);
  const [manErr, setManErr] = useState('');
  useEffect(() => {
    loadManifest().then(setMan, (e: Error) => setManErr(e.message));
  }, []);

  const browser = c.engine === 'browser';
  const chosen = clips.find((x) => x.clip.id === clipId);
  const remote = !browser && !isLocalUrl(c.url);
  const model = c.models?.[0];
  const engineReady = browser ? !!man : c.status === 'connected';
  const canRun = engineReady && !!chosen && stems.length > 0 && (!remote || c.remoteConsent) && !!p;
  const toggle = (k: string) => ai.setStems(stems.includes(k) ? stems.filter((x) => x !== k) : ALL_STEMS.filter((x) => x === k || stems.includes(x)));

  return (
    <div className="page">
      <header className="page-head">
        <h1>AI Tools</h1>
        <span className="pill">
          <span className="dot" style={{ background: 'var(--amber)' }} /> Phase 3 · Stem separation · Beta
        </span>
      </header>

      <div className="ai-grid">
        <section className="ai-card">
          <h3>
            <IAI /> Separate stems
          </h3>
          {!p ? (
            <p className="hint">Open a project or import a song first. Separation works on one clip at a time.</p>
          ) : clips.length === 0 ? (
            <p className="hint">This project has no clips yet. Import a song first.</p>
          ) : (
            <>
              <label>
                Clip to separate
                <select value={clipId} onChange={(e) => setClipId(e.target.value)} data-testid="ai-clip">
                  {clips.map(({ clip, track, derived }) => (
                    <option key={clip.id} value={clip.id}>
                      {track.name} — {clip.name} ({fmtDuration(clip.length / p.sampleRate)}){derived ? ' · already a stem' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="stem-picks">
                {ALL_STEMS.map((k) => (
                  <label key={k} className={`stem-pick ${stems.includes(k) ? 'on' : ''}`} title={STEM_HELP[k]}>
                    <input type="checkbox" checked={stems.includes(k)} onChange={() => toggle(k)} />
                    <b>{STEM_LABELS[k]}</b>
                    <small>{STEM_HELP[k]}</small>
                  </label>
                ))}
              </div>
              {chosen?.derived && <p className="warn">This clip is already a separated stem. Separating it again usually makes artefacts worse.</p>}
              {remote && (
                <label className="consent">
                  <input type="checkbox" checked={c.remoteConsent} onChange={(e) => ai.setRemoteConsent(e.target.checked)} />
                  The worker address is not on this computer. I agree to send this clip’s audio to {c.url}.
                </label>
              )}
              <div className="ai-actions">
                <button className="btn primary" disabled={!canRun} onClick={() => void ai.separateClip(clipId, stems)} data-testid="ai-run">
                  Separate {stems.length} stem{stems.length === 1 ? '' : 's'}
                </button>
                <span className="hint">
                  {browser
                    ? man
                      ? `Runs in the background in this browser. You can keep playing and editing. ${SPEED_HINT}`
                      : manErr || 'Loading the built-in model…'
                    : c.status !== 'connected'
                      ? 'Connect the AI worker first (right).'
                      : `Runs in the background on ${c.health?.device === 'cuda' ? `the GPU (${c.health.gpu})` : 'the CPU'}. You can keep playing and editing. On CPU, expect roughly half the clip’s length or more.`}
                </span>
              </div>
              <p className="hint">
                The original clip and its file are never changed. Each stem arrives on its own new track at the same position, the source track
                is muted, and one Undo removes everything.
              </p>
            </>
          )}
        </section>

        <section className="ai-card">
          <h3>Engine</h3>
          <div className="engine-picks" role="radiogroup" aria-label="Where separation runs">
            <label className={`stem-pick ${browser ? 'on' : ''}`}>
              <input type="radio" name="engine" checked={browser} onChange={() => ai.setEngine('browser')} data-testid="engine-browser" />
              <b>Built in</b>
              <small>Nothing to install. The model is part of SRI and runs inside this browser, on this computer.</small>
            </label>
            <label className={`stem-pick ${!browser ? 'on' : ''}`}>
              <input type="radio" name="engine" checked={!browser} onChange={() => ai.setEngine('worker')} data-testid="engine-worker" />
              <b>Local AI worker</b>
              <small>Optional Python program. Faster, and uses an NVIDIA GPU when there is one.</small>
            </label>
          </div>
          {browser ? (
            <>
              <div className={`ai-status st-${man ? 'connected' : manErr ? 'offline' : 'checking'}`} data-testid="ai-status">
                <span className="dot" />
                {man ? `Ready · ${poolSize()} parallel worker${poolSize() === 1 ? '' : 's'} on the CPU` : manErr ? 'Model unavailable' : 'Checking…'}
              </div>
              {manErr && <p className="hint">{manErr}</p>}
              {man && (
                <dl className="ai-model">
                  <dt>Model</dt>
                  <dd>
                    HT Demucs v4 · {man.model_version} <span className="chip">{Math.round(man.bytes / 1e6)} MB, loaded on first use</span>
                  </dd>
                  <dt>Stems</dt>
                  <dd>{[...man.sources, 'instrumental'].map((o) => STEM_LABELS[o] ?? o).join(', ')}</dd>
                  <dt>Licence</dt>
                  <dd>
                    Code: {man.licence.code}. Weights: {man.licence.weights}.{' '}
                    {man.licence.commercial_ok !== 'yes' && <b className="warn-inline">Commercial use: needs review before release.</b>}
                  </dd>
                  <dt>Trained on</dt>
                  <dd>MUSDB18-HQ train set plus 800 extra songs (per the Demucs v4 paper). MUSDB18 is licensed for non-commercial research only.</dd>
                  <dt>Weights</dt>
                  <dd>{man.weights}. Matches the Python worker to within about 0.2% (checked when the model was converted).</dd>
                </dl>
              )}
              <p className="hint">Your audio never leaves this browser. Separation uses the CPU and a lot of memory while it runs, because each parallel worker holds its own copy of the model.</p>
            </>
          ) : (
            <>
              <div className={`ai-status st-${c.status}`} data-testid="ai-status">
                <span className="dot" />
                {c.status === 'connected'
                  ? `Connected · ${c.health?.device === 'cuda' ? `GPU ${c.health.gpu}` : `CPU, ${c.health?.threads} threads`} · worker ${c.health?.version}`
                  : c.status === 'checking'
                    ? 'Checking…'
                    : c.status === 'offline'
                      ? 'Not connected'
                      : 'Not checked yet'}
              </div>
              {c.status === 'offline' && <p className="hint">{c.error}</p>}
              <div className="ai-url">
                <label>
                  Worker address
                  <input type="text" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
                </label>
                <button
                  className="btn small glass"
                  onClick={() => {
                    if (url.trim() !== c.url) ai.setUrl(url);
                    void ai.check();
                  }}
                >
                  {c.status === 'connected' ? 'Recheck' : 'Connect'}
                </button>
              </div>
              {c.status !== 'connected' && (
                <div className="ai-howto">
                  <p className="hint">The worker is a small program that runs the model on this computer. To start it:</p>
                  <pre>{`cd sri/ai
python -m venv .venv
.venv\\Scripts\\activate        (macOS/Linux: source .venv/bin/activate)
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
pip install demucs==4.1.0 --no-deps
python -m sri_ai.server`}</pre>
                  <p className="hint">
                    The first separation downloads the model (about 80 MB) once. The hosted preview of SRI may not be allowed to reach a worker on
                    your computer; the built-in engine always works there.
                  </p>
                </div>
              )}
              {model && (
                <dl className="ai-model">
                  <dt>Model</dt>
                  <dd>
                    {model.name} · {model.version}
                    {!model.downloaded && <span className="chip">downloads {model.weights_mb} MB on first use</span>}
                  </dd>
                  <dt>Stems</dt>
                  <dd>{model.outputs.map((o) => STEM_LABELS[o] ?? o).join(', ')}</dd>
                  <dt>Licence</dt>
                  <dd>
                    Code: {model.code_licence}. Weights: {model.weights_licence}.{' '}
                    {model.commercial_ok !== 'yes' && <b className="warn-inline">Commercial use: needs review before release.</b>}
                  </dd>
                  <dt>Trained on</dt>
                  <dd>{model.training_data}</dd>
                </dl>
              )}
              <p className="hint">Audio goes only to this address. With the default address it never leaves this computer.</p>
            </>
          )}
        </section>

        <section className="ai-card wide">
          <h3>Jobs</h3>
          {s.aiJobs.length === 0 ? (
            <p className="hint">No separation jobs yet.</p>
          ) : (
            <div className="ai-jobs">
              {s.aiJobs.map((j) => (
                <JobRow key={j.id} j={j} />
              ))}
            </div>
          )}
        </section>

        <section className="ai-card wide explain">
          <h3>What separation can and cannot do</h3>
          <ul>
            <li>
              <b>Separation</b> splits a mix into audio stems: vocals, drums, bass and “other”. “Other” is everything else (guitars, keys,
              strings, synths…). Splitting single instruments such as violin or piano is planned for Phase 5.
            </li>
            <li>
              <b>Recognition</b> (which instruments play, and when) is a different model, planned for Phase 4. Recognising a violin does not mean
              SRI can extract a clean violin.
            </li>
            <li>No separation is perfect. Expect some bleed from other instruments and some artefacts, more on dense or heavily processed mixes.</li>
            <li>
              The quality label on each stem is a quick estimate, not a measurement. It checks that the stems add back up to the original and
              flags stems that came out nearly silent.
            </li>
            <li>Separating a commercial recording does not give you the right to reuse its parts.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function JobRow({ j }: { j: AiJobView }) {
  const active = j.state === 'queued' || j.state === 'running' || j.state === 'importing';
  return (
    <div className={`ai-job st-${j.state}`} data-testid="ai-job" data-state={j.state}>
      <div className="ai-job-head">
        <b>{j.clipName}</b>
        <span className="hint">
          {j.stems.map((x) => STEM_LABELS[x] ?? x).join(' · ')} · {fmtDuration(j.seconds)} of audio
        </span>
        <span className="ai-job-state">{labelFor(j)}</span>
        {active && j.state !== 'importing' && (
          <button className="btn small ghost" onClick={() => void ai.cancel(j.id)} data-testid="ai-cancel">
            Cancel
          </button>
        )}
        {!active && (
          <button className="icon-btn" title="Remove from list" onClick={() => ai.dismiss(j.id)}>
            <IX />
          </button>
        )}
      </div>
      {active && (
        <div className="progress" role="progressbar" aria-valuenow={Math.round(j.progress * 100)}>
          <i style={{ width: `${Math.round(j.progress * 100)}%` }} />
        </div>
      )}
      {active && (
        <span className="hint">
          {j.stage} · {Math.round(j.progress * 100)}%{j.elapsed > 0 ? ` · ${j.elapsed.toFixed(0)} s` : ''}
        </span>
      )}
      {j.error && <p className="warn">{j.error}</p>}
      {j.report && (j.state === 'placed' || j.state === 'succeeded' || j.state === 'importing') && (
        <div className="ai-report">
          {j.stems.map((k) => {
            const r = j.report!.stems[k];
            if (!r) return null;
            return (
              <div key={k} className={`ai-stem rate-${r.rating}`} title={r.note}>
                <b>{STEM_LABELS[k] ?? k}</b>
                <span>{ratingLabel(r.rating)}</span>
                <small>{r.share_db.toFixed(1)} dB of the mix</small>
              </div>
            );
          })}
          <span className="hint">
            {j.report.model} {j.report.model_version} · finished in {j.elapsed.toFixed(1)} s
            {j.report.reconstruction_residual_db !== null && ` · stems re-add to the original within ${j.report.reconstruction_residual_db.toFixed(0)} dB`}
          </span>
          {j.state === 'placed' && (
            <button className="btn small glass" onClick={() => session.go('studio')}>
              <IStudio /> Show in Studio
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function labelFor(j: AiJobView): string {
  switch (j.state) {
    case 'queued':
      return 'Waiting';
    case 'running':
      return 'Separating';
    case 'importing':
      return 'Adding stems';
    case 'placed':
      return 'Done';
    case 'succeeded':
      return 'Finished';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}
