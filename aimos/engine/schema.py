"""The script document: the one format every writer (local model, Claude Code or you) must produce.

Drawings are described on a 1000 x 1000 board. video/src/types.ts mirrors these shapes.
"""

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

STRUCTURES = ["wrong_guess", "broken_part", "impossible_job", "side_by_side", "hidden_detail", "what_if_removed", "timeline"]

Coord = Annotated[float, Field(ge=-100, le=1100)]
Size = Annotated[float, Field(gt=0, le=1200)]
Point = tuple[Coord, Coord]
Points = Annotated[list[Point], Field(min_length=2, max_length=40)]
Tone = Literal["metal", "dark", "accent", "hot", "cool", "good", "muted", "ink"]


class Doc(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Spin(Doc):
    type: Literal["spin"]
    rpm: float = Field(ge=-240, le=240)


class Move(Doc):
    type: Literal["move"]
    dx: float = Field(ge=-1000, le=1000)
    dy: float = Field(ge=-1000, le=1000)


class Swing(Doc):
    type: Literal["swing"]
    dx: float = Field(ge=-300, le=300)
    dy: float = Field(ge=-300, le=300)
    hz: float = Field(gt=0, le=3)  # above 3 Hz a large moving shape can flicker


class Pulse(Doc):
    type: Literal["pulse"]
    hz: float = Field(gt=0, le=3)


class Stretch(Doc):
    type: Literal["stretch"]
    sy: float = Field(ge=0.3, le=2)


Anim = Annotated[Spin | Move | Swing | Pulse | Stretch, Field(discriminator="type")]


class ShapeBase(Doc):
    at: float = Field(default=0, ge=0, le=60, description="seconds after the scene starts")
    anim: Anim | None = None
    tone: Tone | None = None


class Rect(ShapeBase):
    kind: Literal["rect"]
    x: Coord
    y: Coord
    w: Size
    h: Size
    r: float | None = Field(default=None, ge=0, le=500)
    hatch: bool = False


class Circle(ShapeBase):
    kind: Literal["circle"]
    x: Coord
    y: Coord
    radius: Size
    hatch: bool = False
    hollow: bool = False


class Poly(ShapeBase):
    kind: Literal["poly"]
    points: Points
    hatch: bool = False


class Line(ShapeBase):
    kind: Literal["line"]
    points: Points
    dashed: bool = False
    width: float | None = Field(default=None, gt=0, le=60)


class Arrow(ShapeBase):
    kind: Literal["arrow"]
    from_: Point = Field(alias="from")
    to: Point


class Label(ShapeBase):
    kind: Literal["label"]
    x: Coord
    y: Coord
    text: str = Field(min_length=1, max_length=34)
    to: Point | None = None
    size: float | None = Field(default=None, ge=36, le=120)


class Gear(ShapeBase):
    kind: Literal["gear"]
    x: Coord
    y: Coord
    radius: Size
    teeth: int = Field(ge=6, le=60)


class Disc(ShapeBase):
    kind: Literal["disc"]
    x: Coord
    y: Coord
    radius: Size
    holes: int = Field(ge=0, le=40)


class SpringShape(ShapeBase):
    kind: Literal["spring"]
    x: Coord
    y: Coord
    h: Size
    w: Size
    coils: int = Field(ge=2, le=20)


class Bolt(ShapeBase):
    kind: Literal["bolt"]
    x: Coord
    y: Coord
    h: Size
    w: Size


class Flow(ShapeBase):
    kind: Literal["flow"]
    points: Points
    count: int = Field(ge=1, le=30)


Shape = Annotated[
    Rect | Circle | Poly | Line | Arrow | Label | Gear | Disc | SpringShape | Bolt | Flow, Field(discriminator="kind")
]
Shapes = Annotated[list[Shape], Field(min_length=1, max_length=40)]
Heading = Annotated[str, Field(min_length=3, max_length=60)]


class Hook(Doc):
    type: Literal["hook"]
    text: Heading
    shapes: Shapes


class Diagram(Doc):
    type: Literal["diagram"]
    title: Heading
    shapes: Shapes


class Side(Doc):
    label: str = Field(min_length=1, max_length=18)
    shapes: Shapes


class Compare(Doc):
    type: Literal["compare"]
    title: Heading
    left: Side
    right: Side


class Number(Doc):
    type: Literal["number"]
    value: str = Field(min_length=1, max_length=7)
    caption: Heading


class Marker(Doc):
    index: int = Field(ge=0)
    text: str = Field(max_length=24)


Unit = Annotated[float, Field(ge=0, le=1)]


class Graph(Doc):
    type: Literal["graph"]
    title: Heading
    x_label: str = Field(max_length=30)
    y_label: str = Field(max_length=30)
    points: list[tuple[Unit, Unit]] = Field(min_length=2, max_length=60)
    marker: Marker | None = None

    @model_validator(mode="after")
    def _marker_on_line(self):
        if self.marker and self.marker.index >= len(self.points):
            raise ValueError("graph marker index is past the last point")
        return self


class PresenterShot(Doc):
    type: Literal["presenter"]
    mood: Literal["hello", "explain", "bye"]
    text: Heading


class Footage(Doc):
    type: Literal["footage"]
    text: Heading
    start: float = Field(default=0, ge=0, description="seconds into the owner's clip")


Visual = Annotated[
    Hook | Diagram | Compare | Number | Graph | PresenterShot | Footage, Field(discriminator="type")
]


class Scene(Doc):
    say: str = Field(min_length=3, max_length=1200)
    visual: Visual


class Source(Doc):
    url: str = Field(pattern=r"^https://\S+$")
    title: str
    quote: str = Field(min_length=15, max_length=400, description="exact words copied from the page")


class Claim(Doc):
    text: str
    scenes: list[int] = Field(min_length=1, description="0-based scenes that make this claim")
    sources: list[Source] = Field(default_factory=list)


class ScriptDoc(Doc):
    title: str = Field(min_length=10, max_length=90)
    structure: Literal[tuple(STRUCTURES)]
    hooks: list[str] = Field(min_length=3, max_length=3, description="three candidate openings; scene 0 uses the best")
    original_point: str = Field(min_length=20, description="the engineering insight built on the owner's note")
    scenes: list[Scene] = Field(min_length=4, max_length=80)
    claims: list[Claim] = Field(min_length=1)
    description: str = Field(max_length=1500)
    hashtags: list[str] = Field(max_length=8)

    @model_validator(mode="after")
    def _claims_point_at_scenes(self):
        for claim in self.claims:
            if any(i < 0 or i >= len(self.scenes) for i in claim.scenes):
                raise ValueError(f"claim refers to a scene that does not exist: {claim.text!r}")
        return self

    @property
    def narration(self) -> str:
        return " ".join(s.say for s in self.scenes)

    @property
    def word_count(self) -> int:
        return len(re.findall(r"\b[\w'-]+\b", self.narration))

    @property
    def on_screen_text(self) -> str:
        """Every word a viewer can read, so checks cover pictures as well as speech."""
        out: list[str] = []

        def walk(node):
            if isinstance(node, dict):
                for key, value in node.items():
                    if key in {"text", "title", "label", "caption", "value", "x_label", "y_label"} and isinstance(value, str):
                        out.append(value)
                    else:
                        walk(value)
            elif isinstance(node, list):
                for item in node:
                    walk(item)

        walk([s.visual.model_dump() for s in self.scenes])
        return " | ".join(out)


def weak_drawings(doc: ScriptDoc) -> list[str]:
    """A picture has to show the mechanism. One lonely shape, or the same picture twice, does not."""
    problems, seen = [], {}
    for i, scene in enumerate(doc.scenes):
        if scene.visual.type not in ("hook", "diagram"):
            continue
        shapes = scene.visual.shapes
        parts = [s for s in shapes if s.kind != "label"]
        if len(parts) < 2 or (scene.visual.type == "diagram" and len(shapes) < 3):
            problems.append(f"the drawing in scene {i} is too simple: show the parts and what moves or pushes them")
        picture = tuple(sorted(s.model_dump_json(exclude={"at"}) for s in shapes))
        if picture in seen:
            problems.append(f"scenes {seen[picture]} and {i} use the same drawing")
        seen.setdefault(picture, i)
    return problems
