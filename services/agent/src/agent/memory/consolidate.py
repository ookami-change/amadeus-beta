"""MEM-0b: after a session, one call to the flagship model turns what was said into memory.

It reads what was actually played (the engine's history), what she already
knows, and returns JSON: a summary, new and changed facts, things to follow up,
anything the user asked her to forget, her mood, and the line to open with next
time (MEM-0d). A reply that does not parse is retried once; after that only the
session's times are kept, never half a result.

It runs off the live path: its own HTTP client, no share of the realtime pool or
the synthesizer's rate gate.
"""

from __future__ import annotations

import json
import logging
from typing import Any, Protocol

import httpx

from agent.engine import OPENING_CUE
from agent.memory.recall import local, when
from agent.memory.store import Consolidation, Store
from agent.settings import AGENT_ROOT, Settings
from agent.vendors.types import VendorError, redact

log = logging.getLogger("agent.memory")
PROMPTS = AGENT_ROOT / "src" / "agent" / "prompts"

INSTRUCTIONS = (PROMPTS / "consolidate.md").read_text(encoding="utf-8")
"""The instructions for the model; the session comes as the user message."""


class JsonLLM(Protocol):
    async def complete(self, *, system: str, user: str) -> str:
        """One whole reply, expected to be a JSON object."""
        ...


class QwenJSON:
    """The flagship Qwen in JSON mode, thinking off (MEM-0b, owner 2026-12-18)."""

    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None) -> None:
        self._settings = settings
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(20.0, read=120.0))

    async def aclose(self) -> None:
        await self._client.aclose()

    async def complete(self, *, system: str, user: str) -> str:
        body = {
            "model": self._settings.qwen_memory_model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "response_format": {"type": "json_object"},
            "enable_thinking": False,
            "temperature": 0.3,
            "max_tokens": 2000,
        }
        try:
            response = await self._client.post(
                f"{self._settings.dashscope_base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self._settings.dashscope_key}"},
                json=body,
            )
        except httpx.HTTPError as exc:
            raise VendorError("qwen-memory", redact(str(exc)) or type(exc).__name__) from exc
        if response.status_code >= 400:
            raise VendorError(
                "qwen-memory", redact(f"HTTP {response.status_code} {response.text[:400]}")
            )
        data = response.json()
        content = data["choices"][0]["message"]["content"]
        return content if isinstance(content, str) else ""


class BadReply(ValueError):
    pass


def transcript_text(transcript: list[dict[str, str]]) -> str:
    lines = []
    for entry in transcript:
        if entry.get("role") == "user":
            text = entry.get("content", "")
            lines.append("（店长进门）" if text == OPENING_CUE else f"店长：{text}")
        elif entry.get("role") == "assistant":
            lines.append(f"她：{entry.get('content', '')}")
    return "\n".join(lines)


def context(store: Store, user: str, session: str) -> tuple[str, set[int], set[int]]:
    """The user message, and the fact and todo ids the model may refer to."""
    row = store.session(session)
    if row is None:
        raise KeyError(session)
    facts = store.facts(user)
    todos = store.todos(user, status=("pending", "asked"))
    last = store.last_summary(user, before=session)
    parts = [f"这次对话的时间：{when(local(row.started_at))}（上海时间）。"]
    parts.append("她已经记得的关于店长的事：")
    parts += [f"[{fact.id}] {fact.fact}" for fact in facts] or ["（还没有）"]
    parts.append("还没聊完的待续事项：")
    parts += [f"[{todo.id}] {todo.text}（{todo.due or '没说时间'}）" for todo in todos] or [
        "（没有）"
    ]
    parts.append(f"上次的摘要：{last.summary if last is not None and last.summary else '（没有）'}")
    recent = store.recent_openings(user)
    parts.append("最近用过的开场：" + ("；".join(recent) if recent else "（没有）"))
    parts += ["", "这次的对话：", transcript_text(row.transcript)]
    return "\n".join(parts), {fact.id for fact in facts}, {todo.id for todo in todos}


def parse(text: str, fact_ids: set[int], todo_ids: set[int]) -> Consolidation:
    try:
        raw = json.loads(text)
    except json.JSONDecodeError as exc:
        raise BadReply(f"not JSON: {exc}") from exc
    if not isinstance(raw, dict):
        raise BadReply("not an object")

    def text_of(key: str, *, required: bool = True) -> str | None:
        value = raw.get(key)
        if value is None and not required:
            return None
        if not isinstance(value, str) or not value.strip():
            raise BadReply(f"{key}: expected text")
        return value.strip()

    def strings(key: str) -> list[str]:
        value = raw.get(key) or []
        if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
            raise BadReply(f"{key}: expected a list of text")
        return [v.strip() for v in value if v.strip()]

    def ids(key: str, known: set[int]) -> list[int]:
        value = raw.get(key) or []
        if not isinstance(value, list) or not all(isinstance(v, int) for v in value):
            raise BadReply(f"{key}: expected a list of ids")
        return [v for v in value if v in known]  # an id it made up is ignored

    updates: dict[int, str] = {}
    for item in raw.get("facts_update") or []:
        if not isinstance(item, dict) or not isinstance(item.get("fact"), str):
            raise BadReply("facts_update: expected {id, fact}")
        if isinstance(item.get("id"), int) and item["id"] in fact_ids and item["fact"].strip():
            updates[item["id"]] = item["fact"].strip()

    new_todos: list[tuple[str, str | None]] = []
    for item in raw.get("todos_new") or []:
        if not isinstance(item, dict) or not isinstance(item.get("text"), str):
            raise BadReply("todos_new: expected {text, due}")
        due = item.get("due")
        new_todos.append((item["text"].strip(), due if isinstance(due, str) and due else None))

    opening = None
    raw_opening = raw.get("opening")
    if isinstance(raw_opening, dict) and isinstance(raw_opening.get("line"), str):
        line = raw_opening["line"].strip()
        basis = str(raw_opening.get("basis") or "topic")
        todo = raw_opening.get("todo_id")
        todo_ref: int | None = None
        if todo == "new" and new_todos:
            todo_ref = -1  # resolved after the new todos are written
        elif isinstance(todo, int) and todo in todo_ids:
            todo_ref = todo
        if line:
            opening = (line, basis, todo_ref)

    forget = ids("facts_forget", fact_ids)
    return Consolidation(
        summary=text_of("summary") or "",
        mood=text_of("mood") or "",
        new_facts=strings("facts_new"),
        updated_facts={k: v for k, v in updates.items() if k not in forget},
        forget_facts=forget,
        new_todos=new_todos,
        close_todos=ids("todos_close", todo_ids),
        forget_todos=ids("todos_forget", todo_ids),
        previous_summary=text_of("previous_summary", required=False),
        opening=opening,
    )


async def consolidate(store: Store, llm: JsonLLM, user: str, session: str) -> Consolidation | None:
    """Consolidate one finished session. Returns what was written, or None if it gave up."""
    row = store.session(session)
    if row is None or row.consolidated:
        return None
    if not any(entry.get("role") == "user" and entry.get("content") != OPENING_CUE
               for entry in row.transcript):  # fmt: skip
        store.mark_consolidated(session)  # she spoke, nobody answered: nothing to remember
        return None
    prompt, fact_ids, todo_ids = context(store, user, session)
    for attempt in range(2):
        try:
            reply = await llm.complete(system=INSTRUCTIONS, user=prompt)
            change = parse(reply, fact_ids, todo_ids)
        except (BadReply, VendorError, KeyError, IndexError, ValueError) as exc:
            log.warning("consolidation of %s, try %d: %s", session, attempt + 1, exc)
            continue
        _write(store, user, session, change)
        log.info(
            "consolidated %s: %d new facts, %d updated, %d forgotten, %d todos",
            session,
            len(change.new_facts),
            len(change.updated_facts),
            len(change.forget_facts),
            len(change.new_todos),
        )
        return change
    store.mark_consolidated(session)
    return None


def _write(store: Store, user: str, session: str, change: Consolidation) -> None:
    opening = change.opening
    new_todo = opening is not None and opening[2] == -1
    if new_todo:
        assert opening is not None
        change.opening = (opening[0], opening[1], None)
    store.apply(user, session, change)
    if new_todo:  # point the opening at the todo it asks about: the first new one
        fresh = [t for t in store.todos(user) if t.text == change.new_todos[0][0]]
        latest = store.next_opening(user)
        if fresh and latest is not None:
            store.db.execute(
                "UPDATE openings SET todo_id = ? WHERE id = ?", (fresh[-1].id, latest.id)
            )


def summary_of(change: Consolidation) -> dict[str, Any]:
    """For logs and evals."""
    return {
        "summary": change.summary,
        "mood": change.mood,
        "facts_new": change.new_facts,
        "facts_update": change.updated_facts,
        "facts_forget": change.forget_facts,
        "todos_new": change.new_todos,
        "todos_close": change.close_todos,
        "todos_forget": change.forget_todos,
        "opening": change.opening,
    }
