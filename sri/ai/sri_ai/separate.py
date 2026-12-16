"""Separation pipeline around a model backend.

Takes audio at any sample rate and channel count, converts to the model's
format, runs the backend in overlapping chunks (inside Demucs), converts back,
then validates the output and measures what can honestly be measured without
a reference recording.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from .models import HTDEMUCS, Backend, ModelSpec


class Cancelled(BaseException):
    """Raised from the progress callback to stop inference. BaseException so
    Demucs' chunk pool also stops."""


class SeparationError(RuntimeError):
    pass


def resample(audio: np.ndarray, sr_from: int, sr_to: int) -> np.ndarray:
    """Band-limited sinc resampling (torchaudio, Kaiser window, 64 zero crossings)."""
    if sr_from == sr_to:
        return audio.astype(np.float32, copy=False)
    import torch
    import torchaudio.functional as AF

    g = math.gcd(sr_from, sr_to)
    x = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32))
    y = AF.resample(
        x, sr_from // g, sr_to // g,
        lowpass_filter_width=64, rolloff=0.9475, resampling_method="sinc_interp_kaiser", beta=14.769656459379492,
    )
    return y.numpy().astype(np.float32)


def to_model_channels(audio: np.ndarray, channels: int) -> np.ndarray:
    if audio.shape[0] == channels:
        return audio
    if audio.shape[0] == 1:
        return np.repeat(audio, channels, axis=0)
    if channels == 2 and audio.shape[0] > 2:
        raise SeparationError("Multichannel (more than stereo) separation is not supported yet. Export a stereo mix first.")
    return audio[:channels]


def from_model_channels(stem: np.ndarray, channels: int) -> np.ndarray:
    if stem.shape[0] == channels:
        return stem
    if channels == 1:
        return stem.mean(axis=0, keepdims=True)
    return stem[:channels]


def db(x: float) -> float:
    return float(10 * math.log10(x)) if x > 1e-20 else -200.0


@dataclass
class StemQuality:
    rms_dbfs: float
    peak: float
    share_db: float  # stem energy relative to the mixture energy
    near_silent: bool
    rating: str  # "good" | "fair" | "poor" | "silent"
    note: str


def assess(mix: np.ndarray, stems: dict[str, np.ndarray], model_sources: tuple[str, ...]) -> tuple[dict[str, StemQuality], dict]:
    """Reference-free checks. Without the true stems SDR cannot be computed, so this reports:
    - reconstruction residual: how far the sum of the model's stems is from the mixture
    - per-stem level and share of the mixture, flagging near-silent stems
    The rating is a coarse proxy and is labelled as such in the UI."""
    mix_e = float(np.mean(mix.astype(np.float64) ** 2))
    total = sum(stems[s].astype(np.float64) for s in model_sources if s in stems)
    if isinstance(total, int):
        residual_db = None
    else:
        res_e = float(np.mean((mix.astype(np.float64) - total) ** 2))
        residual_db = db(res_e) - db(mix_e) if mix_e > 0 else None
    out: dict[str, StemQuality] = {}
    for name, s in stems.items():
        e = float(np.mean(s.astype(np.float64) ** 2))
        rms = db(e)
        share = db(e) - db(mix_e) if mix_e > 0 else -200.0
        silent = rms < -60 or share < -40
        if silent:
            rating, note = "silent", "Almost nothing was found for this stem. It is probably not present in this audio."
        elif residual_db is not None and residual_db > -15:
            rating, note = "poor", "The stems do not add back up to the original well. Expect artefacts."
        elif share < -25:
            rating, note = "fair", "Quiet stem. Low-level stems often carry bleed from other instruments."
        else:
            rating, note = "good", "Model output looks consistent. Listen for bleed from other instruments."
        out[name] = StemQuality(round(rms, 2), round(float(np.max(np.abs(s))) if s.size else 0.0, 4), round(share, 2), silent, rating, note)
    summary = {"reconstruction_residual_db": None if residual_db is None else round(residual_db, 2),
               "method": "reference-free proxy (no ground-truth stems); SDR is measured offline on test sets"}
    return out, summary


def separate(audio: np.ndarray, sample_rate: int, stems: list[str], backend: Backend, progress=None, should_stop=None) -> tuple[dict[str, np.ndarray], dict]:
    """audio: float32 (channels, frames). Returns (stem -> float32 (channels, frames) at sample_rate, report)."""
    spec: ModelSpec = backend.spec
    if audio.ndim != 2 or audio.shape[1] == 0:
        raise SeparationError("Empty audio.")
    if not np.all(np.isfinite(audio)):
        raise SeparationError("The input contains NaN or infinite samples.")
    ch, n = audio.shape
    report_progress = progress or (lambda p, stage: None)
    stop = should_stop or (lambda: False)

    report_progress(0.02, "Preparing audio")
    x = to_model_channels(audio, spec.channels)
    x = resample(x, sample_rate, spec.sample_rate)
    if stop():
        raise Cancelled()

    def inner(p: float):
        if stop():
            raise Cancelled()
        report_progress(0.05 + 0.85 * p, "Separating")

    raw = backend.separate(x, inner, stop)
    report_progress(0.92, "Converting back")
    for name in spec.sources:
        if name not in raw:
            raise SeparationError(f"The model returned no '{name}' stem.")
    # Back to the caller's rate and channel layout, exactly the original length.
    back: dict[str, np.ndarray] = {}
    for name in spec.sources:
        y = from_model_channels(resample(raw[name], spec.sample_rate, sample_rate), ch)
        if y.shape[1] < n:
            y = np.pad(y, ((0, 0), (0, n - y.shape[1])))
        y = np.ascontiguousarray(y[:, :n], dtype=np.float32)
        if not np.all(np.isfinite(y)):
            raise SeparationError(f"The '{name}' stem contains invalid samples. The result was discarded.")
        back[name] = y
    final: dict[str, np.ndarray] = {s: back[s] for s in stems if s in back}
    for name, parts in spec.derived.items():
        if name in stems:
            final[name] = np.sum([back[p] for p in parts], axis=0).astype(np.float32)
    # Quality uses every model source so the reconstruction residual is meaningful,
    # even when the user asked for fewer stems.
    q_all, summary = assess(audio, {**back, **final}, spec.sources)
    report_progress(0.98, "Checking results")
    return final, {
        "model": spec.id,
        "model_version": spec.version,
        "stems": {k: q_all[k].__dict__ for k in final},
        **summary,
    }


class DemucsBackend:
    """htdemucs through the demucs package. Loads weights once and keeps them in memory."""

    def __init__(self, spec: ModelSpec = HTDEMUCS, device: str | None = None, shifts: int = 1, overlap: float = 0.25):
        import torch
        from demucs.pretrained import get_model

        self.spec = spec
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.shifts = shifts
        self.overlap = overlap
        self.model = get_model(spec.id)
        self.model.eval()
        if list(self.model.sources) != list(spec.sources):
            raise SeparationError(f"Model sources {self.model.sources} do not match the registry {spec.sources}.")

    def separate(self, audio: np.ndarray, progress, should_stop) -> dict[str, np.ndarray]:
        import torch
        from demucs.apply import apply_model

        x = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32))
        # Same normalisation as the Demucs CLI: zero-mean, unit-std on the mono reference.
        ref = x.mean(0)
        mean, std = ref.mean(), ref.std()
        if not torch.isfinite(std) or std < 1e-8:
            std = torch.tensor(1.0)
        x = (x - mean) / std
        models = getattr(self.model, "models", [self.model])
        seg = float(getattr(models[0], "segment", 7.8))
        seg_len = int(self.spec.sample_rate * seg)
        stride = int((1 - self.overlap) * seg_len)
        total = max(1, len(models) * self.shifts * math.ceil(x.shape[-1] / max(1, stride)))
        done = [0]

        def cb(d: dict):
            if should_stop():
                raise Cancelled()
            if d.get("state") == "end":
                done[0] += 1
                progress(min(1.0, done[0] / total))

        with torch.no_grad():
            y = apply_model(self.model, x[None], device=self.device, shifts=self.shifts, split=True,
                            overlap=self.overlap, progress=False, callback=cb)[0]
        # Undo the normalisation; the mean is shared out so the stems still sum to the mixture.
        y = y * std + mean / len(self.spec.sources)
        return {name: y[i].cpu().numpy().astype(np.float32) for i, name in enumerate(self.spec.sources)}
