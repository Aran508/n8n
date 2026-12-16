"""Objective separation evaluation.

    python -m sri_ai.evaluate --synthetic            # proxy check, runs anywhere
    python -m sri_ai.evaluate --musdb /path/to/musdb18hq/test --limit 10

SDR here is the plain signal-to-distortion ratio, 10*log10(|s|^2 / |s - s_hat|^2),
reported over the whole track and as the median of 1-second frames (the MUSDB
convention). It is not the full BSS-Eval v4 decomposition (no allowed
distortion filter), so it reads slightly lower than museval numbers.
Reports go to ai/reports/ and are the gate for adopting a model version.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from .models import REGISTRY
from .separate import separate
from .wavio import read_wav

STEMS = ("drums", "bass", "other", "vocals")


def sdr(ref: np.ndarray, est: np.ndarray, eps: float = 1e-10) -> float:
    num = float(np.sum(ref.astype(np.float64) ** 2))
    den = float(np.sum((ref.astype(np.float64) - est) ** 2))
    return 10 * np.log10((num + eps) / (den + eps))


def framewise_sdr(ref: np.ndarray, est: np.ndarray, sr: int, win: float = 1.0) -> float | None:
    w = int(win * sr)
    vals = []
    for s in range(0, ref.shape[-1] - w + 1, w):
        r, e = ref[..., s:s + w], est[..., s:s + w]
        if np.sum(r.astype(np.float64) ** 2) < 1e-8:
            continue  # silent reference frames are skipped, as in museval
        vals.append(sdr(r, e))
    return float(np.median(vals)) if vals else None


def evaluate_track(name: str, refs: dict[str, np.ndarray], mixture: np.ndarray, sr: int, backend) -> dict:
    t = time.time()
    est, report = separate(mixture, sr, list(STEMS), backend)
    elapsed = time.time() - t
    row = {"track": name, "seconds": mixture.shape[1] / sr, "elapsed": round(elapsed, 2), "stems": {}}
    for s in STEMS:
        row["stems"][s] = {
            "sdr": round(sdr(refs[s], est[s]), 2),
            "sdr_median_1s": None if (v := framewise_sdr(refs[s], est[s], sr)) is None else round(v, 2),
            "rating": report["stems"][s]["rating"],
        }
    row["reconstruction_residual_db"] = report["reconstruction_residual_db"]
    return row


def summarise(rows: list[dict]) -> dict:
    out = {}
    for s in STEMS:
        vals = [r["stems"][s]["sdr_median_1s"] for r in rows if r["stems"][s]["sdr_median_1s"] is not None]
        out[s] = round(float(np.median(vals)), 2) if vals else None
    rt = sum(r["elapsed"] for r in rows) / max(1e-9, sum(r["seconds"] for r in rows))
    return {"median_sdr_by_stem": out, "realtime_factor": round(rt, 3)}


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--model", default="htdemucs")
    p.add_argument("--synthetic", action="store_true")
    p.add_argument("--musdb", type=Path, help="folder of MUSDB18-HQ tracks (each with mixture/drums/bass/other/vocals.wav)")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "reports")
    args = p.parse_args()
    from .separate import DemucsBackend
    from .models import device_info

    spec = REGISTRY[args.model]
    backend = DemucsBackend(spec)
    rows = []
    if args.synthetic:
        from .synth import SR, song

        for seed in (1, 2, 3):
            st = song(seconds=20, seed=seed, bpm=90 + 10 * seed)
            rows.append(evaluate_track(f"synthetic-{seed}", st, st["mixture"], SR, backend))
        dataset = "synthetic (sri_ai.synth, 3 x 20 s) — proxy only, not a quality claim"
    elif args.musdb:
        tracks = sorted(d for d in args.musdb.iterdir() if (d / "mixture.wav").is_file())
        if args.limit:
            tracks = tracks[: args.limit]
        for d in tracks:
            mix = read_wav((d / "mixture.wav").read_bytes())
            refs = {s: read_wav((d / f"{s}.wav").read_bytes()).audio for s in STEMS}
            rows.append(evaluate_track(d.name, refs, mix.audio, mix.sample_rate, backend))
            print(d.name, {s: rows[-1]["stems"][s]["sdr_median_1s"] for s in STEMS})
        dataset = f"MUSDB18-HQ ({len(rows)} tracks from {args.musdb})"
    else:
        p.error("choose --synthetic or --musdb")
    report = {
        "model": spec.id,
        "model_version": spec.version,
        "dataset": dataset,
        "metric": "SDR (dB), plain, median of 1 s frames",
        "device": device_info(),
        "summary": summarise(rows),
        "tracks": rows,
        "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    args.out.mkdir(parents=True, exist_ok=True)
    tag = "synthetic" if args.synthetic else "musdb18hq"
    path = args.out / f"{spec.id}-{spec.version.split(' · ')[-1]}-{tag}.json"
    path.write_text(json.dumps(report, indent=2))
    print(json.dumps(report["summary"], indent=2))
    print("wrote", path)


if __name__ == "__main__":
    main()
