"""Fact Checker. A claim survives only if two different websites contain the quoted words."""

import re

import httpx
from sqlalchemy.orm import Session

from . import evidence
from .db import Product, Video, move, now
from .schema import ScriptDoc


def check(doc: ScriptDoc, maker_urls: set[str] | None = None, http: httpx.Client | None = None) -> tuple[list[dict], list[str], bool]:
    """Returns (saved sources, problems, could every page be reached?)."""
    saved, problems, reachable = [], [], True
    pages: dict[str, str | None] = {}
    with http or evidence.client() as web:
        for claim in doc.claims:
            good: set[str] = set()
            for src in claim.sources:
                if src.url not in pages:
                    try:
                        pages[src.url] = evidence.normal(evidence.page_text(web, src.url))
                    except httpx.HTTPError:
                        pages[src.url] = None
                text = pages[src.url]
                if text is None:
                    reachable = False
                    problems.append(f"could not open {src.url}")
                elif evidence.normal(src.quote) not in text:
                    problems.append(f"quote not found on {src.url}: “{src.quote[:80]}”")
                else:
                    good.add(evidence.site(src.url))
                    saved.append({"claim": claim.text, **src.model_dump(), "checked_at": now().isoformat()})
            # A product's specification has one authority: its maker. Everything else needs two sites.
            from_maker = maker_urls and any(src.url in maker_urls and pages[src.url] for src in claim.sources) and good
            if len(good) < 2 and not from_maker:
                problems.append(f"needs two supporting websites, has {len(good)}: {claim.text}")
    covered = {i for c in doc.claims for i in c.scenes}
    for i, scene in enumerate(doc.scenes):
        shown = scene.say + (getattr(scene.visual, "value", "") or "")
        if re.search(r"\d", shown) and i not in covered:
            problems.append(f"scene {i + 1} states a number with no source: {scene.say[:80]}")
    return saved, problems, reachable


def run(s: Session, video: Video) -> None:
    """scripted -> fact_checked, or back to the writer with the reasons."""
    doc = ScriptDoc.model_validate(video.script)
    maker = {f["url"] for f in s.get(Product, video.product_id).facts} if video.product_id else None
    saved, problems, reachable = check(doc, maker)
    if not problems:
        move(s, video, "scripted", "fact_checked", f"{len(doc.claims)} claims supported", sources=saved)
    elif not reachable:
        # A dead or blocked page is retried by the pipeline before the script is sent back.
        raise RuntimeError("Fact check incomplete: " + "; ".join(problems)[:900])
    else:
        send_back(s, video, "Fact check failed: " + "; ".join(problems))


MAX_REWRITES = 3


def send_back(s: Session, video: Video, reason: str, **changes) -> None:
    """Ask the writer for a new version, but never in an endless loop."""
    came_from = video.state
    if video.rewrites >= MAX_REWRITES:
        move(s, video, came_from, "failed", f"gave up after {MAX_REWRITES} rewrites. {reason}", failed_from="noted", error=reason[:1000], **changes)
        return
    move(s, video, came_from, "noted", reason, fix_request=reason[:1800], rewrites=video.rewrites + 1, **changes)
