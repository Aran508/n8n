# SRI AI worker

Local, open-source stem separation for SRI. It runs on your computer, listens only on `127.0.0.1`, and never sends audio anywhere.

Setup and run: see the "AI worker" section of `../README.md`. Design: `../AI_ENGINE_SPEC.md` and `../docs/adr/0005-local-ai-worker-and-manifest-v3.md`.

```
sri_ai/
  server.py    HTTP API (FastAPI)        jobs.py      background job queue
  models.py    model registry + router   separate.py  pipeline, validation, quality estimate
  wavio.py     WAV read/write (numpy)    evaluate.py  SDR evaluation (MUSDB18-HQ or synthetic)
  synth.py     synthetic songs with known stems (tests and proxy checks only)
tests/         pytest; `-m "not model"` skips the one test that runs the real model
reports/       evaluation reports, one per model version and dataset
```

Settings (environment variables): `SRI_AI_PORT` (8765), `SRI_AI_THREADS` (half the cores), `SRI_AI_TOKEN` (off), `SRI_AI_ORIGINS` (SRI's own origins).

Model weights are downloaded by Demucs on first use into the PyTorch cache (`~/.cache/torch/hub/checkpoints`). Licence status of each model is listed in `sri_ai/models.py` and shown in the app. htdemucs is marked "needs review" for commercial use.
