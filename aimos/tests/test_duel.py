import json

import pytest

from engine import duel, league


def test_same_seed_gives_the_same_duel_and_result():
    a, b = duel.simulate(20), duel.simulate(20)
    assert a["events"] == b["events"] and a["loser"] == b["loser"]


def test_video_shows_the_simulated_winner():
    d = duel.simulate(20)
    assert duel.excitement(d) > 0
    scene = duel.direct(d, ["Blaze", "Drip"])
    last = scene["frames"][-1]["st"]
    assert last[d["loser"]][6] == 0 and last[1 - d["loser"]][6] > 0
    assert scene["captions"][-1][1] == f"{['Blaze', 'Drip'][1 - d['loser']]} wins!"
    damage = sum(e["dmg"] for e in d["events"] if e["kind"] == "hit" and e["who"] != d["loser"])
    assert damage >= 100


def test_plan_is_sixty_different_videos_with_real_winners(tmp_path, monkeypatch):
    monkeypatch.setattr(league, "LOG", tmp_path / "log.json")
    titles, finals, countries = set(), 0, 0
    for number in range(league.VIDEOS):
        plan = league.upcoming()
        assert len(set(plan["names"])) == 2 and plan["number"] == number + 1
        text = league.words(plan)
        assert len(text["title"]) <= 100
        titles.add(text["title"])
        winner = plan["names"][number % 2]
        assert league.teaser(plan, winner)
        finals += plan["round"] == "Grand Final"
        countries += plan["round"] == "Countries"
        facts = {**plan, **text, "winner": winner, "seed": 1}
        league.record(facts, "x")
        with pytest.raises(ValueError):
            league.record(facts, "x")
    assert league.upcoming() is None and len(titles) == league.VIDEOS and finals == 3 and countries == 15


def test_send_refuses_wrong_address_and_early_posts(tmp_path, monkeypatch):
    monkeypatch.setattr(league, "LOG", tmp_path / "log.json")
    with pytest.raises(ValueError):
        league.send(tmp_path, "https://example.com/upload")
    league.record({"number": 1, "cup": 1, "winner": "Boo", "title": "t", "seed": 1}, "x")
    (tmp_path / "details.json").write_text(json.dumps({"number": 2}))
    with pytest.raises(ValueError, match="not due"):
        league.send(tmp_path, league.UPLOAD + "?upload_id=1")


def test_stories_and_duels_share_one_log(tmp_path, monkeypatch):
    monkeypatch.setattr(league, "LOG", tmp_path / "log.json")
    league._log({"kind": "story", "slug": "a", "title": "A", "video_id": "x"})
    assert league.upcoming()["number"] == 1 and league.too_soon()
    assert league.told("a", "other") and league.told("other", "A") and not league.told("b", "B")
