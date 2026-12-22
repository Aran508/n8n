/**
 * Application session: the open project, undo history, decoded audio, peak
 * caches and the audio engine. UI components subscribe via `useSession()`.
 */
import { useSyncExternalStore } from 'react';
import { generateDemo } from '../core/demo';
import { History } from '../core/history';
import { computePeaks, type PeakCache } from '../core/peaks';
import { renderProject, type DecodedAsset } from '../core/render';
import * as tl from '../core/timeline';
import type { Id, Project } from '../core/types';
import { instrument, renderNote, renderPattern } from '../core/instruments';
import * as pt from '../core/patterns';
import * as cb from '../core/clipboard';
import { encodeWav, type WavBitDepth } from '../core/wav';
import { nearestZeroCrossing } from '../core/zero';
import { saveFiles } from '../download';
import { WebAudioDevEngine } from '../engine/AudioEngine';
import { decodeBytes, importFile, ImportError, sha256Hex } from '../import/importer';
import { db, storageState, type ExportRecord } from '../storage/db';
import { DEFAULT_AI_URL, type AiHealth, type AiJobStatus, type AiModel } from '../ai/client';
import { separationNotes } from '../core/separation';

export type Page = 'home' | 'projects' | 'analysis' | 'studio' | 'instruments' | 'mixer' | 'samples' | 'ai' | 'settings';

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

/** Where separation runs: in this browser (built in, default) or in the optional local Python worker. */
export type AiEngine = 'browser' | 'worker';

export interface AiConnection {
  engine: AiEngine;
  url: string;
  token: string;
  status: 'idle' | 'checking' | 'connected' | 'offline';
  error?: string;
  health?: AiHealth;
  models?: AiModel[];
  /** The user agreed to send audio to a worker that is not on this computer. */
  remoteConsent: boolean;
}

/** A separation job as the app tracks it. Mirrors the worker's job, plus where the result goes. */
export interface AiJobView {
  id: string;
  projectId: Id;
  clipId: Id;
  trackId: Id;
  clipName: string;
  start: number;
  stems: string[];
  engine: AiEngine;
  state: AiJobStatus['state'] | 'importing' | 'placed';
  progress: number;
  stage: string;
  error?: string;
  report?: AiJobStatus['report'];
  elapsed: number;
  placedTrackIds?: Id[];
  seconds: number;
}

export interface ConfirmRequest {
  text: string;
  ok: string;
  resolve: (v: boolean) => void;
}

interface State {
  page: Page;
  project?: Project;
  canUndo: boolean;
  canRedo: boolean;
  /** Selected clips; the last one is the "primary" shown in the inspector. */
  selected: Id[];
  range: tl.TimeRange | null;
  playhead: number;
  playing: boolean;
  /** Pixels per second. */
  zoom: number;
  trackHeight: number;
  snapGrid: boolean;
  snapZero: boolean;
  rulerBars: boolean;
  toasts: Toast[];
  jobs: Job[];
  missingAssets: Id[];
  projects: Project[];
  exports: ExportRecord[];
  userName: string;
  saving: boolean;
  confirm: ConfirmRequest | null;
  persistent: boolean;
  clipboardSize: number;
  /** Name of the project the clipboard was copied from. */
  clipboardFrom: string;
  /** Projects open as tabs in the Studio, in tab order. */
  tabs: Id[];
  /** Microphone take in progress: when it started (ms, for the timer). */
  recording: { since: number; withPlayback: boolean } | null;
  /** Play the song while recording (sing along). */
  recordWithPlayback: boolean;
  ai: AiConnection;
  aiJobs: AiJobView[];
  /** Clip preselected on the AI Tools page. */
  aiSource: Id | null;
  /** Stems chosen on the AI Tools page (remembered). */
  aiStems: string[];
  /** Pattern open in the note editor, if any. */
  editingPattern: Id | null;
  /** The note editor's loop preview is playing. */
  patternPreview: boolean;
}

export const ls = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage blocked */
    }
  },
};

class Session {
  private listeners = new Set<() => void>();
  state: State = {
    page: 'home',
    canUndo: false,
    canRedo: false,
    selected: [],
    range: null,
    playhead: 0,
    playing: false,
    zoom: 60,
    trackHeight: Number(ls.get('sri.trackHeight')) || 88,
    snapGrid: false,
    snapZero: ls.get('sri.snapZero') !== '0',
    rulerBars: ls.get('sri.rulerBars') === '1',
    toasts: [],
    jobs: [],
    missingAssets: [],
    projects: [],
    exports: [],
    userName: ls.get('sri.userName') || 'Producer',
    saving: false,
    confirm: null,
    persistent: true,
    clipboardSize: 0,
    clipboardFrom: '',
    recording: null,
    recordWithPlayback: ls.get('sri.recPlay') !== '0',
    tabs: (ls.get('sri.tabs') || '').split(',').filter(Boolean),
    ai: { engine: ls.get('sri.aiEngine') === 'worker' ? 'worker' : 'browser', url: ls.get('sri.aiUrl') || DEFAULT_AI_URL, token: '', status: 'idle', remoteConsent: false },
    aiJobs: [],
    aiSource: null,
    aiStems: (ls.get('sri.aiStems') || 'vocals,drums,bass,other').split(',').filter(Boolean),
    editingPattern: null,
    patternPreview: false,
  };
  private history?: History<Project>;
  decoded = new Map<Id, DecodedAsset>();
  peaks = new Map<Id, PeakCache>();
  engine?: WebAudioDevEngine;
  private clipboard: cb.Clipboard | null = null;
  private clipboardAudio = new Map<Id, DecodedAsset>();
  /** What each pattern asset's audio was rendered from, to re-render only on change. */
  private patternKeys = new Map<Id, string>();
  private saveTimer?: number;
  private seq = 1;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  // ---------- navigation / misc ----------
  go(page: Page) {
    this.set({ page });
  }
  toast(kind: Toast['kind'], text: string) {
    const t = { id: this.seq++, kind, text };
    this.set({ toasts: [...this.state.toasts, t].slice(-5) });
    window.setTimeout(() => this.set({ toasts: this.state.toasts.filter((x) => x.id !== t.id) }), kind === 'error' ? 9000 : 5000);
  }
  /** In-app confirmation (window.confirm is blocked in sandboxed frames). */
  ask(text: string, ok = 'Delete'): Promise<boolean> {
    return new Promise((resolve) => this.set({ confirm: { text, ok, resolve: (v) => (this.set({ confirm: null }), resolve(v)) } }));
  }
  setUserName(name: string) {
    ls.set('sri.userName', name);
    this.set({ userName: name });
  }
  setZoom(z: number) {
    this.set({ zoom: Math.min(20000, Math.max(2, z)) });
  }
  setTrackHeight(h: number) {
    const v = Math.min(220, Math.max(56, Math.round(h)));
    ls.set('sri.trackHeight', String(v));
    this.set({ trackHeight: v });
  }
  setPref(k: 'snapGrid' | 'snapZero' | 'rulerBars', v: boolean) {
    if (k !== 'snapGrid') ls.set(k === 'snapZero' ? 'sri.snapZero' : 'sri.rulerBars', v ? '1' : '0');
    this.set({ [k]: v } as Partial<State>);
  }
  async refreshLibrary() {
    try {
      const [projects, exports] = await Promise.all([db.listProjects(), db.listExports()]);
      this.set({ projects, exports, persistent: storageState.persistent });
      await this.resumeAfterMicReload(projects.map((x) => x.id));
    } catch (e) {
      this.toast('error', `Could not read local library: ${(e as Error).message}`);
    }
  }

  /**
   * In the claude.ai viewer, allowing the microphone reloads the page. Before
   * asking, the open project is saved and its id kept here, so the Studio
   * comes back to the same project.
   */
  private async resumeAfterMicReload(ids: Id[]) {
    const id = ls.get('sri.micResume');
    if (!id) return;
    ls.set('sri.micResume', '');
    if (this.state.project || !ids.includes(id)) return;
    await this.openProject(id);
    this.toast('info', 'Back in your project. If you just allowed the microphone, press Record (R) again.');
  }

  // ---------- project lifecycle ----------
  /** Write the open project now (before switching tabs), instead of waiting for autosave. */
  private async flushSave() {
    const p = this.state.project;
    if (!p || this.saveTimer === undefined) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    try {
      await db.saveProject(p);
    } catch (e) {
      this.toast('error', `Autosave failed: ${(e as Error).message}`);
    }
    this.set({ saving: false });
  }
  private setTabs(tabs: Id[]) {
    const t = [...new Set(tabs)].slice(-12);
    ls.set('sri.tabs', t.join(','));
    this.set({ tabs: t });
  }
  /** Switch the Studio to another open project tab. The clipboard is kept. */
  async switchTab(id: Id) {
    if (this.state.project?.id === id) return this.go('studio');
    await this.openProject(id);
  }
  /** Close a tab (the project stays in the library). */
  async closeTab(id: Id) {
    const tabs = this.state.tabs.filter((x) => x !== id);
    this.setTabs(tabs);
    if (this.state.project?.id !== id) return;
    await this.flushSave();
    const next = tabs[tabs.length - 1];
    if (next) await this.openProject(next);
    else this.closeProject();
  }

  private attach(p: Project) {
    this.stop();
    this.engine?.dispose();
    this.engine = new WebAudioDevEngine(p.sampleRate, () => this.set({ playing: false, playhead: this.engine!.position() }));
    this.history = new History(p);
    this.patternKeys.clear();
    this.setTabs([...this.state.tabs, p.id]);
    this.set({ project: p, canUndo: false, canRedo: false, selected: [], range: null, playhead: 0, missingAssets: [], editingPattern: null, patternPreview: false });
  }

  async newProject(name: string, sampleRate: number) {
    await this.flushSave();
    this.decoded.clear();
    this.peaks.clear();
    const p = tl.createProject(name.trim() || 'Untitled project', sampleRate);
    this.attach(p);
    await db.saveProject(p);
    await this.refreshLibrary();
    this.go('studio');
  }

  async openProject(id: Id) {
    await this.flushSave();
    const p = await db.getProject(id);
    if (!p) this.setTabs(this.state.tabs.filter((x) => x !== id));
    if (!p) return this.toast('error', 'Project not found in local library.');
    this.decoded.clear();
    this.peaks.clear();
    this.attach(p);
    this.go('studio');
    const job = this.startJob(`Opening “${p.name}”`, p.assets.length);
    const missing: Id[] = [];
    this.refreshPatternAudio(p);
    for (const a of p.assets) {
      if (a.derivation?.kind === 'pattern') {
        this.progress(job, 1);
        continue; // rendered from its notes above, no stored bytes
      }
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
    this.engine?.stopAudition();
    this.engine?.dispose();
    this.engine = undefined;
    this.history = undefined;
    this.set({ project: undefined, selected: [], range: null });
  }

  async deleteProject(p: Project) {
    if (!(await this.ask(`Delete “${p.name}” and its stored audio from this device? This cannot be undone.`))) return;
    if (this.state.project?.id === p.id) this.closeProject();
    this.setTabs(this.state.tabs.filter((x) => x !== p.id));
    await db.deleteProject(p);
    await this.refreshLibrary();
  }

  /** Create a project from synthesized demo stems (clearly labelled as synthesized). */
  async loadDemo() {
    await this.newProject('Demo session (synthesized)', 48000);
    const stems = generateDemo(48000);
    const files = stems.map((s) => new File([encodeWav(s.channels, 48000, { bitDepth: 24, dither: false })], `${s.name}.wav`, { type: 'audio/wav' }));
    await this.importFiles(files);
    let p = this.state.project!;
    p = tl.setTempo(p, 112);
    const bar = Math.round((60 / 112) * 4 * 48000);
    p = tl.addMarker(p, 0, 'Intro').project;
    p = tl.addMarker(p, bar * 4, 'Lead in').project;
    this.commit(p);
    this.history!.reset(this.state.project!);
    this.set({ canUndo: false, canRedo: false });
    this.toast('info', 'Demo stems are synthesized by SRI for practice. They are not AI-separated audio.');
  }

  // ---------- editing ----------
  /** Apply an edit as an undoable step. */
  commit(next: Project, opts: { select?: Id[]; transient?: boolean } = {}) {
    if (!this.history) return;
    next = pt.syncPatternAssets(next);
    if (opts.transient) this.history.replace(next);
    else this.history.push(next);
    this.afterChange(opts.select);
  }
  /** Turn the transient state into a single undo step, relative to `base`. */
  commitFrom(base: Project) {
    if (!this.history) return;
    const cur = this.history.value;
    if (cur === base) return;
    this.history.replace(base);
    this.history.push(cur);
    this.afterChange();
  }
  private afterChange(select?: Id[]) {
    const p = this.history!.value;
    this.refreshPatternAudio(p);
    const exists = (id: Id) => !!tl.findClip(p, id);
    this.set({
      project: p,
      canUndo: this.history!.canUndo,
      canRedo: this.history!.canRedo,
      selected: (select ?? this.state.selected).filter(exists),
      editingPattern: p.patterns.some((x) => x.id === this.state.editingPattern) ? this.state.editingPattern : null,
    });
    if (this.state.patternPreview) this.previewPattern(true);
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
  select(ids: Id[]) {
    this.set({ selected: ids });
  }
  toggleSelect(id: Id) {
    const s = this.state.selected;
    this.set({ selected: s.includes(id) ? s.filter((x) => x !== id) : [...s, id] });
  }
  setRange(r: tl.TimeRange | null) {
    this.set({ range: r && r.end > r.start ? r : null });
  }

  private scheduleSave() {
    window.clearTimeout(this.saveTimer);
    this.set({ saving: true });
    this.saveTimer = window.setTimeout(async () => {
      this.saveTimer = undefined;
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

  /** Optionally move a frame to the nearest zero crossing of the clip's source. */
  snapToZero(clipId: Id, frame: number): number {
    if (!this.state.snapZero || !this.state.project) return frame;
    const f = tl.findClip(this.state.project, clipId);
    const d = f && this.decoded.get(f.clip.assetId);
    if (!f || !d) return frame;
    const src = f.clip.sourceOffset + (frame - f.clip.start);
    const radius = Math.round(this.state.project.sampleRate * 0.005); // ±5 ms
    return f.clip.start + (nearestZeroCrossing(d.channels, src, radius) - f.clip.sourceOffset);
  }

  // clip commands used by toolbar + shortcuts
  split() {
    const { project, selected, playhead, range } = this.state;
    if (!project) return;
    if (range) {
      const r = tl.splitAtRange(project, range);
      this.commit(r.project, { select: r.insideIds });
      return;
    }
    const targets = selected.length ? selected : project.tracks.flatMap((t) => t.clips.filter((c) => playhead > c.start && playhead < c.start + c.length).map((c) => c.id));
    if (!targets.length) return this.toast('info', 'Place the playhead over a clip (or select a range) to split.');
    let p = project;
    const right: Id[] = [];
    for (const id of targets) {
      const at = this.snapToZero(id, playhead);
      const r = tl.findClip(p, id) && tl.splitClip(p, id, at);
      if (r) {
        p = r.project;
        right.push(r.rightId);
      }
    }
    if (p === project) return this.toast('info', 'Playhead is not inside the selected clip.');
    this.commit(p, { select: right });
  }
  deleteSelection() {
    const { project, selected, range } = this.state;
    if (!project) return;
    if (range) {
      this.commit(tl.deleteRange(project, range), { select: [] });
      this.setRange(null);
    } else if (selected.length) this.commit(tl.deleteClips(project, selected), { select: [] });
  }
  duplicate() {
    const { project, selected } = this.state;
    if (!project || !selected.length) return;
    const r = tl.duplicateClips(project, selected);
    this.commit(r.project, { select: r.clipIds });
  }
  copy(cut = false) {
    const { project, selected, range } = this.state;
    if (!project) return;
    const items = range ? tl.copyRange(project, range) : selected.length ? tl.copyClips(project, selected) : [];
    if (!items.length) return this.toast('info', 'Nothing to copy: select clips or drag a range on empty lane space.');
    this.clipboard = cb.makeClipboard(project, items);
    // Keep the decoded audio with the clipboard, so pasting into another project tab needs no re-decode.
    this.clipboardAudio = new Map(this.clipboard.assets.flatMap((a) => (this.decoded.has(a.id) ? [[a.id, this.decoded.get(a.id)!] as const] : [])));
    this.set({ clipboardSize: items.length, clipboardFrom: project.name });
    if (cut) this.deleteSelection();
    else this.toast('info', `Copied ${items.length} clip${items.length > 1 ? 's' : ''}. Paste with Ctrl+V here or in another project tab.`);
  }
  paste() {
    const { project, selected, playhead, range } = this.state;
    if (!project || !this.clipboard) return;
    const fromHere = this.clipboard.projectId === project.id;
    const trackId = (selected.length && tl.findClip(project, selected[selected.length - 1])?.track.id) || range?.trackIds[0] || (fromHere ? project.tracks[0]?.id : undefined);
    this.pasteAt(trackId, playhead);
  }
  /**
   * Paste the clipboard with its first row on `trackId` (new tracks named after
   * the source tracks when it is missing or rows run out), at `frame` or, if
   * clips already sit there, just after them. Works across project tabs: the
   * clips bring their audio, stem provenance and patterns along. The playhead
   * moves to the end of what was pasted, so Ctrl+V again lays copies end to end.
   */
  pasteAt(trackId: Id | undefined, frame: number) {
    const project = this.state.project;
    if (!project) return;
    const clip = this.clipboard && (this.clipboard.projectId === project.id ? this.clipboard : cb.compactRows(this.clipboard));
    if (!clip) return this.toast('info', 'The clipboard is empty: select clips and press Copy (Ctrl+C) first.');
    const problem = cb.pasteProblem(project, clip);
    if (problem) return this.toast('error', problem);
    const t = project.tracks.find((x) => x.id === trackId);
    if (t?.locked) return this.toast('info', `“${t.name}” is locked. Unlock it to paste there.`);
    const withDeps = cb.bringDependencies(project, clip);
    for (const [id, d] of this.clipboardAudio) if (!this.decoded.has(id)) {
      this.decoded.set(id, d);
      this.peaks.set(id, computePeaks(d.channels));
    }
    const rows = cb.ensureRows(withDeps, trackId, clip);
    const at = tl.freePasteStart(rows.project, rows.trackId, clip.items, frame);
    const r = tl.pasteItems(rows.project, rows.trackId, clip.items, at);
    if (!r.clipIds.length) return this.toast('info', 'Nothing was pasted: the target tracks are locked.');
    this.commit(r.project, { select: r.clipIds });
    this.seek(at + tl.clipboardSpan(clip.items));
    const sr = project.sampleRate;
    const from = clip.projectId === project.id ? '' : ` from “${clip.projectName}”`;
    this.toast('success', `Pasted ${r.clipIds.length} clip${r.clipIds.length > 1 ? 's' : ''}${from} at ${fmtSec(at / sr)}${at !== Math.round(frame) ? ' (next free spot)' : ''}.`);
  }
  join() {
    const { project, selected } = this.state;
    if (!project) return;
    const r = tl.joinClips(project, selected);
    if ('error' in r) return this.toast('info', r.error);
    this.commit(r.project, { select: [r.clipId] });
  }
  loopFromSelection() {
    const { project, range, selected } = this.state;
    if (!project) return;
    let s: number | undefined;
    let e: number | undefined;
    if (range) [s, e] = [range.start, range.end];
    else if (selected.length) {
      const cs = selected.map((id) => tl.findClip(project, id)!.clip);
      s = Math.min(...cs.map((c) => c.start));
      e = Math.max(...cs.map((c) => c.start + c.length));
    }
    if (s === undefined || e === undefined) return this.toast('info', 'Select a range or clips first, then loop.');
    this.commit(tl.setLoop(project, { start: s, end: e, enabled: true }));
    this.seek(s);
  }
  toggleLoop() {
    const p = this.state.project;
    if (!p) return;
    if (!p.loop) return this.loopFromSelection();
    this.commit(tl.setLoop(p, { ...p.loop, enabled: !p.loop.enabled }));
  }
  addMarkerAtPlayhead() {
    const p = this.state.project;
    if (!p) return;
    this.commit(tl.addMarker(p, this.state.playhead).project);
  }
  jumpMarker(dir: -1 | 1) {
    const p = this.state.project;
    if (!p) return;
    const ph = this.state.playhead;
    const list = [0, ...p.markers.map((m) => m.frame), tl.projectLength(p)].sort((a, b) => a - b);
    const target = dir > 0 ? list.find((f) => f > ph + 1) : [...list].reverse().find((f) => f < ph - 1);
    if (target !== undefined) this.seek(target);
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

  // ---------- microphone recording ----------
  setRecordWithPlayback(v: boolean) {
    ls.set('sri.recPlay', v ? '1' : '0');
    this.set({ recordWithPlayback: v });
  }
  toggleRecord() {
    if (this.state.recording) void this.stopRecording();
    else void this.startRecording();
  }
  /**
   * Record the microphone onto a new vocal track from the playhead. With
   * playback on, the song plays while you sing (use headphones so the mic does
   * not pick up the speakers). The loop is ignored while recording.
   */
  async startRecording() {
    if (!this.state.project) await this.newProject('My song', 48000);
    const p = this.state.project!;
    if (!this.engine || this.state.recording) return;
    this.previewPattern(false);
    if (this.state.playing) this.stop();
    const policy = (document as Document & { permissionsPolicy?: { allowsFeature(f: string): boolean }; featurePolicy?: { allowsFeature(f: string): boolean } });
    if ((policy.permissionsPolicy ?? policy.featurePolicy)?.allowsFeature('microphone') === false) {
      return this.toast('error', 'The microphone is not available in this window (the page that hosts SRI does not allow it). Open SRI on its own or run it on your computer to record.');
    }
    // Asking can reload the page (the claude.ai viewer does when you allow it): save first, come back to this project.
    await this.flushSave();
    ls.set('sri.micResume', p.id);
    try {
      await this.engine.startRecording();
      ls.set('sri.micResume', '');
    } catch (e) {
      ls.set('sri.micResume', '');
      const err = e as Error;
      const blocked = err.name === 'NotAllowedError' || err.name === 'SecurityError';
      const missing = err.name === 'NotFoundError' || err.name === 'OverconstrainedError';
      this.toast(
        'error',
        blocked
          ? 'Microphone access was refused or is not available here. Allow the microphone for this page (the browser asks, or use the icon in the address bar) and press Record again. In some places, such as the Claude mobile app, the microphone cannot be used: run SRI on your computer to record.'
          : missing
            ? 'No microphone was found. Connect one and try again.'
            : `The microphone could not start: ${err.message}`,
      );
      return;
    }
    const withPlayback = this.state.recordWithPlayback && tl.projectLength(p) > this.state.playhead;
    this.set({ recording: { since: Date.now(), withPlayback } });
    if (withPlayback) {
      this.engine.load({ ...p, loop: null }, this.decoded); // record straight through, no loop
      await this.engine.play(this.state.playhead);
      this.set({ playing: true });
    }
  }
  async stopRecording() {
    const p = this.state.project;
    if (!this.engine || !this.state.recording || !p) return;
    const take = await this.engine.stopRecording(); // before stopping playback: needs the transport timing
    const wasPlaying = this.state.playing;
    if (wasPlaying) this.stop();
    this.set({ recording: null });
    this.engine.load(p, this.decoded);
    const frames = take.channels[0]?.length ?? 0;
    if (frames < p.sampleRate * 0.1) return this.toast('info', 'The take was too short to keep.');
    try {
      const n = p.tracks.filter((t) => /^Vocal take \d+$/.test(t.name)).length + 1;
      const name = `Vocal take ${n}`;
      const wav = encodeWav(take.channels, p.sampleRate, { bitDepth: 32 });
      const r = await importFile(new File([wav], `${name}.wav`, { type: 'audio/wav' }), p.sampleRate);
      await db.putAsset({ id: r.asset.id, fileName: r.asset.fileName, bytes: r.bytes, sha256: r.asset.sha256 });
      this.decoded.set(r.asset.id, r.decoded);
      this.peaks.set(r.asset.id, computePeaks(r.decoded.channels));
      let next = tl.addAsset(this.state.project!, r.asset);
      const t = tl.addTrack(next, name);
      // Latency compensation can put the start before 0: trim that part off instead.
      const skip = Math.max(0, -take.startFrame);
      next = tl.addClipFromAsset(t.project, t.trackId, r.asset.id, Math.max(0, take.startFrame)).project;
      const clip = next.tracks.find((x) => x.id === t.trackId)!.clips[0];
      if (skip > 0 && skip < clip.length) next = tl.moveClip(tl.trimClip(next, clip.id, 'start', clip.start + skip), clip.id, 0);
      this.commit(next, { select: [clip.id] });
      let peak = 0;
      for (const ch of take.channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
      const quiet = peak < 0.01;
      this.toast(
        quiet || peak >= 0.99 ? 'error' : 'success',
        `${name}: ${fmtSec(frames / p.sampleRate)} recorded at ${p.sampleRate / 1000} kHz, 32-bit float, peak ${(20 * Math.log10(peak || 1e-9)).toFixed(1)} dBFS. ` +
          (quiet ? 'It is nearly silent: check the input level in your system sound settings. ' : '') +
          (peak >= 0.99 ? 'The input was too hot and may have clipped: lower the microphone level in your system sound settings and record again. ' : '') +
          (take.latencyMs ? `Moved ${take.latencyMs} ms earlier for estimated latency.` : ''),
      );
    } catch (e) {
      this.toast('error', `The take could not be saved: ${(e as Error).message}`);
    }
  }
  /** Peak mic level for the meter (0..1). */
  recordLevel() {
    return this.engine?.recordLevel() ?? 0;
  }

  // ---------- transport ----------
  async play() {
    if (!this.engine || !this.state.project) return;
    if (tl.projectLength(this.state.project) === 0) return this.toast('info', 'Import audio or add an instrument to play.');
    this.previewPattern(false);
    try {
      await this.engine.play(this.state.playhead);
      this.set({ playing: true });
    } catch (e) {
      this.toast('error', `Playback could not start: ${(e as Error).message}`);
    }
  }
  stop() {
    if (!this.engine) return;
    const wasPlaying = this.engine.playing;
    this.engine.stop();
    this.set(wasPlaying ? { playing: false, playhead: this.engine.position() } : { playing: false });
  }
  togglePlay() {
    if (this.state.recording) return void this.stopRecording();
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

  // ---------- instruments and patterns ----------
  /** Render pattern assets whose notes, instrument, tempo or metre changed. */
  private refreshPatternAudio(p: Project) {
    for (const a of p.assets) {
      if (a.derivation?.kind !== 'pattern') continue;
      const patId = a.derivation.patternId;
      const pat = p.patterns.find((x) => x.id === patId);
      if (!pat) continue;
      const key = JSON.stringify([pat.instrument, pat.bars, pat.stepsPerBeat, pat.notes, p.tempo, p.timeSignature, p.sampleRate]);
      if (this.patternKeys.get(a.id) === key && this.decoded.has(a.id)) continue;
      const channels = renderPattern(pat, p.tempo, p.timeSignature, p.sampleRate);
      const decoded: DecodedAsset = { channels, sampleRate: p.sampleRate };
      this.decoded.set(a.id, decoded);
      this.peaks.set(a.id, computePeaks(channels));
      this.patternKeys.set(a.id, key);
    }
  }

  /** New track playing a built-in instrument, optionally filled from a preset. Opens the note editor. */
  async addInstrumentTrack(instrumentId: string, presetId?: string) {
    if (!this.state.project) await this.newProject('My song', 48000);
    const p = this.state.project!;
    const preset = pt.PRESETS.find((x) => x.id === presetId);
    const r = pt.addPatternTrack(p, preset?.instrument ?? instrumentId, {
      at: this.state.playhead,
      bars: preset?.bars,
      notes: preset?.notes,
      name: preset?.name,
    });
    this.commit(r.project, { select: [r.clipId] });
    this.go('studio');
    this.openPattern(r.patternId);
  }
  /** Lay `count` copies of a clip end to end after it. */
  repeatClip(clipId: Id, count: number) {
    const p = this.state.project;
    if (!p) return;
    const r = pt.repeatClip(p, clipId, count);
    if (!r.clipIds.length) return this.toast('info', 'That track is locked.');
    this.commit(r.project, { select: r.clipIds });
  }
  openPattern(id: Id | null) {
    if (!id) this.previewPattern(false);
    this.set({ editingPattern: id });
  }
  /** Play one note of an instrument (piano keys, grid clicks). */
  previewNote(instrumentId: string, pitch: number, velocity = 0.85) {
    if (!this.engine || !this.state.project) return;
    const sr = this.state.project.sampleRate;
    const hold = instrument(instrumentId).kind === 'drums' ? 1 : Math.round(sr * 0.35);
    void this.engine.audition(renderNote(instrumentId, pitch, velocity, hold, sr));
  }
  /** Loop the open pattern on its own; edits are heard as they are made. */
  previewPattern(on: boolean) {
    const p = this.state.project;
    const id = this.state.editingPattern;
    const a = p && id ? pt.patternAsset(p, id) : undefined;
    const d = a && this.decoded.get(a.id);
    if (!on || !d) {
      this.engine?.stopAudition();
      if (this.state.patternPreview) this.set({ patternPreview: false });
      return;
    }
    if (this.state.playing) this.stop();
    void this.engine?.audition(d.channels, { loop: true });
    if (!this.state.patternPreview) this.set({ patternPreview: true });
  }
  previewStep(): number | null {
    const p = this.state.project;
    const pat = p?.patterns.find((x) => x.id === this.state.editingPattern);
    const pos = this.engine?.auditionPosition();
    if (!p || !pat || pos == null) return null;
    const stepFrames = ((60 / p.tempo) * (4 / p.timeSignature[1]) * p.sampleRate) / pat.stepsPerBeat;
    return Math.floor(pos / stepFrames);
  }

  // ---------- export ----------
  async exportWav(opts: { bitDepth: WavBitDepth; channels: 1 | 2; stems: boolean; scope: 'all' | 'loop' | 'range' }) {
    const p = this.state.project;
    if (!p) return;
    if (this.state.missingAssets.length) return this.toast('error', 'Some media is offline; relink or remove those clips before exporting.');
    let from = 0;
    let to = tl.projectLength(p);
    if (opts.scope === 'loop' && p.loop) [from, to] = [p.loop.start, p.loop.end];
    if (opts.scope === 'range' && this.state.range) [from, to] = [this.state.range.start, this.state.range.end];
    const groups = opts.stems ? p.tracks.map((t) => [t.id]) : [undefined];
    const files: { name: string; data: Uint8Array }[] = [];
    const records: ExportRecord[] = [];
    let clippedTotal = 0;
    for (const ids of groups) {
      // Stems ignore mute/solo and share the same start so they line up when re-imported.
      const src = opts.stems ? { ...p, tracks: p.tracks.map((t) => ({ ...t, solo: false, mute: false })) } : p;
      const r = renderProject(src, this.decoded, { trackIds: ids, outputChannels: opts.channels, from, to });
      const wav = new Uint8Array(encodeWav(r.channels, r.sampleRate, { bitDepth: opts.bitDepth }));
      const suffix = opts.stems ? `_${p.tracks.find((t) => t.id === ids![0])!.name}` : '';
      const name = `${p.name}${suffix}_${r.sampleRate / 1000}k_${opts.bitDepth}${opts.bitDepth === 32 ? 'f' : ''}.wav`.replace(/[\\/:*?"<>|]/g, '_');
      files.push({ name, data: wav });
      if (opts.bitDepth !== 32) clippedTotal += r.clippedSamples;
      records.push({
        id: tl.newId('exp'),
        projectId: p.id,
        projectName: p.name,
        fileName: name,
        format: 'wav',
        sampleRate: r.sampleRate,
        bitDepth: opts.bitDepth,
        frames: r.channels[0].length,
        bytes: wav.byteLength,
        peak: r.peak,
        clippedSamples: r.clippedSamples,
        createdAt: new Date().toISOString(),
      });
    }
    const notes = opts.stems ? separationNotes(p, p.tracks.map((t) => t.id)) : null;
    if (notes) files.push({ name: 'SEPARATION-NOTES.txt', data: new TextEncoder().encode(notes) });
    const label = await saveFiles(files, `${p.name.replace(/[\\/:*?"<>|]/g, '_')}_${opts.stems ? 'stems' : 'mix'}`);
    for (const rec of records) await db.addExport(rec);
    if (clippedTotal > 0) this.toast('error', `${clippedTotal} samples went over 0 dBFS and were clipped. Lower the track gain or export 32-bit float.`);
    const pk = Math.max(...records.map((x) => x.peak));
    this.toast('success', `Exported ${label} · peak ${(20 * Math.log10(pk || 1e-9)).toFixed(1)} dBFS`);
    await this.refreshLibrary();
  }

  async exportManifest() {
    const p = this.state.project;
    if (!p) return;
    try {
      const name = await saveFiles([{ name: `${p.name}.sri-project.json`, data: new TextEncoder().encode(JSON.stringify(p, null, 2)) }], p.name);
      this.toast('success', `Saved ${name}`);
    } catch (e) {
      this.toast('error', (e as Error).message);
    }
  }
}

export const session = new Session();
// Development builds only: lets the end-to-end tests read playback state.
if (import.meta.env.DEV) (globalThis as unknown as { __sriSession: Session }).__sriSession = session;

export function useSession(): State {
  return useSyncExternalStore(session.subscribe, () => session.state);
}

function fmtSec(sec: number) {
  const m = Math.floor(sec / 60);
  return `${m}:${(sec - m * 60).toFixed(1).padStart(4, '0')}`;
}
