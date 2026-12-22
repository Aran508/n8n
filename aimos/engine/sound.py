"""Original music and effects, synthesised from scratch: nothing to license, nothing to claim."""

import numpy as np

from .voice import RATE

CHORDS = [
    [(0, 3, 7), (-4, 0, 3), (3, 7, 10), (-2, 2, 5)],
    [(0, 4, 7), (-3, 0, 4), (5, 9, 12), (7, 11, 14)],
    [(0, 3, 7), (5, 8, 12), (-4, 0, 3), (-5, -1, 2)],
]


def _env(n: int, attack: float, release: float) -> np.ndarray:
    t = np.arange(n) / RATE
    return np.minimum(1, t / attack) * np.minimum(1, (n / RATE - t) / release)


def music(seconds: float, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    root = 110 * 2 ** (rng.integers(0, 7) / 12)
    chords = CHORDS[rng.integers(len(CHORDS))]
    beat = 60 / rng.integers(92, 116)
    total = int(seconds * RATE)
    out = np.zeros(total + RATE * 4, np.float32)
    bar = int(beat * 4 * RATE)
    tb = np.arange(bar) / RATE
    pluck_n = int(beat * RATE * 0.9)
    tp = np.arange(pluck_n) / RATE
    order = rng.permutation(8) % 3
    kick_n = int(0.22 * RATE)
    tk = np.arange(kick_n) / RATE
    kick = np.sin(2 * np.pi * (48 * tk + 6 * (1 - np.exp(-tk * 30)))) * np.exp(-tk * 16)
    for b, start in enumerate(range(0, total, bar)):
        chord = chords[b % len(chords)]
        pad = sum(np.sin(2 * np.pi * root * 2 ** (n / 12) * tb * d) for n in chord for d in (1, 1.004))
        out[start : start + bar] += 0.05 * pad * _env(bar, 0.4, 0.5)
        for i in range(8):
            at = start + int(i * beat / 2 * RATE)
            f = root * 4 * 2 ** (chord[order[i]] / 12)
            out[at : at + pluck_n] += 0.06 * np.sin(2 * np.pi * f * tp) * np.exp(-tp * 7)
        for i in range(4):
            at = start + int(i * beat * RATE)
            out[at : at + kick_n] += 0.22 * kick
    out = out[:total]
    return out * _env(total, 0.3, min(1.0, seconds / 4))


def whoosh() -> np.ndarray:
    n = int(0.28 * RATE)
    t = np.arange(n) / n
    noise = np.random.default_rng(7).standard_normal(n)
    smooth = np.convolve(noise, np.ones(24) / 24, mode="same")
    return (0.3 * smooth * np.sin(np.pi * t) ** 2).astype(np.float32)


def mix(voice: np.ndarray, cuts: list[float], seed: int) -> np.ndarray:
    """Voice on top; music dips while someone is speaking."""
    bed = music(len(voice) / RATE, seed)
    block = RATE // 50
    pad = np.pad(np.abs(voice), (0, -len(voice) % block)).reshape(-1, block).max(axis=1)
    speaking = np.convolve((pad > 0.02).astype(float), np.ones(15) / 15, mode="same")
    gain = np.interp(np.arange(len(voice)), np.arange(len(speaking)) * block, 0.75 - 0.5 * np.clip(speaking * 2, 0, 1))
    out = voice / (np.abs(voice).max() + 1e-6) * 0.8 + bed * gain
    effect = whoosh()
    for cut in cuts:
        at = max(0, int(cut * RATE) - len(effect) // 2)
        end = min(len(out), at + len(effect))
        out[at:end] += effect[: end - at]
    return np.clip(out, -1, 1).astype(np.float32)
