"""Reference values for the browser DSP (desktop/src/core/demucsDsp.ts).

Computes, with the real PyTorch / torchaudio / demucs code, the STFT input, the
inverse STFT and the resampler on a deterministic test signal, and writes a
small JSON of sampled values that the TypeScript unit tests compare against.

    python -m sri_ai.dsp_fixtures --out ../desktop/src/core/fixtures/demucs-dsp.json
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch

from .separate import resample


def test_signal(n: int, sr: int) -> np.ndarray:
    """Same formula as signalFor() in demucsDsp.test.ts."""
    t = np.arange(n, dtype=np.float64)
    noise = ((t * 7919) % 1000) / 1000 - 0.5
    l = 0.3 * np.sin(2 * np.pi * 440 * t / sr) + 0.2 * np.sin(2 * np.pi * 1234.5 * t / sr + 0.3) + 0.05 * noise
    r = 0.25 * np.sin(2 * np.pi * 220 * t / sr + 1.0) + 0.15 * np.sin(2 * np.pi * 3000 * t / sr) - 0.04 * noise
    return np.stack([l, r]).astype(np.float32)


def sample(arr: np.ndarray, count: int, seed: int) -> dict:
    flat = arr.reshape(-1)
    idx = np.random.default_rng(seed).choice(flat.size, size=count, replace=False)
    idx.sort()
    return {"size": int(flat.size), "rms": float(np.sqrt(np.mean(flat.astype(np.float64) ** 2))),
            "index": idx.tolist(), "value": [float(v) for v in flat[idx]]}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    from demucs.pretrained import get_model

    m = get_model("htdemucs").models[0].eval()
    L = int(m.segment * m.samplerate)
    mix = torch.from_numpy(test_signal(L, 44100))[None]
    spec = m._magnitude(m._spec(mix))  # (1, 4, 2048, 336)
    # Inverse: treat the spec input as one source's output, for all four sources
    # (scaled differently so a mix-up between sources shows).
    spec_out = torch.stack([spec[0] * (1 + 0.5 * s) for s in range(4)])[None]  # (1, 4, 4, 2048, 336)
    wav = m._ispec(m._mask(None, spec_out), L)  # (1, 4, 2, L)
    short = test_signal(3000, 48000)
    out = {
        "segment": L,
        "spec": sample(spec.numpy(), 400, 1),
        "istft": sample(wav.numpy(), 400, 2),
        "resample_48000_44100": resample(short, 48000, 44100)[0].tolist(),
        "resample_44100_48000": resample(test_signal(3000, 44100), 44100, 48000)[1].tolist(),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out))
    print("wrote", args.out)


if __name__ == "__main__":
    main()
