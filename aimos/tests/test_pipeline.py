"""State machine, approvals, scheduling, retries."""

from datetime import timedelta

import httpx
import pytest
from conftest import get, sample

from engine import checker, config, db, pipeline, producer, publisher, writer
from engine.db import now, session


def quiet(*_a, **_k):
    return True


def test_same_question_is_never_queued_twice():
    with session() as s:
        assert pipeline.add_topic(s, "Why do springs have flat ends?")
        assert pipeline.add_topic(s, "why does a spring have a flat end") is None


def test_every_step_is_safe_to_run_twice(add_video):
    vid = add_video()
    with session() as s:
        v = s.get(db.Video, vid)
        assert pipeline.approve(s, v)
        assert not pipeline.approve(s, v)
    assert get(vid).state == "approved"


def test_a_note_must_say_something():
    with session() as s:
        v = pipeline.add_topic(s, "Why do springs have flat ends?")
        with pytest.raises(ValueError):
            writer.save_note(s, v, "ok")
        assert writer.save_note(s, v, "A flat end keeps the load on the centre line.")
        assert v.state == "noted"


def test_rewrites_stop_after_three(add_video):
    vid = add_video("scripted")
    for _ in range(4):
        with session() as s:
            v = s.get(db.Video, vid)
            checker.send_back(s, v, "too similar")
            if v.state == "noted":
                db.move(s, v, "noted", "scripted")
    assert get(vid).state == "failed"


def test_repeated_errors_end_in_failed_with_one_message(add_video, monkeypatch):
    vid, told = add_video("produced"), []

    def broken(*a):
        raise RuntimeError("disk full")

    monkeypatch.setattr(pipeline.gate, "run_gate", broken)
    for _ in range(6):
        with session() as s:
            s.get(db.Video, vid).retry_after = None
        pipeline.tick(told.append, quiet)
    v = get(vid)
    assert v.state == "failed" and v.failed_from == "produced" and len(told) == 1 and "disk full" in told[0]
    with session() as s:
        assert pipeline.retry(s, s.get(db.Video, vid))
    assert get(vid).state == "produced"


def test_one_broken_video_does_not_stop_the_others(add_video, monkeypatch):
    bad, good = add_video("produced", topic="a"), add_video("approved", topic="b")
    monkeypatch.setattr(pipeline.gate, "run_gate", lambda *a: 1 / 0)
    pipeline.tick(quiet, quiet)
    assert get(good).state == "scheduled" and get(bad).error


def test_missing_setup_waits_instead_of_failing(add_video, monkeypatch):
    vid, told = add_video("noted"), []

    def offline(*a, **k):
        raise config.SetupNeeded("Ollama is not running")

    monkeypatch.setattr(pipeline.writer, "write", offline)
    for _ in range(8):
        with session() as s:
            s.get(db.Video, vid).retry_after = None
        pipeline.tick(told.append, quiet)
    assert get(vid).state == "noted" and len(told) == 1


def test_slots_are_unique_and_in_order(add_video):
    ids = [add_video("approved", topic=str(i)) for i in range(7)]
    pipeline.tick(quiet, quiet)
    times = [get(i).scheduled_for for i in ids]
    assert len(set(times)) == 7 and times == sorted(times) and times[0] > now() + timedelta(minutes=80)
    zone = config.config().tz
    assert {f"{t.astimezone(zone):%H:%M}" for t in times} <= set(config.config().stages[1])


def test_long_video_goes_out_on_sunday(add_video):
    vid = add_video("approved", kind="long")
    pipeline.tick(quiet, quiet)
    at = get(vid).scheduled_for.astimezone(config.config().tz)
    assert at.weekday() == 6 and f"{at:%H:%M}" == "10:00"


def test_fix_needs_a_new_approval(add_video):
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3))
    with session() as s:
        assert pipeline.fix(s, s.get(db.Video, vid), "make the hook shorter")
    v = get(vid)
    assert v.state == "noted" and v.approved_hash is None and v.scheduled_for is None and v.fix_request


def test_reels_are_never_approved_automatically(add_video, monkeypatch):
    monkeypatch.setattr(config.config().youtube, "approval_mode", "exceptions_only")
    reel, short = add_video(channel="instagram", kind="reel", topic="r"), add_video(topic="s")
    with session() as s:
        assert not pipeline.may_auto_approve(s, s.get(db.Video, short))  # no track record yet
        for i in range(35):
            s.add(db.Video(channel="youtube", kind="short", topic=f"t{i}", topic_key=f"t{i}", state="measured", live_at=now() - timedelta(days=61),
                           decided_at=now() - timedelta(days=30), approved_by="owner"))
        s.flush()
        assert pipeline.may_auto_approve(s, s.get(db.Video, short))
        assert not pipeline.may_auto_approve(s, s.get(db.Video, reel))
        for i in range(3):
            s.add(db.Video(channel="youtube", kind="short", topic=f"x{i}", topic_key=f"x{i}", state="rejected", decided_at=now()))
        s.flush()
        assert not pipeline.may_auto_approve(s, s.get(db.Video, short))  # over 5% rejected


def test_dry_run_exports_and_posts_nothing(add_video, tmp_path):
    vid, told = add_video("scheduled", scheduled_for=now() + timedelta(hours=3)), []
    pipeline.tick(told.append, quiet)  # any platform call would fail the test
    pipeline.tick(told.append, quiet)
    details = list((tmp_path / "export").rglob("details.txt"))
    assert len(details) == 1 and len(told) == 1 and "TITLE" in details[0].read_text(encoding="utf-8")
    assert publisher.mark_live(vid, "https://youtu.be/abcdefghijk")
    assert get(vid).state == "live" and get(vid).external_id == "abcdefghijk"


def test_changed_file_is_not_posted(add_video):
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3))
    (config.video_dir(vid) / "final.mp4").write_bytes(b"something else")
    with pytest.raises(RuntimeError, match="changed after it was approved"):
        publisher.export(get(vid))


def test_script_changed_during_render_is_dropped(add_video, monkeypatch):
    vid = add_video("fact_checked")

    def slow_render(doc, kind, folder, footage):
        with session() as s:
            assert pipeline.fix(s, s.get(db.Video, vid), "different ending please")
        return {"voice": "x", "duration": 40}

    monkeypatch.setattr(producer, "build", slow_render)
    pipeline.tick(quiet, quiet)
    assert get(vid).state in ("noted",)


def test_local_model_retries_until_the_script_is_valid(monkeypatch, web):
    replies = iter(["{not json", __import__("json").dumps(sample())])
    sent = []

    monkeypatch.setattr(config.config(), "writer", "ollama")

    def ollama(url, json, timeout):
        sent.append(json)
        return httpx.Response(200, json={"message": {"content": next(replies)}}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", ollama)
    monkeypatch.setattr(writer.evidence, "research", lambda *a: [])
    with session() as s:
        v = pipeline.add_topic(s, "Why do bolts stretch?")
        writer.save_note(s, v, "Torque mostly measures friction.")
        writer.write(s, v)
        assert v.state == "scripted"
    assert "invalid" in sent[1]["messages"][-1]["content"] and "Torque mostly" in sent[0]["messages"][1]["content"]


def test_story_structures_rotate(add_video):
    seen = set()
    for i in range(7):
        with session() as s:
            name = writer.next_structure(s, "youtube")
            seen.add(name)
            s.add(db.Video(channel="youtube", kind="short", topic=str(i), topic_key=str(i), script={**sample(), "structure": name}))
    assert len(seen) == 7
