from engine import duel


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
