# SRI AI Engine Specification

## Three separate capabilities
| Capability | Output | Example |
|---|---|---|
| **Classification** (multi-label) | instruments present in a window, with probability | violin 0.91, piano 0.74 |
| **Temporal detection** | events `(instrument, start, end, confidence)` | Violin 00:40.2–00:48.0 (0.82) |
| **Source separation** | audio stems | vocals.wav, drums.wav … |

Detection does not imply separation. The UI says so wherever both appear: "Violin detected · no dedicated separation model, so the extracted audio may contain other instruments."

## Implemented in Phase 3 (experimental)
| Piece | Where | Notes |
|---|---|---|
| Worker process | `ai/sri_ai/server.py` | `python -m sri_ai.server`, 127.0.0.1:8765. Endpoints: `GET /v1/health`, `GET /v1/models`, `POST /v1/jobs?stems=…` (body: WAV), `GET /v1/jobs/{id}`, `POST /v1/jobs/{id}/cancel`, `GET /v1/jobs/{id}/stems/{name}`, `DELETE /v1/jobs/{id}` |
| Registry + router | `ai/sri_ai/models.py` | htdemucs (drums, bass, other, vocals) plus derived *instrumental* = drums + bass + other. Unknown targets are refused with a message |
| Pipeline | `ai/sri_ai/separate.py` | any rate and channel count in, converted with a Kaiser-windowed sinc resampler to 44.1 kHz stereo and back. Outputs are NaN-checked and exactly the input length |
| Job queue | `ai/sri_ai/jobs.py` | one inference at a time on a dedicated thread. States queued, running, succeeded, failed, cancelled. Progress counts finished model segments. Cancel is checked at every segment |
| Quality estimate | `separate.assess` | per stem: level, share of the mix, near-silent flag, and the reconstruction residual of all stems. A coarse rating (good, fair, poor, silent) labelled as an estimate |
| Evaluation | `ai/sri_ai/evaluate.py` | plain SDR, median of 1 s frames, on MUSDB18-HQ (`--musdb`) or synthetic songs (`--synthetic`). Reports go in `ai/reports/` |
| App side | `desktop/src/ai/client.ts`, `state/ai.ts`, `core/separation.ts`, `pages/AiTools.tsx` | see ARCHITECTURE.md |
| Built-in engine (default) | `desktop/src/ai/browserSeparator.ts`, `ai/demucs.worker.ts`, `core/demucsDsp.ts` | ADR 0006. The htdemucs network as ONNX (`ai/sri_ai/export_onnx.py`, float16 weights) in ONNX Runtime Web, in `min(3, cores/2)` Web Workers. STFT/iSTFT, segments with triangle cross-fade (overlap 0.25, `shifts=0`), normalisation and torchaudio-equivalent resampling in TypeScript, tested against PyTorch. The model ships with the app as SHA-256-checked JSON parts |

Transport deviation: until the Tauri shell exists, audio travels in the HTTP body instead of as file paths (ADR 0005).

Known result: on synthetic songs htdemucs separates drums (about 15 dB SDR) and bass (about 6 dB), but does not treat a formant-synthesised voice as singing. Vocal quality must be judged on real recordings (MUSDB18-HQ); that gate is still open.

## Process architecture
- A separate **Python worker** process (PyTorch for development, ONNX Runtime for shipping). It talks to the Rust host over localhost (FastAPI, bound to 127.0.0.1 with a random port and token) or stdio JSON-RPC.
- **Job queue** (`ai_jobs` table): queued → running → succeeded/failed/cancelled. Progress is reported per chunk. Cancellation is cooperative, between chunks. A crashed worker is restarted, and the job is marked failed with its log.
- Audio goes to the worker as file paths into the project folder, not over the socket. Outputs are written to `stems/` as float32 WAV and hashed.
- **Device selection:** CUDA (NVIDIA) if present, DirectML as a later option, CPU fallback. Chunked inference with overlap-add keeps memory below 4 GB on CPU. A user setting limits threads so playback keeps headroom.
- The worker runs at below-normal OS priority and never shares a thread with the audio engine.

## Model routing
`router(request{targets, quality_pref, device}) → model_version`
- Requests for 4 stems (vocals/drums/bass/other) go to the Demucs-family (htdemucs) candidate.
- Vocal/instrumental at high quality goes to a BS-RoFormer or Mel-RoFormer candidate (check weight licences).
- Instrument-specific targets (violin, piano, guitar, flute…) go to instrument-conditioned or query-based models where evaluated. Otherwise the router returns *unsupported*, and the UI offers the closest stem (for example "other") with an explicit warning.
- Each model version records its sha256, licence, `commercial_ok`, and benchmark metrics (SDR/SI-SDR per stem).

## Candidates to evaluate (licences must be verified before shipping)
| Model | Task | Notes |
|---|---|---|
| Demucs v4 (htdemucs) | 4/6-stem separation | Code MIT. Check the weights' terms |
| BS-RoFormer / Mel-RoFormer | vocal & multi-stem | Several community weights are research-only. Verify each |
| PANNs / BEATs / AST-family | tagging/classification | Check the AudioSet-derived licensing |
| Frame-level SED (e.g. CRNN on OpenMIC / MedleyDB / Slakh labels) | temporal detection | Training data licences vary (some CC BY-NC) |
| Basic Pitch | audio → MIDI | Apache-2.0, useful later |

## Quality & honesty
- Each stem gets a quality estimate (for example, the energy of residual leakage between stems and a reference-free proxy score), shown as Good / Fair / Poor with an explanation.
- No result is shown until a real model has produced it. No mock outputs in production builds.
- Confidence thresholds are configurable. Events below the threshold are hidden by default or shown as "uncertain".

## Privacy
Processing is local by default. Cloud execution (future) requires opt-in for each project and each job, shows what will be uploaded, and deletes the upload after processing.

## Evaluation
MUSDB18-HQ test subset for 4-stem SDR. An internal labelled set for instrument events (event-based F1 with a ±200 ms collar). Results are stored per `model_versions` row and gate model upgrades.
