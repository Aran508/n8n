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
} from '../components/Icons';
import { LANE_H, Timeline } from '../components/Timeline';
import * as tl from '../core/timeline';
import type { Track } from '../core/types';
import { session, useSession } from '../state/session';
import { fmtTime } from '../util';

export function Studio({ onNew }: { onNew: () => void }) {
  const s = useSession();
  const [exportOpen, setExportOpen] = useState(false);
  const [snap, setSnap] = useState(false);
  const laneScroll = useRef<HTMLDivElement>(null);
  const headers = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (k === ' ') {
        e.preventDefault();
        session.togglePlay();
      } else if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        session.undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        session.redo();
      } else if (mod && k === 'c') session.copySelected();
      else if (mod && k === 'x') session.copySelected(true);
      else if (mod && k === 'v') session.paste();
      else if (mod && k === 'd') {
        e.preventDefault();
        session.duplicateSelected();
      } else if (!mod && k === 's') session.splitSelected();
      else if (k === 'delete' || k === 'backspace') session.deleteSelected();
      else if (k === 'home') session.seek(0);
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
          <p>Create a project, open one from Projects, or drop audio files anywhere to start.</p>
          <div className="hero-actions">
            <button className="btn primary" onClick={pickFiles}>
              <IUpload /> Import audio
            </button>
            <button className="btn glass" onClick={onNew}>
              <IPlus /> New project
            </button>
            <button className="btn glass" onClick={() => session.go('projects')}>
              Open project
            </button>
          </div>
        </div>
      </div>
    );
  }

  const p = s.project;
  const sel = s.selectedClipId ? tl.findClip(p, s.selectedClipId) : undefined;

  return (
    <div className="studio">
      <header className="transport">
        <input
          className="proj-name"
          defaultValue={p.name}
          key={p.id}
          onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && session.commit(tl.renameProject(p, e.target.value.trim()))}
          aria-label="Project name"
        />
        <div className="tgroup">
          <button className="icon-btn" title="Go to start (Home)" onClick={() => session.seek(0)}>
            <IBack />
          </button>
          <button className="play-btn" title="Play / Pause (Space)" onClick={() => session.togglePlay()}>
            {s.playing ? <IPause /> : <IPlay />}
          </button>
          <button className="icon-btn" title="Stop" onClick={() => session.stop()}>
            <IStop />
          </button>
          <div className="clock" title="Playhead position">
            {fmtTime(s.playhead / p.sampleRate)}
            <small>{p.sampleRate / 1000} kHz · 32f</small>
          </div>
          <Meter />
        </div>
        <div className="tgroup">
          <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => session.undo()}>
            <IUndo />
          </button>
          <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!s.canRedo} onClick={() => session.redo()}>
            <IRedo />
          </button>
          <span className="vsep" />
          <button className="icon-btn" title="Split at playhead (S)" disabled={!sel} onClick={() => session.splitSelected()}>
            <IScissors />
          </button>
          <button className="icon-btn" title="Copy (Ctrl+C) — paste with Ctrl+V at the playhead" disabled={!sel} onClick={() => session.copySelected()}>
            <ICopy />
          </button>
          <button className="btn small ghost" title="Duplicate (Ctrl+D)" disabled={!sel} onClick={() => session.duplicateSelected()}>
            Dup
          </button>
          <button className="btn small ghost" title="Paste at playhead (Ctrl+V)" disabled={!session.clipboard} onClick={() => session.paste()}>
            Paste
          </button>
          <button className="icon-btn" title="Delete clip (Del)" disabled={!sel} onClick={() => session.deleteSelected()}>
            <ITrash />
          </button>
          <span className="vsep" />
          <label className="toggle" title="Snap to beat grid (hold Alt to bypass)">
            <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap
          </label>
          <button className="icon-btn" title="Zoom out (-)" onClick={() => session.setZoom(s.zoom / 1.5)}>
            <IZoomOut />
          </button>
          <button className="icon-btn" title="Zoom in (+) — Ctrl+wheel zooms at cursor" onClick={() => session.setZoom(s.zoom * 1.5)}>
            <IZoomIn />
          </button>
        </div>
        <div className="tgroup right">
          <span className={`save-state ${s.saving ? 'busy' : ''}`}>{s.saving ? 'Saving…' : 'Saved'}</span>
          <button className="btn glass small" onClick={pickFiles}>
            <IUpload /> Import
          </button>
          <button className="btn primary small" onClick={() => setExportOpen(true)} disabled={tl.projectLength(p) === 0}>
            <IDownload /> Export
          </button>
        </div>
      </header>

      <div className="arrange">
        <div className="headers" ref={headers}>
          <div className="headers-top">
            {p.tracks.length} track{p.tracks.length === 1 ? '' : 's'}
          </div>
          {p.tracks.map((t) => (
            <TrackHeader key={t.id} track={t} />
          ))}
        </div>
        <Timeline snap={snap} laneScrollRef={laneScroll} />
      </div>

      <footer className="statusbar">
        {sel ? (
          <span>
            <b>{sel.clip.name}</b> on {sel.track.name} · start {fmtTime(sel.clip.start / p.sampleRate)} · length {fmtTime(sel.clip.length / p.sampleRate)} · source offset{' '}
            {fmtTime(sel.clip.sourceOffset / p.sampleRate)} ({sel.clip.length.toLocaleString()} samples)
          </span>
        ) : (
          <span>Click a clip to select · drag to move (also between tracks) · drag edges to trim · click empty lane to place playhead · Ctrl+wheel to zoom</span>
        )}
        <span className="engine-note" title="See AUDIO_ENGINE_SPEC.md">
          Dev engine: Web Audio · native JUCE engine planned
        </span>
      </footer>

      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </div>
  );
}

function TrackHeader({ track }: { track: Track }) {
  const p = session.state.project!;
  const upd = (patch: tl.TrackPatch, transient = false) => session.commit(tl.updateTrack(session.state.project!, track.id, patch), { transient });
  const db = track.gain > 0 ? 20 * Math.log10(track.gain) : -Infinity;
  const gainBase = useRef<typeof p | null>(null);
  return (
    <div className="track-head" style={{ height: LANE_H, borderLeftColor: track.color }}>
      <div className="th-row">
        <input className="th-name" defaultValue={track.name} onBlur={(e) => e.target.value !== track.name && upd({ name: e.target.value || track.name })} aria-label="Track name" />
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
      <div className="th-row">
        <label className="knob" title={`Gain ${isFinite(db) ? db.toFixed(1) : '-∞'} dB (double-click to reset)`}>
          <span>{isFinite(db) ? `${db >= 0 ? '+' : ''}${db.toFixed(1)}` : '-∞'} dB</span>
          <input
            type="range"
            min={-60}
            max={12}
            step={0.1}
            value={isFinite(db) ? Math.max(-60, db) : -60}
            onPointerDown={() => (gainBase.current = session.state.project!)}
            onChange={(e) => {
              const v = Number(e.target.value);
              upd({ gain: v <= -60 ? 0 : Math.pow(10, v / 20) }, true);
            }}
            onPointerUp={() => gainBase.current && session.commitFrom(gainBase.current)}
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
            onPointerDown={() => (gainBase.current = session.state.project!)}
            onChange={(e) => upd({ pan: Number(e.target.value) }, true)}
            onPointerUp={() => gainBase.current && session.commitFrom(gainBase.current)}
            onDoubleClick={() => upd({ pan: 0 })}
          />
        </label>
        <button
          className="ms"
          title="Delete track"
          onClick={() => {
            if (track.clips.length === 0 || confirm(`Delete track “${track.name}”? (Undo is available.)`)) session.commit(tl.removeTrack(session.state.project!, track.id));
          }}
        >
          <ITrash width={12} height={12} />
        </button>
      </div>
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
