"""Script format, fact checking and the quality gate."""

import json

import httpx
import pytest
from conftest import sample
from pydantic import ValidationError

from engine import checker, evidence, gate
from engine.db import Product
from engine.schema import ScriptDoc

NOTE = "Torque mostly measures friction."


def reasons(doc: dict, kind="short", note=NOTE, earlier=(), product=None) -> str:
    return " | ".join(gate.check_script(ScriptDoc.model_validate(doc), kind, note, list(earlier), product))


@pytest.mark.parametrize("name", ["bolt-stretch", "train-wheels", "brake-disc-holes"])
def test_samples_follow_every_script_rule(name):
    others = [sample(n) for n in ("bolt-stretch", "train-wheels", "brake-disc-holes") if n != name]
    assert reasons(sample(name), earlier=others) == ""


def test_similar_script_is_refused():
    assert "100% similar" in reasons(sample(), earlier=[sample()])


def test_lonely_or_repeated_drawings_are_refused():
    d = sample()
    d["scenes"][1]["visual"]["shapes"] = d["scenes"][1]["visual"]["shapes"][:1]
    assert "too simple" in reasons(d)
    d = sample()
    d["scenes"][2]["visual"] = d["scenes"][1]["visual"]
    assert "same drawing" in reasons(d)


def test_missing_engineers_note_is_refused():
    assert "engineer's note" in reasons(sample(), note=" ")


@pytest.mark.parametrize("line, reason", [
    ("You should invest in this company today.", "finance"),
    ("This metal cures back pain quickly.", "health"),
    ("It works just like Iron Man armour does.", "someone else's character"),
])
def test_forbidden_topics(line, reason):
    d = sample()
    d["scenes"][1]["say"] = line
    assert reason in reasons(d)


def test_forbidden_words_are_found_in_drawings_too():
    d = sample()
    d["scenes"][5]["visual"]["shapes"][-1]["text"] = "Like Batman"
    assert "Batman" in reasons(d)


@pytest.fixture
def product(tmp_path):
    clip = tmp_path / "clip.mp4"
    clip.write_bytes(b"x")
    return Product(name="Caliper", maker="M", facts=[{"text": "t", "url": "https://m.com"}], link="https://x", tracking_id="t", footage=str(clip), reviews_checked=True)


def test_good_reel_passes(product):
    assert reasons(sample("reel-digital-caliper"), "reel", product=product) == ""


@pytest.mark.parametrize("line, reason", [
    ("I have used this caliper for years.", "personal experience"),
    ("We really love this caliper.", "personal experience"),
    ("It costs only ₹999 today.", "fixed price"),
    ("It is only Rs. 999 now.", "fixed price"),
    ("Customers say it is great.", "unsupported praise"),
])
def test_reel_claims_are_refused(product, line, reason):
    d = sample("reel-digital-caliper")
    d["scenes"][3]["say"] += " " + line
    assert reason in reasons(d, "reel", product=product)


def test_reel_needs_real_footage_and_disclosure(product):
    product.footage = ""
    d = sample("reel-digital-caliper")
    d["description"] = "Look at this"
    found = reasons(d, "reel", product=product)
    assert "footage of the real product" in found and "caption must start" in found


def test_facts_supported_by_two_sites_pass(doc, web):
    saved, problems, _ = checker.check(doc, http=web())
    assert problems == [] and len(saved) == 6


def test_invented_quote_is_caught(web):
    d = sample()
    for claim in d["claims"]:
        claim["sources"][0]["quote"] = "bolts are secretly made of cheese and wax"
    _, problems, reachable = checker.check(ScriptDoc.model_validate(d), http=web())
    assert reachable and any("quote not found" in p for p in problems) and any("needs two" in p for p in problems)


def test_two_pages_of_one_site_count_once(web):
    d = sample()
    for s in d["claims"][0]["sources"]:
        s["url"] = "https://en.wikipedia.org/wiki/" + s["title"][:3].strip()
        web.pages[s["url"]] = s["quote"]
    d["claims"][0]["sources"][1]["url"] = d["claims"][0]["sources"][1]["url"].replace("en.", "de.")
    web.pages[d["claims"][0]["sources"][1]["url"]] = d["claims"][0]["sources"][1]["quote"]
    _, problems, _ = checker.check(ScriptDoc.model_validate(d), http=web())
    assert any("has 1" in p for p in problems)


def test_number_without_source_is_caught(web):
    d = sample()
    d["scenes"][3]["say"] = "Exactly 73 bolts hold it."
    d["claims"][1]["scenes"] = [4]
    _, problems, _ = checker.check(ScriptDoc.model_validate(d), http=web())
    assert any("states a number" in p for p in problems)


def test_unreachable_page_is_not_treated_as_support(doc):
    down = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(503)))
    saved, problems, reachable = checker.check(doc, http=down)
    assert not reachable and not saved and problems


def test_home_network_addresses_are_refused(monkeypatch):
    monkeypatch.undo()
    for url in ("https://127.0.0.1/x", "https://192.168.1.1/", "https://localhost/", "http://example.com/"):
        assert not evidence.is_public(url)


@pytest.mark.parametrize("url, expected", [("https://www-mdp.eng.cam.ac.uk/a", "cam.ac.uk"), ("https://www.bbc.co.uk/x", "bbc.co.uk"), ("https://en.wikipedia.org/w", "wikipedia.org")])
def test_site(url, expected):
    assert evidence.site(url) == expected


def test_broken_scripts_are_rejected():
    for change in (lambda d: d["claims"][0].update(scenes=[99]), lambda d: d["scenes"][0]["visual"]["shapes"].append({"kind": "circle", "x": 9e9, "y": 0, "radius": 1}),
                   lambda d: d.update(extra=1), lambda d: d["scenes"][0]["visual"].update(type="unknown")):
        d = sample()
        change(d)
        with pytest.raises(ValidationError):
            ScriptDoc.model_validate(d)


def test_schema_is_plain_json_for_the_local_model():
    assert json.dumps(ScriptDoc.model_json_schema())
