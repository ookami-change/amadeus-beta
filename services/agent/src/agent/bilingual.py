"""Paired lines from one streaming completion. Only Japanese enters the voice and history."""

from __future__ import annotations

import re
from dataclasses import dataclass

from agent.persona import display, speakable

_KANA = re.compile(r"[ぁ-ゖァ-ヺ]")
_HAN = re.compile(r"[一-鿿A-Za-z0-9０-９]")
_DATE = re.compile(r"^(?:[0-9０-９]+[年月日歳時分秒]+)+[。！？]?$")
_LABEL = re.compile(r"^(?:简体中文|中文字幕|中文|日语|日文|中国語|日本語|zh|ja)[:：]\s*", re.I)
_SEPARATOR = re.compile(r"[|｜\t]")
_TERMINAL = frozenset("。！？?!")
_SHORT_CUE = re.compile(r"\w{1,6}[。！？?!]?")
FALLBACK = "没听清，能再说一遍吗？|ごめん、もう一度言ってくれる？"


@dataclass(frozen=True)
class Line:
    subtitle: str
    spoken: str


def parse_line(raw: str) -> Line | None:
    """A damaged field must never send the translation, instructions or labels to TTS."""
    halves = _SEPARATOR.split(raw.strip())
    if len(halves) != 2:
        return None
    zh, ja = (_LABEL.sub("", part.strip()) for part in halves)
    if _KANA.search(zh) and not _KANA.search(ja):
        zh, ja = ja, zh
    zh, ja = display(speakable(zh)), display(speakable(ja))
    if not _HAN.search(zh) or _KANA.search(zh) or not (_KANA.search(ja) or _DATE.fullmatch(ja)):
        return None
    return Line(zh, ja)


class Lines:
    """Emit each paired line. Short acknowledgments can start before a newline.

    Japanese may use two sentences where the translation has a comma or an
    ellipsis. Only use the first punctuation as an early boundary for a short,
    single-clause cue. Longer lines terminate on the newline or stream end.
    """

    def __init__(self) -> None:
        self.raw = ""
        self.single = False

    def push(self, token: str) -> list[Line]:
        ready = []
        for char in token:
            if not self.raw and (char.isspace() or char in _TERMINAL):
                continue
            self.raw += char
            if char in "|｜\t":
                caption = _LABEL.sub("", self.raw[:-1].strip())
                self.single = _SHORT_CUE.fullmatch(caption) is not None
            if char in "\r\n" or (self.single and char in _TERMINAL and parse_line(self.raw)):
                line = self.flush()
                if line:
                    ready.append(line)
        return ready

    def flush(self) -> Line | None:
        raw, self.raw, self.single = self.raw, "", False
        return parse_line(raw)


def instructions(context: str | None, *, cued: bool = False) -> str:
    """Repeat the wire format after the scene and verbosity instructions.

    ``cued``: the page wants a face cue (agent.cue), written before the first line."""
    first = (
        "按照这个格式写出你这次的新回答：开头先写表情标记，紧接着第一行以「中文：」开头。"
        if cued
        else "按照这个格式写出你这次的新回答，第一行以「中文：」开头。"
    )
    rule = (
        "保持当前角色的口吻，无论收到中文还是日文，先用简体中文回答，再配上意思相同的日语口语。"
        "每行一句，一行里必须有中文和日语两个标签，用竖线隔开。"
        "不要把日语写进中文栏。日语要用自然的汉字和假名，不能写成读音注释。"
        "首行单独配音，直接回应对方，中文只用二至六个字，日语只用一个短句。"
        "首行不要逗号或省略号，立即换行，解释和追问从第二行开始，后续句子正常长度。"
        "不要用固定的开场白，不要每次都先嗯一声。"
        "只回答对方，不重复问题，不写旁白。\n"
        "中文：等一下。|日语：ちょっと待って。\n"
        "中文：那时候你在想什么？|日语：そのとき、何を考えてたの？\n" + first
    )
    return f"{context}\n\n{rule}" if context else rule


def script(lines: list[Line]) -> str:
    return "\n".join(f"中文：{line.subtitle}|日语：{line.spoken}" for line in lines)


def for_prompt(history: list[dict[str, str]], scripts: dict[str, str]) -> list[dict[str, str]]:
    """Only restore paired formatting for whole replies still present in this call."""
    return [
        {**msg, "content": scripts.get(msg["content"], msg["content"])}
        if msg["role"] == "assistant"
        else msg
        for msg in history
    ]
