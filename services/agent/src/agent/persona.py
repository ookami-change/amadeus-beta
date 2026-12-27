"""Persona v1 (M1-4): the spoken-text guard on the live path and the checks the eval runs.

``speakable`` runs on every clause before it reaches the synthesizer: whatever
the model writes is read aloud, so markdown, emoji and stage directions such as
（笑） or *点头* must not get there. The two voice tags R8c cleared,
``(sighs)`` and ``(breath)``, pass through (``02-architecture.md`` §3.2).

``violations`` is the automatic half of M1-4's acceptance: no bullets, none of
the banned phrases, at most three sentences unless she was asked to explain.
"""

from __future__ import annotations

import re

ALLOWED_TAGS = ("(sighs)", "(breath)")
# Chinese stage directions the model may still write, mapped onto the cleared tags.
_TAG_WORDS = {
    "叹气": "(sighs)",
    "叹了口气": "(sighs)",
    "吸气": "(breath)",
    "深吸一口气": "(breath)",
}

_EMOJI = re.compile("[\U0001f000-\U0001faff\u2600-\u27bf\u2b00-\u2bff\ufe0f\u200d]")
_BULLET = re.compile(
    r"^\s*(?:[-*•·](?=\s)|\d{1,2}(?:\.(?=\s)|[、)）])|[（(]\d{1,2}[)）]|#+)\s*", re.MULTILINE
)
_MARKUP = re.compile(r"\*\*|__|`|#+\s")
# Any parenthesised aside up to 12 characters: （笑）, (laughs), （小声）.
_ASIDE = re.compile(r"[（(]([^（）()]{0,12})[)）]")
_STARRED = re.compile(r"\*([^*\n]{1,12})\*")
_CUE = re.compile(r"〔[^〔〕]{0,80}〕")  # a face cue (agent.cue) that slipped past the start
_BANGS = re.compile(r"[！!]{2,}")
_QUESTIONS = re.compile(r"[？?]{2,}")


def _aside(match: re.Match[str]) -> str:
    inner = match.group(1).strip()
    tag = f"({inner.lower()})"
    if tag in ALLOWED_TAGS:
        return tag
    return _TAG_WORDS.get(inner, "")


def speakable(text: str) -> str:
    """``text`` with only what should be said aloud. May return an empty string."""
    out = _CUE.sub("", text)
    out = _EMOJI.sub("", out)
    out = _BULLET.sub("", out)
    out = _MARKUP.sub("", out)  # before single stars, or **bold** reads as an action
    out = _STARRED.sub(lambda m: _TAG_WORDS.get(m.group(1).strip(), ""), out)
    out = _ASIDE.sub(_aside, out)
    out = _BANGS.sub("！", out)
    out = _QUESTIONS.sub("？", out)
    out = re.sub(r"[ \t]*\n+[ \t]*", "", out)
    return out.strip()


_TAG = re.compile(r"\((?:sighs|breath)\)\s*", re.IGNORECASE)


class TagRation:
    """At most one voice tag every ``every`` replies of a conversation.

    The first real run of the eval (2026-12-17) had a sigh or a breath on 14 of 30
    replies, and 8 after the prompt said "rarely". A tic on every other line is
    what makes her sound scripted, so the engine enforces the rate.
    """

    def __init__(self, every: int = 5) -> None:
        self.every = every
        self._replies = 0
        self._last = -every
        self._current: object | None = None
        self._tagged = False

    def clause(self, reply: object, text: str) -> str:
        """``text`` as it may be spoken in ``reply`` (any object that identifies the reply)."""
        if reply is not self._current:
            self._current = reply
            self._replies += 1
            self._tagged = False
        if not _TAG.search(text):
            return text
        if self._tagged or self._replies - self._last < self.every:
            return _TAG.sub("", text).strip()
        self._tagged = True
        self._last = self._replies
        return text


def display(text: str) -> str:
    """Subtitle text: the voice tags are for the synthesizer, not for reading."""
    for tag in ALLOWED_TAGS:
        text = text.replace(tag, "")
    return text.strip()


BANNED = (
    "首先", "其次", "最后，", "总之", "综上", "总而言之", "总的来说", "以下是",
    "还有什么可以帮", "有什么可以帮", "有什么需要帮", "希望对你有帮助", "希望能帮到",
    "很高兴为你", "作为一个AI", "作为一个 AI", "作为AI", "作为 AI", "人工智能语言模型",
    "语言模型", "我是AI助手", "我是一个AI",
)  # fmt: skip

_SENTENCE_END = re.compile(r"[。！？!?]+|……$|…$")


def sentences(text: str) -> int:
    """Spoken sentences: runs of 。！？ end one; a trailing ellipsis ends the last."""
    body = display(text)
    parts = [part for part in _SENTENCE_END.split(body) if re.search(r"\w", part)]
    return len(parts)


def violations(reply: str, *, explain: bool = False) -> list[str]:
    """Rule breaks in a raw model reply (before ``speakable``). Empty means it passes."""
    found: list[str] = []
    # Line breaks alone are harmless: speakable() joins them before synthesis.
    if _BULLET.search(reply):
        found.append("分点")
    for phrase in BANNED:
        if phrase in reply:
            found.append(f"禁用语「{phrase}」")
    count = sentences(reply)
    if not explain and count > 3:
        found.append(f"{count} 句（非讲解不超过 3 句）")
    if _BANGS.search(reply):
        found.append("感叹号连用")
    if _EMOJI.search(reply):
        found.append("表情符号")
    asides = [m.group(0) for m in _ASIDE.finditer(reply) if m.group(0).lower() not in ALLOWED_TAGS]
    asides += [m.group(0) for m in _STARRED.finditer(reply)]
    if asides:
        found.append("旁白或动作：" + "".join(asides))
    tags = sum(reply.lower().count(tag) for tag in ALLOWED_TAGS)
    if tags > 1:
        found.append(f"声音记号 {tags} 个（最多 1 个）")
    if not display(speakable(reply)):
        found.append("空回复")
    return found
