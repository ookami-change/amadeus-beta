"""Short, situational hints. The voice corpus is separate from autobiographical knowledge."""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from pathlib import Path

from agent import bilingual


def _fold(s: str) -> str:
    return "".join(unicodedata.normalize("NFKC", s).casefold().split())


@dataclass(frozen=True)
class Scene:
    name: str
    keys: tuple[str, ...]
    direction: str
    examples: tuple[bilingual.Line, ...]


@dataclass(frozen=True)
class Style:
    scenes: tuple[Scene, ...]

    def pick(self, text: str, previous: str = "", last: str = "") -> str | None:
        now = _fold(text)
        if not now:
            return None
        # A short follow-up can continue a scene. A new topic always wins.
        before = (
            _fold(previous)
            if now.strip("。？！?!")
            in (
                "然后呢",
                "后来呢",
                "为什么",
                "真的",
                "是吗",
                "所以呢",
                "嗯",
                "对",
                "それで",
                "どうして",
            )
            else ""
        )

        def score(scene: Scene) -> int:
            # Greetings yield to a more specific action in the same line.
            weight = 1 if scene.name in ("问候", "早起", "再次连接") else 2
            if scene.name in ("赴日后的经历", "临考复习"):
                weight = 4
            return weight * sum(len(k) * (10 if k in now else int(k in before)) for k in scene.keys)

        scene = max(self.scenes, key=score)
        if not score(scene):
            return None
        # No random churn during speculation. Avoid repeating the previous example.
        choices = [ex for ex in scene.examples if ex.spoken not in last]
        sample = ""
        if choices:
            line = choices[sum(map(ord, now)) % len(choices)]
            sample = (
                f"\n语气示例（只学节奏，按实际话题另写，不增加事实）\n{bilingual.script([line])}"
            )
        return f"这一轮的语气参考（{scene.name}）：{scene.direction}{sample}"


def load_style(name: str) -> Style | None:
    path = Path(__file__).parent / "prompts" / "style" / f"{name}.tsv"
    if not path.is_file():
        return None
    scenes: list[Scene] = []
    names: set[str] = set()
    used: set[str] = set()
    for number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not raw or raw.startswith("#"):
            continue
        title, hints, direction, *pairs = raw.split("\t")
        examples = []
        for pair in pairs:
            line = bilingual.parse_line(pair)
            if line is None or line.spoken in used or len(line.spoken) > 75:
                raise ValueError(f"{path.name}:{number}: invalid example in {title}")
            examples.append(line)
            used.add(line.spoken)
        keys = tuple(map(_fold, hints.split("、")))
        if (
            not title
            or title in names
            or not keys
            or any(len(k) < 2 for k in keys)
            or not direction
            or len(examples) < 2
        ):
            raise ValueError(f"{path.name}:{number}: invalid scene {title}")
        names.add(title)
        scenes.append(Scene(title, keys, direction, tuple(examples)))
    if not scenes:
        raise ValueError(f"{path.name}: empty style corpus")
    return Style(tuple(scenes))
