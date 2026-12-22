"""Fetches web pages for research and checks that a quoted sentence really is on the page."""

import html
import ipaddress
import re
import socket
import unicodedata
from urllib.parse import urlsplit

import httpx

AGENT = "Mozilla/5.0 (compatible; fact-check/1.0)"
MAX_BYTES = 3_000_000


def is_public(url: str) -> bool:
    """Scripts can contain any URL, so refuse ones that point inside the home network."""
    host = urlsplit(url).hostname
    if urlsplit(url).scheme != "https" or not host:
        return False
    try:
        return all(ipaddress.ip_address(i[4][0]).is_global for i in socket.getaddrinfo(host, 443))
    except (OSError, ValueError):
        return False


def client() -> httpx.Client:
    return httpx.Client(timeout=20, headers={"User-Agent": AGENT})


def page_text(http: httpx.Client, url: str) -> str:
    for _ in range(5):
        if not is_public(url):
            raise httpx.UnsupportedProtocol(f"not a public https address: {url}")
        with http.stream("GET", url) as r:
            if r.is_redirect:
                url = str(r.url.join(r.headers["location"]))
                continue
            r.raise_for_status()
            if "html" not in r.headers.get("content-type", "") and "text" not in r.headers.get("content-type", ""):
                raise httpx.DecodingError("only web pages can be checked, not files")
            body = bytearray()
            for part in r.iter_bytes():
                body += part
                if len(body) > MAX_BYTES:
                    break
            raw = body.decode(r.encoding or "utf-8", "replace")
            raw = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", raw)
            return re.sub(r"\s+", " ", html.unescape(re.sub(r"(?s)<[^>]+>", " ", raw)))
    raise httpx.TooManyRedirects("too many redirects")


def normal(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).lower()
    return " ".join(re.findall(r"\w+", text))


def site(url: str) -> str:
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    parts = host.split(".")
    keep = 3 if len(parts) > 2 and len(parts[-1]) == 2 and len(parts[-2]) <= 3 else 2
    return ".".join(parts[-keep:])


def research(http: httpx.Client, topic: str, limit: int = 6) -> list[dict]:
    """Readable pages about a topic: Wikipedia articles plus the outside references they cite. Free, no key."""
    api = "https://en.wikipedia.org/w/api.php"
    found = http.get(api, params={"action": "query", "list": "search", "srsearch": topic, "srlimit": 2, "format": "json"})
    found.raise_for_status()
    pages, refs = [], []
    for hit in found.json()["query"]["search"]:
        url = f"https://en.wikipedia.org/wiki/{hit['title'].replace(' ', '_')}"
        pages.append({"url": url, "title": hit["title"]})
        links = http.get(api, params={"action": "parse", "page": hit["title"], "prop": "externallinks", "format": "json"})
        links.raise_for_status()
        refs += [u for u in links.json().get("parse", {}).get("externallinks", []) if u.startswith("https://")]
    seen = {"wikipedia.org", "wikimedia.org", "archive.org", "doi.org", "worldcat.org"}
    for url in refs:
        if site(url) not in seen and not url.lower().endswith(".pdf"):
            seen.add(site(url))
            pages.append({"url": url, "title": site(url)})
    out = []
    for page in pages[:14]:
        if len(out) == limit:
            break
        try:
            text = page_text(http, page["url"])
        except httpx.HTTPError:
            continue
        if len(text) > 500:
            out.append({**page, "text": text[:5000]})
    return out
