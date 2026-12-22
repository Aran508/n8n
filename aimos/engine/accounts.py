"""Sign-in to YouTube and Instagram on their own pages. Passwords never touch this program."""

import base64
import hashlib
import re
import secrets
import webbrowser
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import func, select

from .config import SetupNeeded, config, require
from .db import Account, ApiCall, log, now, session
from .vault import decrypt, encrypt, redact

GOOGLE_SCOPES = " ".join(f"https://www.googleapis.com/auth/{x}" for x in ("youtube.upload", "youtube.readonly", "yt-analytics.readonly"))
YOUTUBE_CAPS = {"search.list": 100, "videos.insert": 100}  # these two have their own daily limits, separate from the units


class ApiError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(f"{status}: {message}")
        self.status = status


class QuotaReached(RuntimeError):
    pass


def graph() -> str:
    return f"https://graph.facebook.com/{config().instagram.graph_version}"


def quota_used(operation: str | None = None) -> int:
    """YouTube's free quota resets at midnight Pacific time. With an operation: how many of those calls were made today."""
    midnight = now().astimezone(ZoneInfo("America/Los_Angeles")).replace(hour=0, minute=0, second=0, microsecond=0)
    with session() as s:
        what = func.count() if operation else func.coalesce(func.sum(ApiCall.units), 0)
        query = select(what).select_from(ApiCall).where(ApiCall.provider == "youtube", ApiCall.at >= midnight)
        return s.scalar(query.where(ApiCall.operation == operation) if operation else query)


def call(provider: str, operation: str, method: str, url: str, units: int = 0, ok: tuple[int, ...] = (200, 201), **kw) -> httpx.Response:
    """Every request to a platform goes through here: quota check, audit row, and errors without secrets."""
    full = provider == "youtube" and (quota_used(operation) >= YOUTUBE_CAPS[operation] if operation in YOUTUBE_CAPS
                                      else units and quota_used() + units > config().youtube.daily_quota_units)
    if full:
        raise QuotaReached("Today's free YouTube quota is used up. It resets at midnight Pacific time.")
    status = 0
    try:
        r = httpx.request(method, url, timeout=kw.pop("timeout", 60), **kw)
        status = r.status_code
    except httpx.HTTPError as e:
        raise ApiError(0, redact(f"{operation}: {type(e).__name__} {e}")) from None
    finally:
        with session() as s:
            s.add(ApiCall(provider=provider, operation=operation, units=units, status=status))
    if status not in ok:
        raise ApiError(status, redact(f"{operation}: {r.text[:500]}"))
    return r


def _wait_for_redirect(make_url) -> tuple[str, str]:
    state = secrets.token_urlsafe(24)
    result: dict[str, str] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            query = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
            good = secrets.compare_digest(query.get("state", ""), state)
            if good:
                result.update(query)
            self.send_response(200 if good else 400)
            self.end_headers()
            self.wfile.write(b"Done. You can close this page." if good else b"This sign-in link is not valid.")

        def log_message(self, *_):  # the address contains the sign-in code
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.timeout = 300
    redirect = f"http://127.0.0.1:{server.server_port}/"
    url = make_url(redirect, state)
    print(f"Opening the sign-in page. If nothing opens, paste this into your browser:\n{url}")
    webbrowser.open(url)
    try:
        for _ in range(5):
            server.handle_request()
            if result:
                break
    finally:
        server.server_close()
    if "code" not in result:
        raise SetupNeeded(f"Sign-in was not completed. {result.get('error_description') or result.get('error', '')}".strip())
    return result["code"], redirect


def _save(provider: str, external_id: str, name: str, access: str, refresh: str | None, expires_in: int | None) -> None:
    with session() as s:
        s.merge(Account(provider=provider, external_id=external_id, name=name, access_token=encrypt(access),
                        refresh_token=encrypt(refresh) if refresh else None,
                        expires_at=now() + timedelta(seconds=expires_in) if expires_in else None))
        log(s, "account", f"connected {provider}: {name}")


def connect_youtube() -> str:
    how = "Create a free OAuth client of type Desktop app; see docs/SETUP.md, step 4."
    client_id, client_secret = require("GOOGLE_CLIENT_ID", how), require("GOOGLE_CLIENT_SECRET", how)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    code, redirect = _wait_for_redirect(lambda redirect, state: "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode({
        "client_id": client_id, "redirect_uri": redirect, "response_type": "code", "scope": GOOGLE_SCOPES, "state": state,
        "access_type": "offline", "prompt": "consent", "code_challenge": challenge, "code_challenge_method": "S256"}))
    t = call("youtube", "sign-in", "POST", "https://oauth2.googleapis.com/token", data={
        "client_id": client_id, "client_secret": client_secret, "code": code, "code_verifier": verifier,
        "grant_type": "authorization_code", "redirect_uri": redirect}).json()
    if missing := set(GOOGLE_SCOPES.split()) - set(t.get("scope", GOOGLE_SCOPES).split()):
        raise SetupNeeded(f"Google shows a tick box for each permission, and {len(missing)} were not ticked. Connect again and tick all of them.")
    items = call("youtube", "channels.list", "GET", "https://www.googleapis.com/youtube/v3/channels", 1,
                 params={"part": "snippet", "mine": "true"}, headers={"Authorization": f"Bearer {t['access_token']}"}).json().get("items")
    if not items:
        raise SetupNeeded("That Google account has no YouTube channel. Create one, then connect again.")
    name = items[0]["snippet"]["title"]
    _save("youtube", items[0]["id"], name, t["access_token"], t["refresh_token"], t["expires_in"])
    return name


def connect_instagram(access: str, choose=lambda options: 0) -> str:
    """Uses a token made with the Generate token button in your own Meta app, so no website or redirect address is needed."""
    if not re.fullmatch(r"[A-Za-z0-9_|.-]{40,}", access):
        raise SetupNeeded("That does not look like an access token. In your Meta app press Generate token, copy all of it, and try again.")
    head = {"Authorization": f"Bearer {access}"}
    try:
        found = call("instagram", "accounts", "GET", f"{graph()}/me/assigned_instagram_accounts", params={"fields": "id,username"}, headers=head).json().get("data")
    except ApiError as e:
        if e.status in (400, 401, 403):
            raise SetupNeeded("Instagram did not accept this token. Make a new one under API setup with Unified login, and allow every "
                              f"permission it asks for.\nInstagram said: {e}") from None
        raise
    if not found:
        raise SetupNeeded("This token has no Instagram account. Make a new token and select your professional account when Meta asks.")
    ig = found[choose([x["username"] for x in found]) if len(found) > 1 else 0]
    # Proves the token may publish, without posting anything.
    try:
        call("instagram", "posting limit", "GET", f"{graph()}/{ig['id']}/content_publishing_limit", params={"fields": "quota_usage,config"}, headers=head)
    except ApiError as e:
        raise SetupNeeded("The token works, but it cannot publish. In your Meta app add the permission instagram_content_publish to the "
                          f"configuration, then make a new token.\nInstagram said: {e}") from None
    _save("instagram", ig["id"], ig["username"], access, None, None)
    return ig["username"]


def account(provider: str) -> Account:
    with session() as s:
        row = s.get(Account, provider)
    if not row:
        raise SetupNeeded(f"{provider.title()} is not connected. Run: aimos connect {provider}")
    return row


def token(provider: str) -> str:
    row = account(provider)
    if provider == "youtube" and row.expires_at < now() + timedelta(minutes=5):
        how = "See docs/SETUP.md, step 4."
        try:
            t = call("youtube", "refresh sign-in", "POST", "https://oauth2.googleapis.com/token", data={
                "client_id": require("GOOGLE_CLIENT_ID", how), "client_secret": require("GOOGLE_CLIENT_SECRET", how),
                "refresh_token": decrypt(row.refresh_token), "grant_type": "refresh_token"}).json()
        except ApiError as e:
            if e.status in (400, 401):
                raise SetupNeeded("YouTube sign-in has expired. Run: aimos connect youtube") from None
            raise
        with session() as s:
            fresh = s.get(Account, provider)
            fresh.access_token, fresh.expires_at = encrypt(t["access_token"]), now() + timedelta(seconds=t["expires_in"])
        return t["access_token"]
    return decrypt(row.access_token)


def disconnect(provider: str) -> bool:
    """Revoke access at the platform, then forget the tokens. Returns False if the platform could not confirm."""
    row = account(provider)
    try:
        if provider == "youtube":
            call(provider, "revoke", "POST", "https://oauth2.googleapis.com/revoke", data={"token": decrypt(row.refresh_token)})
        else:
            call(provider, "revoke", "DELETE", f"{graph()}/me/permissions", headers={"Authorization": f"Bearer {decrypt(row.refresh_token or row.access_token)}"})
        confirmed = True
    except (ApiError, SetupNeeded):
        confirmed = False
    with session() as s:
        s.delete(s.get(Account, provider))
        log(s, "account", f"disconnected {provider}")
    return confirmed
