"""Minimal, dependency-free WAV reader/writer (numpy only).

Reads PCM 16/24/32-bit integer and 32/64-bit float, including
WAVE_FORMAT_EXTENSIBLE. Writes 32-bit float, so stems keep full precision.
Audio is returned as float32 arrays shaped (channels, frames).
"""
from __future__ import annotations

import struct
from dataclasses import dataclass

import numpy as np

PCM, FLOAT, EXTENSIBLE = 1, 3, 0xFFFE


class WavError(ValueError):
    pass


@dataclass
class Wav:
    audio: np.ndarray  # float32, (channels, frames)
    sample_rate: int

    @property
    def channels(self) -> int:
        return int(self.audio.shape[0])

    @property
    def frames(self) -> int:
        return int(self.audio.shape[1])


def read_wav(data: bytes) -> Wav:
    if len(data) < 12 or data[0:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise WavError("not a RIFF/WAVE file")
    pos = 12
    fmt = None
    pcm = None
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        size = struct.unpack_from("<I", data, pos + 4)[0]
        body = pos + 8
        if cid == b"fmt ":
            if size < 16:
                raise WavError("fmt chunk too short")
            tag, ch, sr, _br, _align, bits = struct.unpack_from("<HHIIHH", data, body)
            if tag == EXTENSIBLE:
                if size < 40:
                    raise WavError("extensible fmt chunk too short")
                tag = struct.unpack_from("<H", data, body + 24)[0]
            fmt = (tag, ch, sr, bits)
        elif cid == b"data":
            end = min(body + size, len(data))
            pcm = data[body:end]
        pos = body + size + (size & 1)
    if fmt is None or pcm is None:
        raise WavError("missing fmt or data chunk")
    tag, ch, sr, bits = fmt
    if ch < 1 or ch > 32:
        raise WavError(f"unsupported channel count {ch}")
    if sr < 8000 or sr > 384000:
        raise WavError(f"unsupported sample rate {sr}")
    width = bits // 8
    usable = len(pcm) - (len(pcm) % (width * ch))
    raw = pcm[:usable]
    if tag == FLOAT and bits == 32:
        x = np.frombuffer(raw, dtype="<f4").astype(np.float32)
    elif tag == FLOAT and bits == 64:
        x = np.frombuffer(raw, dtype="<f8").astype(np.float32)
    elif tag == PCM and bits == 16:
        x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif tag == PCM and bits == 24:
        b = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3).astype(np.int32)
        v = b[:, 0] | (b[:, 1] << 8) | (b[:, 2] << 16)
        v = np.where(v >= 1 << 23, v - (1 << 24), v)
        x = v.astype(np.float32) / 8388608.0
    elif tag == PCM and bits == 32:
        x = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise WavError(f"unsupported WAV encoding (format {tag}, {bits}-bit)")
    return Wav(np.ascontiguousarray(x.reshape(-1, ch).T), int(sr))


def write_wav_float32(audio: np.ndarray, sample_rate: int) -> bytes:
    """Encode (channels, frames) float audio as 32-bit float WAV. No clipping, no dither."""
    a = np.asarray(audio, dtype=np.float32)
    if a.ndim != 2:
        raise WavError("audio must be (channels, frames)")
    ch, n = a.shape
    payload = np.ascontiguousarray(a.T).astype("<f4").tobytes()
    header = b"RIFF" + struct.pack("<I", 4 + (8 + 18) + (8 + 4) + 8 + len(payload)) + b"WAVE"
    # fmt chunk (18 bytes, cbSize = 0) as recommended for non-PCM formats
    header += b"fmt " + struct.pack("<IHHIIHHH", 18, FLOAT, ch, sample_rate, sample_rate * ch * 4, ch * 4, 32, 0)
    header += b"fact" + struct.pack("<II", 4, n)
    return header + b"data" + struct.pack("<I", len(payload)) + payload
