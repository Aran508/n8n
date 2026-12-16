"""Background job queue. One inference at a time on a dedicated thread,
so the HTTP server (and the app's playback) never waits on the model."""
from __future__ import annotations

import queue
import shutil
import tempfile
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

from .models import Backend, ModelSpec
from .separate import Cancelled, SeparationError, separate
from .wavio import write_wav_float32

STATES = ("queued", "running", "succeeded", "failed", "cancelled")


@dataclass
class Job:
    id: str
    spec: ModelSpec
    stems: list[str]
    sample_rate: int
    channels: int
    frames: int
    audio: np.ndarray | None
    state: str = "queued"
    progress: float = 0.0
    stage: str = "Waiting in queue"
    error: str | None = None
    report: dict | None = None
    outputs: dict[str, Path] = field(default_factory=dict)
    created: float = field(default_factory=time.time)
    started: float | None = None
    finished: float | None = None
    cancel: threading.Event = field(default_factory=threading.Event)

    def public(self) -> dict:
        return {
            "id": self.id,
            "model": self.spec.id,
            "model_version": self.spec.version,
            "stems": self.stems,
            "state": self.state,
            "progress": round(self.progress, 4),
            "stage": self.stage,
            "error": self.error,
            "report": self.report,
            "outputs": sorted(self.outputs),
            "sample_rate": self.sample_rate,
            "channels": self.channels,
            "frames": self.frames,
            "created": self.created,
            "started": self.started,
            "finished": self.finished,
            "elapsed": (self.finished or time.time()) - self.started if self.started else 0.0,
        }


class JobQueue:
    def __init__(self, backend_factory: Callable[[ModelSpec], Backend], workdir: Path | None = None, keep_seconds: float = 3600):
        self._factory = backend_factory
        self._backends: dict[str, Backend] = {}
        self._jobs: dict[str, Job] = {}
        self._lock = threading.Lock()
        self._q: queue.Queue[str | None] = queue.Queue()
        self._dir = Path(workdir or tempfile.mkdtemp(prefix="sri-ai-"))
        self._dir.mkdir(parents=True, exist_ok=True)
        self._keep = keep_seconds
        self._thread = threading.Thread(target=self._run, name="sri-ai-jobs", daemon=True)
        self._thread.start()

    # --- public API -------------------------------------------------------
    def submit(self, spec: ModelSpec, stems: list[str], audio: np.ndarray, sample_rate: int) -> Job:
        job = Job(uuid.uuid4().hex, spec, list(stems), sample_rate, int(audio.shape[0]), int(audio.shape[1]), audio)
        with self._lock:
            self._jobs[job.id] = job
        self._q.put(job.id)
        self._gc()
        return job

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def list(self) -> list[Job]:
        with self._lock:
            return list(self._jobs.values())

    def cancel(self, job_id: str) -> Job | None:
        job = self.get(job_id)
        if job is None:
            return None
        job.cancel.set()
        if job.state == "queued":
            self._finish(job, "cancelled", stage="Cancelled before it started")
        return job

    def delete(self, job_id: str) -> bool:
        job = self.get(job_id)
        if job is None:
            return False
        job.cancel.set()
        with self._lock:
            self._jobs.pop(job_id, None)
        shutil.rmtree(self._dir / job_id, ignore_errors=True)
        return True

    def busy(self) -> bool:
        return any(j.state in ("queued", "running") for j in self.list())

    def loaded_models(self) -> list[str]:
        return list(self._backends)

    def close(self) -> None:
        for j in self.list():
            j.cancel.set()
        self._q.put(None)
        self._thread.join(timeout=10)
        shutil.rmtree(self._dir, ignore_errors=True)

    # --- worker -----------------------------------------------------------
    def _finish(self, job: Job, state: str, stage: str, error: str | None = None) -> None:
        job.state = state
        job.stage = stage
        job.error = error
        job.finished = time.time()
        job.audio = None  # free the input

    def _backend(self, spec: ModelSpec) -> Backend:
        b = self._backends.get(spec.id)
        if b is None:
            b = self._factory(spec)
            self._backends[spec.id] = b
        return b

    def _run(self) -> None:
        while True:
            job_id = self._q.get()
            if job_id is None:
                return
            job = self.get(job_id)
            if job is None or job.state != "queued":
                continue
            job.state, job.started, job.stage = "running", time.time(), "Loading model"
            try:
                if job.cancel.is_set():
                    raise Cancelled()
                backend = self._backend(job.spec)

                def progress(p: float, stage: str) -> None:
                    job.progress = max(job.progress, min(1.0, p))
                    job.stage = stage

                stems, report = separate(job.audio, job.sample_rate, job.stems, backend, progress, job.cancel.is_set)
                out = self._dir / job.id
                out.mkdir(parents=True, exist_ok=True)
                for name, a in stems.items():
                    path = out / f"{name}.wav"
                    path.write_bytes(write_wav_float32(a, job.sample_rate))
                    job.outputs[name] = path
                job.report = report
                job.progress = 1.0
                self._finish(job, "succeeded", "Done")
            except Cancelled:
                self._finish(job, "cancelled", "Cancelled")
            except (SeparationError, ValueError) as e:
                self._finish(job, "failed", "Failed", str(e))
            except Exception as e:  # keep the worker alive; report the failure honestly
                traceback.print_exc()
                self._finish(job, "failed", "Failed", f"{type(e).__name__}: {e}")

    def _gc(self) -> None:
        now = time.time()
        for j in self.list():
            if j.finished and now - j.finished > self._keep:
                self.delete(j.id)
