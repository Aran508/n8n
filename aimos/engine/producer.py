"""Producer: turns a script into a finished, captioned, loudness-corrected MP4. Uses no paid service."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np

from . import sound, voice
from .config import ROOT, SetupNeeded, config
from .schema import ScriptDoc

FPS = 30
LUFS = -14.0
AFFILIATE_LABELS = ["AI presenter", "Affiliate"]


def tool(name: str, how: str) -> str:
    path = shutil.which(name)
    if not path:
        raise SetupNeeded(f"{name} is not installed. {how}")
    return path


def run(args: list[str], timeout: int = 900, **kw) -> subprocess.CompletedProcess:
    done = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, **kw)
    if done.returncode:
        raise RuntimeError(f"{Path(args[0]).stem} failed: {(done.stderr or done.stdout)[-900:]}")
    return done


def ffmpeg() -> str:
    return tool("ffmpeg", "Windows: winget install Gyan.FFmpeg. Then open a new terminal.")


def write_wav(path: Path, audio: np.ndarray) -> None:
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(voice.RATE)
        w.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())


def write_srt(path: Path, scenes: list[dict]) -> None:
    def stamp(t: float) -> str:
        ms = round(t * 1000)
        return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"

    lines, n = [], 0
    for scene in scenes:
        words = scene["words"]
        for i in range(0, len(words), 7):
            n += 1
            group = words[i : i + 7]
            lines.append(f"{n}\n{stamp(group[0]['start'])} --> {stamp(group[-1]['end'])}\n{' '.join(w['text'] for w in group)}\n")
    path.write_text("\n".join(lines), encoding="utf-8")


def loudness(path: Path) -> dict[str, float]:
    err = run([ffmpeg(), "-hide_banner", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"]).stderr
    summary = err[err.rindex("Summary:") :]
    return {
        "lufs": float(re.search(r"I:\s+(-?[\d.]+|-inf) LUFS", summary)[1]),
        "peak_db": float(re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", summary)[1]),
    }


def _node_render(props: Path, out: Path, public: Path, still: int | None = None) -> None:
    project = ROOT / "video"
    if not (project / "node_modules").exists():
        raise SetupNeeded("The animation project is not installed. Run: cd video, then: npm install")
    args = [tool("node", "Windows: winget install OpenJS.NodeJS.LTS"), "render.mjs", str(props.resolve()), str(out.resolve()), str(public.resolve())]
    if still is not None:
        args.append(str(still))
    run(args, timeout=5400, cwd=project, env=os.environ.copy())


def build(doc: ScriptDoc, kind: str, out_dir: Path, footage: Path | None = None) -> dict:
    """Render ``doc``. Safe to repeat: output is replaced only once the new file is complete."""
    cfg = config()
    out_dir.mkdir(parents=True, exist_ok=True)
    presenter = kind == "reel"
    seed = int(hashlib.sha256(doc.title.encode()).hexdigest()[:8], 16)
    speech, timed = voice.narrate([s.say for s in doc.scenes], presenter)
    write_wav(out_dir / "mix.wav", sound.mix(speech, [t["start"] for t in timed[1:]], seed))
    write_srt(out_dir / "captions.srt", timed)

    public = out_dir / "public"
    public.mkdir(exist_ok=True)
    clip = None
    if footage:
        clip = f"footage{footage.suffix.lower()}"
        shutil.copyfile(footage, public / clip)
    scenes = []
    for scene, t in zip(doc.scenes, timed, strict=True):
        visual = scene.visual.model_dump(by_alias=True, exclude_none=True)
        if visual["type"] == "footage":
            visual["src"] = clip
        scenes.append({**t, "visual": visual})
    size = (1920, 1080) if kind == "long" else (1080, 1920)
    duration = len(speech) / voice.RATE
    props = {
        "width": size[0], "height": size[1], "fps": FPS, "duration": duration, "channel": "",
        "brand": cfg.brand.model_dump(),
        "labels": AFFILIATE_LABELS if presenter else [],
        "presenter": cfg.presenter.model_dump() if presenter else None,
        "mouth": voice.mouth_shape(speech, FPS) if presenter else [],
        "scenes": scenes,
    }
    props_path = out_dir / "props.json"
    props_path.write_text(json.dumps(props), encoding="utf-8")
    silent = out_dir / "silent.mp4"
    _node_render(props_path, silent, public)

    # Two passes: measure the mix, then correct it linearly to the platforms' usual loudness.
    level = "aformat=channel_layouts=stereo,acompressor=threshold=-20dB:ratio=4:attack=5:release=120:makeup=4"
    target = f"{level},loudnorm=I={LUFS}:TP=-1.5:LRA=11"
    probe = run([ffmpeg(), "-hide_banner", "-i", str(out_dir / "mix.wav"), "-af", f"{target}:print_format=json", "-f", "null", "-"]).stderr
    m = json.loads(probe[probe.rindex("{") : probe.rindex("}") + 1])
    second = (f"{target}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
              f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true")
    partial = out_dir / "partial.mp4"
    run([ffmpeg(), "-y", "-i", str(silent), "-i", str(out_dir / "mix.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy",
         "-af", second, "-ar", "48000", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(partial)])
    final = out_dir / "final.mp4"
    partial.replace(final)
    # The hook, once its drawing has fully appeared, doubles as the cover image.
    cover = min(2.0, timed[0]["end"] * 0.8)
    run([ffmpeg(), "-y", "-ss", str(cover), "-i", str(final), "-frames:v", "1", "-q:v", "2", str(out_dir / "cover.jpg")])
    silent.unlink()
    return {"duration": duration, "voice": voice.engine_name(), **loudness(final)}


def content_hash(folder: Path, doc: ScriptDoc) -> str:
    """Fingerprint of exactly what would be published: the file plus its title and description."""
    h = hashlib.sha256((folder / "final.mp4").read_bytes())
    h.update(json.dumps([doc.title, doc.description, doc.hashtags]).encode())
    return h.hexdigest()
