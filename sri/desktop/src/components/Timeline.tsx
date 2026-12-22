/**
 * Virtualised multitrack timeline. Each lane is a viewport-sized canvas that
 * draws only the visible range from the multi-resolution peak cache, so zoom
 * from whole-song overview to near-sample-level selection stays smooth.
 *
 * Mouse/touch (pointer events):
 *  - click clip: select · Shift/Ctrl+click: add/remove · drag: move selection (also across tracks)
 *  - drag clip edge: trim · drag the small top-corner squares: fade in / fade out
 *  - drag on empty lane space: time-range selection across tracks · click: place playhead
 *  - ruler: click/drag to scrub · Shift+drag on ruler: set loop region
 *  - right-click a clip or empty lane space: Copy / Cut / Paste here / Duplicate / Split / Delete
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pickLevel, rangeMinMax } from '../core/peaks';
import * as tl from '../core/timeline';
import type { Clip, Id, Project, Track } from '../core/types';
import { session, useSession } from '../state/session';

export const RULER_H = 34;
const EDGE = 7;
const HEAD = 16;

type Drag =
  | { kind: 'move'; base: Project; ids: Id[]; clicked: Id; grabFrame: number; grabTrack: number; moved: boolean }
  | { kind: 'trim'; base: Project; clipId: Id; edge: 'start' | 'end'; moved: boolean }
  | { kind: 'fade'; base: Project; clipId: Id; edge: 'in' | 'out'; moved: boolean }
  | { kind: 'range'; anchorFrame: number; anchorTrack: number; moved: boolean; startX: number };

interface Viewport {
  left: number;
  width: number;
}

export function Timeline({ laneScrollRef }: { laneScrollRef: React.RefObject<HTMLDivElement> }) {
  const s = useSession();
  const p = s.project!;
  const scrollRef = laneScrollRef;
  const [viewport, setViewport] = useState<Viewport>({ left: 0, width: 800 });
  const drag = useRef<Drag | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; trackId: Id; frame: number; clipId?: Id } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  const sr = p.sampleRate;
  const pxPerFrame = s.zoom / sr;
  const laneH = s.trackHeight;
  const totalFrames = Math.max(tl.projectLength(p) + sr * 30, sr * 60);
  const totalPx = Math.min(30_000_000, Math.ceil(totalFrames * pxPerFrame));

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

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !s.playing) return;
    const x = s.playhead * pxPerFrame;
    if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 60);
  }, [s.playhead, s.playing, pxPerFrame, scrollRef]);

  // Ctrl/Cmd + wheel zooms around the cursor; Alt + wheel changes track height.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.altKey) {
        e.preventDefault();
        session.setTrackHeight(session.state.trackHeight * Math.exp(-e.deltaY * 0.002));
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const frameAtCursor = (el.scrollLeft + cx) / (session.state.zoom / sr);
      session.setZoom(session.state.zoom * Math.exp(-e.deltaY * 0.0015));
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, frameAtCursor * (session.state.zoom / sr) - cx);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrollRef, sr]);

  const frameAt = (clientX: number) => {
    const el = scrollRef.current!;
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / pxPerFrame);
  };
  const snapFrame = (f: number, bypass: boolean) => {
    if (!session.state.snapGrid || bypass) return Math.round(f);
    const beat = (60 / p.tempo) * sr;
    const grid = s.zoom > 400 ? beat / 4 : s.zoom > 100 ? beat : beat * p.timeSignature[0];
    return Math.round(Math.round(f / grid) * grid);
  };
  const trackIndexAtY = (clientY: number) => {
    const el = scrollRef.current!;
    const y = clientY - el.getBoundingClientRect().top - RULER_H + el.scrollTop;
    return Math.max(0, Math.min(session.state.project!.tracks.length - 1, Math.floor(y / laneH)));
  };

  type Hit = { clip: Clip; part: 'body' | 'start' | 'end' | 'in' | 'out' };
  const hit = (track: Track, frame: number, y: number): Hit | undefined => {
    const tol = EDGE / pxPerFrame;
    for (let i = track.clips.length - 1; i >= 0; i--) {
      const c = track.clips[i];
      const end = c.start + c.length;
      if (frame < c.start - tol || frame > end + tol) continue;
      const wide = c.length * pxPerFrame > EDGE * 4;
      if (wide && y < HEAD + 6) {
        if (Math.abs(frame - (c.start + c.fadeIn)) <= tol) return { clip: c, part: 'in' };
        if (Math.abs(frame - (end - c.fadeOut)) <= tol) return { clip: c, part: 'out' };
      }
      if (wide && Math.abs(frame - c.start) <= tol) return { clip: c, part: 'start' };
      if (wide && Math.abs(frame - end) <= tol) return { clip: c, part: 'end' };
      if (frame >= c.start && frame <= end) return { clip: c, part: 'body' };
    }
    return undefined;
  };

  const onLaneDown = (e: React.PointerEvent, track: Track, trackIndex: number) => {
    if (e.button !== 0) return;
    const f = frameAt(e.clientX);
    const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    const h = hit(track, f, y);
    const base = session.state.project!;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!h) {
      drag.current = { kind: 'range', anchorFrame: snapFrame(f, e.altKey), anchorTrack: trackIndex, moved: false, startX: e.clientX };
    } else {
      const sel = session.state.selected;
      if (additive) {
        session.toggleSelect(h.clip.id);
        return;
      }
      if (!sel.includes(h.clip.id)) session.select([h.clip.id]);
      session.setRange(null);
      if (track.locked) return;
      if (h.part === 'body') {
        const ids = session.state.selected.includes(h.clip.id) ? session.state.selected : [h.clip.id];
        drag.current = { kind: 'move', base, ids, clicked: h.clip.id, grabFrame: f, grabTrack: trackIndex, moved: false };
      } else if (h.part === 'in' || h.part === 'out') {
        drag.current = { kind: 'fade', base, clipId: h.clip.id, edge: h.part, moved: false };
      } else {
        drag.current = { kind: 'trim', base, clipId: h.clip.id, edge: h.part, moved: false };
      }
    }
    const onMove = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const fr = frameAt(ev.clientX);
      if (d.kind === 'range') {
        if (!d.moved && Math.abs(ev.clientX - d.startX) < 4) return;
        d.moved = true;
        const ti = trackIndexAtY(ev.clientY);
        const [a, b] = [Math.min(d.anchorTrack, ti), Math.max(d.anchorTrack, ti)];
        const end = snapFrame(fr, ev.altKey);
        session.setRange({
          start: Math.min(d.anchorFrame, end),
          end: Math.max(d.anchorFrame, end),
          trackIds: session.state.project!.tracks.slice(a, b + 1).map((t) => t.id),
        });
        session.select([]);
      } else if (d.kind === 'move') {
        const first = tl.findClip(d.base, d.ids[0])!.clip;
        const delta = snapFrame(first.start + (fr - d.grabFrame), ev.altKey) - first.start;
        const dt = trackIndexAtY(ev.clientY) - d.grabTrack;
        d.moved = true;
        session.commit(tl.moveClips(d.base, d.ids, delta, dt), { transient: true });
      } else if (d.kind === 'trim') {
        d.moved = true;
        const at = session.snapToZero(d.clipId, snapFrame(fr, ev.altKey));
        session.commit(tl.trimClip(d.base, d.clipId, d.edge, at), { transient: true });
      } else {
        d.moved = true;
        const c = tl.findClip(d.base, d.clipId)!.clip;
        const patch = d.edge === 'in' ? { fadeIn: fr - c.start } : { fadeOut: c.start + c.length - fr };
        session.commit(tl.updateClip(d.base, d.clipId, patch), { transient: true });
      }
    };
    const onUp = () => {
      const d = drag.current;
      drag.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (!d) return;
      if (d.kind === 'range' && !d.moved) {
        session.setRange(null);
        session.select([]);
        session.seek(d.anchorFrame);
      } else if (d.kind === 'move' && !d.moved && d.ids.length > 1) {
        session.select([d.clicked]); // plain click inside a group selects just that clip
      } else if (d.kind !== 'range' && d.moved) session.commitFrom(d.base);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const onLaneMenu = (e: React.MouseEvent, track: Track) => {
    e.preventDefault();
    const f = Math.round(frameAt(e.clientX));
    const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    const h = hit(track, f, y);
    if (h && !session.state.selected.includes(h.clip.id)) session.select([h.clip.id]);
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 300), trackId: track.id, frame: snapFrame(f, false), clipId: h?.clip.id });
  };

  const onLaneHover = (e: React.PointerEvent, track: Track) => {
    if (drag.current) return;
    const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
    const h = hit(track, frameAt(e.clientX), y);
    const el = e.currentTarget as HTMLElement;
    el.style.cursor = !h ? 'text' : track.locked ? 'not-allowed' : h.part === 'body' ? 'grab' : 'ew-resize';
    el.title = h ? (h.part === 'in' ? 'Drag to fade in' : h.part === 'out' ? 'Drag to fade out' : h.part === 'body' ? '' : 'Drag to trim') : '';
  };

  const playX = s.playhead * pxPerFrame - viewport.left;
  const lanesH = p.tracks.length * laneH;

  return (
    <div className="tl-scroll" ref={scrollRef} onScroll={onScroll}>
      <div style={{ width: totalPx, position: 'relative' }}>
        <div className="tl-sticky" style={{ width: viewport.width }}>
          <Ruler project={p} viewport={viewport} pxPerFrame={pxPerFrame} bars={s.rulerBars} range={s.range} />
          {p.tracks.map((t, i) => (
            <Lane
              key={t.id}
              track={t}
              project={p}
              height={laneH}
              viewport={viewport}
              pxPerFrame={pxPerFrame}
              selected={s.selected}
              range={s.range}
              missing={s.missingAssets}
              onPointerDown={(e) => onLaneDown(e, t, i)}
              onPointerMove={(e) => onLaneHover(e, t)}
              onContextMenu={(e) => onLaneMenu(e, t)}
            />
          ))}
          {p.tracks.length === 0 && <div className="lane-empty">No tracks yet. Import audio, drop files here, or load the demo session from Home.</div>}
          {p.loop && (
            <div
              className={`loop-shade ${p.loop.enabled ? 'on' : ''}`}
              style={{ left: p.loop.start * pxPerFrame - viewport.left, width: (p.loop.end - p.loop.start) * pxPerFrame, top: RULER_H, height: lanesH }}
            />
          )}
          {playX >= -1 && playX <= viewport.width + 1 && <div className="playhead" style={{ transform: `translateX(${playX}px)` }} />}
        </div>
      </div>
      {menu && <ClipMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Right-click menu: every item calls the same session command as its toolbar button or shortcut. */
function ClipMenu({ menu, onClose }: { menu: { x: number; y: number; trackId: Id; frame: number; clipId?: Id }; onClose: () => void }) {
  const s = session.state;
  const p = s.project!;
  const hasSel = s.selected.length > 0;
  const clip = menu.clipId ? tl.findClip(p, menu.clipId) : undefined;
  const deriv = clip && p.assets.find((a) => a.id === clip.clip.assetId)?.derivation;
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const sec = (f: number) => `${Math.floor(f / p.sampleRate / 60)}:${((f / p.sampleRate) % 60).toFixed(1).padStart(4, '0')}`;
  const items: { label: string; key?: string; on: () => void; disabled?: boolean; testid: string }[] = [
    { label: 'Copy', key: 'Ctrl+C', on: () => session.copy(), disabled: !hasSel && !s.range, testid: 'menu-copy' },
    { label: 'Cut', key: 'Ctrl+X', on: () => session.copy(true), disabled: !hasSel && !s.range, testid: 'menu-cut' },
    { label: `Paste here (${sec(menu.frame)})`, on: () => session.pasteAt(menu.trackId, menu.frame), disabled: s.clipboardSize === 0, testid: 'menu-paste' },
    { label: 'Duplicate', key: 'Ctrl+D', on: () => session.duplicate(), disabled: !hasSel, testid: 'menu-duplicate' },
    { label: 'Split at playhead', key: 'S', on: () => session.split(), disabled: !hasSel, testid: 'menu-split' },
    { label: 'Delete', key: 'Del', on: () => session.deleteSelection(), disabled: !hasSel && !s.range, testid: 'menu-delete' },
  ];
  if (deriv?.kind === 'pattern') {
    items.push({ label: 'Edit notes…', on: () => session.openPattern(deriv.patternId), testid: 'menu-edit-pattern' });
    items.push({ label: 'Repeat 3 more times', on: () => session.repeatClip(menu.clipId!, 3), testid: 'menu-repeat' });
  }
  return (
    <div className="ctx-menu" role="menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it) => (
        <button key={it.testid} role="menuitem" data-testid={it.testid} disabled={it.disabled} onClick={run(it.on)}>
          <span>{it.label}</span>
          {it.key && <kbd>{it.key}</kbd>}
        </button>
      ))}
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
  const steps = [0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((st) => st * pxPerSec >= 80) ?? 600;
}

function fmtRuler(sec: number, step: number) {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const dec = step < 0.001 ? 4 : step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${m}:${s.toFixed(dec).padStart(dec ? 3 + dec : 2, '0')}`;
}

function Ruler({ project, viewport, pxPerFrame, bars, range }: { project: Project; viewport: Viewport; pxPerFrame: number; bars: boolean; range: tl.TimeRange | null }) {
  const sr = project.sampleRate;
  const pxPerSec = pxPerFrame * sr;
  const ref = useCanvas(
    viewport.width,
    RULER_H,
    (g) => {
      g.font = '11px Inter, system-ui, sans-serif';
      const tick = (x: number, h: number, a: number) => {
        g.strokeStyle = `rgba(255,220,210,${a})`;
        g.beginPath();
        g.moveTo(Math.round(x) + 0.5, RULER_H - h);
        g.lineTo(Math.round(x) + 0.5, RULER_H);
        g.stroke();
      };
      // loop band
      if (project.loop) {
        const x0 = project.loop.start * pxPerFrame - viewport.left;
        const x1 = project.loop.end * pxPerFrame - viewport.left;
        g.fillStyle = project.loop.enabled ? 'rgba(242,166,90,0.55)' : 'rgba(242,166,90,0.2)';
        g.fillRect(x0, RULER_H - 8, x1 - x0, 8);
      }
      if (range) {
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fillRect(range.start * pxPerFrame - viewport.left, 0, (range.end - range.start) * pxPerFrame, RULER_H);
      }
      if (bars) {
        const beatPx = (60 / project.tempo) * pxPerSec;
        const perBar = project.timeSignature[0];
        const barPx = beatPx * perBar;
        const every = Math.max(1, Math.pow(2, Math.ceil(Math.log2(60 / barPx))));
        const firstBeat = Math.floor(viewport.left / beatPx);
        for (let b = firstBeat; b * beatPx < viewport.left + viewport.width; b++) {
          const x = b * beatPx - viewport.left;
          const isBar = b % perBar === 0;
          const bar = Math.floor(b / perBar);
          if (isBar && bar % every === 0) {
            tick(x, 12, 0.45);
            g.fillStyle = 'rgba(255,230,222,0.75)';
            g.fillText(String(bar + 1), x + 4, 13);
          } else if (beatPx > 12) tick(x, isBar ? 8 : 4, 0.18);
        }
      } else {
        const step = gridStep(pxPerSec);
        const t0 = Math.floor(viewport.left / pxPerSec / step) * step;
        for (let t = t0; t * pxPerSec < viewport.left + viewport.width; t += step) {
          const x = t * pxPerSec - viewport.left;
          tick(x, 12, 0.35);
          g.fillStyle = 'rgba(255,230,222,0.7)';
          g.fillText(fmtRuler(t, step), x + 4, 13);
          for (let k = 1; k < 4; k++) tick((t + (k * step) / 4) * pxPerSec - viewport.left, 5, 0.15);
        }
      }
      for (const m of project.markers) {
        const x = m.frame * pxPerFrame - viewport.left;
        if (x < -120 || x > viewport.width) continue;
        g.fillStyle = '#f2a65a';
        g.beginPath();
        g.moveTo(x, 16);
        g.lineTo(x + 6, 16);
        g.lineTo(x, 24);
        g.closePath();
        g.fill();
        g.fillRect(x, 16, 1.5, RULER_H - 16);
        g.fillStyle = '#ffd8b0';
        g.font = '600 10.5px Inter, system-ui';
        g.fillText(m.name, x + 8, 24);
        g.font = '11px Inter, system-ui, sans-serif';
      }
    },
    [viewport.left, pxPerSec, project.markers, project.loop, project.tempo, project.timeSignature, bars, range],
  );
  return (
    <canvas
      ref={ref}
      className="ruler"
      style={{ width: viewport.width, height: RULER_H }}
      title="Click/drag to scrub · Shift+drag to set the loop region"
      onPointerDown={(e) => {
        const rect = (e.target as HTMLElement).getBoundingClientRect();
        const toFrame = (cx: number) => Math.max(0, (cx - rect.left + viewport.left) / pxPerFrame);
        const start = toFrame(e.clientX);
        const loopMode = e.shiftKey;
        const base = session.state.project!;
        if (!loopMode) session.seek(start);
        const mv = (ev: PointerEvent) => {
          const f = toFrame(ev.clientX);
          if (loopMode) session.commit(tl.setLoop(base, { start, end: f, enabled: true }), { transient: true });
          else session.seek(f);
        };
        const up = () => {
          window.removeEventListener('pointermove', mv);
          window.removeEventListener('pointerup', up);
          if (loopMode) session.commitFrom(base);
        };
        window.addEventListener('pointermove', mv);
        window.addEventListener('pointerup', up);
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
  height,
  viewport,
  pxPerFrame,
  selected,
  range,
  missing,
  onPointerDown,
  onPointerMove,
  onContextMenu,
}: {
  track: Track;
  project: Project;
  height: number;
  viewport: Viewport;
  pxPerFrame: number;
  selected: Id[];
  range: tl.TimeRange | null;
  missing: Id[];
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const anySolo = project.tracks.some((t) => t.solo);
  const audible = !track.mute && (!anySolo || track.solo);
  const inRange = range?.trackIds.includes(track.id) ? range : null;
  const ref = useCanvas(
    viewport.width,
    height,
    (g) => {
      const W = viewport.width;
      const H = height;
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
        const sel = selected.includes(c.id);
        const offline = missing.includes(c.assetId);
        const y = 4;
        const h = H - 8;
        const cx0 = Math.max(x0, -2);
        const cx1 = Math.min(x1, W + 2);
        g.fillStyle = offline ? 'rgba(160,40,40,0.35)' : hexA(track.color, audible ? 0.22 : 0.08);
        roundRect(g, x0, y, x1 - x0, h, 6);
        g.fill();
        g.fillStyle = hexA(track.color, audible ? 0.85 : 0.3);
        g.fillRect(Math.max(x0, 0), y, Math.min(x1, W) - Math.max(x0, 0), HEAD);

        const peaks = session.peaks.get(c.assetId);
        if (peaks && !offline) {
          const lvl = pickLevel(peaks, framesPerPx);
          const mid = y + HEAD + (h - HEAD) / 2;
          const amp = (h - HEAD - 4) / 2;
          g.fillStyle = audible ? hexA(track.color, 0.95) : 'rgba(255,255,255,0.25)';
          const gain = track.gain * c.gain;
          for (let px = Math.floor(cx0); px < cx1; px++) {
            const tf0 = (px + viewport.left) * framesPerPx;
            const sf0 = c.sourceOffset + (tf0 - c.start);
            const sf1 = sf0 + framesPerPx;
            if (sf1 < c.sourceOffset || sf0 > c.sourceOffset + c.length) continue;
            const [mn, mx] = rangeMinMax(lvl, Math.max(sf0, c.sourceOffset), Math.min(sf1, c.sourceOffset + c.length));
            const fg = c.fadeIn || c.fadeOut ? tl.fadeGain(c, Math.max(0, Math.min(c.length - 1, tf0 - c.start))) : 1;
            const top = mid - Math.min(1, mx * gain * fg) * amp;
            const bot = mid - Math.max(-1, mn * gain * fg) * amp;
            g.fillRect(px, top, 1, Math.max(1, bot - top));
          }
        } else if (offline) {
          g.fillStyle = 'rgba(255,200,200,0.8)';
          g.font = '11px Inter, system-ui';
          g.fillText('Media offline', Math.max(x0, 0) + 8, y + 36);
        }

        // fade curves
        g.strokeStyle = 'rgba(255,255,255,0.75)';
        g.lineWidth = 1.2;
        if (c.fadeIn > 0) {
          const fx = x0 + c.fadeIn * pxPerFrame;
          g.fillStyle = 'rgba(20,6,8,0.35)';
          g.beginPath();
          g.moveTo(x0, y + HEAD);
          g.lineTo(fx, y + HEAD);
          g.lineTo(x0, y + h);
          g.closePath();
          g.fill();
          g.beginPath();
          g.moveTo(x0, y + h);
          g.lineTo(fx, y + HEAD);
          g.stroke();
        }
        if (c.fadeOut > 0) {
          const fx = x1 - c.fadeOut * pxPerFrame;
          g.fillStyle = 'rgba(20,6,8,0.35)';
          g.beginPath();
          g.moveTo(x1, y + HEAD);
          g.lineTo(fx, y + HEAD);
          g.lineTo(x1, y + h);
          g.closePath();
          g.fill();
          g.beginPath();
          g.moveTo(fx, y + HEAD);
          g.lineTo(x1, y + h);
          g.stroke();
        }
        g.lineWidth = 1;

        g.save();
        g.beginPath();
        g.rect(Math.max(x0, 0), y, Math.min(x1, W) - Math.max(x0, 0), HEAD);
        g.clip();
        g.fillStyle = '#1b0a0c';
        g.font = '600 11px Inter, system-ui, sans-serif';
        g.fillText(c.name, Math.max(x0, 0) + 10, y + 12);
        g.restore();

        if (sel) {
          g.strokeStyle = '#fff';
          g.lineWidth = 2;
          roundRect(g, x0 + 1, y + 1, x1 - x0 - 2, h - 2, 6);
          g.stroke();
          g.lineWidth = 1;
          if (x1 - x0 > EDGE * 4) {
            g.fillStyle = '#fff';
            g.fillRect(x0 + 2, y + h / 2 + 4, 3, 18);
            g.fillRect(x1 - 5, y + h / 2 + 4, 3, 18);
            // fade handles
            const hIn = x0 + c.fadeIn * pxPerFrame;
            const hOut = x1 - c.fadeOut * pxPerFrame;
            g.fillStyle = '#ffe7c2';
            g.strokeStyle = '#1b0a0c';
            for (const hx of [Math.max(hIn, x0 + 4), Math.min(hOut, x1 - 4)]) {
              g.fillRect(hx - 4, y + HEAD - 4, 8, 8);
              g.strokeRect(hx - 4 + 0.5, y + HEAD - 4 + 0.5, 7, 7);
            }
          }
        }
      }

      if (inRange) {
        const rx0 = inRange.start * pxPerFrame - viewport.left;
        const rx1 = inRange.end * pxPerFrame - viewport.left;
        g.fillStyle = 'rgba(255,255,255,0.14)';
        g.fillRect(rx0, 0, rx1 - rx0, H);
        g.fillStyle = 'rgba(255,255,255,0.8)';
        g.fillRect(rx0, 0, 1, H);
        g.fillRect(rx1 - 1, 0, 1, H);
      }
    },
    [track, project.tempo, project.timeSignature, viewport.left, pxPerFrame, selected, missing, audible, inRange, session.peaks.size],
  );
  return <canvas ref={ref} className="lane" style={{ width: viewport.width, height }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onContextMenu={onContextMenu} />;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, Math.max(0, w), h, Math.min(r, Math.max(0, w) / 2));
}
