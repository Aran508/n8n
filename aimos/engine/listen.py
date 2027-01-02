"""Free local listening: times every spoken word, and hears a finished video the way a viewer does.

Runs sherpa-onnx (Apache-2.0) with NVIDIA's parakeet-tdt-0.6b-v2 speech model (CC-BY-4.0). Nothing leaves this machine.
"""

import difflib
import re
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import producer
from .config import data_dir

URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2"
SHA256 = "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775"
HEARING = 16_000
FILES = ("encoder.int8.onnx", "encoder.int8.weights", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt")
NUMBERS = {w: str(i) for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen".split())}
NUMBERS |= {w: str(20 + 10 * i) for i, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split())}
NUMBERS |= {w: f"{i}th" for i, w in enumerate("fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth".split(), 4)}


def folder() -> Path:
    return data_dir() / "listen"


def ready() -> bool:
    try:
        import sherpa_onnx  # noqa: F401
    except ImportError:
        return False
    return all((folder() / f).exists() for f in FILES)


@lru_cache
def _ears():
    import sherpa_onnx

    at = {k: str(folder() / f"{k}.int8.onnx") for k in ("encoder", "decoder", "joiner")}
    return sherpa_onnx.OfflineRecognizer.from_transducer(**at, tokens=str(folder() / "tokens.txt"), num_threads=4, model_type="nemo_transducer")


def hear(audio: np.ndarray) -> list[tuple[str, float]]:
    """The words in 16 kHz audio, each with the second it starts."""
    stream = _ears().create_stream()
    stream.accept_waveform(HEARING, audio.astype(np.float32))
    _ears().decode_stream(stream)
    out: list[list] = []
    for token, at in zip(stream.result.tokens, stream.result.timestamps, strict=True):
        if token.startswith((" ", "▁")) or not out:
            out.append([token.strip(" ▁"), at])
        else:
            out[-1][0] += token
    return [(w, float(t)) for w, t in out]


def _plain(word: str) -> str:
    word = re.sub(r"[^\w]", "", word).lower()
    return NUMBERS.get(word, word)


def spelled(word: str) -> list[str]:
    """The listener writes 212 where the story says two hundred and twelve."""
    n = re.sub(r"[^\w]", "", word)
    if n in ("13", "100"):
        return {"13": ["thirteen"], "100": ["a", "hundred"]}[n]
    return [n[0], "hundred", "and", str(int(n[1:]))] if re.fullmatch(r"[1-9](0[1-9]|1\d|[2-9]0)", n) else [word]


def match(script: list[str], heard: list[str]) -> list[int | None]:
    """For every script word, the place of the same word in what was heard."""
    out: list[int | None] = [None] * len(script)
    for block in difflib.SequenceMatcher(None, [*map(_plain, script)], [*map(_plain, heard)], autojunk=False).get_matching_blocks():
        for i in range(block.size):
            out[block.a + i] = block.b + i
    return out


def starts(words: list[str], weights: list[float], heard: list[tuple[str, float]], seconds: float) -> list[float]:
    """When each word of one sentence starts. Words that were not recognised share the time between their neighbours."""
    known = {0: 0.0, len(words): seconds}
    lead = heard[0][1] if heard else 0.0  # the voice starts at once, so this is how late the listener runs
    for i, j in enumerate(match(words, [w for w, _ in heard])):
        if i and j:
            t = heard[j][1] - lead
            if max(v for k, v in known.items() if k < i) + 0.04 < t < seconds - 0.04:
                known[i] = t
    marks, out = sorted(known), []
    for a, b in zip(marks, marks[1:], strict=False):
        share = np.cumsum([0, *weights[a:b]])[:-1] / sum(weights[a:b])
        out += [float(known[a] + s * (known[b] - known[a])) for s in share]
    return out


def _again(audio: np.ndarray, words: list[dict], i: int) -> bool:
    """Long recordings make the listener skip words that are clear, so listen once more to just that part."""
    near = [k for k, w in enumerate(words) if abs(w["start"] - words[i]["start"]) < 2.5]
    a, b = words[near[0]]["start"] - 0.15, words[near[-1]]["end"] + 0.3
    heard = hear(audio[max(0, int(a * HEARING)) : int(b * HEARING)])
    return match([words[k]["text"] for k in near], [w for w, _ in heard])[i - near[0]] is not None


def report(video: Path, captions: list[dict]) -> dict:
    """Listen to the finished video: which words cannot be understood, and how far captions are from the voice."""
    raw = subprocess.run([producer.ffmpeg(), "-v", "error", "-i", str(video), "-ac", "1", "-ar", str(HEARING), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    audio, words = np.frombuffer(raw, np.float32), [w for c in captions for w in c["words"]]
    heard = hear(audio)
    parts = [(p, t, i == 0) for w, t in heard for i, p in enumerate(spelled(w))]
    pairs = match([w["text"] for w in words], [p for p, *_ in parts])
    gaps = [w["start"] - parts[j][1] for w, j in zip(words, pairs, strict=True) if j is not None and parts[j][2]]
    unclear = [i for i, j in enumerate(pairs) if j is None and not _again(audio, words, i)]
    return {
        "understood": f"{len(words) - len(unclear)} of {len(words)} words",
        "unclear": [f"{words[i]['text']} at {words[i]['start']:.1f}s" for i in unclear],
        "caption_off_by": round(float(np.percentile(np.abs(np.array(gaps) - np.median(gaps)), 95)), 2) if gaps else None,
        "heard": " ".join(w for w, _ in heard),
    }
