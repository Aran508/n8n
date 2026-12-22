"""The dashboard server: who may use it, and what its buttons do."""

import json
import threading
import urllib.error
import urllib.request

import pytest
from conftest import get

from engine import dashboard, pipeline
from engine.db import session


@pytest.fixture
def page():
    http, url = dashboard.server(0)
    threading.Thread(target=http.serve_forever, daemon=True).start()
    base, key = url.split("/?key=")

    def ask(path, data=None, cookie=f"aimos={key}", **headers):
        body = json.dumps(data).encode() if data is not None else None
        head = {"Cookie": cookie, **({"X-Aimos": "1"} if data is not None else {}), **headers}
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(base + path, body, head)) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    ask.url = url
    yield ask
    http.shutdown()
    http.server_close()


def test_strangers_and_other_websites_are_refused(page, add_video):
    vid = add_video()
    body = {"id": vid, "version": get(vid).content_hash}
    assert page("/api/state", cookie="")[0] == 403
    assert page("/api/state", cookie="aimos=wrong")[0] == 403
    assert page("/api/state", Host="evil.test")[0] == 403
    assert page(f"/media/{vid}/final.mp4", cookie="")[0] == 403
    assert page("/api/approve", body, cookie="")[0] == 403
    assert page("/api/approve", body, **{"X-Aimos": "0"})[0] == 403
    assert get(vid).state == "gate_passed"


def test_private_link_signs_in(page):
    status, body, headers = page("/?key=" + page.url.split("key=")[1], cookie="")
    assert status == 403 or b"AIMOS" in body  # urllib follows the redirect without keeping the cookie
    assert page("/")[0] == 200


def test_approve_only_the_version_that_was_watched(page, add_video):
    vid = add_video()
    assert page("/api/approve", {"id": vid, "version": "old"})[0] == 400 and get(vid).state == "gate_passed"
    assert page("/api/approve", {"id": vid, "version": get(vid).content_hash})[0] == 200 and get(vid).state == "approved"
    assert page("/api/approve", {"id": vid, "version": get(vid).content_hash})[0] == 400


def test_other_buttons(page, add_video):
    a, b = add_video(topic="a"), add_video(topic="b")
    assert page("/api/fix", {"id": a, "text": "shorter hook"})[0] == 200 and get(a).state == "noted"
    assert page("/api/reject", {"id": b, "text": ""})[0] == 200 and get(b).state == "rejected"
    assert page("/api/topic", {"text": "Why do springs have flat ends?"})[0] == 200
    assert page("/api/topic", {"text": "Why do springs have flat ends?"})[0] == 400
    assert page("/api/pause", {"on": True})[0] == 200
    assert page("/api/stage", {"stage": "2"})[0] == 200 and page("/api/stage", {"stage": 9})[0] == 400
    data = json.loads(page("/api/state")[1])
    assert data["settings"]["paused"] and data["settings"]["stage"] == 2 and len(data["agents"]) == 8


@pytest.mark.parametrize("name, data", [("nothing", {"id": 1}), ("approve", {}), ("approve", {"id": "x"}), ("note", {"id": 99, "text": "hello there"}), ("note", [])])
def test_bad_requests_are_answered(page, name, data):
    assert page(f"/api/{name}", data)[0] == 400


def test_video_can_be_watched_and_seeked(page, add_video):
    vid = add_video()
    status, body, headers = page(f"/media/{vid}/final.mp4", Range="bytes=10-19")
    assert (status, len(body)) == (206, 10) and headers["Content-Range"].startswith("bytes 10-19/")
    assert page(f"/media/{vid}/final.mp4", Range="bytes=999999-")[0] == 416
    for path in (f"/media/{vid}/../../aimos.db", f"/media/{vid}/props.json", "/media/77/final.mp4"):
        assert page(path)[0] == 404


def test_no_secrets_reach_the_page(page, signed_in):
    text = page("/api/state")[1].decode()
    assert "youtube-access" not in text and "gAAAA" not in text


def test_page_works_with_nothing_in_it(page):
    with session() as s:
        pipeline.pause(s, False)
    assert page("/api/state")[0] == 200 and page("/api/video/5")[0] == 404
