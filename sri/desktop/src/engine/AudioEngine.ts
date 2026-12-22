/**
 * Audio engine boundary. The UI talks only to this interface.
 *
 * Phase 1–2 ship `WebAudioDevEngine`, a development engine running in the
 * webview. It is NOT the production engine: the native C++/JUCE engine
 * (AUDIO_ENGINE_SPEC.md) will implement this same interface over Tauri IPC,
 * with device selection, ASIO/WASAPI, buffer-size control and a real-time-safe
 * audio thread. Keep UI code free of Web Audio specifics.
 */
import { audibleTracks, projectLength } from '../core/timeline';
import { balanceGains, panGains, type DecodedAsset } from '../core/render';
import type { Clip, Id, Project } from '../core/types';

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
  /**
   * Preview audio outside the timeline (instrument notes, a pattern loop),
   * mixed into the master output. With `loop`, calling it again while the
   * loop plays swaps the audio in at the same position, so edits are heard
   * without a restart.
   */
  audition(channels: Float32Array[], opts?: { loop?: boolean }): Promise<void>;
  stopAudition(): void;
  /** Position inside the looping preview (frames), or null when none plays. */
  auditionPosition(): number | null;
  /**
   * Open the microphone (the browser asks for permission) and capture its
   * samples at the project rate, unprocessed (no echo cancellation, noise
   * suppression or auto gain). Capture runs alongside playback.
   */
  startRecording(): Promise<void>;
  /** Peak input level since the last call (0..1). */
  recordLevel(): number;
  readonly recording: boolean;
  /**
   * Stop capturing and close the microphone. `startFrame` is the timeline frame
   * of the first returned sample, already moved earlier by the estimated
   * input + output latency, so a take sung along to playback lines up.
   */
  stopRecording(): Promise<{ channels: Float32Array[]; startFrame: number; latencyMs: number }>;
  dispose(): void;
}

/** A contiguous stretch of timeline scheduled at a context time. */
interface Segment {
  ctxStart: number;
  from: number;
  to: number;
}

const LOOKAHEAD = 1.0; // seconds: schedule the next loop pass this early

export class WebAudioDevEngine implements AudioEngine {
  readonly name = 'Web Audio development engine';
  private ctx: AudioContext;
  private project?: Project;
  private buffers = new Map<Id, AudioBuffer>();
  private assetRefs = new Map<Id, DecodedAsset>();
  private nodes: AudioScheduledSourceNode[] = [];
  private master: GainNode;
  private analysers: [AnalyserNode, AnalyserNode];
  private segments: Segment[] = [];
  private startFrame = 0;
  private _playing = false;
  private timer?: number;
  private onEnded?: () => void;

  constructor(
    readonly sampleRate: number,
    onEnded?: () => void,
  ) {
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
      if (this.assetRefs.get(id) === a && this.buffers.has(id)) continue;
      this.assetRefs.set(id, a);
      const b = this.ctx.createBuffer(a.channels.length, a.channels[0].length, a.sampleRate);
      a.channels.forEach((ch, i) => b.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
      this.buffers.set(id, b);
    }
    if (this._playing) {
      // Re-schedule so edits during playback are heard immediately.
      const pos = this.position();
      this.halt();
      this.begin(pos);
    }
  }

  async play(fromFrame: number): Promise<void> {
    if (!this.project) return;
    await this.ctx.resume();
    this.halt();
    this.begin(fromFrame);
  }

  private activeLoop() {
    const l = this.project?.loop;
    return l && l.enabled && l.end > l.start ? l : null;
  }

  private begin(fromFrame: number) {
    this._playing = true;
    this.startFrame = fromFrame;
    const t0 = this.ctx.currentTime + 0.03;
    const loop = this.activeLoop();
    if (loop && fromFrame < loop.end) {
      this.scheduleRange(fromFrame, loop.end, t0);
      this.pump();
    } else {
      const end = projectLength(this.project!);
      this.scheduleRange(fromFrame, Math.max(fromFrame, end), t0);
      this.scheduleEnd(t0 + Math.max(0, end - fromFrame) / this.sampleRate);
    }
  }

  /** Keep looping: schedule the next pass when the current one is about to end. */
  private pump = () => {
    if (!this._playing) return;
    const loop = this.activeLoop();
    const last = this.segments[this.segments.length - 1];
    if (!loop || !last) return;
    const lastEnd = last.ctxStart + (last.to - last.from) / this.sampleRate;
    if (lastEnd - this.ctx.currentTime < LOOKAHEAD) this.scheduleRange(loop.start, loop.end, lastEnd);
    // Drop finished segments, keep the list short.
    this.segments = this.segments.filter((s) => s.ctxStart + (s.to - s.from) / this.sampleRate > this.ctx.currentTime - 1);
    this.timer = window.setTimeout(this.pump, 200);
  };

  private scheduleEnd(at: number) {
    const sentinel = this.ctx.createConstantSource();
    sentinel.offset.value = 0;
    sentinel.connect(this.master);
    sentinel.onended = () => {
      if (this._playing && this.nodes.includes(sentinel)) {
        this.startFrame = this.position();
        this._playing = false;
        this.halt();
        this.onEnded?.();
      }
    };
    sentinel.start();
    sentinel.stop(at);
    this.nodes.push(sentinel);
  }

  /** Schedule timeline frames [from, to) to start sounding at context time `when`. */
  private scheduleRange(from: number, to: number, when: number) {
    const p = this.project!;
    const sr = this.sampleRate;
    this.segments.push({ ctxStart: when, from, to });
    for (const track of audibleTracks(p)) {
      const [pl, pr] = panGains(track.pan);
      const [bl, br] = balanceGains(track.pan);
      for (const clip of track.clips) {
        const buf = this.buffers.get(clip.assetId);
        if (!buf) continue;
        const cs = Math.max(clip.start, from);
        const ce = Math.min(clip.start + clip.length, to);
        if (ce <= cs) continue;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const gain = this.ctx.createGain();
        const g = track.gain * clip.gain;
        const at = when + (cs - from) / sr;
        this.automateFades(gain.gain, clip, g, cs, ce, at);
        const mono = buf.numberOfChannels === 1;
        const split = this.ctx.createChannelSplitter(2);
        const merge = this.ctx.createChannelMerger(2);
        const gl = this.ctx.createGain();
        const gr = this.ctx.createGain();
        gl.gain.value = mono ? pl : bl;
        gr.gain.value = mono ? pr : br;
        src.connect(gain);
        gain.connect(split);
        split.connect(gl, 0);
        split.connect(gr, mono ? 0 : 1);
        gl.connect(merge, 0, 0);
        gr.connect(merge, 0, 1);
        merge.connect(this.master);
        src.start(at, (clip.sourceOffset + (cs - clip.start)) / sr, (ce - cs) / sr);
        this.nodes.push(src);
      }
    }
  }

  /** Linear fades matching core/timeline.fadeGain, for the part [cs, ce) starting at ctx time `at`. */
  private automateFades(param: AudioParam, c: Clip, g: number, cs: number, ce: number, at: number) {
    const sr = this.sampleRate;
    const fg = (f: number) => {
      const i = f - c.start;
      let v = 1;
      if (c.fadeIn > 0 && i < c.fadeIn) v = i / c.fadeIn;
      if (c.fadeOut > 0 && c.length - i <= c.fadeOut) v = Math.min(v, (c.length - i) / c.fadeOut);
      return v * g;
    };
    const t = (f: number) => at + (f - cs) / sr;
    param.setValueAtTime(fg(cs), at);
    const inEnd = c.start + c.fadeIn;
    const outStart = c.start + c.length - c.fadeOut;
    if (c.fadeIn > 0 && cs < inEnd && inEnd <= ce) param.linearRampToValueAtTime(fg(inEnd), t(inEnd));
    if (c.fadeOut > 0) {
      if (outStart > cs && outStart < ce) param.setValueAtTime(fg(outStart), t(outStart));
      if (ce > Math.max(cs, outStart)) param.linearRampToValueAtTime(fg(ce), t(ce));
    }
  }

  private halt() {
    window.clearTimeout(this.timer);
    const n = this.nodes;
    this.nodes = [];
    this.segments = [];
    for (const node of n) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        /* not started */
      }
      node.disconnect();
    }
  }

  stop(): void {
    this.startFrame = this.position();
    this._playing = false;
    this.halt();
  }

  position(): number {
    if (!this._playing) return this.startFrame;
    const now = this.ctx.currentTime;
    let pos = this.startFrame;
    for (const s of this.segments) {
      if (now >= s.ctxStart) pos = Math.min(s.to, s.from + Math.round((now - s.ctxStart) * this.sampleRate));
    }
    return pos;
  }

  seek(frame: number) {
    this.startFrame = frame;
  }

  private aud?: { src: AudioBufferSourceNode; t0: number; frames: number; loop: boolean };
  private oneShots: AudioBufferSourceNode[] = [];

  async audition(channels: Float32Array[], opts: { loop?: boolean } = {}): Promise<void> {
    await this.ctx.resume();
    const frames = channels[0]?.length ?? 0;
    if (!frames) return;
    const buf = this.ctx.createBuffer(channels.length, frames, this.sampleRate);
    channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.master);
    const now = this.ctx.currentTime;
    if (!opts.loop) {
      // One-shot (a note preview): let a few overlap, like playing a keyboard.
      src.start(now);
      this.oneShots.push(src);
      src.onended = () => (this.oneShots = this.oneShots.filter((x) => x !== src));
      if (this.oneShots.length > 8) this.oneShots.shift()!.stop();
      return;
    }
    src.loop = true;
    let offset = 0;
    let t0 = now + 0.02;
    if (this.aud?.loop) {
      // Swap in at the same place in the loop (the length may have changed).
      offset = (((now - this.aud.t0) * this.sampleRate) % this.aud.frames) % frames;
      t0 = now - offset / this.sampleRate;
      this.aud.src.stop(now + 0.005);
      src.start(now + 0.005, offset / this.sampleRate + 0.005);
    } else {
      this.stopAudition();
      src.start(t0);
    }
    this.aud = { src, t0, frames, loop: true };
  }

  stopAudition(): void {
    if (this.aud) {
      try {
        this.aud.src.stop();
      } catch {
        /* not started */
      }
      this.aud.src.disconnect();
    }
    this.aud = undefined;
  }

  auditionPosition(): number | null {
    if (!this.aud) return null;
    return Math.max(0, Math.floor(((this.ctx.currentTime - this.aud.t0) * this.sampleRate) % this.aud.frames));
  }

  private rec?: {
    stream: MediaStream;
    src: MediaStreamAudioSourceNode;
    proc: ScriptProcessorNode;
    sink: GainNode;
    chunks: Float32Array[][];
    firstTime: number | null;
    channels: number;
    peak: number;
  };

  get recording() {
    return !!this.rec;
  }

  async startRecording(): Promise<void> {
    if (this.rec) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not offer microphone access here.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 1 } },
    });
    await this.ctx.resume();
    const src = this.ctx.createMediaStreamSource(stream);
    const channels = Math.min(2, Math.max(1, src.channelCount));
    // ScriptProcessorNode is deprecated but works in every browser and in
    // sandboxed frames without loading a worklet module. The native engine
    // records on its own audio thread instead.
    const proc = this.ctx.createScriptProcessor(4096, channels, channels);
    const sink = this.ctx.createGain();
    sink.gain.value = 0; // keeps the processor running without echoing the mic to the speakers
    const rec = { stream, src, proc, sink, chunks: [] as Float32Array[][], firstTime: null as number | null, channels, peak: 0 };
    proc.onaudioprocess = (e) => {
      const n = e.inputBuffer.length;
      if (rec.firstTime === null) rec.firstTime = this.ctx.currentTime - n / this.sampleRate;
      const chunk: Float32Array[] = [];
      for (let c = 0; c < channels; c++) {
        const d = new Float32Array(e.inputBuffer.getChannelData(Math.min(c, e.inputBuffer.numberOfChannels - 1)));
        for (let i = 0; i < d.length; i++) rec.peak = Math.max(rec.peak, Math.abs(d[i]));
        chunk.push(d);
      }
      rec.chunks.push(chunk);
    };
    src.connect(proc);
    proc.connect(sink);
    sink.connect(this.ctx.destination);
    this.rec = rec;
  }

  recordLevel(): number {
    if (!this.rec) return 0;
    const p = this.rec.peak;
    this.rec.peak = 0;
    return p;
  }

  async stopRecording(): Promise<{ channels: Float32Array[]; startFrame: number; latencyMs: number }> {
    const rec = this.rec;
    if (!rec) return { channels: [], startFrame: 0, latencyMs: 0 };
    this.rec = undefined;
    rec.proc.onaudioprocess = null;
    rec.src.disconnect();
    rec.proc.disconnect();
    rec.sink.disconnect();
    const inputLatency = (rec.stream.getAudioTracks()[0]?.getSettings() as { latency?: number })?.latency ?? 0;
    rec.stream.getTracks().forEach((t) => t.stop());
    const total = rec.chunks.reduce((a, c) => a + c[0].length, 0);
    const channels = Array.from({ length: rec.channels }, () => new Float32Array(total));
    let o = 0;
    for (const c of rec.chunks) {
      channels.forEach((ch, i) => ch.set(c[i], o));
      o += c[0].length;
    }
    const outputLatency = (this.ctx.baseLatency || 0) + ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency || 0);
    const latency = inputLatency + outputLatency;
    const t = rec.firstTime ?? this.ctx.currentTime;
    const start = this.frameAtTime(t) - Math.round(latency * this.sampleRate);
    return { channels, startFrame: start, latencyMs: Math.round(latency * 1000) };
  }

  /** Timeline frame that was sounding at context time `t` (the playhead when stopped). */
  private frameAtTime(t: number): number {
    const first = this.segments[0];
    if (!first) return this.startFrame;
    // Before playback started (the mic opens first): count back from the first segment.
    let pos = first.from - Math.round((first.ctxStart - t) * this.sampleRate);
    for (const s of this.segments) if (t >= s.ctxStart) pos = s.from + Math.round((t - s.ctxStart) * this.sampleRate);
    return pos;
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
    this.halt();
    this.stopAudition();
    this.rec?.stream.getTracks().forEach((t) => t.stop());
    void this.ctx.close();
  }
}
