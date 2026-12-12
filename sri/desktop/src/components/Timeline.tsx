/**
 * Virtualised multitrack timeline. Each lane is a viewport-sized canvas that
 * draws only the visible range from the multi-resolution peak cache, so zoom
 * from whole-song overview to single-sample-scale selection stays smooth.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pickLevel, rangeMinMax } from '../core/peaks';
import * as tl from '../core/timeline';
import type { Clip, Id, Project, Track } from '../core/types';
import { session, useSession } from '../state/session';

export const LANE_H = 88;
const RULER_H = 30;
const EDGE = 7;

type Drag =
  | { kind: 'move'; base: Project; clipId: Id; grabOffset: number; moved: boolean }
  | { kind: 'trim'; base: Project; clipId: Id; edge: 'start' | 'end'; moved: boolean }
  | { kind: 'scrub' };

export function Timeline({ snap, laneScrollRef }: { snap: boolean; laneScrollRef: React.RefObject<HTMLDivElement> }) {
  const s = useSession();
  const p = s.project!;
  const scrollRef = laneScrollRef;
  const [viewport, setViewport] = useState({ left: 0, width: 800 });
  const drag = useRef<Drag | null>(null);
  const sr = p.sampleRate;
  const pxPerFrame = s.zoom / sr;
  const totalFrames = Math.max(tl.projectLength(p) + sr * 30, sr * 60);
  const totalPx = Math.ceil(totalFrames * pxPerFrame);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el) setViewport({ left: el.scrollLeft, width: el.clientWidth });
  }, [scrollRef]);

  useLayoutEffect(() => {
    onScroll();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onScroll, scrollRef]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !s.playing) return;
    const x = s.playhead * pxPerFrame;
    if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 60);
  }, [s.playhead, s.playing, pxPerFrame, scrollRef]);

  // Ctrl/Cmd + wheel zooms around the cursor.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const frameAtCursor = (el.scrollLeft + cx) / (session.state.zoom / sr);
      const z = session.state.zoom * Math.exp(-e.deltaY * 0.0015);
      session.setZoom(z);
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, frameAtCursor * (session.state.zoom / sr) - cx);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrollRef, sr]);

  const frameAt = (clientX: number) => {
    const el = scrollRef.current!;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft;
    return Math.max(0, x / pxPerFrame);
  };
  const snapFrame = (f: number, alt: boolean) => {
    if (!snap || alt) return Math.round(f);
    const beat = (60 / p.tempo) * sr;
    const grid = s.zoom > 400 ? beat / 4 : s.zoom > 100 ? beat : beat * p.timeSignature[0];
    return Math.round(Math.round(f / grid) * grid);
  };
  const trackAtY = (clientY: number): Track | undefined => {
    const el = scrollRef.current!;
    const y = clientY - el.getBoundingClientRect().top - RULER_H + el.scrollTop;
    return session.state.project!.tracks[Math.floor(y / LANE_H)];
  };

  const hit = (track: Track, frame: number): { clip: Clip; edge?: 'start' | 'end' } | undefined => {
    const tol = EDGE / pxPerFrame;
    // Topmost (last drawn) wins.
    for (let i = track.clips.length - 1; i >= 0; i--) {
      const c = track.clips[i];
      if (frame >= c.start - tol && frame <= c.start + c.length + tol) {
        const wide = c.length * pxPerFrame > EDGE * 3;
        if (wide && Math.abs(frame - c.start) <= tol) return { clip: c, edge: 'start' };
        if (wide && Math.abs(frame - (c.start + c.length)) <= tol) return { clip: c, edge: 'end' };
        if (frame >= c.start && frame <= c.start + c.length) return { clip: c };
      }
    }
    return undefined;
  };

  const onLaneDown = (e: React.MouseEvent, track: Track) => {
    if (e.button !== 0) return;
    const f = frameAt(e.clientX);
    const h = hit(track, f);
    const base = session.state.project!;
    if (!h) {
      session.select(undefined);
      session.seek(snapFrame(f, e.altKey));
      drag.current = { kind: 'scrub' };
    } else {
      session.select(h.clip.id);
      if (track.locked) return;
      drag.current = h.edge
        ? { kind: 'trim', base, clipId: h.clip.id, edge: h.edge, moved: false }
        : { kind: 'move', base, clipId: h.clip.id, grabOffset: f - h.clip.start, moved: false };
    }
    const onMove = (ev: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      const fr = frameAt(ev.clientX);
      if (d.kind === 'scrub') return session.seek(snapFrame(fr, ev.altKey));
      if (d.kind === 'move') {
        const target = trackAtY(ev.clientY);
        const next = tl.moveClip(d.base, d.clipId, snapFrame(fr - d.grabOffset, ev.altKey), target?.id);
        d.moved = true;
        session.commit(next, { transient: true });
      } else {
        d.moved = true;
        session.commit(tl.trimClip(d.base, d.clipId, d.edge, snapFrame(fr, ev.altKey)), { transient: true });
      }
    };
    const onUp = () => {
      const d = drag.current;
      drag.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (d && d.kind !== 'scrub' && d.moved) session.commitFrom(d.base);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const onLaneHover = (e: React.MouseEvent, track: Track) => {
    if (drag.current) return;
    const h = hit(track, frameAt(e.clientX));
    (e.currentTarget as HTMLElement).style.cursor = h?.edge ? 'ew-resize' : h ? (track.locked ? 'not-allowed' : 'grab') : 'text';
  };

  const playX = s.playhead * pxPerFrame - viewport.left;

  return (
    <div className="tl-scroll" ref={scrollRef} onScroll={onScroll}>
      <div style={{ width: totalPx, position: 'relative' }}>
        <div className="tl-sticky" style={{ width: viewport.width }}>
          <Ruler project={p} viewport={viewport} pxPerFrame={pxPerFrame} onSeek={(f) => session.seek(f)} />
          {p.tracks.map((t) => (
            <Lane
              key={t.id}
              track={t}
              project={p}
              viewport={viewport}
              pxPerFrame={pxPerFrame}
              selected={s.selectedClipId}
              missing={s.missingAssets}
              onMouseDown={(e) => onLaneDown(e, t)}
              onMouseMove={(e) => onLaneHover(e, t)}
            />
          ))}
          {p.tracks.length === 0 && <div className="lane-empty">No tracks yet — import audio or drop files here.</div>}
          {playX >= -1 && playX <= viewport.width + 1 && <div className="playhead" style={{ transform: `translateX(${playX}px)` }} />}
        </div>
      </div>
    </div>
  );
}

function useCanvas(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(width * dpr) || c.height !== Math.round(height * dpr)) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    draw(g);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, ...deps]);
  return ref;
}

function gridStep(pxPerSec: number): number {
  const steps = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((st) => st * pxPerSec >= 80) ?? 600;
}

function fmtRuler(sec: number, step: number) {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const dec = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${m}:${s.toFixed(dec).padStart(dec ? 3 + dec : 2, '0')}`;
}

function Ruler({ project, viewport, pxPerFrame, onSeek }: { project: Project; viewport: { left: number; width: number }; pxPerFrame: number; onSeek: (f: number) => void }) {
  const pxPerSec = pxPerFrame * project.sampleRate;
  const ref = useCanvas(
    viewport.width,
    RULER_H,
    (g) => {
      const step = gridStep(pxPerSec);
      const t0 = Math.floor(viewport.left / pxPerSec / step) * step;
      g.font = '11px Inter, system-ui, sans-serif';
      for (let t = t0; t * pxPerSec < viewport.left + viewport.width; t += step) {
        const x = Math.round(t * pxPerSec - viewport.left) + 0.5;
        g.strokeStyle = 'rgba(255,220,210,0.35)';
        g.beginPath();
        g.moveTo(x, RULER_H - 10);
        g.lineTo(x, RULER_H);
        g.stroke();
        g.fillStyle = 'rgba(255,230,222,0.7)';
        g.fillText(fmtRuler(t, step), x + 4, 14);
        for (let k = 1; k < 4; k++) {
          const xs = Math.round((t + (k * step) / 4) * pxPerSec - viewport.left) + 0.5;
          g.strokeStyle = 'rgba(255,220,210,0.15)';
          g.beginPath();
          g.moveTo(xs, RULER_H - 5);
          g.lineTo(xs, RULER_H);
          g.stroke();
        }
      }
      // markers
      for (const m of project.markers) {
        const x = m.frame * pxPerFrame - viewport.left;
        g.fillStyle = '#f2a65a';
        g.fillRect(x, 0, 2, RULER_H);
      }
    },
    [viewport.left, pxPerSec, project.markers],
  );
  return (
    <canvas
      ref={ref}
      className="ruler"
      style={{ width: viewport.width, height: RULER_H }}
      onMouseDown={(e) => {
        const rect = (e.target as HTMLElement).getBoundingClientRect();
        const toFrame = (cx: number) => Math.max(0, (cx - rect.left + viewport.left) / pxPerFrame);
        onSeek(toFrame(e.clientX));
        const mv = (ev: MouseEvent) => onSeek(toFrame(ev.clientX));
        const up = () => {
          window.removeEventListener('mousemove', mv);
          window.removeEventListener('mouseup', up);
        };
        window.addEventListener('mousemove', mv);
        window.addEventListener('mouseup', up);
      }}
    />
  );
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function Lane({
  track,
  project,
  viewport,
  pxPerFrame,
  selected,
  missing,
  onMouseDown,
  onMouseMove,
}: {
  track: Track;
  project: Project;
  viewport: { left: number; width: number };
  pxPerFrame: number;
  selected?: Id;
  missing: Id[];
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseMove: (e: React.MouseEvent) => void;
}) {
  const anySolo = project.tracks.some((t) => t.solo);
  const audible = !track.mute && (!anySolo || track.solo);
  const ref = useCanvas(
    viewport.width,
    LANE_H,
    (g) => {
      const W = viewport.width;
      const H = LANE_H;
      // beat grid
      const sr = project.sampleRate;
      const beatPx = (60 / project.tempo) * sr * pxPerFrame;
      if (beatPx > 6) {
        const bar = project.timeSignature[0];
        const first = Math.floor(viewport.left / beatPx);
        for (let b = first; b * beatPx < viewport.left + W; b++) {
          const x = Math.round(b * beatPx - viewport.left) + 0.5;
          g.strokeStyle = b % bar === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
          g.beginPath();
          g.moveTo(x, 0);
          g.lineTo(x, H);
          g.stroke();
        }
      }
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(0, H - 1, W, 1);

      const framesPerPx = 1 / pxPerFrame;
      for (const c of track.clips) {
        const x0 = c.start * pxPerFrame - viewport.left;
        const x1 = (c.start + c.length) * pxPerFrame - viewport.left;
        if (x1 < 0 || x0 > W) continue;
        const sel = c.id === selected;
        const offline = missing.includes(c.assetId);
        const y = 4;
        const h = H - 8;
        const cx0 = Math.max(x0, -2);
        const cx1 = Math.min(x1, W + 2);
        g.fillStyle = offline ? 'rgba(160,40,40,0.35)' : hexA(track.color, audible ? 0.22 : 0.08);
        roundRect(g, x0, y, x1 - x0, h, 6);
        g.fill();
        g.fillStyle = hexA(track.color, audible ? 0.85 : 0.3);
        g.fillRect(Math.max(x0, 0), y, Math.min(x1, W) - Math.max(x0, 0), 16);

        // waveform from real peaks
        const peaks = session.peaks.get(c.assetId);
        if (peaks && !offline) {
          const lvl = pickLevel(peaks, framesPerPx);
          const mid = y + 16 + (h - 16) / 2;
          const amp = (h - 20) / 2;
          g.fillStyle = audible ? hexA(track.color, 0.95) : 'rgba(255,255,255,0.25)';
          const gain = track.gain * c.gain;
          for (let px = Math.floor(cx0); px < cx1; px++) {
            const tf0 = (px + viewport.left) * framesPerPx;
            const sf0 = c.sourceOffset + (tf0 - c.start);
            const sf1 = sf0 + framesPerPx;
            if (sf1 < c.sourceOffset || sf0 > c.sourceOffset + c.length) continue;
            const [mn, mx] = rangeMinMax(lvl, Math.max(sf0, c.sourceOffset), Math.min(sf1, c.sourceOffset + c.length));
            const top = mid - Math.min(1, mx * gain) * amp;
            const bot = mid - Math.max(-1, mn * gain) * amp;
            g.fillRect(px, top, 1, Math.max(1, bot - top));
          }
        } else if (offline) {
          g.fillStyle = 'rgba(255,200,200,0.8)';
          g.font = '11px Inter, system-ui';
          g.fillText('Media offline', Math.max(x0, 0) + 8, y + 36);
        }

        // label
        g.save();
        g.beginPath();
        g.rect(Math.max(x0, 0), y, Math.min(x1, W) - Math.max(x0, 0), 16);
        g.clip();
        g.fillStyle = '#1b0a0c';
        g.font = '600 11px Inter, system-ui, sans-serif';
        g.fillText(c.name, Math.max(x0, 0) + 6, y + 12);
        g.restore();

        if (sel) {
          g.strokeStyle = '#fff';
          g.lineWidth = 2;
          roundRect(g, x0 + 1, y + 1, x1 - x0 - 2, h - 2, 6);
          g.stroke();
          g.lineWidth = 1;
          g.fillStyle = '#fff';
          if (x1 - x0 > EDGE * 3) {
            g.fillRect(x0 + 2, y + h / 2 - 10, 3, 20);
            g.fillRect(x1 - 5, y + h / 2 - 10, 3, 20);
          }
        }
      }
    },
    [track, project.tempo, viewport.left, pxPerFrame, selected, missing, audible, session.peaks.size],
  );
  return <canvas ref={ref} className="lane" style={{ width: viewport.width, height: LANE_H }} onMouseDown={onMouseDown} onMouseMove={onMouseMove} />;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, Math.max(0, w), h, Math.min(r, w / 2));
}
