# ADR 0005: Local AI worker over HTTP, Demucs v4 first, manifest v3

Status: accepted (Phase 3)

## Context
Phase 3 needs real source separation that never blocks playback, works without paid APIs, and keeps the original recording untouched. The final desktop app will be Tauri (with a project folder on disk), but today the app runs in a browser, which cannot pass file paths to another process. AI_ENGINE_SPEC.md planned "file paths into the project folder" plus a token-protected localhost socket.

## Decision
1. **Process.** The AI engine is a separate Python process (`sri/ai`, FastAPI + PyTorch) bound to `127.0.0.1`. It refuses requests whose `Host` header is not local (DNS-rebinding protection), allows CORS only for SRI's own origins, supports a shared token (`SRI_AI_TOKEN`, header `X-SRI-Token`), runs at lower OS priority and uses half the CPU cores by default.
2. **Transport (deviation, temporary).** Until the Tauri shell exists, the app sends the clip's audio in the request body as 32-bit float WAV and downloads the stems the same way. Nothing is lost on the way (float32 both ways). With Tauri, this switches to file paths in the project folder as the spec describes; the job API stays the same.
3. **Model.** Demucs v4 `htdemucs` (code MIT; weights published with the repository) is the first model. Demucs is installed with `--no-deps` so that its optional `lameenc` (LGPL MP3 encoder) and Hugging Face client are not pulled in. The model registry (`sri_ai/models.py`) records version, weights hash prefix, licences, `commercial_ok` ("review" for htdemucs: the training data includes MUSDB18, which is licensed for non-commercial research) and is the only place a model is added.
4. **Honesty rules in code.** Stems are only added after the worker reports success and each stem passes NaN, length and sample-rate checks. Quality is a reference-free estimate (reconstruction residual, near-silent detection) and is labelled as such; SDR is measured offline with `sri_ai.evaluate`. Requests the installed models cannot serve (such as violin) are refused with a message pointing to Phase 5. Test stand-in models exist only under `ai/tests/`.
5. **Manifest v3.** Assets may carry an optional `derivation` (source asset, exact source region, stem, model, version, job id, quality estimate). Migration v2 → v3 changes nothing. Implemented in TypeScript and Rust with a shared fixture (`core/fixtures/ts-manifest-v3.json`).

## Consequences
- Separation works only when the worker runs on the same computer; the hosted web preview shows it as not connected. The Tauri shell will start and stop the worker.
- Whole clips are held in memory in the worker (about 10 MB per minute of stereo audio, plus the model's working memory). Hour-long files need the file-path transport and streaming (planned).
- Before commercial release: a licence review of the htdemucs weights and their training data, or a replacement model trained on licensed data.
