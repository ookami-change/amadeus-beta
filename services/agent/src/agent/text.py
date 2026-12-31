"""Text rules used by the turn engine, from R3c (connectors) and R6 (same-turn check, clauses)."""

from __future__ import annotations

import difflib
import re

# A partial ending on one of these is a turn that is still going (R3c S1).
CONNECTORS = (
    "然后", "就是", "所以", "但是", "可是", "不过", "而且", "因为", "如果", "要是", "的话",
    "还有", "或者", "比如", "那个", "这个", "那", "就", "和", "跟", "嗯", "呃", "额",
)  # fmt: skip
STRIP = "，,、；;：: \t\n"
_NOT_CONTENT = re.compile(r"[\s\W_]+", re.UNICODE)


JP_CONNECTORS = ("ええと", "えっと", "そのね", "それから", "だけど", "例えば", "それでね")


def ends_with_connector(text: str, *, japanese: bool = False) -> bool:
    bare = text.rstrip(STRIP)
    return bare.endswith(CONNECTORS) or (japanese and bare.endswith(JP_CONNECTORS))


def content(text: str) -> str:
    return _NOT_CONTENT.sub("", text)


def texts_continue(started: str, now: str) -> bool:
    """True when ``now`` is the same turn the launched text ``started`` (R6: ratio >= 0.85)."""
    left, right = content(started), content(now)
    # The recognizer often capitalizes a one-word greeting only at finalization.
    # A single change in "hello" used to fail the 0.85 similarity threshold.
    if left.casefold() == right.casefold():
        return True
    if not left or not right:
        return False
    return difflib.SequenceMatcher(a=left, b=right).ratio() >= 0.85


_HARD = "。！？!?"
_SOFT = "，、；：…"


class ClauseBuffer:
    """Hard punctuation always cuts. A comma cuts once the clause is long enough to say."""

    def __init__(self, soft_min_chars: int = 6) -> None:
        self._soft_min = soft_min_chars
        self._buf = ""

    def push(self, token: str) -> list[str]:
        self._buf += token
        out: list[str] = []
        while (cut := self._cut_at()) is not None:
            clause, self._buf = self._buf[:cut].strip(), self._buf[cut:]
            if clause:
                out.append(clause)
        return out

    def flush(self) -> str | None:
        clause, self._buf = self._buf.strip(), ""
        return clause or None

    def _cut_at(self) -> int | None:
        for index, char in enumerate(self._buf):
            if char in _HARD and self._buf[: index + 1].strip():
                return index + 1
            if char in _SOFT and len(self._buf[: index + 1].strip()) >= self._soft_min:
                return index + 1
        return None


# M1-3: short sounds that keep her talking. Single characters may repeat (「嗯嗯」「对对对」).
BACKCHANNEL_CHARS = frozenset("嗯恩唔哦噢喔啊哈对是好行")
BACKCHANNEL_WORDS = (
    "是的", "好的", "对的", "没错", "可以", "明白", "懂了", "了解", "原来", "嗯哼", "这样",
    "ok", "okay",
)  # fmt: skip


def is_backchannel(text: str, *, japanese: bool = False) -> bool:
    """True for 「嗯」「对对」「好的」「嗯，是的」: nothing that asks her to stop.

    An empty transcript also counts: a cough or a sigh is not a request either.
    """
    bare = content(text).lower()
    if japanese and bare in {
        "はい",
        "ええ",
        "うん",
        "うんうん",
        "へえ",
        "そう",
        "そうね",
        "なるほど",
    }:
        return True
    for word in BACKCHANNEL_WORDS:
        bare = bare.replace(word, "")
    return all(char in BACKCHANNEL_CHARS for char in bare)


def join_turns(before: str, after: str) -> str:
    """The user's words before a yield and after it, as one sentence."""
    head, tail = before.strip(), after.strip()
    if not head:
        return tail
    if not tail:
        return head
    if head[-1] in "。.":
        head = head[:-1].rstrip()
    if not head:
        return tail
    if head[-1] not in "，,、；;：:！!？?…":
        head += "，"
    return head + tail


def cut_heard(text: str, fraction: float) -> str:
    """The part of ``text`` a listener heard when playback stopped ``fraction`` of the way in.

    Punctuation takes no time, so the cut counts content characters only.
    """
    total = len(content(text))
    if fraction >= 1.0 or total == 0:
        return text
    keep = max(0, round(total * fraction))
    seen = 0
    for index, char in enumerate(text):
        if content(char):
            if seen == keep:
                return text[:index].rstrip(STRIP + "。！？!?…") + "——"
            seen += 1
    return text
