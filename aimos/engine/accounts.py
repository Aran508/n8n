"""Sign-in to YouTube and Instagram on their own pages. Passwords never touch this program."""

import base64
import hashlib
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
META_SCOPES = "instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list,pages_read_engagement,business_management"
PORT = 8765


class ApiError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(f"{status}: {message}")
        self.status = status


class QuotaReached(RuntimeError):
    pass


def graph() -> str:
    return f"https://graph.facebook.com/{config().instagram.graph_version}"


def quota_used() -> int:
    """YouTube's free quota resets at midnight Pacific time."""
    midnight = now().astimezone(ZoneInfo("America/Los_Angeles")).replace(hour=0, minute=0, second=0, microsecond=0)
    with session() as s:
        return s.scalar(select(func.coalesce(func.sum(ApiCall.units), 0)).where(ApiCall.provider == "youtube", ApiCall.at >= midnight))


def call(provider: str, operation: str, method: str, url: str, units: int = 0, ok: tuple[int, ...] = (200, 201), **kw) -> httpx.Response:
    """Every request to a platform goes through here: quota check, audit row, and errors without secrets."""
    if provider == "youtube" and units and quota_used() + units > config().youtube.daily_quota_units:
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


def _wait_for_redirect(make_url, port: int) -> tuple[str, str]:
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

    server = HTTPServer(("127.0.0.1", port), Handler)
    server.timeout = 300
    redirect = f"http://{'localhost' if port else '127.0.0.1'}:{server.server_port}/"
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
        "access_type": "offline", "prompt": "consent", "code_challenge": challenge, "code_challenge_method": "S256"}), 0)
    t = call("youtube", "sign-in", "POST", "https://oauth2.googleapis.com/token", data={
        "client_id": client_id, "client_secret": client_secret, "code": code, "code_verifier": verifier,
        "grant_type": "authorization_code", "redirect_uri": redirect}).json()
    items = call("youtube", "channels.list", "GET", "https://www.googleapis.com/youtube/v3/channels", 1,
                 params={"part": "snippet", "mine": "true"}, headers={"Authorization": f"Bearer {t['access_token']}"}).json().get("items")
    if not items:
        raise SetupNeeded("That Google account has no YouTube channel. Create one, then connect again.")
    name = items[0]["snippet"]["title"]
    _save("youtube", items[0]["id"], name, t["access_token"], t["refresh_token"], t["expires_in"])
    return name


def connect_instagram(choose=lambda options: 0) -> str:
    how = "Create a free Meta developer app; see docs/SETUP.md, step 5."
    app_id, app_secret = require("META_APP_ID", how), require("META_APP_SECRET", how)
    dialog = f"https://www.facebook.com/{config().instagram.graph_version}/dialog/oauth?"
    code, redirect = _wait_for_redirect(lambda redirect, state: dialog + urlencode({
        "client_id": app_id, "redirect_uri": redirect, "state": state, "response_type": "code", "scope": META_SCOPES}), PORT)
    base = {"client_id": app_id, "client_secret": app_secret}
    short = call("instagram", "sign-in", "POST", f"{graph()}/oauth/access_token", data={**base, "code": code, "redirect_uri": redirect}).json()
    user = call("instagram", "sign-in", "POST", f"{graph()}/oauth/access_token", data={
        **base, "grant_type": "fb_exchange_token", "fb_exchange_token": short["access_token"]}).json()["access_token"]
    pages = call("instagram", "accounts", "GET", f"{graph()}/me/accounts", params={"fields": "access_token,instagram_business_account{id,username}"},
                 headers={"Authorization": f"Bearer {user}"}).json()["data"]
    pages = [p for p in pages if p.get("instagram_business_account")]
    if not pages:
        raise SetupNeeded("No Instagram professional account is linked to your Facebook Pages. Link one in the Instagram app, then try again.")
    page = pages[choose([p["instagram_business_account"]["username"] for p in pages]) if len(pages) > 1 else 0]
    ig = page["instagram_business_account"]
    # A Page token made from a long-lived sign-in keeps working; the user token is kept only so access can be revoked.
    _save("instagram", ig["id"], ig["username"], page["access_token"], user, None)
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
            call(provider, "revoke", "DELETE", f"{graph()}/me/permissions", headers={"Authorization": f"Bearer {decrypt(row.refresh_token)}"})
        confirmed = True
    except (ApiError, SetupNeeded):
        confirmed = False
    with session() as s:
        s.delete(s.get(Account, provider))
        log(s, "account", f"disconnected {provider}")
    return confirmed
