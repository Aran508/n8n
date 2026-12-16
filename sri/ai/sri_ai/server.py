"""Local HTTP API for the SRI app.

Security model:
- binds to 127.0.0.1 only; requests with any other Host header are refused
  (protects against DNS rebinding)
- CORS limited to the SRI app origins (SRI_AI_ORIGINS)
- optional shared token (SRI_AI_TOKEN), sent as X-SRI-Token; the desktop host
  will generate one per launch
- audio is kept in memory and a private temp folder, deleted with the job
"""
from __future__ import annotations

import argparse
import os
import secrets
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import __version__
from .jobs import JobQueue
from .models import REGISTRY, REQUESTABLE, RouteError, device_info, is_downloaded, route
from .wavio import WavError, read_wav

DEFAULT_ORIGINS = "http://localhost:1420,http://127.0.0.1:1420,tauri://localhost,http://tauri.localhost,https://tauri.localhost"
ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]", "testserver"}


def host_of(header: str) -> str:
    if header.startswith("["):
        return header[: header.find("]") + 1]
    return header.rsplit(":", 1)[0]


def default_factory(spec):
    from .separate import DemucsBackend

    return DemucsBackend(spec)


def create_app(queue: JobQueue | None = None, factory=None, token: str | None = None, origins: list[str] | None = None,
               max_upload_mb: int = 1024) -> FastAPI:
    state = {"queue": queue}

    @asynccontextmanager
    async def lifespan(app):
        if state["queue"] is None:
            state["queue"] = JobQueue(factory or default_factory)
        yield
        state["queue"].close()

    app = FastAPI(title="SRI AI worker", version=__version__, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins if origins is not None else DEFAULT_ORIGINS.split(","),
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-SRI-Token"],
        max_age=600,
    )

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if host_of(request.headers.get("host", "")) not in ALLOWED_HOSTS:
            return JSONResponse({"detail": "Host not allowed"}, status_code=403)
        if request.method == "OPTIONS":
            response = await call_next(request)
            # Chrome Private Network Access preflight
            if request.headers.get("access-control-request-private-network") == "true":
                response.headers["Access-Control-Allow-Private-Network"] = "true"
            return response
        if token and not secrets.compare_digest(request.headers.get("x-sri-token", ""), token):
            return JSONResponse({"detail": "Missing or wrong X-SRI-Token"}, status_code=401)
        return await call_next(request)

    def q() -> JobQueue:
        if state["queue"] is None:
            raise HTTPException(503, "Worker starting")
        return state["queue"]

    @app.get("/v1/health")
    def health():
        info = device_info()
        return {
            "ok": True,
            "service": "sri-ai",
            "version": __version__,
            **info,
            "busy": q().busy(),
            "loaded_models": q().loaded_models(),
            "token_required": bool(token),
            "processing": "local",
        }

    @app.get("/v1/models")
    def models():
        return {
            "requestable": list(REQUESTABLE),
            "models": [{**m.public(), "downloaded": is_downloaded(m)} for m in REGISTRY.values()],
        }

    @app.post("/v1/jobs")
    async def create_job(request: Request, stems: str, model: str | None = None):
        wanted = [s.strip() for s in stems.split(",") if s.strip()]
        try:
            spec = route(wanted, model)
        except RouteError as e:
            raise HTTPException(422, str(e))
        length = int(request.headers.get("content-length") or 0)
        if length > max_upload_mb * 1024 * 1024:
            raise HTTPException(413, f"Audio larger than {max_upload_mb} MB")
        body = await request.body()
        if len(body) > max_upload_mb * 1024 * 1024:
            raise HTTPException(413, f"Audio larger than {max_upload_mb} MB")
        try:
            wav = read_wav(body)
        except WavError as e:
            raise HTTPException(415, f"Send audio as WAV: {e}")
        if wav.frames < wav.sample_rate // 10:
            raise HTTPException(422, "Audio shorter than 0.1 s")
        job = q().submit(spec, wanted, wav.audio, wav.sample_rate)
        return JSONResponse(job.public(), status_code=202)

    @app.get("/v1/jobs")
    def list_jobs():
        return {"jobs": [j.public() for j in q().list()]}

    def _job(job_id: str):
        job = q().get(job_id)
        if job is None:
            raise HTTPException(404, "No such job")
        return job

    @app.get("/v1/jobs/{job_id}")
    def get_job(job_id: str):
        return _job(job_id).public()

    @app.post("/v1/jobs/{job_id}/cancel")
    def cancel_job(job_id: str):
        q().cancel(job_id)
        return _job(job_id).public()

    @app.get("/v1/jobs/{job_id}/stems/{name}")
    def get_stem(job_id: str, name: str):
        job = _job(job_id)
        if job.state != "succeeded":
            raise HTTPException(409, f"Job is {job.state}; stems are only available after it succeeds")
        path = job.outputs.get(name)
        if path is None:
            raise HTTPException(404, "No such stem in this job")
        return FileResponse(path, media_type="audio/wav", filename=f"{name}.wav")

    @app.delete("/v1/jobs/{job_id}")
    def delete_job(job_id: str):
        if not q().delete(job_id):
            raise HTTPException(404, "No such job")
        return {"deleted": job_id}

    return app


def main() -> None:
    p = argparse.ArgumentParser(description="SRI local AI worker")
    p.add_argument("--port", type=int, default=int(os.environ.get("SRI_AI_PORT", 8765)))
    p.add_argument("--threads", type=int, default=int(os.environ.get("SRI_AI_THREADS", max(1, (os.cpu_count() or 2) // 2))),
                   help="CPU threads for inference (default: half the cores, so playback and the UI keep headroom)")
    args = p.parse_args()
    import torch
    import uvicorn

    torch.set_num_threads(max(1, args.threads))
    try:
        os.nice(5)  # below-normal priority so the audio thread keeps headroom
    except (AttributeError, OSError):
        pass
    token = os.environ.get("SRI_AI_TOKEN") or None
    origins = os.environ.get("SRI_AI_ORIGINS", DEFAULT_ORIGINS).split(",")
    app = create_app(token=token, origins=origins)
    print(f"SRI AI worker {__version__} on http://127.0.0.1:{args.port} · {torch.get_num_threads()} threads · audio stays on this computer")
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
