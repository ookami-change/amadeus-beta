"""Personas: how she talks (``personas/<name>.md``), the settings that go with it
(``personas/personas.json``: voice, and what she calls the person she talks to), and
what she knows (``knowledge/<name>.md``, KB-0, optional).

克劳德 and 小满 call the user 店长; 红莉栖 calls them 你, so memory and the opening cue
take their words from here instead of writing 店长 into the code (KB-0a).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from agent.knowledge import Knowledge, load_knowledge

PROMPTS = Path(__file__).resolve().parent / "prompts"
PERSONAS = PROMPTS / "personas"
DEFAULT_PERSONA = "xiaoman"


@dataclass(frozen=True)
class Address:
    """How the prompts around the persona name the user."""

    who: str = "店长"
    """In memory: 「关于店长」, facts that start with 店长, 「店长：……」 in transcripts."""
    arrival: str = "店长推门进来"
    """Her opening is cued by 「（arrival）」 in history."""
    scene: str = "她在一家打烊后的咖啡店里，和她说话的人叫“店长”。"
    """For consolidation: who she is and what the user is called."""

    @property
    def cue(self) -> str:
        """History's user entry before her opening line: she spoke first, nobody asked."""
        return f"（{self.arrival}）"


SHOP = Address()


@dataclass(frozen=True)
class Persona:
    name: str
    text: str
    voice: str | None = None
    emotion: str | None = None
    """None: the persona does not say (the setting stands). Empty: let MiniMax pick."""
    address: Address = SHOP
    knowledge: Knowledge | None = None

    @property
    def system(self) -> str:
        """The persona plus what she always knows about herself: the same bytes every turn,
        so the vendor's prompt cache covers it."""
        if self.knowledge is None or not self.knowledge.always:
            return self.text
        return f"{self.text.rstrip()}\n\n# 关于你自己\n{self.knowledge.always}\n"


def names() -> list[str]:
    return sorted(path.stem for path in PERSONAS.glob("*.md"))


def manifest() -> dict[str, dict[str, str]]:
    raw = json.loads((PERSONAS / "personas.json").read_text(encoding="utf-8"))
    return {name: entry for name, entry in raw.items() if isinstance(entry, dict)}


def load(name: str, *, knowledge: bool = True) -> Persona:
    path = PERSONAS / f"{name}.md"
    if not path.is_file():
        raise SystemExit(f"unknown persona {name!r} (have: {', '.join(names())})")
    entry = manifest().get(name, {})
    address = Address(
        who=entry.get("who", SHOP.who),
        arrival=entry.get("arrival", SHOP.arrival),
        scene=entry.get("scene", SHOP.scene),
    )
    return Persona(
        name=name,
        text=path.read_text(encoding="utf-8"),
        voice=entry.get("voice") or None,
        emotion=entry.get("emotion"),
        address=address,
        knowledge=load_knowledge(name) if knowledge else None,
    )


def is_cue(text: str) -> bool:
    """A stage cue in history (she spoke first), whichever persona wrote it. What the user
    said never comes back from recognition wrapped in full-width brackets."""
    return len(text) > 2 and text.startswith("（") and text.endswith("）")
