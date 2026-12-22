# SRI Audio Engine Specification

## Interface (shared with the Phase 1 dev engine)
`desktop/src/engine/AudioEngine.ts`: `load(project, assets)`, `play(fromFrame)`, `stop()`, `position()`, `meter()`, `audition()`, `startRecording()`, `recordLevel()`, `stopRecording()`, `dispose()`. Recording returns the captured samples and the timeline frame of the first one, moved earlier by the reported input + output latency; the browser engine captures with a ScriptProcessorNode (works in sandboxed frames; the native engine records on its audio thread). The native engine implements the same contract over Tauri IPC. Commands are sent through a lock-free SPSC queue, and telemetry (position, meters) comes back on another.

## Native engine (C++17/20, JUCE)
- **Process model:** a sidecar process (`sri-audio`) or a dynamic library loaded by the Tauri Rust host. A sidecar isolates crashes and licence scope (see ADR-0003).
- **Device layer:** JUCE `AudioDeviceManager`. Windows: WASAPI shared/exclusive (default), ASIO only after the Steinberg licence. macOS: Core Audio. Android: Oboe (AAudio/OpenSL).
- **Settings:** device, sample rate (44.1–192 kHz as the device allows), buffer size (32–4096), input channels. Settings persist per device.
- **Internal format:** 32-bit float, planar, at the project sample rate. Device-rate conversion uses a high-quality resampler (r8brain-free or libsamplerate, licence review). Resampling must be explicit and logged.

## Real-time rules (enforced by review and tests)
On the audio callback thread: no `new`/`malloc`, no locks (except try-lock with a fallback), no file or network I/O, no logging, no exceptions, no unbounded loops, no AI. Disk streaming runs on a reader thread with ring buffers sized to at least 2 s and prefetch on seek. Graph changes are prepared off-thread and swapped atomically (RCU-style). Old graphs are freed off-thread.

## Graph
`Clip readers → Track strip (clip gain, track gain, pan, inserts, sends) → Buses → Master (limiter optional, never forced) → Device`
- Gain changes are smoothed (≥ 5 ms linear ramp) so they never click.
- Pan: equal-power (−3 dB) for mono sources and a balance law for stereo sources, exactly as in `core/render.ts`.
- Sample-accurate clip boundaries, with optional fades (default 0; a 1 ms micro-fade avoids clicks when the user enables it).

## Metering
Per track and master: sample peak, RMS (300 ms), and true peak (4× oversampled, ITU-R BS.1770). Clip indicator latches until reset. LUFS on master (Phase 6).

## Offline render
Uses the same graph without the device. Faster than real time, deterministic. **It must null against `renderProject` (TS reference) to −120 dBFS** for projects without FX.

## Headroom & quality claims
Float processing never clips internally. Clipping happens only at integer export or at the device, and it is detected and reported. Marketing must not claim that float processing improves the source audio.

## Performance targets (16 GB, mid-range 4-core CPU)
- 64 stereo tracks at 48 kHz / 256 samples with < 40 % DSP load (no FX).
- Round-trip latency reported to the user. Target < 12 ms with WASAPI exclusive at 128 samples.
- Zero dropouts in a 2-hour soak test while an AI job runs.
