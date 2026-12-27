"""Her face for each reply: a hidden cue the fast model writes before her first word.

The owner (2026-12-27): when a preset reaction fits the moment very well, play it;
otherwise show feelings that follow what she says. The model rates both at once, in
one short tag at the start of the reply, 〔被夸9｜害羞7恼火2〕 (digits 0-9: the
0..1 spelling cost about 100 ms more before her first word on qwen3.8-flash). ``CueReader``
takes the tag off the token stream before anything is spoken or shown, and the engine
sends it as an ``expression`` message. How well a preset has to fit is the page's
setting, not the model's: the model only says how well it fits.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from agent import protocol as p

# Preset reactions of the Kurisu portrait (reaction-<id>.motion3.json), with the moment
# each was made for. The label is what the model writes; the id is what the page plays.
PRESETS: dict[str, tuple[str, str]] = {
    "回眸": ("Return", "刚被叫到、对方刚打招呼，转头看过来"),
    "生气": ("Angry", "被乱起外号、被冒犯，真的发火"),
    "傲娇": ("Tsundere", "嘴上说不在意，其实在意，比如“我才没有在等你”"),
    "可爱": ("Cute", "难得服软、认可对方，带点俏皮"),
    "倾听": ("Listen", "对方在讲自己的事，她示意接着说"),
    "追问": ("Question", "对说法存疑，要对方拿出依据"),
    "纠正": ("Correct", "指出对方说错了、把概念弄混了"),
    "思考": ("Reflect", "要先想一想才能回答"),
    "被夸": ("Deflect", "被夸奖，嘴硬地接下，再小声道谢"),
    "陪伴": ("Stay", "对方难过或累了，她安静地陪着"),
    "惊讶": ("Startle", "听到出乎意料的话，吓了一跳"),
    "吐槽": ("Dry", "对离谱的说法冷冷地吐槽"),
    "慌忙否认": ("Deny", "被说中糗事或秘密，慌忙否认"),
    "得意": ("Proud", "自己说对了、赢了，得意"),
    "轻叹": ("Sigh", "拿对方没办法，无奈地叹气"),
    "忍笑": ("Laugh", "被逗笑了又想忍住"),
}

FEELINGS: dict[str, p.FeelingName] = {
    "开心": "joy",
    "害羞": "shy",
    "恼火": "cross",
    "难过": "sad",
    "惊讶": "surprise",
    "思考": "think",
    "得意": "smug",
    "困倦": "sleepy",
}

_NONE = ("无", "没有", "none")
_OPEN, _CLOSE = "〔[【", "〕]】"
_PAIR = re.compile(r"([^\s\d.,，、|｜:：]+)\s*[:：]?\s*(\d*\.?\d+)?")
_LONGEST = 80  # a tag longer than this is not a tag: give the text back


def instruction(who: str) -> str:
    """For the system prompt: the same bytes every turn, so the prompt cache covers it."""
    presets = "\n".join(f"- {label}：{moment}" for label, (_id, moment) in PRESETS.items())
    feelings = " ".join(FEELINGS)
    return (
        f"表情标记（给屏幕上的你自己看的，{who}看不到也听不到，不要提起）：每次回答最开头先写一个"
        "标记，紧接着说话。格式〔动作契合度｜情绪强度情绪强度〕，数字都是0到9的一位整数，不加空格。"
        "动作从下面挑最贴合此刻的一个：这一刻几乎就是为它准备的才给8或9，只是沾边给5以下，"
        "都不合适写“无0”。"
        f"情绪从 {feelings} 里挑一到两个，按你这句话的心情给强度。"
        "例：〔被夸9｜害羞7恼火2〕〔无0｜思考5〕〔追问6｜思考4〕\n"
        f"{presets}"
    )


REMINDER = "（回答最开头先写表情标记〔动作契合度｜情绪强度〕，再说话。）"
"""Per turn, next to her reply: history holds her replies without their tags."""


@dataclass
class Cue:
    preset: str | None
    confidence: float
    feelings: list[p.Feeling] = field(default_factory=list)

    def message(self, utterance: int) -> p.Expression:
        return p.Expression(utterance, self.preset, self.confidence, self.feelings)


def _level(raw: str | None, default: float) -> float:
    if not raw:
        return default
    try:
        value = float(raw)
        if "." not in raw:
            value /= 10  # the tag's one-digit 0-9 (2026-12-27: half the tokens of 0.9)
        return max(0.0, min(1.0, value))
    except ValueError:
        return default


def parse(tag: str) -> Cue | None:
    """``tag`` is what is inside the brackets. None when it names nothing we know."""
    head, bar, tail = tag.partition("｜") if "｜" in tag else tag.partition("|")
    preset: str | None = None
    confidence = 0.0
    found = _PAIR.match(head.strip())
    known = PRESETS.get(found.group(1)) if found else None
    if known is not None and found is not None:
        preset, confidence = known[0], _level(found.group(2), 0.5)
    elif not bar or (found is not None and found.group(1) not in _NONE):
        tail = f"{head} {tail}"  # no preset part: it may all be feelings
    feelings: dict[p.FeelingName, float] = {}
    for name, level in _PAIR.findall(tail):
        known_feeling = FEELINGS.get(name)
        if known_feeling is not None and known_feeling not in feelings:
            feelings[known_feeling] = _level(level, 0.5)
    if preset is None and not feelings:
        return None
    ranked = sorted(feelings.items(), key=lambda item: -item[1])[:3]
    return Cue(preset, confidence, [p.Feeling(name, level) for name, level in ranked])


class CueReader:
    """Between the model's tokens and the clause buffer: holds the start of the reply until
    it knows whether a tag is there, then passes everything after the tag through."""

    def __init__(self) -> None:
        self._held = ""
        self.done = False
        self.cue: Cue | None = None

    def push(self, token: str) -> str:
        if self.done:
            return token
        self._held += token
        text = self._held.lstrip()
        if not text:
            return ""
        if text[0] not in _OPEN:
            return self._give_back(self._held)
        end = next((i for i, char in enumerate(text) if char in _CLOSE), -1)
        if end < 0:
            return self._give_back(self._held) if len(text) > _LONGEST else ""
        self.cue = parse(text[1:end])
        return self._give_back(text[end + 1 :].lstrip())

    def flush(self) -> str:
        """End of the reply: whatever was held, if no tag ever closed."""
        if self.done:
            return ""
        return self._give_back(self._held)

    def _give_back(self, text: str) -> str:
        self.done = True
        self._held = ""
        return text
