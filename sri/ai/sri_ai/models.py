"""Model registry and router.

Every model SRI can run is listed here with its version, sources, licence notes
and the evaluation report it was gated on. The router picks a model for a
request or says plainly that no model supports it.
"""
from __future__ import annotations

import hashlib
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol

import numpy as np

# Stems a request may ask for. "instrumental" is derived: the sum of the
# model's non-vocal outputs, computed from real model output.
REQUESTABLE = ("vocals", "drums", "bass", "other", "instrumental")


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    family: str
    version: str
    sources: tuple[str, ...]
    sample_rate: int
    channels: int
    weights_url: str
    weights_sha256_prefix: str  # Demucs names its files by sha256 prefix and checks it on load
    weights_mb: int
    code_licence: str
    weights_licence: str
    commercial_ok: str  # "yes" | "no" | "review"
    training_data: str
    notes: str
    experimental: bool = False
    derived: dict[str, tuple[str, ...]] = field(default_factory=dict)

    def public(self) -> dict:
        d = asdict(self)
        d["sources"] = list(self.sources)
        d["derived"] = {k: list(v) for k, v in self.derived.items()}
        d["outputs"] = list(self.sources) + list(self.derived)
        return d


HTDEMUCS = ModelSpec(
    id="htdemucs",
    name="Hybrid Transformer Demucs (v4)",
    family="demucs",
    version="4.0 · 955717e8",
    sources=("drums", "bass", "other", "vocals"),
    sample_rate=44100,
    channels=2,
    weights_url="https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th",
    weights_sha256_prefix="8726e21a",
    weights_mb=80,
    code_licence="MIT (github.com/adefossez/demucs)",
    weights_licence="Released with the MIT-licensed repository; no separate weights licence is published",
    commercial_ok="review",
    training_data="MUSDB18-HQ train set plus 800 extra songs (per the Demucs v4 paper). MUSDB18 itself is licensed for non-commercial research.",
    notes="4 stems. 'other' contains everything that is not vocals, drums or bass (guitars, keys, strings, synths...).",
    derived={"instrumental": ("drums", "bass", "other")},
)

REGISTRY: dict[str, ModelSpec] = {HTDEMUCS.id: HTDEMUCS}


class RouteError(ValueError):
    pass


def route(stems: list[str], model_id: str | None = None) -> ModelSpec:
    """Pick the model for the requested stems. Raises RouteError if none can produce them."""
    if not stems:
        raise RouteError("Choose at least one stem.")
    unknown = [s for s in stems if s not in REQUESTABLE]
    if unknown:
        raise RouteError(
            f"No installed model separates {', '.join(unknown)}. "
            "Instrument-specific separation (violin, piano, guitar...) is planned for Phase 5."
        )
    candidates = [REGISTRY[model_id]] if model_id else list(REGISTRY.values())
    if model_id and model_id not in REGISTRY:
        raise RouteError(f"Unknown model '{model_id}'.")
    for spec in candidates:
        outs = set(spec.sources) | set(spec.derived)
        if all(s in outs for s in stems):
            return spec
    raise RouteError("No installed model produces all of the requested stems.")


class Backend(Protocol):
    """What the job runner needs from a model implementation."""

    spec: ModelSpec

    def separate(self, audio: np.ndarray, progress, should_stop) -> dict[str, np.ndarray]:
        """audio: float32 (2, frames) at spec.sample_rate. Returns stem -> (2, frames)."""
        ...


def cache_dir() -> Path:
    # Same place torch.hub uses, so weights downloaded once are reused.
    import torch.hub

    return Path(torch.hub.get_dir()) / "checkpoints"


def weights_path(spec: ModelSpec) -> Path:
    return cache_dir() / spec.weights_url.rsplit("/", 1)[-1]


def is_downloaded(spec: ModelSpec) -> bool:
    try:
        return weights_path(spec).is_file()
    except Exception:
        return False


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def device_info() -> dict:
    import torch

    cuda = bool(torch.cuda.is_available())
    return {
        "device": "cuda" if cuda else "cpu",
        "gpu": torch.cuda.get_device_name(0) if cuda else None,
        "torch": torch.__version__,
        "threads": torch.get_num_threads(),
        "cpu_count": os.cpu_count(),
    }
