"""Product Scout: fact sheets you enter, a score, and the bio link page. It never scrapes a shop."""

import html
from pathlib import Path
from urllib.parse import urlsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import data_dir
from .db import Product, Video, log
from .schema import ScriptDoc


class Fact(BaseModel):
    text: str
    url: str = Field(pattern=r"^https://")


class Sheet(BaseModel):
    """One product in products.yaml."""

    model_config = ConfigDict(extra="forbid")
    name: str
    maker: str
    link: str
    tracking_id: str = Field(pattern=r"^[\w-]+$")
    facts: list[Fact] = Field(min_length=1)
    category: str = ""
    commission_percent: float = Field(default=0, ge=0, le=100)
    price_band: str = Field(default="", pattern="^(low|mid|high|)$")
    usefulness: int = Field(default=3, ge=1, le=5)
    reviews_checked: bool = False
    complaints: list[str] = []
    can_film: bool = False
    footage: str = ""

    @field_validator("link")
    @classmethod
    def _https(cls, v: str) -> str:
        if urlsplit(v).scheme != "https":
            raise ValueError("link must start with https://")
        return v


def score(p: Sheet) -> float:
    """0 to 100. Usefulness and being able to film it matter more than the commission."""
    band = {"low": 0.6, "mid": 1.0, "high": 0.5}.get(p.price_band, 0.5)
    return round(35 * p.usefulness / 5 + 25 * p.can_film + 15 * p.reviews_checked + 15 * min(p.commission_percent / 8, 1) + 10 * band, 1)


def load(s: Session, path: Path) -> list[Product]:
    rows = []
    for item in yaml.safe_load(path.read_text(encoding="utf-8")) or []:
        sheet = Sheet.model_validate(item)
        if "amazon." in (urlsplit(sheet.link).hostname or "") and f"tag={sheet.tracking_id}" not in sheet.link:
            raise ValueError(f"{sheet.name}: the Amazon link must contain tag={sheet.tracking_id}, or sales will not be counted")
        row = s.scalar(select(Product).where(Product.name == sheet.name)) or Product(name=sheet.name)
        for key, value in sheet.model_dump().items():
            setattr(row, key, value)
        row.score = score(sheet)
        s.add(row)
        rows.append(row)
    s.flush()
    log(s, "products", f"{len(rows)} fact sheets loaded")
    return sorted(rows, key=lambda r: -r.score)


def bio_page(s: Session) -> Path:
    """A plain web page for the bio link. Host it free on GitHub Pages, Cloudflare Pages or Netlify."""
    rows = s.execute(select(Video, Product).join(Product, Video.product_id == Product.id).where(Video.state.in_(["live", "measured"])).order_by(Video.live_at.desc())).all()
    items = "".join(
        f'<li><a href="{html.escape(p.link)}" rel="sponsored nofollow noopener"><b>Reel {v.id}</b><span>{html.escape(p.name)}</span>'
        f"<small>{html.escape(ScriptDoc.model_validate(v.script).title)}</small></a></li>" for v, p in rows)
    page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gear from the Reels</title><style>
body{{font:17px/1.5 system-ui,sans-serif;background:#0b1220;color:#f2f5fa;margin:0 auto;max-width:560px;padding:28px 18px}}
h1{{font-size:26px;margin:0 0 8px}}p{{color:#a9b4c2}}ul{{list-style:none;padding:0}}
a{{display:grid;gap:2px;padding:16px 18px;margin:12px 0;border-radius:16px;background:#16203a;color:inherit;text-decoration:none}}
a:hover,a:focus-visible{{outline:2px solid #ffb020}}b{{color:#ffb020}}span{{font-weight:700}}small{{color:#a9b4c2}}
</style></head><body><h1>Gear from the Reels</h1>
<p>As an Amazon Associate I earn from qualifying purchases. The links below are affiliate links: I may earn a commission, at no extra cost to you. The host of the Reels is an AI presenter.</p>
<ul>{items or "<li>The first Reel is coming soon.</li>"}</ul></body></html>"""
    out = data_dir() / "bio" / "index.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return out
