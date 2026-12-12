/**
 * Audio engine boundary. The UI talks only to this interface.
 *
 * Phase 1 ships `WebAudioDevEngine`, a development engine running in the
 * webview. It is NOT the production engine: the native C++/JUCE engine
 * (AUDIO_ENGINE_SPEC.md) will implement this same interface over Tauri IPC,
 * with device selection, ASIO/WASAPI, buffer-size control and a real-time-safe
 * audio thread. Keep UI code free of Web Audio specifics.
 */
import { audibleTracks, projectLength } from '../core/timeline';
import { balanceGains, panGains, type DecodedAsset } from '../core/render';
import type { Id, Project } from '../core/types';

export interface AudioEngine {
  readonly name: string;
  readonly sampleRate: number;
  load(project: Project, assets: Map<Id, DecodedAsset>): void;
  play(fromFrame: number): Promise<void>;
  stop(): void;
  readonly playing: boolean;
  /** Current playhead in project frames. */
  position(): number;
  /** Peak levels since last call, per channel (L, R). */
  meter(): [number, number];
  dispose(): void;
}

export class WebAudioDevEngine implements AudioEngine {
  readonly name = 'Web Audio development engine';
  private ctx: AudioContext;
  private project?: Project;
  private assets = new Map<Id, DecodedAsset>();
  private buffers = new Map<Id, AudioBuffer>();
  private sources: AudioBufferSourceNode[] = [];
  private master: GainNode;
  private analysers: [AnalyserNode, AnalyserNode];
  private startCtxTime = 0;
  private startFrame = 0;
  private _playing = false;
  private onEnded?: () => void;

  constructor(readonly sampleRate: number, onEnded?: () => void) {
    this.ctx = new AudioContext({ sampleRate, latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    const split = this.ctx.createChannelSplitter(2);
    this.analysers = [this.ctx.createAnalyser(), this.ctx.createAnalyser()];
    this.analysers.forEach((a) => (a.fftSize = 2048));
    this.master.connect(this.ctx.destination);
    this.master.connect(split);
    split.connect(this.analysers[0], 0);
    split.connect(this.analysers[1], 1);
    this.onEnded = onEnded;
  }

  get playing() {
    return this._playing;
  }

  load(project: Project, assets: Map<Id, DecodedAsset>): void {
    this.project = project;
    for (const [id, a] of assets) {
      if (this.assets.get(id) === a && this.buffers.has(id)) continue;
      this.assets.set(id, a);
      const b = this.ctx.createBuffer(a.channels.length, a.channels[0].length, a.sampleRate);
      a.channels.forEach((ch, i) => b.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
      this.buffers.set(id, b);
    }
    if (this._playing) {
      // Re-schedule so edits during playback are heard immediately.
      const pos = this.position();
      this.stopSources();
      this.schedule(pos);
    }
  }

  async play(fromFrame: number): Promise<void> {
    if (!this.project) return;
    await this.ctx.resume();
    this.stopSources();
    this.schedule(fromFrame);
    this._playing = true;
  }

  private schedule(fromFrame: number) {
    const p = this.project!;
    const sr = this.sampleRate;
    const t0 = this.ctx.currentTime + 0.03;
    this.startCtxTime = t0;
    this.startFrame = fromFrame;
    const end = projectLength(p);
    for (const track of audibleTracks(p)) {
      const [pl, pr] = panGains(track.pan);
      const [bl, br] = balanceGains(track.pan);
      for (const clip of track.clips) {
        const buf = this.buffers.get(clip.assetId);
        if (!buf) continue;
        const clipEnd = clip.start + clip.length;
        if (clipEnd <= fromFrame) continue;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const gain = this.ctx.createGain();
        gain.gain.value = track.gain * clip.gain;
        const split = this.ctx.createChannelSplitter(2);
        const merge = this.ctx.createChannelMerger(2);
        const gl = this.ctx.createGain();
        const gr = this.ctx.createGain();
        const mono = buf.numberOfChannels === 1;
        gl.gain.value = mono ? pl : bl;
        gr.gain.value = mono ? pr : br;
        src.connect(gain);
        gain.connect(split);
        split.connect(gl, 0);
        split.connect(gr, mono ? 0 : 1);
        gl.connect(merge, 0, 0);
        gr.connect(merge, 0, 1);
        merge.connect(this.master);
        const skip = Math.max(0, fromFrame - clip.start);
        const when = t0 + Math.max(0, clip.start - fromFrame) / sr;
        src.start(when, (clip.sourceOffset + skip) / sr, (clip.length - skip) / sr);
        this.sources.push(src);
      }
    }
    // End-of-project detection.
    const remaining = Math.max(0, end - fromFrame) / sr;
    const sentinel = this.ctx.createBufferSource();
    sentinel.buffer = this.ctx.createBuffer(1, 1, sr);
    sentinel.connect(this.ctx.destination);
    sentinel.onended = () => {
      if (this._playing && this.sources.includes(sentinel)) {
        this._playing = false;
        this.stopSources();
        this.onEnded?.();
      }
    };
    sentinel.start(t0 + remaining);
    this.sources.push(sentinel);
  }

  private stopSources() {
    const s = this.sources;
    this.sources = [];
    for (const n of s) {
      n.onended = null;
      try {
        n.stop();
      } catch {
        /* not started */
      }
      n.disconnect();
    }
  }

  stop(): void {
    this.startFrame = this.position();
    this._playing = false;
    this.stopSources();
  }

  position(): number {
    if (!this._playing) return this.startFrame;
    return Math.max(this.startFrame, this.startFrame + Math.round((this.ctx.currentTime - this.startCtxTime) * this.sampleRate));
  }

  seek(frame: number) {
    this.startFrame = frame;
  }

  meter(): [number, number] {
    const buf = new Float32Array(2048);
    return this.analysers.map((a) => {
      a.getFloatTimeDomainData(buf);
      let m = 0;
      for (const v of buf) m = Math.max(m, Math.abs(v));
      return m;
    }) as [number, number];
  }

  dispose(): void {
    this.stopSources();
    void this.ctx.close();
  }
}
