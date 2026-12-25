"""Who Survives: fair, repeatable fights and commentary that matches them."""

import json
import shutil

import pytest

from engine import battle, seasons


@pytest.fixture(scope="module")
def fight():
    return next(f for f in map(battle.simulate, range(1000, 1400)) if battle.excitement(f) > 0)


def test_same_course_gives_the_same_fight(fight):
    assert battle.simulate(fight.seed).balls == fight.balls


def test_exactly_one_survivor(fight):
    gone = [i for _, i, _ in fight.outs]
    assert len(set(gone)) == 3 and fight.winner not in gone and battle.excitement(fight) > 0


def test_no_character_is_favoured():
    wins = [battle.simulate(s).winner for s in range(60)]
    assert all(wins.count(i) >= 5 for i in range(4))


def test_commentary_is_true(fight):
    said = battle.lines(fight)
    exits = [x for x in said if " left!" in x[1]]
    for (at, who, how), (when, text) in zip(fight.outs[:2], exits, strict=True):
        assert 0 <= when - fight.at(at) < 0.5
        assert any(text.startswith(joke.format(battle.CAST[who][0])) for joke in battle.JOKES[how])
    assert said[-1][1].startswith(battle.CAST[fight.winner][0] + " survives")


def test_slow_motion_shows_every_moment_in_order(fight):
    assert fight.shown == sorted(set(fight.shown)) and fight.shown[-1] == len(fight.balls) - 1
    for t, i, _ in fight.outs:  # the first frame of an exit is the first frame without the character
        n = round(fight.at(t) * battle.FPS)
        assert fight.balls[fight.shown[n]][i] is None and fight.balls[fight.shown[n - 1]][i]


def test_title_and_description_do_not_spoil_the_winner(fight):
    d = battle.details(fight, 3)
    assert "Round 3" in d["title"] and not any(n in d["title"] for n, _ in battle.CAST) and "simulat" in d["description"]


@pytest.mark.slow
@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs FFmpeg")
def test_real_video(tmp_path):
    out = tmp_path / "round"
    facts = battle.build(1000, 1, out)
    assert 15 <= facts["seconds"] <= 34 and -16 <= facts["lufs"] <= -12 and facts["peak_db"] < 0
    assert sorted(p.name for p in out.iterdir()) == ["cover.jpg", "details.json", "final.mp4"]
    assert json.loads((out / "details.json").read_text())["seed"] == facts["seed"]


def test_tournament_episodes_never_spoil_and_always_tease(fight):
    f = battle.simulate(fight.seed)
    for episode in range(1, 6):
        f.episode, f.finalists = episode, [0, 5, 9, 14][: min(4, episode - 1)]
        f.team = f.finalists if episode == 5 else [(episode - 1) * 4 + i for i in range(4)]
        said, title = battle.lines(f), battle.details(f, episode)["title"]
        winner = f.cast[f.winner][0]
        assert said[-1][1].startswith(winner) and winner not in title and len(title) <= 100
        assert ("Next: " in said[-1][1]) == (episode < 5)
    assert len(battle.CAST) == len({n for n, _ in battle.CAST}) == 16


def test_thirty_day_plan_never_repeats_or_posts_twice(tmp_path, monkeypatch):
    monkeypatch.setattr(seasons, "LOG", tmp_path / "log.json")
    monkeypatch.setattr(seasons, "HOURS_APART", 0)
    seen, titles = set(), set()
    for _ in range(seasons.VIDEOS):
        season, episode, finalists = seasons.upcoming()
        assert len(finalists) == episode - 1 and (season, episode) not in seen
        seen.add((season, episode))
        team = finalists if episode == 5 else seasons.team(season, episode)
        f = battle.Fight(1, [], winner=0, team=team, episode=episode, season=season, finalists=finalists)
        facts = battle.details(f, episode)
        assert len(facts["title"]) <= 100
        titles.add(facts["title"])
        seasons.record(facts, "x")
        with pytest.raises(ValueError):
            seasons.record(facts, "x")
    assert seasons.upcoming() is None and len(titles) == seasons.VIDEOS


def test_send_refuses_wrong_address_and_early_posts(tmp_path, monkeypatch):
    monkeypatch.setattr(seasons, "LOG", tmp_path / "log.json")
    facts = {"season": 2, "episode": 1, "title": "t", "winner": "w", "winner_id": 1, "seed": 1}
    with pytest.raises(ValueError):
        battle.send(tmp_path, "https://example.com/upload")
    seasons.record(facts, "x")
    (tmp_path / "details.json").write_text(json.dumps({**facts, "episode": 2}))
    with pytest.raises(ValueError, match="not due"):
        battle.send(tmp_path, "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=1")
