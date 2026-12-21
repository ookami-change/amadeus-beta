"""KB-0: what she knows about herself and her field (``docs/12-character-knowledge.md``).

``prompts/knowledge/<persona>.md`` has an always-on part, put after the persona once,
and entries picked per launch by keyword. Picking is a substring match on what the
user just said (and their line before it): no network, well under a millisecond, so
the live path does not slow down. The picked entries go to the fast model as a system
message after the history; the system prompt at the top stays the same bytes and the
vendor's prompt cache still covers it.

    python -m agent.knowledge check kurisu
    python -m agent.knowledge pick kurisu "你生日是哪天？"
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

KNOWLEDGE = Path(__file__).resolve().parent / "prompts" / "knowledge"
ALWAYS_MAX = 300
TEXT_MAX = 150
PICK_MAX = 2
PICK_CHARS = 300
SOURCES = ("原作", "补充", "常识")
LEAD = "你此刻想得起来的（相关才用，用自己的话自然地说，不要背出来）："

_ENTRY = re.compile(r"^## (.+?)\s*$", re.M)


class KnowledgeError(ValueError):
    pass


@dataclass(frozen=True)
class Entry:
    title: str
    keys: tuple[str, ...]
    source: str
    text: str
    _folded: tuple[str, ...] = field(default=(), repr=False, compare=False)

    def hits(self, folded_text: str) -> int:
        return sum(1 for key in self._folded if key in folded_text)

    def longest(self, *texts: str) -> int:
        """How specific the match is: the length of this entry's longest keyword found in
        ``texts``. Entries hit as often are ranked by this, so 「生日悖论」 asks for that
        entry, not for her birthday."""
        return max(
            (len(key) for key in self._folded if any(key in text for text in texts)), default=0
        )


@dataclass(frozen=True)
class Knowledge:
    always: str
    entries: tuple[Entry, ...]

    def pick(self, text: str, previous: str = "") -> list[Entry]:
        """At most ``PICK_MAX`` entries, ``PICK_CHARS`` characters in all: the ones whose
        keywords this line mentions most, then the line before it (a follow-up like
        「那后来呢」 keeps the topic). Equally often, the more specific keyword goes first."""
        now, before = _fold(text), _fold(previous)
        scored = []
        for order, entry in enumerate(self.entries):
            score = 2 * entry.hits(now) + entry.hits(before)
            if score:
                scored.append((-score, -entry.longest(now, before), order, entry))
        picked: list[Entry] = []
        chars = 0
        for _score, _longest, _order, entry in sorted(scored):
            if len(picked) == PICK_MAX:
                break
            if chars + len(entry.text) > PICK_CHARS:
                continue
            picked.append(entry)
            chars += len(entry.text)
        return picked


def context(entries: list[Entry]) -> str | None:
    """The system message for the fast model, or None when nothing was picked."""
    if not entries:
        return None
    return LEAD + "\n" + "\n".join(f"- {entry.text}" for entry in entries)


def _fold(text: str) -> str:
    return re.sub(r"\s+", "", text.lower())


def parse(source: str) -> Knowledge:
    """Raises ``KnowledgeError`` naming the entry that is wrong."""
    if "\n# 常驻" not in source or "\n# 条目" not in source:
        raise KnowledgeError("需要「# 常驻」和「# 条目」两节")
    always = source.split("\n# 常驻", 1)[1].split("\n# 条目", 1)[0].strip()
    if len(always) > ALWAYS_MAX:
        raise KnowledgeError(f"常驻 {len(always)} 字，超过 {ALWAYS_MAX}")
    body = source.split("\n# 条目", 1)[1]
    parts = _ENTRY.split(body)[1:]
    entries: list[Entry] = []
    owner: dict[str, str] = {}
    for title, block in zip(parts[0::2], parts[1::2], strict=True):
        fields: dict[str, str] = {}
        text: list[str] = []
        for line in block.strip().splitlines():
            line = line.strip()
            name, sep, value = line.partition("：")
            if sep and name in ("关键词", "来源") and not text:
                fields[name] = value.strip()
            elif line:
                text.append(line)
        joined = "".join(text)
        keys = tuple(key.strip() for key in fields.get("关键词", "").split("、") if key.strip())
        source_tag = fields.get("来源", "")
        if not keys:
            raise KnowledgeError(f"「{title}」没有关键词")
        if not any(tag in source_tag for tag in SOURCES):
            raise KnowledgeError(
                f"「{title}」的来源应是 {'/'.join(SOURCES)}，现在是「{source_tag}」"
            )
        if not joined:
            raise KnowledgeError(f"「{title}」没有正文")
        if len(joined) > TEXT_MAX:
            raise KnowledgeError(f"「{title}」正文 {len(joined)} 字，超过 {TEXT_MAX}")
        for key in keys:
            if len(key) < 2:
                raise KnowledgeError(f"「{title}」的关键词「{key}」太短，至少 2 个字")
            folded = _fold(key)
            if folded in owner:
                raise KnowledgeError(f"关键词「{key}」同时在「{owner[folded]}」和「{title}」里")
            owner[folded] = title
        entries.append(Entry(title, keys, source_tag, joined, tuple(_fold(k) for k in keys)))
    if not entries:
        raise KnowledgeError("没有条目")
    return Knowledge(always, tuple(entries))


def load_knowledge(persona: str) -> Knowledge | None:
    """None when the persona has no knowledge file: everything works as before."""
    path = KNOWLEDGE / f"{persona}.md"
    if not path.is_file():
        return None
    try:
        return parse(path.read_text(encoding="utf-8"))
    except KnowledgeError as error:
        raise SystemExit(f"{path}: {error}") from None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m agent.knowledge")
    sub = parser.add_subparsers(dest="command", required=True)
    check = sub.add_parser("check", help="parse and summarize a persona's knowledge file")
    check.add_argument("persona")
    pick = sub.add_parser("pick", help="which entries a line would bring up")
    pick.add_argument("persona")
    pick.add_argument("text")
    pick.add_argument("--previous", default="")
    args = parser.parse_args(argv)
    knowledge = load_knowledge(args.persona)
    if knowledge is None:
        print(f"{args.persona} 没有知识库（{KNOWLEDGE / (args.persona + '.md')}）")
        return 1
    if args.command == "check":
        by_source: dict[str, int] = {}
        for entry in knowledge.entries:
            by_source[entry.source] = by_source.get(entry.source, 0) + 1
        sources = "，".join(f"{name} {count}" for name, count in by_source.items())
        print(f"常驻 {len(knowledge.always)} 字；{len(knowledge.entries)} 条（{sources}）")
        longest = max(knowledge.entries, key=lambda entry: len(entry.text))
        print(f"最长一条：「{longest.title}」{len(longest.text)} 字")
        return 0
    picked = knowledge.pick(args.text, args.previous)
    if not picked:
        print("（一条也没取到）")
    for entry in picked:
        print(f"「{entry.title}」（{entry.source}）{entry.text}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
