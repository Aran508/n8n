"""The real thing: note to live, with real speech, animation and FFmpeg. Takes a few minutes: pytest -m slow"""

import json
import shutil

import pytest
from conftest import get, sample

from engine import checker, cli, config, db, pipeline, publisher
from engine.db import session


@pytest.mark.slow
@pytest.mark.skipif(not (config.ROOT / "video" / "node_modules").exists() or not shutil.which("ffmpeg"), reason="needs npm install and FFmpeg")
def test_topic_to_live(web, monkeypatch, tmp_path):
    monkeypatch.setattr(checker.evidence, "client", web)
    monkeypatch.setattr(config.config(), "writer", "claude_code")
    cli.main(["add-topic", "Why do bolts stretch?"])
    cli.main(["note", "1", "Torque mostly measures friction, so dry and oiled threads clamp differently."])
    pipeline.tick(print, print)
    brief = json.loads((config.data_dir() / "briefs" / "1.json").read_text(encoding="utf-8"))
    assert brief["engineers_note"].startswith("Torque")
    script = tmp_path / "s.json"
    script.write_text(json.dumps(sample()), encoding="utf-8")
    cli.main(["import-script", "1", str(script)])
    reviews = []
    for expected in ("fact_checked", "produced", "gate_passed"):
        pipeline.tick(print, reviews.append)
        assert get(1).state == expected, get(1).fix_request or get(1).error
    v = get(1)
    assert v.gate["passed"] and 30 <= v.gate["seconds"] <= 60 and -16 <= v.gate["lufs"] <= -12
    pipeline.tick(print, lambda video: reviews.append(video) or True)
    assert len(reviews) == 1
    cli.main(["approve", "1"])
    pipeline.tick(print, print)
    pipeline.tick(print, print)
    assert list((tmp_path / "export").rglob("final.mp4"))
    assert publisher.mark_live(1, "https://youtube.com/shorts/abcdefghijk")
    with session() as s:
        assert [e.kind for e in reversed(pipeline.history(s, 1))][-1] == "live"
        assert s.get(db.Video, 1).state == "live"
