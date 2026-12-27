import json
from itertools import pairwise

import numpy as np
import pytest

from engine import story
from engine.config import ROOT

SCRIPTS = sorted((ROOT / "stories").glob("*.json"))


@pytest.fixture(autouse=True)
def quick_voice(monkeypatch):
    monkeypatch.setattr(story, "_say", lambda text, monster: np.ones(int(len(text) * 0.055 * story.RATE), np.float32) * 0.1)


@pytest.mark.parametrize("path", SCRIPTS, ids=lambda p: p.stem)
def test_every_script_is_complete(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    made, _ = story.plan(data)
    assert len(data["title"]) <= 100 and data["description"] and data["tags"]
    assert all(b["start"] == a["end"] and a["end"] - a["start"] > 0.3 for a, b in pairwise(made["shots"]))
    assert 25 < made["total"] / story.FPS < 75
    spoken = " ".join(w["text"] for c in made["captions"] for w in c["words"])
    assert len(spoken.split()) == len(" ".join(q.get("say", "") for q in data["shots"]).split())
    sounds = story.Sounds()
    for q in data["shots"]:
        for a in q.get("actors", []):
            assert a.get("kind") in ("shade", "beast") or a["who"] in data["cast"]
        for _, name, *_ in q.get("sounds", []):
            assert np.isfinite(sounds.make(name)).all()


def test_captions_do_not_overlap():
    data = json.loads(SCRIPTS[0].read_text(encoding="utf-8"))
    made, speech = story.plan(data)
    assert all(a["end"] <= b["start"] for a, b in pairwise(made["captions"]))
    assert abs(len(speech) / story.RATE - made["shots"][-1]["end"]) < 0.01
