/**
 * Note editor for a pattern: a beat grid for drum kits, a piano roll for
 * melodic instruments. Every edit is an ordinary undoable project edit; the
 * pattern's audio is re-rendered from its notes (core/instruments.ts).
 *
 * Mouse: click a cell to add a note (Shift = accent, Alt = soft) and drag to
 * paint more (drums) or to set its length (piano roll). Click a note to remove
 * it. Drag a piano-roll note's right edge to change its length.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { DRUM_VOICES, INSTRUMENTS, instrument, noteName } from '../core/instruments';
import * as pt from '../core/patterns';
import type { Pattern, PatternNote, Project } from '../core/types';
import { ls, session, useSession } from '../state/session';
import { IPlay, IStop, IX } from './Icons';

const ROW_DRUM = 22;
const ROW_KEY = 18;

type Drag =
  | { kind: 'paint'; base: Project; add: boolean; velocity: number; done: Set<string> }
  | { kind: 'draw'; base: Project; step: number; pitches: number[]; velocity: number }
  | { kind: 'resize'; base: Project; step: number; pitch: number }
  | { kind: 'remove'; base: Project; step: number; pitch: number; startX: number };

export function PatternEditor() {
  const s = useSession();
  const p = s.project!;
  const pat = p.patterns.find((x) => x.id === s.editingPattern);
  if (!pat) return null;
  return <Editor key={pat.id} p={p} pat={pat} preview={s.patternPreview} />;
}

function Editor({ p, pat, preview }: { p: Project; pat: Pattern; preview: boolean }) {
  const def = instrument(pat.instrument);
  const drums = def.kind === 'drums';
  const steps = pat.bars * p.timeSignature[0] * pat.stepsPerBeat;
  const perBeat = pat.stepsPerBeat;
  const perBar = p.timeSignature[0] * perBeat;
  const [noteLen, setNoteLen] = useState(() => Number(ls.get('sri.noteLen')) || 2);
  const [root, setRoot] = useState(() => Number(ls.get('sri.keyRoot') ?? 9) || 0);
  const [scale, setScale] = useState(() => ls.get('sri.scale') || 'minor');
  const [chord, setChord] = useState('single');
  const [cursor, setCursor] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const cellW = drums ? (steps <= 32 ? 30 : 22) : 22;
  const rowH = drums ? ROW_DRUM : ROW_KEY;
  const rows: { pitch: number; label: string; black: boolean }[] = useMemo(
    () =>
      drums
        ? DRUM_VOICES.map((v) => ({ pitch: v.pitch, label: v.name, black: false }))
        : Array.from({ length: def.high - def.low + 1 }, (_, i) => def.high - i).map((pitch) => ({ pitch, label: noteName(pitch), black: [1, 3, 6, 8, 10].includes(pitch % 12) })),
    [drums, def.high, def.low],
  );
  const rowOf = useMemo(() => new Map(rows.map((r, i) => [r.pitch, i])), [rows]);

  // Open the piano roll around the instrument's usual range.
  useEffect(() => {
    const el = scroller.current;
    if (el && !drums) el.scrollTop = Math.max(0, (rowOf.get(def.view + 14) ?? 0) * rowH);
  }, [def.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step cursor while the loop preview plays.
  useEffect(() => {
    if (!preview) return setCursor(null);
    let raf = 0;
    const loop = () => {
      setCursor(session.previewStep());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [preview]);

  useEffect(() => () => session.previewPattern(false), []);

  const cellAt = (e: { clientX: number; clientY: number }) => {
    const grid = scroller.current!.querySelector('.pe-grid') as HTMLElement;
    const r = grid.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const step = Math.max(0, Math.min(steps - 1, Math.floor(x / cellW)));
    const row = Math.max(0, Math.min(rows.length - 1, Math.floor(y / rowH)));
    return { step, row, pitch: rows[row].pitch, x, frac: x / cellW };
  };
  const noteAt = (notes: PatternNote[], step: number, pitch: number) => notes.find((n) => n.pitch === pitch && step >= n.step && step < n.step + n.length);
  const velFrom = (e: { shiftKey: boolean; altKey: boolean }) => (e.shiftKey ? 1 : e.altKey ? 0.45 : 0.8);

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const base = session.state.project!;
    const cur = base.patterns.find((x) => x.id === pat.id)!;
    const c = cellAt(e);
    const hit = noteAt(cur.notes, c.step, c.pitch);
    if (drums) {
      const add = !hit;
      const v = velFrom(e);
      drag.current = { kind: 'paint', base, add, velocity: v, done: new Set([`${c.step}:${c.pitch}`]) };
      session.commit(pt.toggleNote(base, pat.id, c.step, c.pitch, { velocity: v }), { transient: true });
      if (add) session.previewNote(pat.instrument, c.pitch, v);
    } else if (hit) {
      const edge = (hit.step + hit.length) * cellW - c.x <= 6;
      drag.current = edge ? { kind: 'resize', base, step: hit.step, pitch: hit.pitch } : { kind: 'remove', base, step: hit.step, pitch: hit.pitch, startX: e.clientX };
    } else {
      const pitches = pt.chordPitches(c.pitch, chord, root, scale).filter((x) => x >= def.low && x <= def.high);
      const v = velFrom(e);
      const len = Math.min(noteLen, steps - c.step);
      const notes = [...cur.notes.filter((n) => !(pitches.includes(n.pitch) && n.step === c.step)), ...pitches.map((pitch) => ({ step: c.step, pitch, length: len, velocity: v }))];
      drag.current = { kind: 'draw', base, step: c.step, pitches, velocity: v };
      session.commit(pt.updatePattern(base, pat.id, { notes }), { transient: true });
      pitches.forEach((x) => session.previewNote(pat.instrument, x, v));
    }
    const onMove = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const m = cellAt(ev);
      const now = session.state.project!;
      const curPat = now.patterns.find((x) => x.id === pat.id)!;
      if (d.kind === 'paint') {
        const k = `${m.step}:${m.pitch}`;
        if (d.done.has(k)) return;
        d.done.add(k);
        const has = !!noteAt(curPat.notes, m.step, m.pitch);
        if (has === d.add) return;
        session.commit(pt.toggleNote(now, pat.id, m.step, m.pitch, { velocity: d.velocity }), { transient: true });
      } else if (d.kind === 'draw' || d.kind === 'resize') {
        const start = d.step;
        const len = Math.max(1, Math.min(steps - start, Math.round(m.frac - start)));
        const which = d.kind === 'draw' ? d.pitches : [d.pitch];
        const notes = curPat.notes.map((n) => (n.step === start && which.includes(n.pitch) ? { ...n, length: len } : n));
        session.commit(pt.updatePattern(now, pat.id, { notes }), { transient: true });
      } else if (Math.abs(ev.clientX - d.startX) > 6) {
        // dragging a note sideways moves it instead of removing it
        const n = curPat.notes.find((x) => x.step === d.step && x.pitch === d.pitch);
        if (!n) return;
        const delta = m.step - d.step;
        const pitch = m.pitch;
        const step = Math.max(0, Math.min(steps - n.length, n.step + delta));
        if (step === n.step && pitch === n.pitch) return;
        const notes = [...curPat.notes.filter((x) => x !== n), { ...n, step, pitch }];
        session.commit(pt.updatePattern(now, pat.id, { notes }), { transient: true });
        if (pitch !== n.pitch) session.previewNote(pat.instrument, pitch, n.velocity);
        d.step = step;
        d.pitch = pitch;
        d.startX = -1e9; // now in move mode
      }
    };
    const onUp = () => {
      const d = drag.current;
      drag.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (!d) return;
      if (d.kind === 'remove' && d.startX !== -1e9) {
        const now = session.state.project!;
        session.commit(pt.toggleNote(now, pat.id, d.step, d.pitch), { transient: true });
      }
      session.commitFrom(d.base);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const kindPresets = pt.PRESETS.filter((x) => (instrument(x.instrument).kind === 'drums') === drums);
  const clips = p.tracks.flatMap((t) => t.clips.filter((c) => p.assets.find((a) => a.id === c.assetId)?.derivation?.kind === 'pattern' && (p.assets.find((a) => a.id === c.assetId)!.derivation as { patternId: string }).patternId === pat.id));
  const width = steps * cellW;

  return (
    <section className="pattern-editor" aria-label="Note editor" data-testid="pattern-editor">
      <header className="pe-head">
        <input
          className="pe-name"
          key={pat.name}
          defaultValue={pat.name}
          aria-label="Pattern name"
          onBlur={(e) => e.target.value.trim() && e.target.value !== pat.name && session.commit(pt.updatePattern(p, pat.id, { name: e.target.value.trim() }))}
        />
        <label>
          Instrument
          <select data-testid="pe-instrument" value={pat.instrument} onChange={(e) => session.commit(pt.updatePattern(p, pat.id, { instrument: e.target.value }))}>
            {INSTRUMENTS.filter((i) => (i.kind === 'drums') === drums).map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Length
          <select data-testid="pe-bars" value={pat.bars} onChange={(e) => session.commit(pt.updatePattern(p, pat.id, { bars: Number(e.target.value) }))}>
            {[1, 2, 4, 8].map((b) => (
              <option key={b} value={b}>
                {b} bar{b > 1 ? 's' : ''}
              </option>
            ))}
          </select>
        </label>
        {!drums && (
          <>
            <label title="New notes are this long. You can also drag to set the length while adding.">
              Note
              <select value={noteLen} onChange={(e) => (setNoteLen(Number(e.target.value)), ls.set('sri.noteLen', e.target.value))}>
                <option value={1}>1/16</option>
                <option value={2}>1/8</option>
                <option value={4}>1/4</option>
                <option value={8}>1/2</option>
                <option value={16}>1 bar</option>
              </select>
            </label>
            <label title="Rows outside the scale are shaded, to help you stay in key">
              Key
              <select value={root} onChange={(e) => (setRoot(Number(e.target.value)), ls.set('sri.keyRoot', e.target.value))}>
                {['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].map((n, i) => (
                  <option key={n} value={i}>
                    {n}
                  </option>
                ))}
              </select>
              <select value={scale} onChange={(e) => (setScale(e.target.value), ls.set('sri.scale', e.target.value))}>
                {Object.entries(pt.SCALES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label title="Add a whole chord with one click, built from the key above">
              Click adds
              <select data-testid="pe-chord" value={chord} onChange={(e) => setChord(e.target.value)}>
                {Object.entries(pt.CHORDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <span className="pe-spacer" />
        <select
          className="pe-preset"
          aria-label="Load a starter pattern"
          value=""
          onChange={(e) => {
            const pr = pt.PRESETS.find((x) => x.id === e.target.value);
            if (pr) session.commit(pt.updatePattern(p, pat.id, { instrument: pr.instrument, bars: pr.bars, notes: pr.notes }));
          }}
        >
          <option value="">Load starter…</option>
          {kindPresets.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <button className="btn small ghost" disabled={!pat.notes.length} onClick={() => session.commit(pt.updatePattern(p, pat.id, { notes: [] }))}>
          Clear
        </button>
        {clips.length > 0 && (
          <button className="btn small ghost" title="Lay 3 more copies of this pattern after its last clip on the timeline" onClick={() => session.repeatClip(clips.reduce((a, b) => (b.start > a.start ? b : a)).id, 3)}>
            Repeat ×3
          </button>
        )}
        <button className={`btn small ${preview ? 'primary' : 'glass'}`} data-testid="pe-play" onClick={() => session.previewPattern(!preview)} title="Loop this pattern on its own while you edit">
          {preview ? <IStop /> : <IPlay />} {preview ? 'Stop' : 'Play loop'}
        </button>
        <button className="icon-btn" title="Close the note editor" aria-label="Close note editor" onClick={() => session.openPattern(null)}>
          <IX />
        </button>
      </header>
      <div className="pe-body" ref={scroller}>
        <div className="pe-keys" style={{ height: rows.length * rowH }}>
          {rows.map((r) => (
            <button
              key={r.pitch}
              className={`pe-key ${r.black ? 'black' : ''} ${!drums && r.pitch % 12 === 0 ? 'c' : ''}`}
              style={{ height: rowH }}
              onPointerDown={() => session.previewNote(pat.instrument, r.pitch)}
              title={drums ? `Play ${r.label}` : `Play ${r.label}`}
            >
              {drums || r.pitch % 12 === 0 || r.black === false ? r.label : ''}
            </button>
          ))}
        </div>
        <div
          className={`pe-grid ${drums ? 'drums' : 'roll'}`}
          data-testid="pe-grid"
          style={{ width, height: rows.length * rowH, ['--cw' as string]: `${cellW}px`, ['--beat' as string]: `${cellW * perBeat}px`, ['--bar' as string]: `${cellW * perBar}px` }}
          onPointerDown={onDown}
          onContextMenu={(e) => e.preventDefault()}
        >
          {rows.map((r, i) => (
            <div
              key={r.pitch}
              className={`pe-row ${r.black ? 'black' : ''} ${!drums && !pt.inScale(r.pitch, root, scale) ? 'out' : ''} ${!drums && (((r.pitch - root) % 12) + 12) % 12 === 0 ? 'root' : ''}`}
              style={{ top: i * rowH, height: rowH }}
            />
          ))}
          {pat.notes.map((n) => {
            const row = rowOf.get(n.pitch);
            if (row === undefined) return null;
            return (
              <div
                key={`${n.step}:${n.pitch}`}
                className={`pe-note ${drums ? 'hit' : ''}`}
                data-step={n.step}
                data-pitch={n.pitch}
                style={{ left: n.step * cellW + 1, top: row * rowH + 2, width: n.length * cellW - 2, height: rowH - 4, opacity: 0.45 + 0.55 * n.velocity }}
                title={`${drums ? DRUM_VOICES.find((v) => v.pitch === n.pitch)?.name : noteName(n.pitch)} · step ${n.step + 1}${drums ? '' : ` · ${n.length} step${n.length > 1 ? 's' : ''}`} · velocity ${Math.round(n.velocity * 100)}%`}
              />
            );
          })}
          {cursor !== null && <div className="pe-cursor" style={{ left: cursor * cellW, width: cellW }} />}
        </div>
      </div>
      <footer className="pe-foot">
        {drums ? 'Click a square to add a hit, click again to remove it. Drag to paint several. ' : 'Click to add a note, drag right while adding to make it longer, drag a note to move it, drag its right edge to resize, click it to remove it. '}
        Shift+click = accent, Alt+click = soft. Edits are undoable (Ctrl+Z) and saved with the project. Sounds are synthesised by SRI, not recordings.
      </footer>
    </section>
  );
}
