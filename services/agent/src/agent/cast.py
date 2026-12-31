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
from agent.protocol import Verbosity
from agent.style import Style, load_style

PROMPTS = Path(__file__).resolve().parent / "prompts"
PERSONAS = PROMPTS / "personas"
DEFAULT_PERSONA = "xiaoman"
DEFAULT_VERBOSITY: Verbosity = "concise"
"""When the client does not say: what every persona did before the setting existed."""

# How much she says (owner, 2026-12-20): the persona files have three slots, {长短} where
# the length rule goes, {打招呼} for greetings and {结尾长短} in the last line. Concise is
# the rule the personas were written with; the two others let her keep talking.
LENGTHS: dict[Verbosity, dict[str, str]] = {
    "concise": {
        "长短": "可以只回“嗯”“诶？”“然后呢”。默认一两句，最多三句。",
        "打招呼": "你不会为了显得厉害而把一句回答拉长。{who}只是打个招呼，你也只打个招呼。",
        "结尾长短": "一到三句，可以只有一个词。",
    },
    "balanced": {
        "长短": (
            "一般说两三句：先接住{who}的话，再补一句你自己的想法、感受，或者顺着问一句，"
            "让话能接下去。不要只回一个词、一句短话就停住，除非{who}只是“嗯”了一声。"
        ),
        "打招呼": "{who}打招呼，你回个招呼，再顺口说一句眼下的事，或者问{who}一句。",
        "结尾长短": "一般两三句，四五十个字；讲解的时候可以四五句，不超过一百字。",
    },
    "talkative": {
        "长短": (
            "你话多。一般说三到五句：回应之后，顺着话头讲你自己的看法、你知道的相关的事，"
            "或者一段小插曲，讲到兴头上会有点得意，最后常常再抛一个问题回去。"
            "讲到你懂的东西可以多讲几句。还是口语，像当面聊天，不列点，不分段，不写成文章，讲完自己收住。"
        ),
        "打招呼": "{who}打招呼，你也会多聊几句，问问{who}今天怎么样，或者说说你刚才在想的事。",
        "结尾长短": "一般三到五句，一百字上下；讲解的时候也不超过两百字。",
    },
}

# The same length again next to her reply, each turn (owner's 12-19 lines replayed on
# 12-20: with a history of one-line replies she kept answering in one line at any length,
# the system prompt alone did not move her). Concise needs none: it is the old behaviour.
REMINDERS: dict[Verbosity, str | None] = {
    "concise": None,
    "balanced": (
        "说话长短（给你的说明，{who}看不到，不要提起）：这一句说两三句、四五十个字，"
        "接住{who}的话，再补一句自己的想法或者问一句。前面说得短不要紧，现在按这个长短说。"
    ),
    "talkative": (
        "说话长短（给你的说明，{who}看不到，不要提起）：这一句多说几句，三到五句、"
        "一百字上下，讲你懂的东西也不超过两百字，不分段。前面说得短不要紧，现在按这个长短说。"
    ),
}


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
    style: Style | None = None

    def prompt(self, verbosity: Verbosity = DEFAULT_VERBOSITY) -> str:
        """The persona at one length, plus what she always knows about herself: the same
        bytes every turn while the setting stays, so the vendor's prompt cache covers it."""
        text = self.text
        for slot, rule in LENGTHS[verbosity].items():
            text = text.replace("{" + slot + "}", rule.replace("{who}", self.address.who))
        if self.knowledge is None or not self.knowledge.always:
            return text
        return f"{text.rstrip()}\n\n# 关于你自己\n{self.knowledge.always}\n"

    def reminder(self, verbosity: Verbosity = DEFAULT_VERBOSITY) -> str | None:
        """The per-turn note on length, put next to her reply; None at concise."""
        note = REMINDERS[verbosity]
        return None if note is None else note.replace("{who}", self.address.who)

    @property
    def system(self) -> str:
        return self.prompt()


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
        style=load_style(name),
    )


def is_cue(text: str) -> bool:
    """A stage cue in history (she spoke first), whichever persona wrote it. What the user
    said never comes back from recognition wrapped in full-width brackets."""
    return len(text) > 2 and text.startswith("（") and text.endswith("）")
