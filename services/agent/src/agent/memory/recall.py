"""MEM-0c: the 「你记得的事」 block, put after the persona once at the start of a session.

The persona comes first and stays byte for byte the same, so the vendor's prompt
cache still covers it; everything that changes from one session to the next is
here. Nothing is looked up again during the session (MEM-0 has no per-turn
retrieval).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

from agent.cast import SHOP, Address
from agent.memory.store import Store, Todo

SHANGHAI = timezone(timedelta(hours=8), "Asia/Shanghai")
WEEKDAYS = "一二三四五六日"

GUIDE = (
    "下面是你记得的事。只有这些是真的；没写着的，就是你不知道，不要编，也不要说“我记得你说过”。"
    "提起来的时候要自然，像顺口想起，不要复述成清单，一次只提一两件。"
    "拿不准的说“你好像说过……是吧？”。"
    "{who}问你记不记得什么，记得就直接答，不要反过来笑{who}忘了，也不要说{who}以前问过、说过下面没写的事。"
)


def local(at: float) -> datetime:
    return datetime.fromtimestamp(at, UTC).astimezone(SHANGHAI)


def part_of_day(moment: datetime) -> str:
    hour = moment.hour
    if hour < 5:
        return "凌晨"
    if hour < 9:
        return "早上"
    if hour < 11:
        return "上午"
    if hour < 13:
        return "中午"
    if hour < 18:
        return "下午"
    if hour < 23:
        return "晚上"
    return "深夜"


def clock(moment: datetime) -> str:
    hour = moment.hour if moment.hour <= 12 else moment.hour - 12  # 凌晨0点, 中午12点, 下午1点
    return f"{part_of_day(moment)}{hour}点{moment.minute:02d}分"


def when(moment: datetime) -> str:
    """「12月18日 星期五 凌晨0点40分」"""
    return f"{moment.month}月{moment.day}日 星期{WEEKDAYS[moment.weekday()]} {clock(moment)}"


def since(seconds: float, then: datetime | None = None, now: datetime | None = None) -> str:
    """How long ago, the way she would say it. Past a day it counts calendar days: last seen
    on the 15th is 「3天前」 on the 18th, whatever the hour."""
    if then is not None and now is not None and then.date() != now.date():
        gap = (now.date() - then.date()).days
        if gap == 1:
            return "昨天"
        if gap == 2:
            return "前天"
        if gap < 14:
            return f"{gap}天前"
        if gap < 60:
            return f"{gap // 7}个星期前"
        return f"{gap // 30}个月前"
    minutes = seconds / 60
    if minutes < 10:
        return "刚刚"
    if minutes < 60:
        return f"{int(minutes)}分钟前"
    hours = minutes / 60
    if hours < 24:
        return f"{int(hours)}个小时前"
    days = hours / 24
    if days < 2:
        return "昨天"
    if days < 14:
        return f"{int(days)}天前"
    if days < 60:
        return f"{int(days // 7)}个星期前"
    return f"{int(days // 30)}个月前"


def due_state(todo: Todo, today: date) -> str:
    if not todo.due:
        return ""
    try:
        due = date.fromisoformat(todo.due[:10])
    except ValueError:
        return f"（时间：{todo.due}）"
    if due < today:
        return f"（{due.month}月{due.day}日，已经过了）"
    if due == today:
        return "（就是今天）"
    if due == today + timedelta(days=1):
        return "（明天）"
    return f"（{due.month}月{due.day}日）"


def remembered(
    store: Store,
    user: str,
    *,
    now: float,
    session: str | None = None,
    address: Address = SHOP,
) -> str:
    """The block for ``user`` at ``now``. ``session`` is the one starting, left out of "last"."""
    moment = local(now)
    who = address.who
    lines = ["# 你记得的事", GUIDE.format(who=who), "", f"现在是{when(moment)}（上海时间）。"]
    last = store.last_session(user, before=session)
    if last is None:
        lines.append(f"这是你和{who}第一次见面。你还不知道怎么称呼{who}。")
    else:
        ended = last.ended_at or last.started_at
        lines.append(
            f"上次见到{who}是{since(now - ended, local(ended), moment)}，{when(local(ended))}。"
        )

    facts = store.facts(user)
    if facts:
        lines += ["", f"关于{who}："]
        lines += [f"- {fact.fact}" for fact in facts]

    summary = store.last_summary(user, before=session)
    if summary is not None and summary.summary:
        lines += ["", f"上次聊的：{summary.summary}"]
        if summary.mood:
            lines.append(f"那次聊完，你的心情：{summary.mood}")

    todos = store.todos(user, status=("pending", "asked"))
    if todos:
        today = moment.date()
        lines += ["", "还没聊完、以后可以问问的事："]
        for todo in todos:
            asked = "（上次已经问过）" if todo.status == "asked" else ""
            lines.append(f"- {todo.text}{due_state(todo, today)}{asked}")
    return "\n".join(lines)


def system_prompt(persona: str, block: str) -> str:
    return f"{persona.rstrip()}\n\n{block}\n"


def opening_instruction(
    store: Store | None, user: str | None, *, session: str | None, address: Address = SHOP
) -> str:
    """What the fast model is asked when no line was prepared (first visit, or not ready)."""
    first = store is None or user is None or store.last_session(user, before=session) is None
    if first:
        who = address.who
        ask = f"这是{who}第一次来。你先开口，用一两句话打个招呼，问问该怎么称呼{who}。"
    else:
        ask = "你先开口，用一两句话打个招呼。可以想想现在几点、离上次见面多久。"
    recent = store.recent_openings(user) if store is not None and user is not None else []
    avoid = f"不要和这些开场重复：{'；'.join(recent)}。" if recent else ""
    return f"（{address.arrival}。{ask}{avoid}只说这一两句。）"
