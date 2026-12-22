"""Telegram, products, sales import and reports."""

import json
from datetime import date, timedelta

import httpx
import pytest
from conftest import get

from engine import analyst, cli, db, pipeline, products, scout
from engine.config import data_dir, secret
from engine.db import now, session
from engine.telegram import Bot


@pytest.fixture
def bot():
    sent = []

    def handler(r):
        body = r.read()
        sent.append((r.url.path.rsplit("/", 1)[1], json.loads(body) if r.headers["content-type"] == "application/json" else body))
        return httpx.Response(200, json={"ok": True, "result": {}})

    b = Bot("1:t", "42", httpx.Client(transport=httpx.MockTransport(handler)))
    b.sent = sent
    return b


def press(bot, vid, action, version=None, chat=42):
    version = version or get(vid).content_hash[:12]
    bot.handle({"callback_query": {"id": "q", "data": f"{action}:{vid}:{version}", "message": {"chat": {"id": chat}}}})


def write(bot, text, reply_to=None, chat=42):
    bot.handle({"message": {"chat": {"id": chat}, "text": text, **({"reply_to_message": {"text": reply_to}} if reply_to else {})}})


def test_only_the_owner_is_obeyed(bot, add_video):
    vid = add_video()
    press(bot, vid, "approve", chat=666)
    write(bot, "/pause", chat=666)
    assert get(vid).state == "gate_passed" and bot.sent == []


def test_buttons(bot, add_video):
    a, r = add_video(topic="a"), add_video(topic="r")
    press(bot, a, "approve")
    press(bot, r, "reject")
    assert get(a).state == "approved" and get(r).state == "rejected"


def test_old_message_cannot_approve_a_new_version(bot, add_video):
    vid = add_video()
    press(bot, vid, "approve", version="000000000000")
    assert get(vid).state == "gate_passed" and "older version" in bot.sent[-1][1]["text"]


def test_note_and_fix_by_replying(bot, add_video):
    with session() as s:
        idea = pipeline.add_topic(s, "Why do springs have flat ends?")
    bot.ask_note(idea)
    write(bot, "Flat ends keep the load on the centre line.", reply_to=bot.sent[-1][1]["text"])
    assert get(idea.id).state == "noted"
    vid = add_video()
    press(bot, vid, "fix")
    write(bot, "Shorter hook please", reply_to=f"Fix #{vid}: what should change?")
    assert get(vid).state == "noted" and get(vid).fix_request == "Shorter hook please"


def test_review_message_has_sources_and_buttons(bot, add_video):
    vid = add_video(sources=[{"claim": "c", "url": "https://a.com/x", "quote": "q", "title": "t"}])
    assert bot.send_review(get(vid))
    assert [m for m, _ in bot.sent] == ["sendMessage", "sendVideo"] and b"inline_keyboard" in bot.sent[1][1]


@pytest.mark.parametrize("text", ["/note 999 hello", "/note", "/live abc", "/live 1 notalink", "hello", "/fix"])
def test_bad_messages_get_a_helpful_answer(bot, text):
    write(bot, text)
    assert bot.sent[-1][0] == "sendMessage"


SHEET = """
- name: Digital caliper
  maker: Example Tools
  link: https://www.amazon.in/dp/X?tag=reel1-21
  tracking_id: reel1-21
  facts: [{text: Stainless steel jaws, url: "https://example.com/spec"}]
  usefulness: 5
  can_film: true
  reviews_checked: true
  commission_percent: 3.6
  price_band: mid
"""


def test_products_and_bio_page(tmp_path, add_video):
    f = tmp_path / "p.yaml"
    f.write_text(SHEET)
    with session() as s:
        p = products.load(s, f)[0]
        assert p.score > 80
    add_video("live", "reel-digital-caliper", channel="instagram", kind="reel", product_id=p.id, live_at=now())
    with session() as s:
        page = products.bio_page(s).read_text(encoding="utf-8")
    assert "As an Amazon Associate I earn" in page and "tag=reel1-21" in page and "AI presenter" in page
    f.write_text(SHEET.replace("?tag=reel1-21", ""))
    with session() as s, pytest.raises(ValueError, match="sales will not be counted"):
        products.load(s, f)


def test_sales_import_twice_does_not_double(tmp_path):
    f = tmp_path / "s.csv"
    f.write_text("Date,Tracking ID,Clicks,Items Shipped,Revenue,Total Earnings\n2026-12-01,reel1-21,10,1,\"₹1,299.00\",46.8\n2026-12-01,reel1-21,5,1,500,18\n", encoding="utf-8")
    for _ in range(2):
        with session() as s:
            assert analyst.import_sales(s, f) == 1
    with session() as s:
        row = s.get(db.Sale, "reel1-21|2026-12-01")
        assert (row.clicks, row.items, row.revenue, row.commission) == (15, 2, 1799.0, 64.8)


def test_report_gives_the_stop_warning_and_best_time(add_video):
    zone = analyst.config().tz
    with session() as s:
        for i in range(92):
            at = (now() - timedelta(days=40 - i // 3)).astimezone(zone).replace(hour=[12, 18, 20][i % 3], minute=[30, 30, 0][i % 3], second=0, microsecond=0)
            v = db.Video(channel="youtube", kind="short", topic=str(i), topic_key=str(i), state="measured", live_at=at, scheduled_for=at,
                         script={"structure": "timeline" if i % 2 else "wrong_guess"} | __import__("conftest").sample() | {"structure": "timeline" if i % 2 else "wrong_guess"})
            s.add(v)
            s.flush()
            s.add(db.Metric(video_id=v.id, day=date.today(), views=[100, 900, 400][i % 3], retention=80 if i % 2 else 60))
        s.flush()
        text = analyst.report(s)
        assert analyst.best_times(s)[0][0] == "18:30"
    assert "STOP AND RETHINK" in text and "timeline" in text and "18:30" in text


def test_empty_report_makes_no_claims():
    with session() as s:
        assert "Not enough data" in analyst.report(s)


def test_youtube_numbers_are_saved(add_video, platform, signed_in):
    vid = add_video("live", external_id="abc", live_at=now() - timedelta(days=3))

    def handler(r):
        if "analytics" in r.url.host:
            return httpx.Response(200, json={"rows": [["abc", 71.5, 4]]})
        return httpx.Response(200, json={"items": [{"id": "abc", "statistics": {"viewCount": "1234", "likeCount": "5"}}]})

    platform(handler)
    assert analyst.collect() == {"youtube": 1} and get(vid).state == "measured"
    with session() as s:
        m = analyst.latest_metrics(s)[vid]
        assert (m.views, m.retention, m.follows) == (1234, 71.5, 4)


def test_scout_scores_demand(platform, monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", "k")

    def handler(r):
        assert "key" not in r.url.params  # the key travels in a header, never in an address
        if r.url.path.endswith("search"):
            return httpx.Response(200, json={"items": [{"id": {"videoId": f"v{i}"}, "snippet": {"channelId": f"c{i}"}} for i in range(4)]})
        if r.url.path.endswith("videos"):
            return httpx.Response(200, json={"items": [{"id": f"v{i}", "statistics": {"viewCount": "250000"}} for i in range(4)]})
        return httpx.Response(200, json={"items": [{"id": f"c{i}", "statistics": {"subscriberCount": str(5000 + 10000 * (i % 2))}} for i in range(4)]})

    platform(handler)
    m = scout.measure("x")
    assert m["median_views"] == 250000 and m["small_channel_share"] == 0.5 and m["score"] == 57.5


def test_command_line_basics(capsys):
    cli.main(["add-topic", "Why do gears need backlash?"])
    cli.main(["note", "1", "Without a gap the oil film has nowhere to go."])
    cli.main(["status"])
    cli.main(["stage", "2"])
    cli.main(["pause"])
    if secret("DATABASE_URL"):  # PostgreSQL has its own backup tool; the command must say so
        with pytest.raises(SystemExit, match="pg_dump"):
            cli.main(["backup"])
    else:
        cli.main(["backup"])
        assert list((data_dir() / "backups").glob("*.db"))
    with pytest.raises(SystemExit):
        cli.main(["approve", "99"])
    assert "noted" in capsys.readouterr().out
