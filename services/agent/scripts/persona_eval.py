"""M1-4 persona eval: the lines in ``evals/persona/cases.json`` through the fast brain.

    pnpm persona --mock                                        # no keys, checks the plumbing
    op run --env-file=.env.tpl -- pnpm persona                 # qwen3.8-flash, one call per line

Writes ``evals/persona/results/<run>.json`` and ``.md`` (replies plus the
automatic checks) and ``evals/persona/review/<run>.html``, a blind review page
for the owner: her replies in random order, without the category, the
expectation or the check results. It works from disk (double-click).
"""

from __future__ import annotations

import argparse
import asyncio
import html
import json
import random
import sys
import time
from pathlib import Path
from typing import Any

from agent.persona import ALLOWED_TAGS, display, sentences, speakable, violations
from agent.server import DEFAULT_PERSONA, persona_path
from agent.settings import Settings, load_dotenv
from agent.vendors.llm_qwen import QwenLLM, http_client
from agent.vendors.mock import MockLLM
from agent.vendors.types import LLM

REPO = Path(__file__).resolve().parents[3]
EVAL = REPO / "evals" / "persona"


async def reply(llm: LLM, system: str, user: str) -> tuple[str, float, float]:
    started = time.perf_counter()
    first: float | None = None
    parts: list[str] = []
    async for token in llm.stream(system=system, history=[], user=user):
        if first is None:
            first = time.perf_counter()
        parts.append(token)
    done = time.perf_counter()
    return "".join(parts), ((first or done) - started) * 1000, (done - started) * 1000


async def run(args: argparse.Namespace) -> dict[str, Any]:
    cases = json.loads((EVAL / "cases.json").read_text(encoding="utf-8"))["cases"]
    system = persona_path(args.persona).read_text(encoding="utf-8")
    http = None
    llm: LLM
    if args.mock:
        llm = MockLLM("嗯……店长，你来了。")
        model = "mock"
    else:
        load_dotenv()
        settings = Settings.from_environ()
        if not settings.dashscope_key:
            raise SystemExit("missing DASHSCOPE_API_KEY (op run --env-file=.env.tpl -- ...)")
        http = http_client()
        llm = QwenLLM(settings, http)
        model = settings.qwen_model
    gate = asyncio.Semaphore(args.parallel)

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with gate:
            error: str | None = None
            for attempt in range(2):  # one retry: a dropped connection is not a persona result
                try:
                    raw, first_ms, total_ms = await reply(llm, system, case["user"])
                    error = None
                    break
                except Exception as exc:  # recorded, the run goes on
                    raw, first_ms, total_ms, error = "", 0.0, 0.0, str(exc)[:300]
                    await asyncio.sleep(1.0 + attempt)
        spoken = speakable(raw)
        return {
            **case,
            "raw": raw,
            "spoken": display(spoken),
            "sentences": sentences(raw),
            "violations": violations(raw, explain=case["explain"]) if not error else ["出错"],
            "first_token_ms": round(first_ms),
            "total_ms": round(total_ms),
            "error": error,
        }

    try:
        rows = await asyncio.gather(*(one(case) for case in cases))
    finally:
        if http is not None:
            await http.aclose()
    clean = [row for row in rows if not row["violations"]]
    # Run-level habits a single reply cannot show: a tic in every other line reads as a bot.
    tagged = sum(1 for row in rows if any(tag in row["raw"].lower() for tag in ALLOWED_TAGS))
    forget = sum(1 for row in rows if "忘掉吧" in row["raw"])
    recalled = sum(1 for row in rows if "我记得" in row["raw"] or "上次" in row["raw"])
    short = [row for row in rows if not row["explain"]]
    return {
        "run": args.run,
        "model": model,
        "persona": args.persona,
        "persona_chars": len(system),
        "cases": len(rows),
        "passed_checks": len(clean),
        "non_explain_over_3": sum(1 for row in short if row["sentences"] > 3),
        "tagged": tagged,
        "forget_line": forget,
        "claimed_memory": recalled,
        "rows": rows,
    }


def markdown(result: dict[str, Any]) -> str:
    lines = [
        f"# 人设 v1 自动检查：{result['run']}",
        "",
        f"模型 `{result['model']}`，人设 `{result['persona']}` {result['persona_chars']} 字。"
        f"{result['cases']} 条里 {result['passed_checks']} 条没有违规；非讲解类超过 3 句的 "
        f"{result['non_explain_over_3']} 条。",
        "",
        f"整轮：带声音记号的 {result['tagged']} 条（目标 ≤ 3），"
        f"「忘掉吧」{result['forget_line']} 条（目标 ≤ 1），"
        f"声称记得以前的事 {result['claimed_memory']} 条（没有记忆时应为 0）。",
        "",
        "| 编号 | 类别 | 用户 | 她 | 句数 | 违规 |",
        "|---|---|---|---|---|---|",
    ]
    for row in result["rows"]:
        said = row["raw"].replace("|", "｜").replace("\n", " ⏎ ")
        lines.append(
            f"| {row['id']} | {row['category']} | {row['user']} | {said} | "
            f"{row['sentences']} | {'；'.join(row['violations']) or '—'} |"
        )
    return "\n".join(lines) + "\n"


def review_page(result: dict[str, Any], seed: int) -> str:
    items = [{"id": row["id"], "user": row["user"], "her": row["spoken"]} for row in result["rows"]]
    random.Random(seed).shuffle(items)
    data = json.dumps({"run": result["run"], "items": items}, ensure_ascii=False)
    title = html.escape(f"人设盲评 · {result['persona']} · {result['run']}")
    template = (EVAL / "review_template.html").read_text(encoding="utf-8")
    return template.replace("__TITLE__", title).replace("__DATA__", data.replace("</", "<\\/"))


def main() -> None:
    parser = argparse.ArgumentParser(description="M1-4 persona eval")
    parser.add_argument("--mock", action="store_true", help="no vendor calls")
    parser.add_argument("--parallel", type=int, default=4)
    parser.add_argument("--persona", default=DEFAULT_PERSONA, help="prompts/personas/<name>.md")
    parser.add_argument("--run", help="default: <persona>-<yyyymmdd-hhmm>")
    parser.add_argument("--seed", type=int, default=17)
    args = parser.parse_args()
    args.run = args.run or time.strftime(f"{args.persona}-%Y%m%d-%H%M")
    result = asyncio.run(run(args))
    out = EVAL / "results"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{args.run}.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    (out / f"{args.run}.md").write_text(markdown(result), encoding="utf-8")
    review = EVAL / "review"
    review.mkdir(parents=True, exist_ok=True)
    page = review / f"{args.run}.html"
    page.write_text(review_page(result, args.seed), encoding="utf-8")
    print(
        f"{result['passed_checks']}/{result['cases']} passed the checks; "
        f"non-explain over 3 sentences: {result['non_explain_over_3']}; "
        f"tagged {result['tagged']}, forget line {result['forget_line']}, "
        f"claimed memory {result['claimed_memory']}",
        file=sys.stderr,
    )
    print(page)


if __name__ == "__main__":
    main()
