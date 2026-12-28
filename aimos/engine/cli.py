"""Command line. Run "aimos" with no arguments to see every command."""

import argparse
import getpass
import json
import os
import re
import shutil
import socket
import sys
import threading
import time
from pathlib import Path

from sqlalchemy import select

from . import (
    accounts,
    analyst,
    battle,
    dashboard,
    league,
    pipeline,
    producer,
    products,
    publisher,
    scout,
    story,
    telegram,
    voice,
    writer,
)
from .config import ROOT, SetupNeeded, config, data_dir, secret
from .db import Video, get_setting, log, now, session, set_setting
from .schema import ScriptDoc

COMMANDS = {}


def command(*spec, name=None):
    def add(fn):
        COMMANDS[name or fn.__name__.replace("_", "-")] = (fn, spec)
        return fn

    return add


def arg(*names, **kw):
    return names, kw


ID = arg("id", type=int)


def find(s, video_id: int) -> Video:
    video = s.get(Video, video_id)
    if not video:
        raise ValueError(f"There is no video {video_id}.")
    return video


def report_change(done: bool, video: Video) -> None:
    print(f"#{video.id} is now: {video.state}" if done else f"Nothing changed: #{video.id} is {video.state}.")


@command()
def init(_):
    """create .env with an encryption key and fill the topic queue"""
    from cryptography.fernet import Fernet

    env = ROOT / ".env"
    if not env.exists():
        shutil.copyfile(ROOT / ".env.example", env)
    text = env.read_text(encoding="utf-8")
    text = re.sub(r"(?m)^AIMOS_SECRET_KEY=\s*(#.*)?$", f"AIMOS_SECRET_KEY={Fernet.generate_key().decode()}", text)
    env.write_text(text, encoding="utf-8")
    if sys.platform != "win32":
        env.chmod(0o600)
    with session() as s:
        added = scout.fill_queue(s)
    print(f"Ready. {added} topics added. Next: aimos doctor")


@command()
def doctor(_):
    """check what is installed and what is still missing"""
    def line(ok, name, hint=""):
        print(f"[{'ok' if ok else '--'}] {name}{'' if ok else '  ->  ' + hint}")

    line(shutil.which("ffmpeg"), "FFmpeg", "winget install Gyan.FFmpeg")
    line(shutil.which("node"), "Node.js", "winget install OpenJS.NodeJS.LTS")
    line((ROOT / "video" / "node_modules").exists(), "Animation project", "cd video, then: npm install")
    try:
        name = voice.engine_name()
        line(True, f"Voice: {name}{' (robotic; install Kokoro before posting)' if name == 'espeak' else ''}")
    except SetupNeeded as e:
        line(False, "Voice", str(e))
    if config().writer == "ollama":
        import httpx

        try:
            models = [m["name"] for m in httpx.get(f"{config().ollama.url}/api/tags", timeout=5).json()["models"]]
            line(any(m.startswith(config().ollama.model) for m in models), f"Local model {config().ollama.model}", f"ollama pull {config().ollama.model}")
        except Exception:
            line(False, "Ollama", "install it free from ollama.com, or set writer: claude_code in config.yaml")
    else:
        line(True, "Writer: your Claude Code session")
    line(secret("AIMOS_SECRET_KEY"), "Encryption key", "aimos init")
    line(secret("TELEGRAM_BOT_TOKEN") and secret("TELEGRAM_CHAT_ID"), "Telegram bot", "docs/SETUP.md, step 2")
    line(secret("YOUTUBE_API_KEY"), "YouTube research key", "docs/SETUP.md, step 3")
    for provider in ("youtube", "instagram"):
        try:
            line(True, f"{provider.title()} account: {accounts.account(provider).name}")
        except SetupNeeded as e:
            line(False, f"{provider.title()} account", str(e))
    print(f"\nDry run: {'ON, nothing can be posted' if config().dry_run else 'OFF, approved videos will be posted'}")


@command()
def setup_voice(_):
    """download the free Kokoro voice (about 350 MB, once)"""
    import httpx

    base = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
    for path in voice.model_files():
        if path.exists():
            continue
        path.parent.mkdir(exist_ok=True)
        partial = path.with_suffix(".part")
        print(f"Downloading {path.name} ...")
        with httpx.stream("GET", base + path.name, follow_redirects=True, timeout=120) as r, partial.open("wb") as f:
            r.raise_for_status()
            for block in r.iter_bytes(1 << 20):
                f.write(block)
        partial.replace(path)
    print("Voice ready.")


@command()
def setup_listener(_):
    """download the free listener that times words and checks finished videos (about 480 MB, once)"""
    import hashlib
    import shutil
    import tarfile

    import httpx

    from . import listen

    if not all((listen.folder() / f).exists() for f in listen.FILES):
        listen.folder().mkdir(parents=True, exist_ok=True)
        packed, seal = listen.folder() / "model.part", hashlib.sha256()
        print("Downloading the listener ...")
        with httpx.stream("GET", listen.URL, follow_redirects=True, timeout=120) as r, packed.open("wb") as f:
            r.raise_for_status()
            for block in r.iter_bytes(1 << 20):
                f.write(block)
                seal.update(block)
        if seal.hexdigest() != listen.SHA256:
            packed.unlink()
            raise SystemExit("The download is damaged or was changed. Nothing was installed.")
        with tarfile.open(packed) as t:
            for m in t:
                name = m.name.rsplit("/", 1)[-1]
                if m.isfile() and name in listen.FILES and "test_wavs" not in m.name:
                    partial = listen.folder() / f"{name}.part"
                    with t.extractfile(m) as src, partial.open("wb") as dst:
                        shutil.copyfileobj(src, dst, 1 << 20)
                    partial.replace(listen.folder() / name)
        packed.unlink()
    print("Listener ready." if listen.ready() else "Listener files are here. Now run: uv sync --extra voice --extra listen")


@command()
def telegram_id(_):
    """show your Telegram chat ID"""
    telegram.show_chat_ids()


@command()
def status(_):
    """show what is in progress"""
    with session() as s:
        print(telegram.pipeline_status(s))
        for v in s.scalars(select(Video).where(Video.state.in_(pipeline.ACTIVE)).order_by(Video.id)):
            when = f"  {v.scheduled_for.astimezone(config().tz):%a %d %b %H:%M}" if v.scheduled_for else ""
            print(f"  #{v.id:<4} {v.state:<13} {v.topic}{when}")


@command(arg("--all", action="store_true"))
def topics(a):
    """list topics waiting for your note"""
    with session() as s:
        for v in s.scalars(select(Video).where(Video.state == "idea").order_by(Video.score.desc(), Video.id).limit(200 if a.all else 15)):
            print(f"#{v.id:<4} {v.score:>5}  {v.topic}")


@command(arg("topic"), arg("--product", help="product name: makes an Instagram Reel"))
def add_topic(a):
    """queue a topic"""
    with session() as s:
        product = None
        if a.product:
            product = s.scalar(select(products.Product).where(products.Product.name == a.product))
            if not product:
                raise ValueError(f"No product called {a.product!r}. Load it with: aimos products")
        video = pipeline.add_topic(s, a.topic, *(("instagram", "reel", product.id) if product else ()))
        print(f"Queued as #{video.id}." if video else "That topic is already queued or made.")


@command(ID)
def long(a):
    """queue this week's long video from a good Short"""
    with session() as s:
        source = find(s, a.id)
        video = pipeline.add_topic(s, source.topic, kind="long")
        if video:
            writer.save_note(s, video, source.note)
        print(f"Queued as #{video.id}." if video else "That topic already has a long video.")


@command(ID, arg("text"))
def note(a):
    """save your engineer's note"""
    with session() as s:
        v = find(s, a.id)
        report_change(writer.save_note(s, v, a.text), v)


@command(ID, arg("file", type=Path))
def import_script(a):
    """load a script written in Claude Code"""
    doc = ScriptDoc.model_validate_json(a.file.read_text(encoding="utf-8"))
    with session() as s:
        v = find(s, a.id)
        report_change(writer.accept(s, v, doc), v)


@command(arg("file", type=Path), arg("--kind", choices=["short", "long", "reel"], default="short"), arg("--out", type=Path))
def preview(a):
    """render a script file without queueing it"""
    doc = ScriptDoc.model_validate_json(a.file.read_text(encoding="utf-8"))
    out = a.out or data_dir() / "previews" / a.file.stem
    facts = producer.build(doc, a.kind, out)
    print(json.dumps(facts, indent=1))
    print(out / "final.mp4")


@command(arg("number", type=int), arg("--out", type=Path))
def battle_video(a):
    """make one "Who Survives?" video; every round number gets its own courses"""
    out = a.out or data_dir() / "battles" / str(a.number)
    print(json.dumps(battle.build(a.number * 1000, a.number, out), indent=1))
    print(out / "final.mp4")


@command(arg("season", type=int), arg("--out", type=Path))
def tournament(a):
    """make five linked videos: four semi-finals and a grand final"""
    out = a.out or data_dir() / "tournaments" / str(a.season)
    print(json.dumps(battle.tournament(a.season, out), indent=1))


@command(arg("out", type=Path))
def next_battle(a):
    """30-day plan: make the next video, a picture sheet and the upload request"""
    if league.too_soon():
        print("TOO SOON: the last video was posted less than 2 hours ago.")
        return
    facts = league.prepare(a.out)
    print(json.dumps(facts, indent=1, ensure_ascii=False) if facts else "FINISHED: all 60 videos are posted.")


@command(arg("script", type=Path), arg("out", type=Path))
def check_story(a):
    """draw three moments of every shot of a story on one picture, to check it quickly"""
    print(story.check(a.script, a.out))


@command(arg("script", type=Path), arg("out", type=Path))
def make_story(a):
    """make a story video, a picture sheet and the upload request"""
    if league.too_soon():
        print("TOO SOON to post it yet: the last video was posted less than 2 hours ago.")
    print(json.dumps(league.prepare_story(a.script, a.out), indent=1, ensure_ascii=False))


@command(arg("out", type=Path), arg("url"))
def send_battle(a):
    """send a prepared story or battle to the address YouTube opened, and log it"""
    print(json.dumps(league.send(a.out, a.url), indent=1, ensure_ascii=False))


@command(ID)
def show(a):
    """show one video's script, sources and history"""
    with session() as s:
        v = find(s, a.id)
        print(f"#{v.id} {v.topic}\nState: {v.state}\nNote: {v.note}\nProblem: {v.error or '-'}")
        if v.script:
            print("\n" + ScriptDoc.model_validate(v.script).narration)
        for src in v.sources:
            print(f"- {src['claim']}\n  {src['url']}\n  “{src['quote']}”")
        for e in reversed(pipeline.history(s, v.id)):
            print(f"{e.at.astimezone(config().tz):%d %b %H:%M}  {e.kind}: {e.message[:300]}")


@command(ID)
def approve(a):
    """approve a video that passed the gate"""
    with session() as s:
        v = find(s, a.id)
        report_change(pipeline.approve(s, v), v)


@command(ID, arg("reason", nargs="?", default=""))
def reject(a):
    """reject a video or topic"""
    with session() as s:
        v = find(s, a.id)
        report_change(pipeline.reject(s, v, a.reason), v)


@command(ID, arg("text"))
def fix(a):
    """ask for changes; makes a new version"""
    with session() as s:
        v = find(s, a.id)
        report_change(pipeline.fix(s, v, a.text), v)


@command(ID, arg("--fresh", action="store_true", help="forget a lost upload; only after checking YouTube Studio"))
def retry(a):
    """try a failed video again"""
    with session() as s:
        v = find(s, a.id)
        if a.fresh and v.state == "scheduled":
            v.upload_handle, v.retry_after, v.error = None, None, ""
            log(s, "retry", "owner confirmed the earlier upload is not on the platform", v.id)
            print(f"#{v.id} will be uploaded again.")
        else:
            report_change(pipeline.retry(s, v, a.fresh), v)


@command(ID, arg("url"))
def live(a):
    """tell me you posted a video by hand"""
    print("Marked as live." if publisher.mark_live(a.id, a.url) else "Nothing changed: that video is not scheduled.")


@command()
def pause(_):
    """stop all posting now"""
    with session() as s:
        pipeline.pause(s, True, "from the command line")
    print("All posting has stopped. Videos already scheduled inside YouTube must be stopped in YouTube Studio.")


@command()
def resume(_):
    """start posting again"""
    with session() as s:
        pipeline.pause(s, False, "from the command line")
    print("Posting is on again.")


@command(arg("number", type=int))
def stage(a):
    """change how many Shorts are posted a day"""
    if a.number not in config().stages:
        raise ValueError(f"Choose one of: {', '.join(map(str, config().stages))}")
    with session() as s:
        set_setting(s, "stage", str(a.number))
        log(s, "setting", f"owner chose stage {a.number}")
    print(f"Stage {a.number}: {', '.join(config().stages[a.number])}")


@command()
def label_on(_):
    """confirm Instagram's AI-generated profile label is on"""
    with session() as s:
        set_setting(s, "ig_label_confirmed", "1")
        log(s, "setting", "owner confirmed Instagram AI profile label")
    print("Confirmed. Reels can be posted.")


def _ask_secret(name: str, label: str) -> None:
    """Ask once for a value that belongs in .env, and save it there. It is never shown on screen."""
    if secret(name):
        return
    value = getpass.getpass(f"{label} (nothing shows while you paste; then press Enter): ").strip()
    if not value or not value.isprintable() or any(c in value for c in " \t'\"#"):
        raise SetupNeeded("That value is empty or has a space in it. Copy it again and retry.")
    env = ROOT / ".env"
    text = env.read_text(encoding="utf-8") if env.exists() else ""
    line = f"{name}={value}"
    text, found = re.subn(rf"(?m)^{name}=.*$", lambda _: line, text)
    env.write_text(text if found else f"{text.rstrip()}\n{line}\n", encoding="utf-8")
    os.environ[name] = value


@command(arg("provider", choices=["youtube", "instagram"]))
def connect(a):
    """connect your own account; asks for anything it needs"""
    def choose(names):
        for i, name in enumerate(names, 1):
            print(f"{i}. {name}")
        number = input("Which account? ").strip()
        if not number.isdigit() or not 1 <= int(number) <= len(names):
            raise ValueError("Choose one of the numbers shown.")
        return int(number) - 1

    if a.provider == "youtube":
        _ask_secret("GOOGLE_CLIENT_ID", "Google client ID")
        if not secret("GOOGLE_CLIENT_ID").endswith(".apps.googleusercontent.com"):
            _forget("GOOGLE_CLIENT_ID")
            raise SetupNeeded("A Google client ID ends in .apps.googleusercontent.com. Copy it again and retry.")
        _ask_secret("GOOGLE_CLIENT_SECRET", "Google client secret")
        name = accounts.connect_youtube()
    else:
        name = accounts.connect_instagram(getpass.getpass("Instagram token (nothing shows while you paste; then press Enter): ").strip(), choose)
    print("Connected:", name)


def _forget(name: str) -> None:
    env = ROOT / ".env"
    env.write_text(re.sub(rf"(?m)^{name}=.*$", f"{name}=", env.read_text(encoding="utf-8")), encoding="utf-8")
    os.environ.pop(name, None)


@command(arg("provider", choices=["youtube", "instagram"]))
def disconnect(a):
    """revoke access and delete the saved sign-in"""
    where = "myaccount.google.com/permissions" if a.provider == "youtube" else "Facebook > Settings > Business integrations"
    print("Access revoked and forgotten." if accounts.disconnect(a.provider) else f"Forgotten here, but the platform did not confirm. Remove access at: {where}")


@command(arg("file", type=Path, nargs="?", default=ROOT / "products.yaml"), name="products")
def load_products(a):
    """load product fact sheets and rank them"""
    with session() as s:
        for p in products.load(s, a.file):
            print(f"{p.score:>5}  {p.name}  ({p.tracking_id})")


@command()
def bio(_):
    """build the bio link page"""
    with session() as s:
        print(products.bio_page(s))


@command(arg("file", type=Path))
def import_sales(a):
    """import an affiliate sales CSV"""
    with session() as s:
        print(f"{analyst.import_sales(s, a.file)} daily totals imported.")


@command()
def niches(_):
    """compare niches on real YouTube numbers"""
    for r in scout.compare_niches():
        print(f"{r['score']:>5}  {r['niche']}: median {r.get('median_views', 0):,} views, {r.get('small_channel_share', 0):.0%} from small channels")
        for url in r.get("examples", []):
            print(f"       {url}")


@command()
def score_topics(_):
    """score the next 10 topics by YouTube demand"""
    with session() as s:
        for v in scout.score_topics(s):
            print(f"{v.score:>5}  {v.topic}")


@command(name="report")
def show_report(_):
    """collect fresh numbers and show the report"""
    for channel, result in analyst.collect().items():
        print(f"{channel}: {result}")
    with session() as s:
        print(analyst.report(s))


def _daily(bot) -> None:
    """Once a day: refill topics and collect numbers. Sundays: send the report."""
    today = now().astimezone(config().tz)
    with session() as s:
        if today.hour < 7 or get_setting(s, "last_daily") == str(today.date()):
            return
        set_setting(s, "last_daily", str(today.date()))
        scout.fill_queue(s)
    analyst.collect()
    if today.weekday() == 6 and bot:
        with session() as s:
            bot.say(analyst.report(s))


def _open_dashboard(browser: bool) -> dashboard.ThreadingHTTPServer | None:
    import webbrowser

    try:
        http, url = dashboard.server()
    except OSError:
        print("The dashboard is already open in another window.")
        return None
    threading.Thread(target=http.serve_forever, daemon=True).start()
    print(f"Dashboard (this PC only, private link): {url}")
    if browser:
        webbrowser.open(url)
    return http


@command(arg("--no-browser", action="store_true"), name="dashboard")
def show_dashboard(a):
    """open the dashboard without starting the engine"""
    if _open_dashboard(not a.no_browser):
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            print("Closed.")


@command(arg("--once", action="store_true", help="do one pass and stop"), arg("--no-browser", action="store_true"))
def run(a):
    """start the engine; leave this window open"""
    lock = socket.socket()
    try:
        lock.bind(("127.0.0.1", 47653))  # held while running, so two copies can never post the same video
    except OSError:
        raise SetupNeeded("The engine is already running in another window.") from None
    bot, stop = None, threading.Event()
    if secret("TELEGRAM_BOT_TOKEN") and secret("TELEGRAM_CHAT_ID"):
        bot = telegram.Bot.from_env()
        if not a.once:
            threading.Thread(target=bot.listen, args=(stop,), daemon=True).start()
    else:
        print("Telegram is not set up, so approve in the dashboard.")
    if not a.once:
        _open_dashboard(browser=not a.no_browser)

    def say(text: str) -> None:
        print(text)
        if bot:
            try:
                bot.say(text)
            except RuntimeError as e:
                print(e)

    def review(video: Video) -> bool:
        print(f"#{video.id} is ready for your decision.")
        return bot.send_review(video) if bot else True

    try:
        while True:
            try:
                _daily(bot)
                if bot:
                    with session() as s:
                        for v in pipeline.topics_needing_notes(s):
                            bot.ask_note(v)
                            v.note_asked_at = now()
                moved = pipeline.tick(say, review)
            except Exception as e:  # keep running overnight whatever happens
                print(f"Problem: {e}")
                moved = 0
            if a.once:
                break
            time.sleep(2 if moved else 30)
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        stop.set()
        lock.close()


@command()
def backup(_):
    """copy the database to data/backups"""
    import sqlite3

    source = data_dir() / "aimos.db"
    if secret("DATABASE_URL"):
        raise SetupNeeded("You use PostgreSQL. Back it up with pg_dump.")
    out = data_dir() / "backups" / f"aimos-{now():%Y%m%d-%H%M%S}.db"
    out.parent.mkdir(exist_ok=True)
    old, new = sqlite3.connect(source), sqlite3.connect(out)
    with new:
        old.backup(new)
    old.close()
    new.close()
    print(f"{out}\nTo restore: stop the engine and copy this file over {source}")


def main(argv: list[str] | None = None) -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")  # older Windows consoles
    parser = argparse.ArgumentParser(prog="aimos", description="A zero-cost content engine.")
    subs = parser.add_subparsers(dest="command", required=True, metavar="command")
    for name, (fn, spec) in COMMANDS.items():
        sub = subs.add_parser(name, help=fn.__doc__, description=fn.__doc__)
        for names, kw in spec:
            sub.add_argument(*names, **kw)
        sub.set_defaults(fn=fn)
    if argv is None and len(sys.argv) == 1:
        parser.print_help()
        return
    args = parser.parse_args(argv)
    try:
        args.fn(args)
    except (SetupNeeded, ValueError, FileNotFoundError, accounts.ApiError, accounts.QuotaReached) as e:
        sys.exit(f"{e}")




if __name__ == "__main__":
    main()
