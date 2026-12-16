"""Deterministic synthetic multitrack song with known stems.

Used for tests and as a *proxy* benchmark when no licensed test set is
available. Synthetic music is far easier and different from real recordings,
so scores on it say "the pipeline works", not "the model is good". Real gates
use MUSDB18-HQ (see evaluate.py --musdb).
"""
from __future__ import annotations

import numpy as np

SR = 44100


def _env(n: int, attack: float, decay: float, sr: int = SR) -> np.ndarray:
    t = np.arange(n) / sr
    a = np.minimum(1.0, t / max(attack, 1e-4))
    return a * np.exp(-np.maximum(0.0, t - attack) / max(decay, 1e-4))


def _saw(freq: np.ndarray | float, n: int, sr: int, phase: float = 0.0) -> np.ndarray:
    f = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,))
    ph = phase + np.cumsum(f) / sr
    return 2.0 * (ph - np.floor(ph + 0.5))


def _onepole_lp(x: np.ndarray, cutoff: float, sr: int) -> np.ndarray:
    a = np.exp(-2 * np.pi * cutoff / sr)
    from scipy.signal import lfilter  # type: ignore

    return lfilter([1 - a], [1, -a], x)


def _biquad_bp(x: np.ndarray, f0: float, q: float, sr: int) -> np.ndarray:
    from scipy.signal import lfilter  # type: ignore

    w = 2 * np.pi * f0 / sr
    alpha = np.sin(w) / (2 * q)
    b = np.array([alpha, 0, -alpha])
    a = np.array([1 + alpha, -2 * np.cos(w), 1 - alpha])
    return lfilter(b / a[0], a / a[0], x)


def midi(n: float) -> float:
    return 440.0 * 2 ** ((n - 69) / 12)


def song(seconds: float = 12.0, bpm: float = 100.0, sr: int = SR, seed: int = 7) -> dict[str, np.ndarray]:
    """Returns {'drums','bass','other','vocals','mixture'} as float32 (2, frames)."""
    rng = np.random.default_rng(seed)
    n = int(seconds * sr)
    beat = 60.0 / bpm
    drums = np.zeros((2, n))
    bass = np.zeros(n)
    other = np.zeros((2, n))
    vocals = np.zeros(n)

    def put(buf, start, x, pan=None):
        s = int(start * sr)
        if s >= n:
            return
        e = min(n, s + len(x))
        if buf.ndim == 1:
            buf[s:e] += x[: e - s]
        else:
            l, r = (np.cos(pan * np.pi / 2), np.sin(pan * np.pi / 2)) if pan is not None else (0.707, 0.707)
            buf[0, s:e] += l * x[: e - s]
            buf[1, s:e] += r * x[: e - s]

    # Drums
    kn = int(0.35 * sr)
    t = np.arange(kn) / sr
    kick = np.sin(2 * np.pi * (50 * t + 60 * (1 - np.exp(-t * 30)) / 30)) * _env(kn, 0.002, 0.12)
    sn = int(0.25 * sr)
    snare = (_biquad_bp(rng.standard_normal(sn), 2500, 0.8, sr) * 0.8 + np.sin(2 * np.pi * 190 * np.arange(sn) / sr) * 0.4) * _env(sn, 0.001, 0.07)
    hn = int(0.06 * sr)
    hat = _biquad_bp(rng.standard_normal(hn), 9000, 1.5, sr) * _env(hn, 0.0005, 0.015)
    b = 0
    while b * beat < seconds:
        put(drums, b * beat, kick * 0.9 if b % 2 == 0 else snare * 0.7)
        for h in range(2):
            put(drums, (b + h / 2) * beat, hat * 0.35, pan=0.65)
        b += 1

    # Bass and chords: Am - F - C - G, one bar each
    prog = [(45, [57, 60, 64]), (41, [53, 57, 60]), (48, [55, 60, 64]), (43, [55, 59, 62])]
    bar = 4 * beat
    k = 0
    while k * bar < seconds:
        root, chord = prog[k % 4]
        for q in range(8):
            ln = int(beat / 2 * sr * 0.9)
            note = _saw(midi(root + (12 if q % 4 == 3 else 0)), ln, sr)
            put(bass, k * bar + q * beat / 2, _onepole_lp(note, 600, sr) * _env(ln, 0.005, 0.25) * 0.5)
        ln = int(bar * sr)
        pad = sum(_saw(midi(m) * (1 + d), ln, sr, phase=rng.random()) for m in chord for d in (-0.003, 0.003))
        pad = _onepole_lp(pad, 1800, sr) * np.minimum(1, np.arange(ln) / (0.08 * sr)) * np.minimum(1, (ln - np.arange(ln)) / (0.08 * sr))
        put(other, k * bar, pad * 0.06, pan=0.3)
        for i, m in enumerate(chord * 2):
            pn = int(0.4 * sr)
            pl = np.sin(2 * np.pi * midi(m + 12) * np.arange(pn) / sr) * _env(pn, 0.002, 0.18)
            put(other, k * bar + i * beat / 2, pl * 0.18, pan=0.75)
        k += 1

    # Vocals: formant-filtered sawtooth with vibrato, singing a simple line
    melody = [69, 72, 74, 72, 69, 67, 69, 64]
    formants = [(730, 1090, 2440), (270, 2290, 3010), (530, 1840, 2480), (570, 840, 2410)]  # a, i, e, o
    step = beat
    for i in range(int(seconds / step)):
        if (i // 8) % 2 == 1 and i % 8 >= 6:
            continue  # breaths
        ln = int(step * sr * 0.92)
        tt = np.arange(ln) / sr
        f0 = midi(melody[i % len(melody)]) * (1 + 0.012 * np.sin(2 * np.pi * 5.5 * tt) * np.minimum(1, tt / 0.2))
        src = _saw(f0, ln, sr) + 0.05 * rng.standard_normal(ln)
        f = formants[i % len(formants)]
        v = sum(_biquad_bp(src, fc, 8, sr) * g for fc, g in zip(f, (1.0, 0.6, 0.3)))
        v *= np.minimum(1, tt / 0.03) * np.minimum(1, (tt[-1] - tt) / 0.05)
        put(vocals, i * step, v * 0.5)

    def norm(x, peak):
        m = np.max(np.abs(x))
        return x * (peak / m) if m > 0 else x

    stems = {
        "drums": norm(drums, 0.5),
        "bass": norm(np.stack([bass, bass]), 0.4),
        "other": norm(other, 0.35),
        "vocals": norm(np.stack([vocals * 0.95, vocals]), 0.45),
    }
    stems = {k: v.astype(np.float32) for k, v in stems.items()}
    stems["mixture"] = np.sum([stems[k] for k in ("drums", "bass", "other", "vocals")], axis=0).astype(np.float32)
    return stems
