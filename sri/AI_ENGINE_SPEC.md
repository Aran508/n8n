# SRI AI Engine Specification

## Three separate capabilities
| Capability | Output | Example |
|---|---|---|
| **Classification** (multi-label) | instruments present in a window, with probability | violin 0.91, piano 0.74 |
| **Temporal detection** | events `(instrument, start, end, confidence)` | Violin 00:40.2–00:48.0 (0.82) |
| **Source separation** | audio stems | vocals.wav, drums.wav … |

Detection does not imply separation. The UI says so wherever both appear: "Violin detected · no dedicated separation model, so the extracted audio may contain other instruments."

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
