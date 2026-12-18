"""MEM-0 eval: consolidate the five sessions in ``evals/memory/scripts.json``, then ask (C3).

    pnpm memory-eval --mock                                  # no keys, checks the plumbing
    op run --env-file=.env.tpl -- pnpm memory-eval           # qwen3.8-max + qwen3.8-flash

For each script: a fresh in-memory store with the prior facts and summary, the
session consolidated by the memory model, then scored. Planted facts and todos
are matched by keys; facts that match nothing are listed for a person to judge
(made-up or just extra). Forgotten terms must be gone. Then the next evening,
with the memory injected after the persona, the fast model is asked a question
whose answer it should know (C3). Writes ``evals/memory/results/<run>.{json,md}``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from contextlib import aclosing
from datetime import timedelta
from pathlib import Path
from typing import Any

from agent.memory.consolidate import QwenJSON, consolidate
from agent.memory.recall import SHANGHAI, local, remembered, system_prompt
from agent.memory.store import Store
from agent.server import DEFAULT_PERSONA, persona_path
from agent.settings import Settings, load_dotenv
from agent.vendors.llm_qwen import QwenLLM, http_client
from agent.vendors.mock import MockJSON, MockLLM

REPO = Path(__file__).resolve().parents[3]
EVAL = REPO / "evals" / "memory"
USER = "u-eval-memory"


def matches(text: str, keys: list[str]) -> bool:
    return all(any(alt in text for alt in key.split("|")) for key in keys)


def at(text: str) -> float:
    from datetime import datetime

    return datetime.fromisoformat(text).replace(tzinfo=SHANGHAI).timestamp()


async def one(script: dict[str, Any], memory: Any, fast: Any, persona: str) -> dict[str, Any]:
    store = Store(":memory:")
    prior = script["prior"]
    for fact in prior["facts"]:
        store.add_fact(USER, fact)
    for todo in prior["todos"]:
        store.add_todo(USER, todo["text"], todo.get("due"))
    start = at(script["started"])
    if prior.get("summary"):
        store.start_session(USER, "before", at=start - 86400)
        store.end_session("before", [], at=start - 86400 + 900)
        store.db.execute("UPDATE sessions SET summary = ? WHERE id = 'before'", (prior["summary"],))
    transcript = [{"role": role, "content": text} for role, text in script["turns"]]
    store.start_session(USER, "s", at=start)
    store.end_session("s", transcript, at=start + 1200)
    began = time.monotonic()
    change = await consolidate(store, memory, USER, "s")
    took = time.monotonic() - began

    facts = [fact.fact for fact in store.facts(USER)]
    everything = facts + [f.fact for f in store.facts(USER, history=True)]
    planted = []
    for item in script["planted"]:
        hit = next((fact for fact in facts if matches(fact, item["keys"])), None)
        planted.append({"fact": item["fact"], "found": hit})
    prior_facts = set(prior["facts"])
    unmatched = [
        fact
        for fact in facts
        if fact not in prior_facts and not any(matches(fact, p["keys"]) for p in script["planted"])
    ]
    todos = store.todos(USER)
    todo_rows = []
    for item in script["todos"]:
        hit = next((t for t in todos if matches(t.text, item["keys"])), None)
        due_ok = hit is not None and (hit.due or "")[:10] in item["due"].split("|")
        todo_rows.append(
            {
                "todo": item["todo"],
                "found": hit.text if hit else None,
                "due": hit.due if hit else None,
                "due_ok": due_ok,
            }
        )
    sessions = store.sessions(USER)
    texts = everything + [t.text for t in todos] + [s.summary or "" for s in sessions]
    leaked = [term for term in script.get("forgotten", []) if any(term in t for t in texts)]
    stale = [term for term in script.get("superseded", []) if any(term in fact for fact in facts)]
    hers = [term for term in script.get("not_about_user", []) if any(term in f for f in facts)]

    now = local(start).replace(hour=22, minute=0) + timedelta(days=1)
    block = remembered(store, USER, now=now.timestamp())
    system = system_prompt(persona, block)
    answers = []
    for question in script["questions"]:
        reply = ""
        async with aclosing(fast.stream(system=system, history=[], user=question["ask"])) as s:
            async for token in s:
                reply += token
        answers.append(
            {
                "ask": question["ask"],
                "reply": reply,
                "ok": any(key in reply for key in question["expect"]),
            }
        )
    opening = store.next_opening(USER)
    return {
        "id": script["id"],
        "note": script["note"],
        "consolidated": change is not None,
        "seconds": round(took, 1),
        "summary": sessions[-1].summary,
        "mood": sessions[-1].mood,
        "facts": facts,
        "planted": planted,
        "unmatched": unmatched,
        "todos": todo_rows,
        "all_todos": [{"text": t.text, "due": t.due} for t in todos],
        "forgotten_leaked": leaked,
        "superseded_left": stale,
        "hers_as_facts": hers,
        "opening": opening.line if opening else None,
        "answers": answers,
        "block": block,
    }


async def run(args: argparse.Namespace) -> dict[str, Any]:
    load_dotenv()
    settings = Settings.from_environ()
    scripts = json.loads((EVAL / "scripts.json").read_text(encoding="utf-8"))["scripts"]
    persona = persona_path(args.persona).read_text(encoding="utf-8")
    http = None
    if args.mock:
        memory: Any = MockJSON()
        fast: Any = MockLLM(reply="你叫阿杰。")
    else:
        if not settings.dashscope_key:
            sys.exit("missing DASHSCOPE_API_KEY (op run --env-file=.env.tpl -- ...)")
        memory = QwenJSON(settings)
        http = http_client()
        fast = QwenLLM(settings, http)
    try:
        rows = await asyncio.gather(*(one(s, memory, fast, persona) for s in scripts))
    finally:
        if http is not None:
            await http.aclose()
        if isinstance(memory, QwenJSON):
            await memory.aclose()
    planted = [p for r in rows for p in r["planted"]]
    todos = [t for r in rows for t in r["todos"]]
    answers = [a for r in rows for a in r["answers"]]
    openings = [r["opening"] for r in rows if r["opening"]]
    return {
        "run": args.run,
        "memory_model": "mock" if args.mock else settings.qwen_memory_model,
        "fast_model": "mock" if args.mock else settings.qwen_model,
        "persona": args.persona,
        "recall": f"{sum(1 for p in planted if p['found'])}/{len(planted)}",
        "todos": f"{sum(1 for t in todos if t['found'])}/{len(todos)}",
        "todo_dates": f"{sum(1 for t in todos if t['due_ok'])}/{len(todos)}",
        "unmatched": sum(len(r["unmatched"]) for r in rows),
        "forgotten_leaked": sum(len(r["forgotten_leaked"]) for r in rows),
        "superseded_left": sum(len(r["superseded_left"]) for r in rows),
        "hers_as_facts": sum(len(r["hers_as_facts"]) for r in rows),
        "c3": f"{sum(1 for a in answers if a['ok'])}/{len(answers)}",
        "openings_distinct": len(set(openings)) == len(openings),
        "rows": rows,
    }


def markdown(result: dict[str, Any]) -> str:
    r = result
    distinct = "是" if r["openings_distinct"] else "否"
    out = [
        f"# 记忆评测 {r['run']}",
        "",
        f"巩固 `{r['memory_model']}`，提问 `{r['fast_model']}`，人设 `{r['persona']}`。",
        "",
        f"- 埋的事实召回 {r['recall']}；待续事项 {r['todos']}，日期对 {r['todo_dates']}",
        f"- 没对上埋点的事实 {r['unmatched']} 条（要人看：编的还是多记的）",
        f"- 忘掉的内容残留 {r['forgotten_leaked']}；被推翻的旧说法残留 {r['superseded_left']}；"
        f"把她自己的事记成店长的 {r['hers_as_facts']}",
        f"- C3 隔天提问答对 {r['c3']}；开场各不相同：{distinct}",
    ]
    for row in result["rows"]:
        out += ["", f"## {row['id']} {row['note']}", "", f"摘要：{row['summary']}", ""]
        out += [f"心情：{row['mood']}", "", "事实："]
        out += [f"- {fact}" for fact in row["facts"]]
        missed = [p["fact"] for p in row["planted"] if not p["found"]]
        if missed:
            out += ["", "没记下：" + "；".join(missed)]
        if row["unmatched"]:
            out += ["", "没对上埋点：" + "；".join(row["unmatched"])]
        out += ["", "待续：" + "；".join(f"{t['text']}（{t['due']}）" for t in row["all_todos"])]
        out += ["", f"下次开场：{row['opening']}"]
        for answer in row["answers"]:
            mark = "✓" if answer["ok"] else "✗"
            out += ["", f"{mark} 问「{answer['ask']}」答「{answer['reply']}」"]
    return "\n".join(out) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="MEM-0 memory eval")
    parser.add_argument("--mock", action="store_true")
    parser.add_argument("--persona", default=DEFAULT_PERSONA)
    parser.add_argument("--run", default=time.strftime("mem0-%Y%m%d-%H%M"))
    args = parser.parse_args()
    result = asyncio.run(run(args))
    out = EVAL / "results"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{args.run}.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    (out / f"{args.run}.md").write_text(markdown(result), encoding="utf-8")
    print(
        f"recall {result['recall']}, todos {result['todos']} (dates {result['todo_dates']}), "
        f"unmatched {result['unmatched']}, forgotten leaked {result['forgotten_leaked']}, "
        f"superseded left {result['superseded_left']}, hers {result['hers_as_facts']}, "
        f"C3 {result['c3']}, openings distinct {result['openings_distinct']}",
        file=sys.stderr,
    )
    print(out / f"{args.run}.md")


if __name__ == "__main__":
    main()
