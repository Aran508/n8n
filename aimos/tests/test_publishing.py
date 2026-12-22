"""Uploads to simulated YouTube and Instagram, including crashes at the worst moments."""

from datetime import timedelta

import httpx
import pytest
from conftest import get

from engine import accounts, config, db, pipeline, publisher
from engine.db import now, session
from engine.vault import redact


@pytest.fixture(autouse=True)
def really_post(monkeypatch, signed_in):
    monkeypatch.setattr(config.config(), "dry_run", False)
    monkeypatch.setattr(config.config().youtube, "audit_passed", True)


class YouTube:
    def __init__(self):
        self.created, self.received, self.crash_after, self.lose_reply, self.privacy = 0, b"", None, False, "private"

    def __call__(self, r: httpx.Request) -> httpx.Response:
        if r.url.path.endswith("/upload/youtube/v3/videos"):
            self.created += 1
            self.meta = r.read().decode()
            return httpx.Response(200, headers={"location": "https://upload.test/session?upload_id=SECRETSECRET"})
        if r.url.host == "upload.test":
            total = int(r.headers["content-range"].rsplit("/", 1)[1])
            if not r.headers["content-range"].startswith("bytes */"):
                self.received += r.read()
                if self.lose_reply:
                    self.lose_reply = False
                    raise httpx.ReadError("connection lost")
            if len(self.received) == total:
                return httpx.Response(200, json={"id": "vid12345678"})
            return httpx.Response(308, headers={"range": f"bytes=0-{len(self.received) - 1}"} if self.received else {})
        return httpx.Response(200, json={"items": [{"status": {"privacyStatus": self.privacy}}]})


def test_youtube_upload_is_scheduled_private_and_labelled(add_video, platform):
    yt = YouTube()
    platform(yt)
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3))
    pipeline.tick(print, print)
    assert get(vid).external_id == "vid12345678" and yt.created == 1
    assert '"privacyStatus":"private"' in yt.meta and '"publishAt"' in yt.meta and '"containsSyntheticMedia":true' in yt.meta
    assert yt.received == (config.video_dir(vid) / "final.mp4").read_bytes()


def test_lost_reply_never_uploads_twice(add_video, platform):
    yt = YouTube()
    yt.lose_reply = True
    platform(yt)
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3))
    pipeline.tick(print, print)
    assert get(vid).external_id is None and get(vid).upload_handle
    with session() as s:
        s.get(db.Video, vid).retry_after = None
    pipeline.tick(print, print)
    assert get(vid).external_id == "vid12345678" and yt.created == 1


def test_large_file_resumes_where_it_stopped(add_video, platform, monkeypatch):
    yt = YouTube()
    platform(yt)
    monkeypatch.setattr(publisher, "CHUNK", 300)
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3))
    publisher.upload_youtube(get(vid))
    assert yt.received == (config.video_dir(vid) / "final.mp4").read_bytes()


def test_live_only_when_youtube_says_public(add_video, platform):
    yt = YouTube()
    platform(yt)
    vid = add_video("scheduled", scheduled_for=now() - timedelta(minutes=10), external_id="vid12345678", url="https://youtu.be/vid12345678")
    pipeline.tick(print, print)
    assert get(vid).state == "scheduled"
    yt.privacy = "public"
    pipeline.tick(print, print)
    assert get(vid).state == "live"


def test_unaudited_project_is_explained(add_video, platform):
    platform(YouTube())
    told = []
    vid = add_video("scheduled", scheduled_for=now() - timedelta(hours=2), external_id="vid12345678", url="u")
    pipeline.tick(told.append, print)
    assert get(vid).state == "scheduled" and "audit" in told[0]


def test_pause_stops_posting(add_video):
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3))
    with session() as s:
        pipeline.pause(s, True)
    pipeline.tick(print, print)
    assert get(vid).state == "scheduled" and not get(vid).external_id


def test_missed_slot_moves_to_the_next_one(add_video):
    vid = add_video("scheduled", scheduled_for=now() - timedelta(hours=5))
    pipeline.tick(print, print)
    assert get(vid).scheduled_for > now()


def test_exported_video_is_not_also_uploaded(add_video):
    vid = add_video("scheduled", scheduled_for=now() + timedelta(hours=3), exported_at=now())
    pipeline.tick(print, print)
    assert not get(vid).external_id


def test_free_quota_is_respected(add_video, platform):
    platform(YouTube())
    with session() as s:
        s.add_all([db.ApiCall(provider="youtube", operation="videos.insert") for _ in range(100)])
    with pytest.raises(accounts.QuotaReached):
        publisher.upload_youtube(get(add_video("scheduled", scheduled_for=now() + timedelta(hours=3))))


class Instagram:
    def __init__(self):
        self.containers = self.posts = 0
        self.status, self.caption, self.lose_publish_reply = "FINISHED", None, False

    def __call__(self, r):
        path = r.url.path
        if path.endswith("content_publishing_limit"):
            return httpx.Response(200, json={"data": [{"quota_usage": 1, "config": {"quota_total": 100}}]})
        if path.endswith("/media_publish"):
            self.posts, self.status = self.posts + 1, "PUBLISHED"
            if self.lose_publish_reply:
                raise httpx.ReadTimeout("slow")
            return httpx.Response(200, json={"id": "post1"})
        if path.endswith("/media") and r.method == "POST":
            self.containers += 1
            self.form = dict(httpx.QueryParams(r.read().decode()))
            return httpx.Response(200, json={"id": "c1", "uri": "https://rupload.facebook.com/ig-api-upload/v1/c1"})
        if path.endswith("/media"):
            return httpx.Response(200, json={"data": [{"id": "post1", "caption": self.form["caption"], "permalink": "https://www.instagram.com/reel/abc/"}]})
        if r.url.host.startswith("rupload"):
            assert r.headers["authorization"].startswith("OAuth ") and r.headers["file_size"]
            return httpx.Response(200, json={"success": True})
        if path.endswith("/c1"):
            return httpx.Response(200, json={"status_code": self.status})
        return httpx.Response(200, json={"permalink": "https://www.instagram.com/reel/abc/"})


@pytest.fixture
def reel(add_video):
    return add_video("scheduled", "reel-digital-caliper", channel="instagram", kind="reel", scheduled_for=now() - timedelta(minutes=1))


def label_on():
    with session() as s:
        db.set_setting(s, "ig_label_confirmed", "1")


def test_reel_waits_for_the_profile_label(reel):
    told = []
    pipeline.tick(told.append, print)
    assert "AI-generated label" in told[0] and get(reel).state == "scheduled"


def test_reel_is_posted_with_the_ai_flag(reel, platform):
    ig = Instagram()
    platform(ig)
    label_on()
    pipeline.tick(print, print)
    v = get(reel)
    assert v.state == "live" and v.url.endswith("/reel/abc/") and ig.form["is_ai_generated"] == "true" and ig.form["caption"].startswith("Affiliate | AI presenter")


def test_reel_is_never_posted_twice(reel, platform):
    ig = Instagram()
    ig.lose_publish_reply = True
    platform(ig)
    label_on()
    pipeline.tick(print, print)
    assert get(reel).state == "scheduled"
    with session() as s:
        s.get(db.Video, reel).retry_after = None
    pipeline.tick(print, print)
    assert get(reel).state == "live" and ig.posts == 1 and ig.containers == 1


def test_tokens_are_encrypted_and_never_logged(add_video, platform):
    with session() as s:
        row = s.get(db.Account, "youtube")
        assert "youtube-access" not in row.access_token and "youtube-refresh" not in row.refresh_token
    platform(lambda r: httpx.Response(400, text='{"access_token":"abc123secret","error":"bad"}'))
    with pytest.raises(accounts.ApiError) as e:
        accounts.call("youtube", "x", "GET", "https://x.test/")
    assert "abc123secret" not in str(e.value)
    assert "SECRET" not in redact("https://u.test/?upload_id=SECRET&x=1") and "123:ABC" not in redact("https://api.telegram.org/bot123:ABC/x")


def test_expired_sign_in_is_refreshed(platform, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "s")
    with session() as s:
        s.get(db.Account, "youtube").expires_at = now()
    platform(lambda r: httpx.Response(200, json={"access_token": "fresh", "expires_in": 3600}))
    assert accounts.token("youtube") == "fresh"


def test_disconnect_revokes_and_forgets(platform):
    seen = []
    platform(lambda r: (seen.append(r.url.path), httpx.Response(200, json={}))[1])
    assert accounts.disconnect("youtube") and seen == ["/revoke"]
    with pytest.raises(config.SetupNeeded):
        accounts.account("youtube")


TOKEN = "EAAB" + "x" * 60


def test_instagram_connects_with_a_dashboard_token(platform):
    asked = []

    def handler(r):
        asked.append(r.url.path)
        assert r.headers["authorization"] == f"Bearer {TOKEN}" and TOKEN not in str(r.url)
        data = [{"id": "77", "username": "gear"}] if "assigned" in r.url.path else [{"quota_usage": 0}]
        return httpx.Response(200, json={"data": data})

    platform(handler)
    assert accounts.connect_instagram(TOKEN) == "gear" and accounts.account("instagram").external_id == "77"
    assert accounts.token("instagram") == TOKEN and TOKEN not in accounts.account("instagram").access_token
    assert len(asked) == 2 and accounts.disconnect("instagram")


@pytest.mark.parametrize("token, reply, says", [("abc", 200, "does not look like"), (TOKEN, 400, "did not accept"), (TOKEN, 200, "no Instagram account")])
def test_instagram_token_problems_are_explained(platform, token, reply, says):
    platform(lambda r: httpx.Response(reply, json={"data": []}))
    with pytest.raises(config.SetupNeeded, match=says):
        accounts.connect_instagram(token)


def test_token_without_publishing_permission(platform):
    platform(lambda r: httpx.Response(200, json={"data": [{"id": "77", "username": "g"}]}) if "assigned" in r.url.path else httpx.Response(403, json={"error": "x"}))
    with pytest.raises(config.SetupNeeded, match="instagram_content_publish"):
        accounts.connect_instagram(TOKEN)


@pytest.mark.parametrize("granted, works", [(accounts.GOOGLE_SCOPES, True), ("https://www.googleapis.com/auth/youtube.readonly", False)])
def test_youtube_sign_in_from_start_to_finish(platform, monkeypatch, tmp_path, granted, works):
    """A pretend browser follows the sign-in link and returns to the real local address."""
    import getpass
    import threading
    import urllib.request
    from urllib.parse import parse_qs, urlsplit

    from engine import cli

    (tmp_path / ".env").write_text("GOOGLE_CLIENT_ID=\nGOOGLE_CLIENT_SECRET=\n")
    monkeypatch.setattr(cli, "ROOT", tmp_path)
    for name in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"):
        monkeypatch.setenv(name, "")
    answers = iter(["123.apps.googleusercontent.com", "shh-secret"])
    monkeypatch.setattr(getpass, "getpass", lambda _: next(answers))

    def browser(url):
        q = {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}
        back = f"{q['redirect_uri']}?state={q['state']}&code=c0de"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        threading.Thread(target=lambda: opener.open(back).read(), daemon=True).start()

    monkeypatch.setattr(accounts.webbrowser, "open", browser)

    def google(r):
        if r.url.path == "/token":
            assert "code=c0de" in r.read().decode()
            return httpx.Response(200, json={"access_token": "a", "refresh_token": "r", "expires_in": 3600, "scope": granted})
        return httpx.Response(200, json={"items": [{"id": "UC9", "snippet": {"title": "My channel"}}]})

    platform(google)
    if works:
        cli.main(["connect", "youtube"])
        assert accounts.account("youtube").external_id == "UC9" and "shh-secret" in (tmp_path / ".env").read_text()
    else:
        with pytest.raises(SystemExit, match="tick all"):
            cli.main(["connect", "youtube"])
