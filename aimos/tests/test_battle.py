"""Who Survives: fair, repeatable fights and commentary that matches them."""

import json
import shutil

import pytest

from engine import battle


@pytest.fixture(scope="module")
def fight():
    return battle.simulate(1071)


def test_same_course_gives_the_same_fight(fight):
    assert battle.simulate(1071).balls == fight.balls


def test_exactly_one_survivor(fight):
    gone = [i for _, i in fight.outs]
    assert len(set(gone)) == 3 and fight.winner not in gone and battle.excitement(fight) > 0


def test_no_character_is_favoured():
    wins = [battle.simulate(s).winner for s in range(60)]
    assert all(wins.count(i) >= 5 for i in range(4))


def test_commentary_is_true(fight):
    said = battle.lines(fight)
    for (at, who), (when, text) in zip(fight.outs[:2], [x for x in said if " is out" in x[1]], strict=True):
        assert at == when and text.startswith(battle.CAST[who][0])
    assert said[-1][1].startswith(battle.CAST[fight.winner][0] + " survives")


def test_title_and_description_do_not_spoil_the_winner(fight):
    d = battle.details(fight, 3)
    assert "Round 3" in d["title"] and not any(n in d["title"] for n, _ in battle.CAST) and "simulat" in d["description"]


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs FFmpeg")
def test_real_video(tmp_path):
    out = tmp_path / "round"
    facts = battle.build(1000, 1, out)
    assert 25 <= facts["seconds"] <= 45 and -16 <= facts["lufs"] <= -12 and facts["peak_db"] < 0
    assert sorted(p.name for p in out.iterdir()) == ["cover.jpg", "details.json", "final.mp4"]
    assert json.loads((out / "details.json").read_text())["seed"] == facts["seed"]
