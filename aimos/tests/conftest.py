import json
import os

import httpx
import pytest
from cryptography.fernet import Fernet

from engine import accounts, config, db, evidence, publisher
from engine.config import ROOT
from engine.schema import ScriptDoc


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    """A private database, no real credentials, and no way to reach the internet."""
    monkeypatch.setenv("AIMOS_DATA", str(tmp_path / "data"))
    monkeypatch.setenv("AIMOS_SECRET_KEY", Fernet.generate_key().decode())
    for name in ("DATABASE_URL", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "YOUTUBE_API_KEY"):
        monkeypatch.setenv(name, "")
    monkeypatch.setattr(config, "load_dotenv", lambda *_: None)
    config.config.cache_clear()
    db.engine.cache_clear()
    monkeypatch.setattr(publisher, "ROOT", tmp_path)
    if test_db := os.environ.get("AIMOS_TEST_DATABASE_URL"):  # run the same tests on PostgreSQL
        monkeypatch.setenv("DATABASE_URL", test_db)
        db.Base.metadata.drop_all(db.engine())
        db.Base.metadata.create_all(db.engine())

    def blocked(*a, **k):
        raise AssertionError(f"unexpected internet access: {a}")

    monkeypatch.setattr(httpx, "request", blocked)
    monkeypatch.setattr(httpx, "post", blocked)
    monkeypatch.setattr(evidence, "is_public", lambda url: url.startswith("https://"))
    yield
    db.engine().dispose()


@pytest.fixture
def platform(monkeypatch):
    """Route platform calls to a function under test control."""
    def install(handler):
        http = httpx.Client(transport=httpx.MockTransport(handler))
        monkeypatch.setattr(httpx, "request", http.request)
    return install


@pytest.fixture
def signed_in():
    for provider, name in (("youtube", "UC1"), ("instagram", "ig1")):
        accounts._save(provider, name, name, f"{provider}-access", f"{provider}-refresh", 36000)


def sample(name: str = "bolt-stretch") -> dict:
    return json.loads((ROOT / "samples" / f"{name}.json").read_text(encoding="utf-8"))


@pytest.fixture
def doc() -> ScriptDoc:
    return ScriptDoc.model_validate(sample())


@pytest.fixture
def web():
    """A pretend web on which every sample quote really appears."""
    pages: dict[str, str] = {}
    for name in ("bolt-stretch", "train-wheels", "brake-disc-holes"):
        for claim in sample(name)["claims"]:
            for s in claim["sources"]:
                pages[s["url"]] = pages.get(s["url"], "") + f"<p>{s['quote']}</p>"

    def handler(request):
        body = pages.get(str(request.url))
        return httpx.Response(200, html=f"<html><script>x</script>{body}</html>") if body else httpx.Response(404)

    client = lambda: httpx.Client(transport=httpx.MockTransport(handler))  # noqa: E731
    client.pages = pages
    return client


@pytest.fixture
def add_video():
    """Put a video straight into a given state."""
    def make(state="gate_passed", name="bolt-stretch", topic=None, **kw):
        with db.session() as s:
            script = sample(name)
            values = {"channel": "youtube", "kind": "short", "topic": topic or script["title"], "topic_key": topic or script["title"],
                      "state": state, "note": "Torque mostly measures friction, not clamp load.", "script": script, "duration": 40.0, **kw}
            v = db.Video(**values)
            s.add(v)
            s.flush()
            folder = config.video_dir(v.id)
            for f in ("final.mp4", "cover.jpg", "captions.srt"):
                (folder / f).write_bytes(b"x" * 1000 + str(v.id).encode())
            from engine.producer import content_hash
            v.content_hash = content_hash(folder, ScriptDoc.model_validate(script))
            if state in ("approved", "scheduled"):
                v.approved_hash = v.content_hash
            return v.id
    return make


def get(video_id: int) -> db.Video:
    with db.session() as s:
        return s.get(db.Video, video_id)
