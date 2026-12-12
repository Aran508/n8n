/**
 * Application session: the open project, undo history, decoded audio, peak
 * caches and the audio engine. UI components subscribe via `useSession()`.
 */
import { useSyncExternalStore } from 'react';
import { History } from '../core/history';
import { computePeaks, type PeakCache } from '../core/peaks';
import { renderProject, type DecodedAsset } from '../core/render';
import * as tl from '../core/timeline';
import type { Clip, Id, Project } from '../core/types';
import { encodeWav, type WavBitDepth } from '../core/wav';
import { WebAudioDevEngine } from '../engine/AudioEngine';
import { decodeBytes, importFile, ImportError, sha256Hex } from '../import/importer';
import { db, type ExportRecord } from '../storage/db';

export type Page = 'home' | 'projects' | 'analysis' | 'studio' | 'mixer' | 'samples' | 'ai' | 'settings';

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'success';
  text: string;
}

export interface Job {
  id: number;
  label: string;
  done: number;
  total: number;
  abort?: AbortController;
}

interface State {
  page: Page;
  project?: Project;
  canUndo: boolean;
  canRedo: boolean;
  selectedClipId?: Id;
  playhead: number;
  playing: boolean;
  /** Pixels per second. */
  zoom: number;
  toasts: Toast[];
  jobs: Job[];
  missingAssets: Id[];
  projects: Project[];
  exports: ExportRecord[];
  userName: string;
  saving: boolean;
}

class Session {
  private listeners = new Set<() => void>();
  state: State = {
    page: 'home',
    canUndo: false,
    canRedo: false,
    playhead: 0,
    playing: false,
    zoom: 60,
    toasts: [],
    jobs: [],
    missingAssets: [],
    projects: [],
    exports: [],
    userName: localStorage.getItem('sri.userName') || 'Producer',
    saving: false,
  };
  private history?: History<Project>;
  decoded = new Map<Id, DecodedAsset>();
  peaks = new Map<Id, PeakCache>();
  engine?: WebAudioDevEngine;
  clipboard?: Clip;
  private saveTimer?: number;
  private seq = 1;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  // ---------- navigation / misc ----------
  go(page: Page) {
    this.set({ page });
  }
  toast(kind: Toast['kind'], text: string) {
    const t = { id: this.seq++, kind, text };
    this.set({ toasts: [...this.state.toasts, t] });
    window.setTimeout(() => this.set({ toasts: this.state.toasts.filter((x) => x.id !== t.id) }), kind === 'error' ? 9000 : 5000);
  }
  setUserName(name: string) {
    localStorage.setItem('sri.userName', name);
    this.set({ userName: name });
  }
  setZoom(z: number) {
    this.set({ zoom: Math.min(4000, Math.max(2, z)) });
  }
  async refreshLibrary() {
    try {
      const [projects, exports] = await Promise.all([db.listProjects(), db.listExports()]);
      this.set({ projects, exports });
    } catch (e) {
      this.toast('error', `Could not read local library: ${(e as Error).message}`);
    }
  }

  // ---------- project lifecycle ----------
  private attach(p: Project) {
    this.stop();
    this.engine?.dispose();
    this.engine = new WebAudioDevEngine(p.sampleRate, () => this.set({ playing: false, playhead: this.engine!.position() }));
    this.history = new History(p);
    this.set({ project: p, canUndo: false, canRedo: false, selectedClipId: undefined, playhead: 0, missingAssets: [] });
  }

  async newProject(name: string, sampleRate: number) {
    this.decoded.clear();
    this.peaks.clear();
    const p = tl.createProject(name.trim() || 'Untitled project', sampleRate);
    this.attach(p);
    await db.saveProject(p);
    await this.refreshLibrary();
    this.go('studio');
  }

  async openProject(id: Id) {
    const p = await db.getProject(id);
    if (!p) return this.toast('error', 'Project not found in local library.');
    this.decoded.clear();
    this.peaks.clear();
    this.attach(p);
    this.go('studio');
    const job = this.startJob(`Opening “${p.name}”`, p.assets.length);
    const missing: Id[] = [];
    for (const a of p.assets) {
      try {
        const stored = await db.getAsset(a.id);
        if (!stored) throw new ImportError('missing');
        if ((await sha256Hex(stored.bytes)) !== a.sha256) throw new ImportError('integrity check failed');
        const { decoded } = await decodeBytes(stored.bytes, a.fileName, p.sampleRate);
        this.decoded.set(a.id, decoded);
        this.peaks.set(a.id, computePeaks(decoded.channels));
      } catch (e) {
        missing.push(a.id);
        this.toast('error', `${a.fileName}: ${(e as Error).message}. Clips using it are offline.`);
      }
      this.progress(job, 1);
    }
    this.endJob(job);
    this.set({ missingAssets: missing });
    this.engine!.load(p, this.decoded);
  }

  closeProject() {
    this.stop();
    this.engine?.dispose();
    this.engine = undefined;
    this.history = undefined;
    this.set({ project: undefined, selectedClipId: undefined });
  }

  async deleteProject(p: Project) {
    if (this.state.project?.id === p.id) this.closeProject();
    await db.deleteProject(p);
    await this.refreshLibrary();
  }

  // ---------- editing ----------
  /** Apply an edit as an undoable step. */
  commit(next: Project, opts: { select?: Id; transient?: boolean } = {}) {
    if (!this.history) return;
    if (opts.transient) this.history.replace(next);
    else this.history.push(next);
    this.afterChange(opts.select);
  }
  /** Turn the transient state into a single undo step, relative to `base`. */
  commitFrom(base: Project) {
    if (!this.history) return;
    const cur = this.history.value;
    this.history.replace(base);
    this.history.push(cur);
    this.afterChange();
  }
  private afterChange(select?: Id) {
    const p = this.history!.value;
    this.set({
      project: p,
      canUndo: this.history!.canUndo,
      canRedo: this.history!.canRedo,
      ...(select !== undefined ? { selectedClipId: select } : {}),
    });
    this.engine?.load(p, this.decoded);
    this.scheduleSave();
  }
  undo() {
    if (!this.history?.canUndo) return;
    this.history.undo();
    this.afterChange();
  }
  redo() {
    if (!this.history?.canRedo) return;
    this.history.redo();
    this.afterChange();
  }
  select(id?: Id) {
    this.set({ selectedClipId: id });
  }

  private scheduleSave() {
    window.clearTimeout(this.saveTimer);
    this.set({ saving: true });
    this.saveTimer = window.setTimeout(async () => {
      const p = this.state.project;
      if (p) {
        try {
          await db.saveProject(p);
        } catch (e) {
          this.toast('error', `Autosave failed: ${(e as Error).message}`);
        }
      }
      this.set({ saving: false });
      void this.refreshLibrary();
    }, 600);
  }

  // clip commands used by toolbar + shortcuts
  splitSelected() {
    const { project, selectedClipId, playhead } = this.state;
    if (!project || !selectedClipId) return this.toast('info', 'Select a clip, place the playhead inside it, then split (S).');
    const r = tl.splitClip(project, selectedClipId, playhead);
    if (!r) return this.toast('info', 'Playhead is not inside the selected clip.');
    this.commit(r.project, { select: r.rightId });
  }
  deleteSelected() {
    const { project, selectedClipId } = this.state;
    if (!project || !selectedClipId) return;
    this.commit(tl.deleteClip(project, selectedClipId), { select: undefined });
    this.set({ selectedClipId: undefined });
  }
  duplicateSelected() {
    const { project, selectedClipId } = this.state;
    if (!project || !selectedClipId) return;
    const r = tl.duplicateClip(project, selectedClipId);
    this.commit(r.project, { select: r.clipId });
  }
  copySelected(cut = false) {
    const { project, selectedClipId } = this.state;
    if (!project || !selectedClipId) return;
    this.clipboard = tl.findClip(project, selectedClipId)?.clip;
    if (cut) this.deleteSelected();
  }
  paste() {
    const { project, selectedClipId, playhead } = this.state;
    if (!project || !this.clipboard) return;
    const trackId = (selectedClipId && tl.findClip(project, selectedClipId)?.track.id) || project.tracks[0]?.id;
    if (!trackId) return;
    const r = tl.pasteClip(project, trackId, this.clipboard, playhead);
    this.commit(r.project, { select: r.clipId });
  }

  // ---------- import ----------
  async importFiles(files: File[]) {
    if (!this.state.project) await this.newProject(files[0]?.name.replace(/\.[^.]+$/, '') || 'Untitled project', 48000);
    const abort = new AbortController();
    const job = this.startJob(`Importing ${files.length} file${files.length > 1 ? 's' : ''}`, files.length, abort);
    for (const file of files) {
      if (abort.signal.aborted) break;
      try {
        const p0 = this.state.project!;
        const r = await importFile(file, p0.sampleRate, abort.signal);
        await db.putAsset({ id: r.asset.id, fileName: file.name, bytes: r.bytes, sha256: r.asset.sha256 });
        this.decoded.set(r.asset.id, r.decoded);
        this.peaks.set(r.asset.id, computePeaks(r.decoded.channels));
        let p = tl.addAsset(this.state.project!, r.asset);
        const t = tl.addTrack(p, r.asset.fileName.replace(/\.[^.]+$/, ''));
        p = tl.addClipFromAsset(t.project, t.trackId, r.asset.id, 0).project;
        this.commit(p);
        r.notes.forEach((n) => this.toast('info', `${file.name}: ${n}`));
      } catch (e) {
        if ((e as Error).name === 'AbortError') break;
        this.toast('error', (e as Error).message);
      }
      this.progress(job, 1);
    }
    this.endJob(job);
    if (abort.signal.aborted) this.toast('info', 'Import cancelled. Files already imported were kept.');
  }

  private startJob(label: string, total: number, abort?: AbortController): Job {
    const j: Job = { id: this.seq++, label, done: 0, total, abort };
    this.set({ jobs: [...this.state.jobs, j] });
    return j;
  }
  private progress(j: Job, n: number) {
    this.set({ jobs: this.state.jobs.map((x) => (x.id === j.id ? { ...x, done: x.done + n } : x)) });
  }
  private endJob(j: Job) {
    this.set({ jobs: this.state.jobs.filter((x) => x.id !== j.id) });
  }

  // ---------- transport ----------
  async play() {
    if (!this.engine || !this.state.project) return;
    if (tl.projectLength(this.state.project) === 0) return this.toast('info', 'Import audio to play.');
    await this.engine.play(this.state.playhead);
    this.set({ playing: true });
  }
  stop() {
    if (!this.engine) return;
    const wasPlaying = this.engine.playing;
    this.engine.stop();
    if (wasPlaying) this.set({ playing: false, playhead: this.engine.position() });
    else this.set({ playing: false });
  }
  togglePlay() {
    if (this.state.playing) this.stop();
    else void this.play();
  }
  seek(frame: number) {
    const f = Math.max(0, Math.round(frame));
    const wasPlaying = this.state.playing;
    if (wasPlaying) this.engine?.stop();
    this.engine?.seek(f);
    this.set({ playhead: f });
    if (wasPlaying) void this.play();
  }
  /** Called from rAF while playing. */
  tick() {
    if (this.engine?.playing) this.set({ playhead: this.engine.position() });
  }

  // ---------- export ----------
  async exportWav(opts: { bitDepth: WavBitDepth; channels: 1 | 2; trackIds?: Id[]; stems: boolean }) {
    const p = this.state.project;
    if (!p) return;
    if (this.state.missingAssets.length) return this.toast('error', 'Some media is offline; relink or remove those clips before exporting.');
    const targets = opts.stems ? p.tracks.filter((t) => !opts.trackIds || opts.trackIds.includes(t.id)).map((t) => [t.id]) : [opts.trackIds];
    const end = tl.projectLength(p);
    for (const ids of targets) {
      // Stems keep the project's full timeline so they line up when re-imported.
      const r = renderProject(opts.stems ? { ...p, tracks: p.tracks.map((t) => ({ ...t, solo: false, mute: false })) } : p, this.decoded, {
        trackIds: ids,
        outputChannels: opts.channels,
        to: end,
      });
      const wav = encodeWav(r.channels, r.sampleRate, { bitDepth: opts.bitDepth });
      const suffix = opts.stems ? `_${p.tracks.find((t) => t.id === ids![0])!.name}` : '';
      const fileName = `${p.name}${suffix}_${r.sampleRate / 1000}k_${opts.bitDepth}${opts.bitDepth === 32 ? 'f' : ''}.wav`.replace(/[\\/:*?"<>|]/g, '_');
      download(new Blob([wav], { type: 'audio/wav' }), fileName);
      await db.addExport({
        id: tl.newId('exp'),
        projectId: p.id,
        projectName: p.name,
        fileName,
        format: 'wav',
        sampleRate: r.sampleRate,
        bitDepth: opts.bitDepth,
        frames: r.channels[0].length,
        bytes: wav.byteLength,
        peak: r.peak,
        clippedSamples: r.clippedSamples,
        createdAt: new Date().toISOString(),
      });
      if (r.clippedSamples > 0 && opts.bitDepth !== 32)
        this.toast('error', `${fileName}: ${r.clippedSamples} samples exceeded 0 dBFS and were clipped. Lower track gain or export 32-bit float.`);
      else this.toast('success', `Exported ${fileName} (peak ${(20 * Math.log10(r.peak || 1e-9)).toFixed(1)} dBFS)`);
    }
    await this.refreshLibrary();
  }

  exportManifest() {
    const p = this.state.project;
    if (!p) return;
    download(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), `${p.name}.sri-project.json`);
  }
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const session = new Session();

export function useSession(): State {
  return useSyncExternalStore(session.subscribe, () => session.state);
}
