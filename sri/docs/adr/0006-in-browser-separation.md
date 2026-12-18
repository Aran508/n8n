# ADR 0006: Built-in separation in the browser (ONNX Runtime Web)

Status: accepted (Phase 3)

## Context
ADR 0005 made separation depend on a Python worker that the user installs and starts. Users of the hosted app could not separate at all, and the owner asked for separation that works with one press of a button, with the model already part of the app and no `npm run dev` or install step.

## Decision
1. **Default engine: in the browser.** HTDemucs v4 (`htdemucs`, the same weights as the worker) is converted to ONNX and runs with ONNX Runtime Web (MIT, `onnxruntime-web` 1.31.1, WebAssembly backend) inside Web Workers. The Python worker stays as an optional engine ("Local AI worker") for speed and GPUs. The choice is stored per browser (`sri.aiEngine`).
2. **What is in the ONNX graph.** Only the network. The STFT, inverse STFT, segmenting, cross-fade, normalisation and resampling are TypeScript in `desktop/src/core/demucsDsp.ts`, because ONNX has no portable complex STFT. They reproduce demucs `_spec`/`_ispec`, `apply_model(split=True, overlap=0.25)` and torchaudio's Kaiser-sinc `resample` and are unit-tested against values computed by PyTorch (`ai/sri_ai/dsp_fixtures.py` → `src/core/fixtures/demucs-dsp.json`).
3. **One difference from the worker.** The browser uses `shifts=0` (no random time shift). The worker's default `shifts=1` adds one random offset of up to 0.5 s; both run the network once per segment. The end-to-end test compares the browser against PyTorch with `shifts=0` and requires more than 30 dB SDR between them (measured 39 to 61 dB).
4. **Weights in the app.** Large weights are stored as float16 with Cast nodes back to float32 (90.6 MB instead of 168 MB; checked against PyTorch at export: 57 to 73 dB SDR). The hosted viewer only serves known file types, so the model ships as base64 JSON parts (`models/htdemucs/htdemucs-N.json`, 18 MiB each before encoding) with `manifest.json` giving the SHA-256 of every part; the app checks every part before use and refuses a damaged model. `python -m sri_ai.export_onnx --out desktop/public/models/htdemucs` regenerates them; they are build output and not committed.
5. **Parallelism.** The hosted page is not cross-origin isolated, so WebAssembly threads are unavailable. Instead the app runs `min(3, cores/2)` single-threaded workers, each with its own copy of the model, and spreads the 7.8 s segments over them. The page's main thread only copies and adds arrays; playback and editing stay responsive (measured: no playback stalls, 95th-percentile frame 17 ms).
6. **Dependencies.** App: `onnxruntime-web` 1.31.1 (MIT). Export tooling only (`ai/requirements-dev.txt`, not shipped): `onnx` (Apache-2.0), `onnxruntime` (MIT), `onnxscript` (MIT).
7. **Privacy.** Audio and model never leave the browser; the end-to-end test asserts no request leaves the app's own origin.

## Consequences
- Separation works in the hosted app and needs no install. It is slower than the worker: about 2× the clip's length on a 4-core computer (20 s of audio in 40 s), against about 1× for the worker on the same CPU.
- The first separation in a page session downloads about 121 MB (the JSON parts; 91 MB of model) from the app's own files; later runs in the same session reuse it.
- Memory: each worker holds a model copy plus a segment's working memory, and the whole song's stems are held at 44.1 kHz until they are added. Hour-long files are not practical in the browser engine yet; use the worker.
- WebGPU would be much faster where available and is a later option (it needs the larger JSEP build and testing on real GPUs).
- Redistributing the weights inside the app makes the licence review in ADR 0003/0005 more pressing: the weights were trained partly on MUSDB18 (non-commercial research). The app shows "Commercial use: needs review" and that must be settled before any commercial release.
