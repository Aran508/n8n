import { useState } from 'react';
import type { WavBitDepth } from '../core/wav';
import { hosted } from '../download';
import { session, useSession } from '../state/session';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const s = useSession();
  const p = s.project!;
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(24);
  const [channels, setChannels] = useState<1 | 2>(2);
  const [mode, setMode] = useState<'mix' | 'stems'>('mix');
  const [scope, setScope] = useState<'all' | 'loop' | 'range'>(s.range ? 'range' : 'all');
  const [busy, setBusy] = useState(false);

  return (
    <div className="modal-bg" onPointerDown={onClose}>
      <form
        className="modal wide"
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await session.exportWav({ bitDepth, channels, stems: mode === 'stems', scope });
            onClose();
          } catch (err) {
            session.toast('error', `Export failed: ${(err as Error).message}`);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>Export</h2>
        <div className="form-grid">
          <label>
            Format
            <select value="wav" disabled>
              <option value="wav">WAV (PCM / float)</option>
            </select>
          </label>
          <label>
            Sample rate
            <select value={p.sampleRate} disabled>
              <option value={p.sampleRate}>{p.sampleRate / 1000} kHz (project rate)</option>
            </select>
          </label>
          <label>
            Bit depth
            <select value={bitDepth} onChange={(e) => setBitDepth(Number(e.target.value) as WavBitDepth)}>
              <option value={16}>16-bit integer (TPDF dither)</option>
              <option value={24}>24-bit integer</option>
              <option value={32}>32-bit float</option>
            </select>
          </label>
          <label>
            Channels
            <select value={channels} onChange={(e) => setChannels(Number(e.target.value) as 1 | 2)}>
              <option value={2}>Stereo</option>
              <option value={1}>Mono</option>
            </select>
          </label>
          <label>
            What
            <select value={mode} onChange={(e) => setMode(e.target.value as 'mix' | 'stems')}>
              <option value="mix">Full mix (honours mute/solo)</option>
              <option value="stems">Stems: one file per track, aligned</option>
            </select>
          </label>
          <label>
            Time span
            <select value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'loop' | 'range')}>
              <option value="all">Whole project</option>
              {p.loop && <option value="loop">Loop region</option>}
              {s.range && <option value="range">Selected range</option>}
            </select>
          </label>
        </div>
        <p className="hint">
          {hosted() ? 'In this hosted view, WAV files are delivered inside a .zip (uncompressed, audio unchanged). ' : mode === 'stems' ? 'Stems are bundled into one .zip. ' : ''}
          Only options that work today are shown. MP3, FLAC, AAC/M4A, AIFF, OGG/Opus and other sample rates need the native FFmpeg + resampler pipeline (Phase 6). Clipping is reported, never hidden.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => void session.exportManifest()}>
            Save project file (.json)
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Rendering…' : 'Export WAV'}
          </button>
        </div>
      </form>
    </div>
  );
}
