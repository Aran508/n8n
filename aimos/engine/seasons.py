"""Twelve arenas for the 30-day plan. Each one changes the look, the physics and the mix of traps."""

import json
from dataclasses import dataclass
from datetime import UTC, datetime

import numpy as np

from .config import ROOT

LOG = ROOT / "published" / "log.json"
VIDEOS, FIRST_SEASON, HOURS_APART = 60, 2, 5
ALL = ["pegs", "spinners", "funnel", "bumpers", "hammers", "crusher", "laser", "mines", "hammers", "crusher", "laser", "mines"]


@dataclass(frozen=True)
class Arena:
    name: str = "Arena"
    emoji: str = "😱"
    back: int = 0xFF151A33
    stripe: int = 0xFF1C2344
    side: int = 0xFF2B3463
    edge: int = 0xFF5B6BC7
    gravity: float = 1750
    saws: float = 330
    sections: tuple[str, ...] = tuple(ALL)


CLASSIC = Arena()
ARENAS = [
    Arena("Lava Pit", "🌋", 0xFF2A0F0A, 0xFF3D160D, 0xFF6B2413, 0xFFFF7A1A, 1750, 340, (*ALL, "mines", "mines", "mines")),
    Arena("Moon Base", "🌙", 0xFF14161F, 0xFF20232F, 0xFF3C4152, 0xFFC9D2EC, 1150, 300, (*ALL, "bumpers", "bumpers")),
    Arena("Laser Lab", "🔴", 0xFF07211F, 0xFF0C302D, 0xFF14524C, 0xFF2ED3C6, 1700, 330, (*ALL, "laser", "laser", "laser")),
    Arena("Candy Factory", "🍭", 0xFF3A1238, 0xFF4B1A48, 0xFF7D2F75, 0xFFFF9EDB, 1750, 330, (*ALL, "bumpers", "bumpers", "bumpers", "spinners")),
    Arena("Hammer Temple", "🔨", 0xFF2B2110, 0xFF3A2D17, 0xFF6A5228, 0xFFFFC93C, 1800, 340, (*ALL, "hammers", "hammers", "hammers")),
    Arena("Ice Cave", "🧊", 0xFF0C2740, 0xFF123655, 0xFF1F5A86, 0xFFBDEBFF, 1500, 320, (*ALL, "funnel", "funnel", "crusher")),
    Arena("Toxic Swamp", "☣️", 0xFF14260C, 0xFF1D3612, 0xFF35601F, 0xFFB4F000, 1650, 330, (*ALL, "spinners", "spinners", "mines")),
    Arena("Crusher Mine", "⛏️", 0xFF1E1C1A, 0xFF2B2825, 0xFF4F4A44, 0xFFFF9F43, 1850, 340, (*ALL, "crusher", "crusher", "crusher")),
    Arena("Neon City", "🌃", 0xFF140A2E, 0xFF1F1046, 0xFF3B1F80, 0xFFFF4FD8, 1900, 360, (*ALL, "spinners", "laser", "bumpers")),
    Arena("Haunted Castle", "🎃", 0xFF1B1026, 0xFF281838, 0xFF48305F, 0xFFFF8A2B, 1600, 330, (*ALL, "hammers", "funnel", "laser")),
    Arena("Deep Ocean", "🌊", 0xFF04203A, 0xFF082D50, 0xFF0F4E85, 0xFF35D6F2, 1300, 310, (*ALL, "bumpers", "mines", "mines")),
    Arena("Final Boss Tower", "👑", 0xFF2A0A1A, 0xFF3B1026, 0xFF6E1C40, 0xFFFFD23C, 2000, 370, (*ALL, "hammers", "crusher", "laser", "mines")),
]


def arena(season: int) -> Arena:
    return ARENAS[(season - FIRST_SEASON) % len(ARENAS)] if season >= FIRST_SEASON else CLASSIC


def team(season: int, episode: int) -> list[int]:
    """Four fighters for a semi-final. New groups every season, so rivals change."""
    order = np.arange(16) if season < FIRST_SEASON else np.random.default_rng(season).permutation(16)
    return [int(i) for i in order[(episode - 1) * 4 : episode * 4]]


def posted() -> list[dict]:
    return json.loads(LOG.read_text(encoding="utf-8")) if LOG.exists() else []


def upcoming() -> tuple[int, int, list[int]] | None:
    """The next season, episode and finalists so far, or None when the plan is finished."""
    done = posted()
    if len(done) >= VIDEOS:
        return None
    season, episode = FIRST_SEASON + len(done) // 5, len(done) % 5 + 1
    return season, episode, [d["winner_id"] for d in done if d["season"] == season]


def too_soon() -> bool:
    done = posted()
    return bool(done) and (datetime.now(UTC) - datetime.fromisoformat(done[-1]["posted_at"])).total_seconds() < HOURS_APART * 3600


def record(facts: dict, video_id: str) -> None:
    done = posted()
    if any((d["season"], d["episode"]) == (facts["season"], facts["episode"]) for d in done):
        raise ValueError("This episode is already in the posting log.")
    keep = {k: facts[k] for k in ("season", "episode", "title", "winner", "winner_id", "seed")}
    done.append({**keep, "video_id": video_id, "posted_at": datetime.now(UTC).isoformat(timespec="seconds")})
    LOG.write_text(json.dumps(done, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
