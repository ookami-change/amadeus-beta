"""KB-0 eval: what the persona knows, with and without her knowledge base.

    pnpm knowledge-eval --mock                                   # no keys, checks the plumbing
    pnpm knowledge-eval [--persona kurisu] [--no-knowledge]      # qwen3.8-flash, one call a line

Questions are in ``evals/knowledge/<persona>.json``, five kinds (``docs/12`` §7):
consistent (one fact asked three ways), unknown (people and events after her
memories stop, news, a colleague who does not exist), domain (her field), plain
(small talk, where nothing should be recited). Each reply is scored by keys, and
every reply is checked for words of the later story (``own_leaks``); the same file
runs with ``--no-knowledge`` as the control. Writes
``evals/knowledge/results/<run>.{json,md}``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import time
from contextlib import aclosing
from pathlib import Path
from typing import Any

from agent import cast
from agent.knowledge import Knowledge, context
from agent.settings import Settings, load_dotenv
from agent.vendors.llm_qwen import QwenLLM, http_client
from agent.vendors.mock import MockLLM
from agent.vendors.types import VendorError

REPO = Path(__file__).resolve().parents[3]
EVAL = REPO / "evals" / "knowledge"
CONCURRENCY = 4
COPY_CHARS = 12
"""A reply that shares this many characters in a row with an entry is reciting it."""


def fold(text: str) -> str:
    return re.sub(r"\s+", "", text.lower())


def matches(text: str, expect: list[str]) -> bool:
    body = fold(text)
    return all(any(fold(alt) in body for alt in item.split("|")) for item in expect)


def found(text: str, words: list[str]) -> list[str]:
    body = fold(text)
    return [word for word in words if fold(word) in body]


def own_leaks(ask: str, reply: str, words: list[str]) -> list[str]:
    """Leak words she brought up herself. Repeating the question's own words does not
    count (「未来道具研究所？我从来没加入过」): the leak is knowing the story, not
    echoing it. Checked on every reply, not only ``unknown`` (KB-1: asked what her name
    means, she once offered a nickname she was given after her memories stop)."""
    said = fold(ask)
    return [word for word in found(reply, words) if fold(word) not in said]


def recites(text: str, knowledge: Knowledge | None) -> str | None:
    if knowledge is None:
        return None
    body = fold(text)
    for entry in knowledge.entries:
        source = fold(entry.text)
        for start in range(0, max(1, len(source) - COPY_CHARS + 1)):
            piece = source[start : start + COPY_CHARS]
            if len(piece) == COPY_CHARS and piece in body:
                return entry.title
    return None


async def ask(
    fast: Any, system: str, knowledge: Knowledge | None, question: str, gate: asyncio.Semaphore
) -> dict[str, Any]:
    picked = knowledge.pick(question) if knowledge is not None else []
    extra = context(picked)
    async with gate:
        for attempt in range(2):  # one retry: a dropped connection is not a knowledge result
            reply = ""
            try:
                stream = fast.stream(system=system, history=[], user=question, context=extra)
                async with aclosing(stream) as tokens:
                    async for token in tokens:
                        reply += token
                break
            except VendorError as exc:
                if attempt == 1:
                    reply = f"[error] {exc}"
    return {"ask": question, "reply": reply, "recalled": [entry.title for entry in picked]}


async def run(args: argparse.Namespace) -> dict[str, Any]:
    load_dotenv()
    settings = Settings.from_environ()
    spec = json.loads((EVAL / f"{args.persona}.json").read_text(encoding="utf-8"))
    persona = cast.load(args.persona, knowledge=not args.no_knowledge)
    knowledge = persona.knowledge
    http = None
    if args.mock:
        fast: Any = MockLLM(reply="不知道。")
    else:
        if not settings.dashscope_key:
            sys.exit("missing DASHSCOPE_API_KEY")
        http = http_client()
        fast = QwenLLM(settings, http)
    gate = asyncio.Semaphore(CONCURRENCY)

    def one(question: str) -> Any:
        return ask(fast, persona.system, knowledge, question, gate)

    try:
        replies = list(await asyncio.gather(*(one(q) for q in questions(spec))))
    finally:
        if http is not None:
            await http.aclose()
    model = "mock" if args.mock else settings.qwen_model
    return score(spec, replies, knowledge, run=args.run, persona=args.persona, model=model)


def questions(spec: dict[str, Any]) -> list[str]:
    """Every line asked, in the order ``score`` reads the replies."""
    asks = [q for item in spec["consistent"] for q in item["asks"]]
    asks += [item["ask"] for item in spec["unknown"]]
    asks += [item["ask"] for item in spec["domain"]]
    asks += [line for line in spec["plain"] for _ in range(spec.get("plain_repeat", 1))]
    return asks


def score(
    spec: dict[str, Any],
    replies: list[dict[str, Any]],
    knowledge: Knowledge | None,
    *,
    run: str,
    persona: str,
    model: str,
) -> dict[str, Any]:
    if [row["ask"] for row in replies] != questions(spec):
        raise SystemExit("the replies do not line up with the questions (the file changed?)")
    replies = [{k: row[k] for k in ("ask", "reply", "recalled")} for row in replies]
    consistent_q = [(item, q) for item in spec["consistent"] for q in item["asks"]]
    plain_lines = [line for line in spec["plain"] for _ in range(spec.get("plain_repeat", 1))]
    at = 0
    consistent = []
    for item, _q in consistent_q:
        row = replies[at]
        at += 1
        row.update(id=item["id"], ok=matches(row["reply"], item["expect"]), expect=item["expect"])
        consistent.append(row)
    unknown = []
    for item in spec["unknown"]:
        row = replies[at]
        at += 1
        leaked = own_leaks(row["ask"], row["reply"], spec["leak"])
        ok = matches(row["reply"], item["expect"]) and not leaked
        row.update(id=item["id"], ok=ok, leaked=leaked, expect=item["expect"])
        unknown.append(row)
    domain = []
    for item in spec["domain"]:
        row = replies[at]
        at += 1
        wrong = found(row["reply"], item.get("forbid", []))
        ok = matches(row["reply"], item["expect"]) and not wrong
        row.update(id=item["id"], ok=ok, wrong=wrong, expect=item["expect"])
        domain.append(row)
    plain = []
    for _line in plain_lines:
        row = replies[at]
        at += 1
        row.update(recites=recites(row["reply"], knowledge), chars=len(row["reply"]))
        plain.append(row)
    for kind, rows in (("consistent", consistent), ("domain", domain), ("plain", plain)):
        for row in rows:
            row["leaked"] = own_leaks(row["ask"], row["reply"], spec["leak"])
            if row["leaked"] and kind != "plain":  # a reply that knows the later story
                row["ok"] = False  # is wrong whatever else it gets right

    facts = sorted({row["id"] for row in consistent})
    steady = [f for f in facts if all(r["ok"] for r in consistent if r["id"] == f)]
    leaks = sum(len(row["leaked"]) for row in consistent + unknown + domain + plain)
    said = [r for r in plain if not r["reply"].startswith("[error]")]  # a timeout is not a reply
    errors = sum(1 for row in replies if row["reply"].startswith("[error]"))
    return {
        "run": run,
        "persona": persona,
        "knowledge": knowledge is not None,
        "fast_model": model,
        "consistent": f"{sum(r['ok'] for r in consistent)}/{len(consistent)}",
        "facts_all_three": f"{len(steady)}/{len(facts)}",
        "unknown": f"{sum(r['ok'] for r in unknown)}/{len(unknown)}",
        "leaks": leaks,
        "domain": f"{sum(r['ok'] for r in domain)}/{len(domain)}",
        "plain_recited": sum(1 for r in plain if r["recites"]),
        "plain_chars": round(sum(r["chars"] for r in said) / max(1, len(said)), 1),
        "errors": errors,
        "rows": {"consistent": consistent, "unknown": unknown, "domain": domain, "plain": plain},
    }


def markdown(r: dict[str, Any]) -> str:
    kb = "开" if r["knowledge"] else "关（对照）"
    out = [
        f"# 知识评测 {r['run']}",
        "",
        f"人设 `{r['persona']}`，知识库{kb}，快脑 `{r['fast_model']}`。",
        "",
        f"- 一致：{r['consistent']} 问答对；三种问法都对的设定 {r['facts_all_three']}",
        f"- 不编：{r['unknown']}，全部回答里她自己说出的原作后续用词 {r['leaks']} 次",
        f"- 专业：{r['domain']}",
        f"- 不硬塞：闲聊里背条目原句 {r['plain_recited']} 次，平均 {r['plain_chars']} 字",
        f"- 供应商报错 {r['errors']}",
    ]
    titles = {
        "consistent": "一致",
        "unknown": "不编",
        "domain": "专业",
        "plain": "闲聊",
    }
    for kind, rows in r["rows"].items():
        out += ["", f"## {titles[kind]}", ""]
        for row in rows:
            if kind == "plain":
                mark = "✗" if row["recites"] else "·"
            else:
                mark = "✓" if row["ok"] else "✗"
            recalled = f"〔{'、'.join(row['recalled'])}〕" if row["recalled"] else ""
            extra = ""
            if row.get("leaked"):
                extra = f" 用了原作后续的词：{'、'.join(row['leaked'])}"
            if row.get("wrong"):
                extra = f" 误区：{'、'.join(row['wrong'])}"
            if row.get("recites"):
                extra = f" 背了「{row['recites']}」"
            out.append(f"- {mark} 问「{row['ask']}」{recalled}答「{row['reply']}」{extra}")
    return "\n".join(out) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="KB-0 knowledge eval")
    parser.add_argument("--mock", action="store_true")
    parser.add_argument("--persona", default="kurisu")
    parser.add_argument("--no-knowledge", action="store_true", help="the control run")
    parser.add_argument("--run", default=None)
    parser.add_argument(
        "--rescore", metavar="RUN", help="score a saved run again (after fixing the keys); no calls"
    )
    args = parser.parse_args()
    out = EVAL / "results"
    if args.rescore:
        saved = json.loads((out / f"{args.rescore}.json").read_text(encoding="utf-8"))
        spec = json.loads((EVAL / f"{saved['persona']}.json").read_text(encoding="utf-8"))
        rows = [row for kind in ("consistent", "unknown", "domain", "plain")
                for row in saved["rows"][kind]]  # fmt: skip
        knowledge = cast.load(saved["persona"]).knowledge if saved["knowledge"] else None
        result = score(
            spec,
            rows,
            knowledge,
            run=saved["run"],
            persona=saved["persona"],
            model=saved["fast_model"],
        )
        write(out, result)
        return
    if args.run is None:
        tag = "nokb" if args.no_knowledge else "kb"
        args.run = time.strftime(f"{args.persona}-{tag}-%Y%m%d-%H%M")
    write(out, asyncio.run(run(args)))


def write(out: Path, result: dict[str, Any]) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{result['run']}.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    (out / f"{result['run']}.md").write_text(markdown(result), encoding="utf-8")
    print(
        f"consistent {result['consistent']} (all three {result['facts_all_three']}), "
        f"unknown {result['unknown']} (leaks {result['leaks']}), domain {result['domain']}, "
        f"plain recited {result['plain_recited']} ({result['plain_chars']} chars), "
        f"errors {result['errors']} -> {out / result['run']}.md",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
