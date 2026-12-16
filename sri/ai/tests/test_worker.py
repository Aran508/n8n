import sys
import time
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sri_ai.jobs import JobQueue  # noqa: E402
from sri_ai.models import HTDEMUCS, RouteError, route  # noqa: E402
from sri_ai.separate import SeparationError, resample, separate  # noqa: E402
from sri_ai.synth import SR, song  # noqa: E402
from sri_ai.wavio import WavError, read_wav, write_wav_float32  # noqa: E402


class OracleBackend:
    """Test double: returns the true stems (from the synthetic song), so the pipeline
    around the model can be tested exactly. Never used outside tests."""

    spec = HTDEMUCS

    def __init__(self, stems=None, delay=0.0, steps=4, fail=None):
        self.stems = stems
        self.delay = delay
        self.steps = steps
        self.fail = fail

    def separate(self, audio, progress, should_stop):
        for i in range(self.steps):
            time.sleep(self.delay)
            progress((i + 1) / self.steps)
        if self.fail:
            raise self.fail
        if self.stems is not None:
            return {k: self.stems[k] for k in HTDEMUCS.sources}
        q = audio / 4
        return {k: q.copy() for k in HTDEMUCS.sources}


def wait(queue, job_id, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        j = queue.get(job_id)
        if j.state in ("succeeded", "failed", "cancelled"):
            return j
        time.sleep(0.02)
    raise AssertionError("job did not finish")


# --- WAV -------------------------------------------------------------------
def test_wav_float_roundtrip_is_bit_exact():
    a = (np.random.default_rng(0).standard_normal((2, 1000)) * 0.3).astype(np.float32)
    w = read_wav(write_wav_float32(a, 48000))
    assert w.sample_rate == 48000 and w.audio.shape == (2, 1000)
    assert np.array_equal(w.audio, a)


def test_wav_reads_pcm16_and_24():
    import struct

    def pcm(bits, samples):
        width = bits // 8
        data = b"".join(int(s).to_bytes(width, "little", signed=True) for s in samples)
        fmt = struct.pack("<HHIIHH", 1, 1, 44100, 44100 * width, width, bits)
        body = b"WAVE" + b"fmt " + struct.pack("<I", 16) + fmt + b"data" + struct.pack("<I", len(data)) + data
        return b"RIFF" + struct.pack("<I", len(body)) + body

    w16 = read_wav(pcm(16, [0, 16384, -32768]))
    assert np.allclose(w16.audio[0], [0, 0.5, -1.0])
    w24 = read_wav(pcm(24, [0, 4194304, -8388608]))
    assert np.allclose(w24.audio[0], [0, 0.5, -1.0])
    with pytest.raises(WavError):
        read_wav(b"not a wav file at all")


# --- routing -----------------------------------------------------------------
def test_router():
    assert route(["vocals", "instrumental"]).id == "htdemucs"
    with pytest.raises(RouteError, match="Phase 5"):
        route(["violin"])
    with pytest.raises(RouteError):
        route([])


# --- pipeline ------------------------------------------------------------------
def test_resample_preserves_a_tone():
    sr1, sr2 = 48000, 44100
    t = np.arange(sr1) / sr1
    x = np.sin(2 * np.pi * 1000 * t)[None].astype(np.float32)
    y = resample(x, sr1, sr2)
    assert y.shape[1] == sr2
    t2 = np.arange(sr2) / sr2
    ref = np.sin(2 * np.pi * 1000 * t2)
    err = np.sqrt(np.mean((y[0, 1000:-1000] - ref[1000:-1000]) ** 2))
    assert err < 1e-3


def test_separate_with_oracle_returns_exact_stems_and_instrumental():
    st = song(seconds=4)
    stems, report = separate(st["mixture"], SR, ["vocals", "instrumental"], OracleBackend(st))
    assert set(stems) == {"vocals", "instrumental"}
    assert np.allclose(stems["vocals"], st["vocals"], atol=1e-6)
    assert np.allclose(stems["instrumental"], st["drums"] + st["bass"] + st["other"], atol=1e-5)
    assert report["reconstruction_residual_db"] < -100
    assert report["stems"]["vocals"]["rating"] == "good"


def test_separate_converts_rate_and_channels_back():
    st = song(seconds=3)
    mono48 = resample(st["mixture"], SR, 48000).mean(0, keepdims=True)
    stems, _ = separate(mono48, 48000, ["drums"], OracleBackend(steps=1))
    assert stems["drums"].shape == mono48.shape
    assert stems["drums"].dtype == np.float32


def test_silent_stem_is_flagged_not_hidden():
    st = song(seconds=3)
    fake = dict(st)
    fake["vocals"] = np.zeros_like(st["vocals"])
    _, report = separate(st["mixture"] - st["vocals"], SR, ["vocals"], OracleBackend(fake))
    assert report["stems"]["vocals"]["rating"] == "silent"


def test_invalid_input_and_output_are_rejected():
    bad = np.full((2, 4410), np.nan, dtype=np.float32)
    with pytest.raises(SeparationError):
        separate(bad, SR, ["vocals"], OracleBackend())
    st = song(seconds=2)
    broken = {k: v.copy() for k, v in st.items()}
    broken["vocals"][0, 100] = np.inf
    with pytest.raises(SeparationError, match="invalid samples"):
        separate(st["mixture"], SR, ["vocals"], OracleBackend(broken))


# --- job queue -----------------------------------------------------------------
def test_job_lifecycle_progress_and_outputs(tmp_path):
    st = song(seconds=2)
    q = JobQueue(lambda spec: OracleBackend(st, delay=0.01), workdir=tmp_path)
    j = q.submit(HTDEMUCS, ["vocals", "drums"], st["mixture"], SR)
    j = wait(q, j.id)
    assert j.state == "succeeded", j.error
    assert j.progress == 1.0
    assert sorted(j.outputs) == ["drums", "vocals"]
    w = read_wav(j.outputs["vocals"].read_bytes())
    assert np.allclose(w.audio, st["vocals"], atol=1e-6)
    assert j.public()["report"]["model"] == "htdemucs"
    assert q.delete(j.id) and not (tmp_path / j.id).exists()
    q.close()


def test_cancel_running_job(tmp_path):
    st = song(seconds=2)
    q = JobQueue(lambda spec: OracleBackend(st, delay=0.2, steps=50), workdir=tmp_path)
    j = q.submit(HTDEMUCS, ["vocals"], st["mixture"], SR)
    time.sleep(0.5)
    q.cancel(j.id)
    j = wait(q, j.id)
    assert j.state == "cancelled" and not j.outputs
    q.close()


def test_failure_is_reported_and_worker_survives(tmp_path):
    st = song(seconds=2)
    backends = iter([OracleBackend(fail=RuntimeError("boom"))])
    q = JobQueue(lambda spec: next(backends), workdir=tmp_path)
    j1 = wait(q, q.submit(HTDEMUCS, ["vocals"], st["mixture"], SR).id)
    assert j1.state == "failed" and "boom" in j1.error
    # the backend instance is cached, so the next job fails the same way but the thread is alive
    j2 = wait(q, q.submit(HTDEMUCS, ["vocals"], st["mixture"], SR).id)
    assert j2.state == "failed"
    q.close()


# --- HTTP API ------------------------------------------------------------------
def test_http_api(tmp_path):
    from fastapi.testclient import TestClient

    from sri_ai.server import create_app

    st = song(seconds=2)
    q = JobQueue(lambda spec: OracleBackend(st, delay=0.01), workdir=tmp_path)
    app = create_app(queue=q, token="t0k", origins=["http://localhost:1420"])
    with TestClient(app) as c:
        assert c.get("/v1/health").status_code == 401
        h = {"X-SRI-Token": "t0k"}
        health = c.get("/v1/health", headers=h).json()
        assert health["ok"] and health["processing"] == "local"
        assert c.get("/v1/health", headers={**h, "host": "evil.example"}).status_code == 403
        models = c.get("/v1/models", headers=h).json()
        assert "instrumental" in models["models"][0]["outputs"]
        assert c.post("/v1/jobs?stems=violin", headers=h, content=b"").status_code == 422
        assert c.post("/v1/jobs?stems=vocals", headers=h, content=b"garbage").status_code == 415
        r = c.post("/v1/jobs?stems=vocals,instrumental", headers=h, content=write_wav_float32(st["mixture"], SR))
        assert r.status_code == 202
        jid = r.json()["id"]
        assert c.get(f"/v1/jobs/{jid}/stems/vocals", headers=h).status_code in (200, 409)
        for _ in range(500):
            j = c.get(f"/v1/jobs/{jid}", headers=h).json()
            if j["state"] == "succeeded":
                break
            time.sleep(0.02)
        assert j["state"] == "succeeded" and j["outputs"] == ["instrumental", "vocals"]
        wav = c.get(f"/v1/jobs/{jid}/stems/vocals", headers=h)
        assert wav.status_code == 200 and wav.headers["content-type"] == "audio/wav"
        assert np.allclose(read_wav(wav.content).audio, st["vocals"], atol=1e-6)
        pre = c.options("/v1/jobs", headers={"Origin": "http://localhost:1420", "Access-Control-Request-Method": "POST",
                                             "Access-Control-Request-Private-Network": "true"})
        assert pre.headers.get("access-control-allow-private-network") == "true"
        assert pre.headers.get("access-control-allow-origin") == "http://localhost:1420"
        bad = c.options("/v1/jobs", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
        assert bad.headers.get("access-control-allow-origin") is None
        assert c.delete(f"/v1/jobs/{jid}", headers=h).status_code == 200


# --- the real model ------------------------------------------------------------
@pytest.mark.model
def test_htdemucs_separates_synthetic_song():
    from sri_ai.evaluate import sdr
    from sri_ai.separate import DemucsBackend

    st = song(seconds=10, seed=3)
    stems, report = separate(st["mixture"], SR, ["drums", "bass", "other", "vocals"], DemucsBackend())
    scores = {k: sdr(st[k], stems[k]) for k in ("drums", "bass", "other", "vocals")}
    melodic = sdr(st["vocals"] + st["other"], stems["vocals"] + stems["other"])
    print("SDR", scores, "vocals+other", melodic, "residual", report["reconstruction_residual_db"])
    # The synthetic song has realistic drums and bass, which the model separates well.
    # Its formant-synth "voice" is not recognised as singing (it lands in "other"), so
    # vocals are checked together with "other" here and measured properly on MUSDB18-HQ.
    assert scores["drums"] > 8, scores
    assert scores["bass"] > 3, scores
    assert melodic > 3, melodic
    assert report["reconstruction_residual_db"] < -15
