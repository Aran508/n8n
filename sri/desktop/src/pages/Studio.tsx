import { ratingLabel, STEM_LABELS, trackDerivation } from '../core/separation';
import { useEffect, useRef, useState } from 'react';
import { pickFiles } from '../App';
import { ExportDialog } from '../components/ExportDialog';
import {
  IBack,
  ICopy,
  IDownload,
  ILock,
  IPause,
  IPlay,
  IPlus,
  IRedo,
  IScissors,
  IStop,
  ITrash,
  IUndo,
  IUpload,
  IZoomIn,
  IZoomOut,
  IPiano,
  IX,
} from '../components/Icons';
import { PatternEditor } from '../components/PatternEditor';
import { InstrumentMenu } from './Instruments';
import { instrument } from '../core/instruments';
import { RULER_H, Timeline } from '../components/Timeline';
import * as tl from '../core/timeline';
import type { Track } from '../core/types';
import { ai } from '../state/ai';
import { session, useSession } from '../state/session';
import { fmtTime } from '../util';

export function Studio({ onNew }: { onNew: () => void }) {
  const s = useSession();
  const [exportOpen, setExportOpen] = useState(false);
  const [markersOpen, setMarkersOpen] = useState(false);
  const [instOpen, setInstOpen] = useState(false);
  const laneScroll = useRef<HTMLDivElement>(null);
  const headers = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || session.state.confirm) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (k === ' ') run(() => session.togglePlay());
      else if (mod && k === 'z' && !e.shiftKey) run(() => session.undo());
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) run(() => session.redo());
      else if (mod && k === 'c') run(() => session.copy());
      else if (mod && k === 'x') run(() => session.copy(true));
      else if (mod && k === 'v') run(() => session.paste());
      else if (mod && k === 'd') run(() => session.duplicate());
      else if (mod && k === 'a') run(() => session.select(session.state.project!.tracks.flatMap((t) => t.clips.map((c) => c.id))));
      else if (mod) return;
      else if (k === 's') session.split();
      else if (k === 'j') session.join();
      else if (k === 'l') session.toggleLoop();
      else if (k === 'r') session.toggleRecord();
      else if (k === 'm') session.addMarkerAtPlayhead();
      else if (k === '[') session.jumpMarker(-1);
      else if (k === ']') session.jumpMarker(1);
      else if (k === 'escape') {
        session.select([]);
        session.setRange(null);
      } else if (k === 'delete' || k === 'backspace') run(() => session.deleteSelection());
      else if (k === 'home') session.seek(session.state.project?.loop?.enabled ? session.state.project.loop.start : 0);
      else if (k === '=' || k === '+') session.setZoom(session.state.zoom * 1.5);
      else if (k === '-') session.setZoom(session.state.zoom / 1.5);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const el = laneScroll.current;
    if (!el) return;
    const sync = () => {
      if (headers.current) headers.current.scrollTop = el.scrollTop;
    };
    el.addEventListener('scroll', sync);
    return () => el.removeEventListener('scroll', sync);
  }, [s.project?.id]);

  if (!s.project) {
    return (
      <div className="page">
        <div className="empty-state">
          <img src="art/violin-robot.jpg" alt="" />
          <h2>No project open</h2>
          <p>Create a project, open one from Projects, try the demo session, or drop audio files anywhere to start.</p>
          <div className="hero-actions">
            <button className="btn primary" onClick={pickFiles}>
              <IUpload /> Import audio
            </button>
            <button className="btn glass" onClick={() => void session.loadDemo()}>
              Try the demo session
            </button>
            <button className="btn glass" onClick={() => session.go('instruments')}>
              <IPiano /> Make music with instruments
            </button>
            <button className="btn glass" onClick={onNew}>
              <IPlus /> New project
            </button>
          </div>
        </div>
      </div>
    );
  }

  const p = s.project;
  const sel = s.selected.map((id) => tl.findClip(p, id)).filter((x): x is NonNullable<typeof x> => !!x);
  const hasSel = sel.length > 0 || !!s.range;
  const sr = p.sampleRate;

  return (
    <div className="studio">
      <ProjectTabs onNew={onNew} />
      <header className="transport">
        <input
          className="proj-name"
          defaultValue={p.name}
          key={p.id}
          onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && session.commit(tl.renameProject(p, e.target.value.trim()))}
          aria-label="Project name"
        />
        <div className="tgroup">
          <button className="icon-btn" title="Go to start (Home)" onClick={() => session.seek(p.loop?.enabled ? p.loop.start : 0)}>
            <IBack />
          </button>
          <button className="play-btn" title="Play / Pause (Space)" onClick={() => session.togglePlay()}>
            {s.playing ? <IPause /> : <IPlay />}
          </button>
          <button className="icon-btn" title="Stop" onClick={() => session.stop()}>
            <IStop />
          </button>
          <RecordButton />
          <button className={`chip-btn ${p.loop?.enabled ? 'on' : ''}`} title="Loop on/off (L). Shift+drag the ruler to set the loop, or use Loop selection." onClick={() => session.toggleLoop()}>
            ⟲ Loop
          </button>
          <div className="clock" title="Playhead position">
            {s.rulerBars ? barsBeats(s.playhead, p.tempo, p.timeSignature[0], sr) : fmtTime(s.playhead / sr)}
            <small>
              {s.rulerBars ? fmtTime(s.playhead / sr) : `${sr / 1000} kHz · 32f`}
            </small>
          </div>
          <Meter />
          <label className="mini" title="Tempo (BPM)">
            <input
              type="number"
              min={20}
              max={300}
              step={0.5}
              key={`t${p.tempo}`}
              defaultValue={p.tempo}
              onBlur={(e) => Number(e.target.value) !== p.tempo && session.commit(tl.setTempo(p, Number(e.target.value) || p.tempo))}
            />
            BPM
          </label>
          <select
            className="mini-select"
            title="Time signature"
            value={p.timeSignature.join('/')}
            onChange={(e) => session.commit(tl.setTempo(p, p.tempo, e.target.value.split('/').map(Number) as [number, number]))}
          >
            {['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'].map((ts) => (
              <option key={ts}>{ts}</option>
            ))}
          </select>
        </div>
        <div className="tgroup">
          <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => session.undo()}>
            <IUndo />
          </button>
          <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!s.canRedo} onClick={() => session.redo()}>
            <IRedo />
          </button>
          <span className="vsep" />
          <button className="icon-btn" title="Split at playhead, or at range edges (S)" onClick={() => session.split()}>
            <IScissors />
          </button>
          <button className="icon-btn" title="Copy clips or range (Ctrl+C)" aria-label="Copy" disabled={!hasSel} onClick={() => session.copy()}>
            <ICopy />
          </button>
          <button className="btn small ghost" title="Paste at the playhead, or just after the clips already there (Ctrl+V). Right-click a track to paste at the mouse." disabled={!s.clipboardSize} onClick={() => session.paste()}>
            Paste
          </button>
          <button className="btn small ghost" title="Duplicate selected clips (Ctrl+D)" disabled={!sel.length} onClick={() => session.duplicate()}>
            Dup
          </button>
          <button className="btn small ghost" title="Join adjacent pieces of the same recording (J)" disabled={sel.length < 2} onClick={() => session.join()}>
            Join
          </button>
          <button className="icon-btn" title="Delete clips or range content (Del)" disabled={!hasSel} onClick={() => session.deleteSelection()}>
            <ITrash />
          </button>
          <span className="vsep" />
          <div className="menu-wrap">
            <button className="btn small ghost" title="Markers: M adds one at the playhead, [ and ] jump" onClick={() => setMarkersOpen((v) => !v)}>
              Markers {p.markers.length ? `(${p.markers.length})` : ''}
            </button>
            {markersOpen && <MarkerMenu onClose={() => setMarkersOpen(false)} />}
          </div>
        </div>
        <div className="tgroup">
          <div className="menu-wrap">
            <button className="btn small primary" data-testid="add-instrument" title="Add a track that plays a built-in instrument" onClick={() => setInstOpen((v) => !v)}>
              <IPiano /> Instrument
            </button>
            {instOpen && <InstrumentMenu onClose={() => setInstOpen(false)} />}
          </div>
        </div>
        <div className="tgroup right">
          <span className={`save-state ${s.saving ? 'busy' : ''}`}>{s.saving ? 'Saving…' : s.persistent ? 'Saved' : 'Not persisted'}</span>
          <button className="btn glass small" onClick={pickFiles}>
            <IUpload /> Import
          </button>
          <button className="btn primary small" onClick={() => setExportOpen(true)} disabled={tl.projectLength(p) === 0}>
            <IDownload /> Export
          </button>
        </div>
      </header>

      <div className="subbar">
        <label className="toggle" title="Snap moves and trims to the beat grid (hold Alt to bypass)">
          <input type="checkbox" checked={s.snapGrid} onChange={(e) => session.setPref('snapGrid', e.target.checked)} /> Snap to grid
        </label>
        <label className="toggle" title="Splits and trims land on the nearest zero crossing (±5 ms) to avoid clicks">
          <input type="checkbox" checked={s.snapZero} onChange={(e) => session.setPref('snapZero', e.target.checked)} /> Zero-crossing
        </label>
        <label className="toggle" title="Play the song while recording, so you can sing along (use headphones)">
          <input type="checkbox" checked={s.recordWithPlayback} onChange={(e) => session.setRecordWithPlayback(e.target.checked)} /> Play while recording
        </label>
        <label className="toggle" title="Ruler shows bars:beats instead of minutes:seconds">
          <input type="checkbox" checked={s.rulerBars} onChange={(e) => session.setPref('rulerBars', e.target.checked)} /> Bars
        </label>
        <span className="vsep" />
        <button className="icon-btn" title="Zoom out (-)" onClick={() => session.setZoom(s.zoom / 1.5)}>
          <IZoomOut />
        </button>
        <button className="icon-btn" title="Zoom in (+). Ctrl+wheel zooms at cursor" onClick={() => session.setZoom(s.zoom * 1.5)}>
          <IZoomIn />
        </button>
        <button
          className="btn small ghost"
          title="Zoom to fit the range, the selection or the whole song"
          onClick={() => {
            const el = laneScroll.current;
            if (!el) return;
            const cs = sel.map((x) => x.clip);
            const [a, b] = s.range ? [s.range.start, s.range.end] : cs.length ? [Math.min(...cs.map((c) => c.start)), Math.max(...cs.map((c) => c.start + c.length))] : [0, tl.projectLength(p) || sr * 10];
            session.setZoom(((el.clientWidth - 40) / (b - a)) * sr);
            requestAnimationFrame(() => (el.scrollLeft = Math.max(0, a * (session.state.zoom / sr) - 20)));
          }}
        >
          Fit
        </button>
        <label className="toggle" title="Track height (Alt+wheel)">
          Height
          <input type="range" min={56} max={220} value={s.trackHeight} onChange={(e) => session.setTrackHeight(Number(e.target.value))} />
        </label>
        <span className="vsep" />
        <button className="btn small ghost" disabled={!hasSel} title="Set loop to the range or selected clips" onClick={() => session.loopFromSelection()}>
          Loop selection
        </button>
        <button className="btn small ghost" title="Add a marker at the playhead (M)" onClick={() => session.addMarkerAtPlayhead()}>
          + Marker
        </button>
        <button
          className="btn small ghost"
          title="Add an empty track"
          onClick={() => session.commit(tl.addTrack(p, `Track ${p.tracks.length + 1}`).project)}
        >
          + Track
        </button>
      </div>

      <div className="arrange">
        <div className="headers" ref={headers}>
          <div className="headers-top" style={{ height: RULER_H }}>
            {p.tracks.length} track{p.tracks.length === 1 ? '' : 's'}
          </div>
          {p.tracks.map((t, i) => (
            <TrackHeader key={t.id} track={t} index={i} count={p.tracks.length} height={s.trackHeight} />
          ))}
        </div>
        <Timeline laneScrollRef={laneScroll} />
      </div>

      {s.editingPattern ? <PatternEditor /> : <Inspector />}

      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </div>
  );
}

function barsBeats(frame: number, tempo: number, perBar: number, sr: number) {
  const beats = frame / ((60 / tempo) * sr);
  const bar = Math.floor(beats / perBar) + 1;
  const beat = Math.floor(beats % perBar) + 1;
  const tick = Math.floor((beats % 1) * 1000);
  return `${String(bar).padStart(3, ' ')}.${beat}.${String(tick).padStart(3, '0')}`;
}

/** Bottom panel: details for the selection, range or project. */
function Inspector() {
  const s = useSession();
  const p = s.project!;
  const sr = p.sampleRate;
  const sel = s.selected.map((id) => tl.findClip(p, id)).filter((x): x is NonNullable<typeof x> => !!x);
  const base = useRef<typeof p | null>(null);

  if (s.range) {
    const len = s.range.end - s.range.start;
    return (
      <footer className="inspector">
        <b>Range</b>
        <span>
          {fmtTime(s.range.start / sr)} → {fmtTime(s.range.end / sr)} · {fmtTime(len / sr)} ({len.toLocaleString()} samples) · {s.range.trackIds.length} track
          {s.range.trackIds.length > 1 ? 's' : ''}
        </span>
        <span className="insp-actions">
          <button className="btn small ghost" onClick={() => session.split()}>
            Extract to clips
          </button>
          <button className="btn small ghost" onClick={() => session.copy()}>
            Copy
          </button>
          <button className="btn small ghost" onClick={() => session.loopFromSelection()}>
            Loop
          </button>
          <button className="btn small ghost" onClick={() => session.deleteSelection()}>
            Delete content
          </button>
        </span>
      </footer>
    );
  }

  if (sel.length === 1) {
    const { clip, track } = sel[0];
    const upd = (patch: tl.ClipPatch, transient = false) => session.commit(tl.updateClip(session.state.project!, clip.id, patch), { transient });
    const db = clip.gain > 0 ? 20 * Math.log10(clip.gain) : -60;
    return (
      <footer className="inspector">
        <input key={clip.id + clip.name} className="insp-name" defaultValue={clip.name} onBlur={(e) => e.target.value && e.target.value !== clip.name && upd({ name: e.target.value })} aria-label="Clip name" />
        <span className="muted">on {track.name}</span>
        <span>
          start <b>{fmtTime(clip.start / sr)}</b> · length <b>{fmtTime(clip.length / sr)}</b> · source <b>{fmtTime(clip.sourceOffset / sr)}</b>
        </span>
        <label className="insp-field">
          Gain {db >= 0 ? '+' : ''}
          {db.toFixed(1)} dB
          <input
            type="range"
            min={-60}
            max={12}
            step={0.1}
            value={Math.max(-60, db)}
            onPointerDown={() => (base.current = session.state.project!)}
            onChange={(e) => upd({ gain: Number(e.target.value) <= -60 ? 0 : Math.pow(10, Number(e.target.value) / 20) }, true)}
            onPointerUp={() => base.current && session.commitFrom(base.current)}
            onDoubleClick={() => upd({ gain: 1 })}
          />
        </label>
        <label className="insp-num">
          Fade in
          <input type="number" min={0} step={10} key={`fi${clip.fadeIn}`} defaultValue={Math.round((clip.fadeIn / sr) * 1000)} onBlur={(e) => upd({ fadeIn: (Number(e.target.value) / 1000) * sr })} />
          ms
        </label>
        <label className="insp-num">
          Fade out
          <input type="number" min={0} step={10} key={`fo${clip.fadeOut}`} defaultValue={Math.round((clip.fadeOut / sr) * 1000)} onBlur={(e) => upd({ fadeOut: (Number(e.target.value) / 1000) * sr })} />
          ms
        </label>
        <ClipSource clipId={clip.id} assetId={clip.assetId} />
      </footer>
    );
  }

  return (
    <footer className="inspector muted">
      {sel.length > 1 ? (
        <span>
          <b>{sel.length} clips selected</b> · drag to move together · Ctrl+D duplicate · J join · Del delete
        </span>
      ) : (
        <span>
          Click a clip to select (Shift+click for more) · drag empty lane space to select a range · drag the small squares on a selected clip to fade · Shift+drag the ruler to set a loop
        </span>
      )}
      <span className="engine-note" title="See AUDIO_ENGINE_SPEC.md">
        Dev engine: Web Audio · native JUCE engine planned
      </span>
    </footer>
  );
}

/** AI provenance of a clip, or the way to separate it. */
function ClipSource({ clipId, assetId }: { clipId: string; assetId: string }) {
  const p = session.state.project!;
  const d = p.assets.find((a) => a.id === assetId)?.derivation;
  if (d?.kind === 'pattern') {
    const pat = p.patterns.find((x) => x.id === d.patternId);
    return (
      <button className="btn small glass" data-testid="edit-pattern" onClick={() => pat && session.openPattern(pat.id)}>
        <IPiano width={14} height={14} /> Edit notes · {pat ? instrument(pat.instrument).name : 'pattern'}
      </button>
    );
  }
  if (d)
    return (
      <span className={`ai-badge rate-${d.quality.rating}`} title={`${d.model} ${d.modelVersion}. ${d.quality.note} This is an estimate, not a measurement.`}>
        AI stem · {STEM_LABELS[d.stem] ?? d.stem} · {ratingLabel(d.quality.rating)}
      </span>
    );
  const job = session.state.aiJobs.find((j) => j.clipId === clipId && (j.state === 'queued' || j.state === 'running' || j.state === 'importing' || j.state === 'succeeded'));
  if (job)
    return (
      <span className="sep-inline" data-testid="separate-progress">
        <span className="progress small" role="progressbar" aria-valuenow={Math.round(job.progress * 100)}>
          <i style={{ width: `${Math.round(job.progress * 100)}%` }} />
        </span>
        <span className="hint">
          {job.stage} · {Math.round(job.progress * 100)}%
        </span>
        {job.state !== 'importing' && job.state !== 'succeeded' && (
          <button className="btn small ghost" onClick={() => void ai.cancel(job.id)}>
            Cancel
          </button>
        )}
      </span>
    );
  return (
    <span className="sep-inline">
      <button
        className="btn small primary"
        data-testid="separate-clip"
        title={`Split this clip into ${session.state.aiStems.map((k) => STEM_LABELS[k] ?? k).join(', ')} with the AI model`}
        onClick={() => void ai.separateClip(clipId, session.state.aiStems)}
      >
        Separate stems
      </button>
      <button
        className="btn small ghost"
        title="Choose stems and engine"
        onClick={() => {
          session.set({ aiSource: clipId });
          session.go('ai');
        }}
      >
        Options…
      </button>
    </span>
  );
}

function MarkerMenu({ onClose }: { onClose: () => void }) {
  const s = useSession();
  const p = s.project!;
  return (
    <div className="menu" onPointerDown={(e) => e.stopPropagation()}>
      <div className="menu-head">
        <b>Markers</b>
        <button className="btn small ghost" onClick={() => session.addMarkerAtPlayhead()}>
          + At playhead
        </button>
        <button className="icon-btn" onClick={onClose} title="Close">
          ✕
        </button>
      </div>
      {p.markers.length === 0 && <p className="hint">No markers yet. Press M while playing to drop one.</p>}
      {p.markers.map((m) => (
        <div className="menu-row" key={m.id}>
          <button className="link strong" onClick={() => session.seek(m.frame)} title="Jump">
            {fmtTime(m.frame / p.sampleRate)}
          </button>
          <input key={m.id + m.name} defaultValue={m.name} onBlur={(e) => e.target.value !== m.name && session.commit(tl.updateMarker(session.state.project!, m.id, { name: e.target.value || m.name }))} aria-label="Marker name" />
          <button className="icon-btn" title="Delete marker" onClick={() => session.commit(tl.removeMarker(session.state.project!, m.id))}>
            <ITrash width={14} height={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function TrackHeader({ track, index, count, height }: { track: Track; index: number; count: number; height: number }) {
  const upd = (patch: tl.TrackPatch, transient = false) => session.commit(tl.updateTrack(session.state.project!, track.id, patch), { transient });
  const db = track.gain > 0 ? 20 * Math.log10(track.gain) : -Infinity;
  const base = useRef<ReturnType<typeof tl.createProject> | null>(null);
  const compact = height < 76;
  const derived = trackDerivation(session.state.project!, track);
  return (
    <div className="track-head" style={{ height, borderLeftColor: track.color }}>
      <div className="th-row">
        <input type="color" className="th-color" value={track.color} title="Track colour" onChange={(e) => upd({ color: e.target.value }, true)} onBlur={() => upd({ color: track.color })} />
        {derived && (
          <span className={`ai-badge th-ai rate-${derived.quality.rating}`} data-testid="stem-badge" title={`Separated by ${derived.model} ${derived.modelVersion}. Quality estimate: ${ratingLabel(derived.quality.rating)}. ${derived.quality.note}`}>
            AI
          </span>
        )}
        <input className="th-name" defaultValue={track.name} key={track.id + track.name} onBlur={(e) => e.target.value !== track.name && upd({ name: e.target.value || track.name })} aria-label="Track name" />
        <button className={`ms ${track.mute ? 'on mute' : ''}`} title="Mute" onClick={() => upd({ mute: !track.mute })}>
          M
        </button>
        <button className={`ms ${track.solo ? 'on solo' : ''}`} title="Solo" onClick={() => upd({ solo: !track.solo })}>
          S
        </button>
        <button className={`ms ${track.locked ? 'on' : ''}`} title="Lock track (prevents edits)" onClick={() => upd({ locked: !track.locked })}>
          <ILock width={12} height={12} />
        </button>
      </div>
      {!compact && (
        <div className="th-row">
          <label className="knob" title={`Gain ${isFinite(db) ? db.toFixed(1) : '-∞'} dB (double-click to reset)`}>
            <span>{isFinite(db) ? `${db >= 0 ? '+' : ''}${db.toFixed(1)}` : '-∞'} dB</span>
            <input
              type="range"
              min={-60}
              max={12}
              step={0.1}
              value={isFinite(db) ? Math.max(-60, db) : -60}
              onPointerDown={() => (base.current = session.state.project!)}
              onChange={(e) => upd({ gain: Number(e.target.value) <= -60 ? 0 : Math.pow(10, Number(e.target.value) / 20) }, true)}
              onPointerUp={() => base.current && session.commitFrom(base.current)}
              onDoubleClick={() => upd({ gain: 1 })}
            />
          </label>
          <label className="knob pan" title="Pan (double-click to centre)">
            <span>{track.pan === 0 ? 'C' : track.pan < 0 ? `L${Math.round(-track.pan * 100)}` : `R${Math.round(track.pan * 100)}`}</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.01}
              value={track.pan}
              onPointerDown={() => (base.current = session.state.project!)}
              onChange={(e) => upd({ pan: Number(e.target.value) }, true)}
              onPointerUp={() => base.current && session.commitFrom(base.current)}
              onDoubleClick={() => upd({ pan: 0 })}
            />
          </label>
          <div className="th-order">
            <button className="ms" title="Move track up" disabled={index === 0} onClick={() => session.commit(tl.moveTrack(session.state.project!, track.id, -1))}>
              ▲
            </button>
            <button className="ms" title="Move track down" disabled={index === count - 1} onClick={() => session.commit(tl.moveTrack(session.state.project!, track.id, 1))}>
              ▼
            </button>
          </div>
          <button
            className="ms"
            title="Delete track"
            onClick={async () => {
              if (track.clips.length === 0 || (await session.ask(`Delete track “${track.name}”? You can undo this.`))) session.commit(tl.removeTrack(session.state.project!, track.id));
            }}
          >
            <ITrash width={12} height={12} />
          </button>
        </div>
      )}
    </div>
  );
}

function Meter() {
  const s = useSession();
  const [lv, setLv] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    if (!s.playing) {
      setLv([0, 0]);
      return;
    }
    let raf = 0;
    const loop = () => {
      if (session.engine) setLv(session.engine.meter());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s.playing]);
  const pct = (v: number) => {
    const d = 20 * Math.log10(v || 1e-9);
    return Math.max(0, Math.min(100, ((d + 60) / 60) * 100));
  };
  return (
    <div className="meter" title="Output peak (dBFS)">
      {lv.map((v, i) => (
        <div key={i} className="meter-bar">
          <i style={{ width: `${pct(v)}%` }} className={v >= 1 ? 'clip' : ''} />
        </div>
      ))}
    </div>
  );
}

/** Open projects as tabs. Switching keeps the clipboard, so clips and stems can be copied between songs. */
function ProjectTabs({ onNew }: { onNew: () => void }) {
  const s = useSession();
  const names = new Map(s.projects.map((x) => [x.id, x.name]));
  if (s.project) names.set(s.project.id, s.project.name);
  const tabs = s.tabs.filter((id) => names.has(id));
  return (
    <nav className="proj-tabs" aria-label="Open projects">
      {tabs.map((id) => (
        <div key={id} className={`proj-tab ${s.project?.id === id ? 'active' : ''}`}>
          <button className="pt-name" data-testid="project-tab" title={names.get(id)} onClick={() => void session.switchTab(id)} disabled={!!s.recording}>
            {names.get(id)}
          </button>
          <button className="pt-close" aria-label={`Close tab ${names.get(id)}`} title="Close tab (the project stays in Projects)" onClick={() => void session.closeTab(id)} disabled={!!s.recording}>
            <IX width={12} height={12} />
          </button>
        </div>
      ))}
      <button className="pt-add" title="New project in a new tab" aria-label="New project tab" onClick={onNew} disabled={!!s.recording}>
        <IPlus width={14} height={14} />
      </button>
      <button className="pt-open" title="Open another saved project as a tab" onClick={() => session.go('projects')}>
        Open…
      </button>
      {s.clipboardSize > 0 && (
        <span className="pt-clip" data-testid="clipboard-info" title="Switch tabs and press Ctrl+V to paste these clips into another project">
          Clipboard: {s.clipboardSize} clip{s.clipboardSize > 1 ? 's' : ''} from “{s.clipboardFrom}”
        </span>
      )}
    </nav>
  );
}

/** Record from the microphone onto a new vocal track (R). */
function RecordButton() {
  const s = useSession();
  const [level, setLevel] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!s.recording) return setLevel(0);
    let raf = 0;
    let shown = 0;
    const loop = () => {
      shown = Math.max(session.recordLevel(), shown * 0.9);
      setLevel(shown);
      tick((x) => x + 1);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s.recording]);
  const rec = s.recording;
  const secs = rec ? (Date.now() - rec.since) / 1000 : 0;
  return (
    <div className={`rec-wrap ${rec ? 'on' : ''}`}>
      <button
        className="rec-btn"
        data-testid="record"
        aria-pressed={!!rec}
        title={rec ? 'Stop recording (R or Space)' : 'Record from the microphone onto a new vocal track (R). Use headphones when the song plays.'}
        onClick={() => session.toggleRecord()}
      >
        <i />
      </button>
      {rec && (
        <span className="rec-info" data-testid="rec-info">
          REC {Math.floor(secs / 60)}:{String(Math.floor(secs % 60)).padStart(2, '0')}
          <span className="rec-meter" title="Microphone level">
            <b style={{ width: `${Math.min(100, Math.sqrt(level) * 100)}%`, background: level > 0.89 ? '#ff4d4d' : undefined }} />
          </span>
        </span>
      )}
    </div>
  );
}
