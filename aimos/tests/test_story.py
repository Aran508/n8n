import json
from itertools import pairwise

import numpy as np
import pytest

from engine import story
from engine.config import ROOT

SCRIPTS = sorted((ROOT / "stories").glob("*.json"))


def spoken(text, monster):
    seconds, words = len(text) * 0.055 + (0.5 if monster else 0), text.split()
    return np.ones(int(seconds * story.RATE), np.float32) * 0.1, [i * len(text) * 0.055 / len(words) for i in range(len(words))]


@pytest.fixture(autouse=True)
def quick_voice(monkeypatch):
    monkeypatch.setattr(story, "_say", spoken)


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
    for i, q in enumerate(data["shots"]):
        assert all(made["shots"][i]["start"] - 0.1 < story.moment(made, i, k) < made["shots"][i]["end"] for k, *_ in q.get("sounds", []) if isinstance(k, str))
        for a in q.get("actors", []):
            assert a.get("kind") in ("shade", "beast", "deer", "tree", "imp", "shadow", "dark", "glasses", "cake") or a["who"] in data["cast"]
        for _, name, *_ in q.get("sounds", []):
            assert np.isfinite(sounds.make(name)).all()


def test_captions_do_not_overlap():
    data = json.loads(SCRIPTS[0].read_text(encoding="utf-8"))
    made, speech = story.plan(data)
    assert all(a["end"] <= b["start"] for a, b in pairwise(made["captions"]))
    assert abs(len(speech) / story.RATE - made["shots"][-1]["end"]) < 0.01


def test_a_loud_effect_never_covers_the_voice():
    t = np.arange(story.RATE) / story.RATE
    voice, bed = 0.2 * np.sin(2 * np.pi * 700 * t), 0.9 * np.sin(2 * np.pi * 900 * t)
    gain = story.room({"captions": [{"start": 0.3, "end": 0.8}]}, voice, bed)
    assert gain[int(0.55 * story.RATE)] < 0.21 and gain[[0, -1]] == pytest.approx([1, 1])
