"""Free local speech. Kokoro sounds natural; espeak-ng is the robotic but always-available fallback."""

import re
import shutil
import subprocess
import tempfile
import wave
from functools import lru_cache
from pathlib import Path

import numpy as np

from .config import SetupNeeded, config, data_dir

RATE = 48_000
SENTENCE_GAP = 0.16
SCENE_GAP = 0.28


def model_files() -> tuple[Path, Path]:
    folder = data_dir() / "kokoro"
    return folder / "kokoro-v1.0.onnx", folder / "voices-v1.0.bin"


@lru_cache
def _kokoro():
    from kokoro_onnx import Kokoro

    model, voices = model_files()
    return Kokoro(str(model), str(voices))


def engine_name() -> str:
    wanted = config().voice.engine
    if wanted in ("auto", "kokoro"):
        try:
            import kokoro_onnx  # noqa: F401

            if all(p.exists() for p in model_files()):
                return "kokoro"
        except ImportError:
            pass
        if wanted == "kokoro":
            raise SetupNeeded("Kokoro is not installed. Run: uv sync --extra voice, then: aimos setup-voice")
    if shutil.which("espeak-ng"):
        return "espeak"
    raise SetupNeeded("No voice found. Run: uv sync --extra voice, then: aimos setup-voice")


def _resample(audio: np.ndarray, rate: int, to: int = RATE) -> np.ndarray:
    if rate == to or not len(audio):
        return audio.astype(np.float32)
    n = round(len(audio) * to / rate)
    # Band-limited (FFT) resampling: no added hiss, unlike linear interpolation.
    spectrum = np.fft.rfft(audio)
    out = np.zeros(n // 2 + 1, dtype=complex)
    keep = min(len(spectrum), len(out))
    out[:keep] = spectrum[:keep]
    return (np.fft.irfft(out, n) * n / len(audio)).astype(np.float32)


def speak(text: str, presenter: bool = False) -> np.ndarray:
    v = config().voice
    if engine_name() == "kokoro":
        samples, rate = _kokoro().create(
            text, voice=v.presenter_voice if presenter else v.kokoro_voice, speed=v.speed, lang="en-us"
        )
        return _resample(np.asarray(samples, dtype=np.float32), rate)
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "s.wav"
        subprocess.run(
            ["espeak-ng", "-v", "en-us+f3" if presenter else "en-us+m3", "-s", str(int(158 * v.speed)), "-w", str(out), "--stdin"],
            input=text.encode(), check=True, capture_output=True, timeout=60,
        )
        with wave.open(str(out)) as w:
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768
            return _resample(pcm, w.getframerate())


def _trim(audio: np.ndarray) -> np.ndarray:
    loud = np.flatnonzero(np.abs(audio) > 0.01)
    if not len(loud):
        return audio
    pad = int(0.02 * RATE)
    return audio[max(0, loud[0] - pad) : loud[-1] + pad]


def sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s]


def _word_weight(word: str) -> float:
    digits = sum(c.isdigit() for c in word)
    # Digits are spoken as whole words; punctuation adds a short pause.
    return len(re.sub(r"\W", "", word)) + digits * 3 + 2 + (2 if word[-1] in ",;:" else 0)


def narrate(scenes: list[str], presenter: bool = False) -> tuple[np.ndarray, list[dict]]:
    """Speak every scene. Returns the audio and, per scene, its start, end and word timings.

    Timing is anchored to each real spoken sentence and spread over its words, so captions cannot drift.
    """
    chunks: list[np.ndarray] = []
    cursor = 0  # samples
    timed = []
    for text in scenes:
        scene_start = cursor
        words = []
        for sentence in sentences(text):
            audio = _trim(speak(sentence, presenter))
            tokens = sentence.split()
            weights = [_word_weight(t) for t in tokens]
            at = cursor / RATE
            per = len(audio) / RATE / sum(weights)
            for token, weight in zip(tokens, weights, strict=True):
                words.append({"text": token, "start": round(at, 3), "end": round(at + weight * per, 3)})
                at += weight * per
            chunks += [audio, np.zeros(int(SENTENCE_GAP * RATE), np.float32)]
            cursor += len(audio) + int(SENTENCE_GAP * RATE)
        chunks.append(np.zeros(int(SCENE_GAP * RATE), np.float32))
        cursor += int(SCENE_GAP * RATE)
        timed.append({"start": scene_start / RATE, "end": cursor / RATE, "words": words})
    return np.concatenate(chunks), timed


def mouth_shape(audio: np.ndarray, fps: int) -> list[float]:
    """How open the presenter's mouth is on each frame, from the loudness of the voice."""
    hop = RATE // fps
    frames = audio[: len(audio) // hop * hop].reshape(-1, hop)
    level = np.sqrt((frames**2).mean(axis=1))
    peak = np.percentile(level, 95) if len(level) else 1
    return [round(float(x), 2) for x in np.clip(level / (peak + 1e-6), 0, 1)]
