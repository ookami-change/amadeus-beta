"""Distil private Japanese transcript exports into reproducible, non-dialogue statistics.

Pass the three starrydark data/*/metadata.jsonl exports with --metadata.
--game accepts JSON Lines with filename, speaker and transcription (one projection of
each ntaquan0125 game partition). The optional --game partitions are never read as audio.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any

FAMILIES = {"amadeus": "Amadeus", "kurisu": "红莉栖"}
PARTICLES = (
    "です",
    "ます",
    "けど",
    "でしょ",
    "なの",
    "わよ",
    "わね",
    "かしら",
    "あんた",
    "あなた",
    "私",
    "別に",
)
SPEAKERS = {"紅莉栖": "kurisu", "アマデウス紅莉栖": "amadeus"}


def cleaned(raw: str) -> str:
    text = re.sub(r"\[[^\]]*\]|&rt.*?&re|&rs", "", raw)
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", text).casefold())


def summarize(metadata: list[Path], game: list[Path]) -> dict[str, Any]:
    # One primary and one secondary source. Preserve variants for speech-register analysis,
    # but count a repeated line just once across all versions in the global total.
    lines: dict[str, set[str]] = {k: set() for k in FAMILIES}
    scanned: Counter[str] = Counter()
    accepted: Counter[str] = Counter()
    excluded: Counter[str] = Counter()
    examples: dict[str, set[str]] = {}
    scenes: dict[str, set[str]] = {}
    for path in sorted(metadata):
        with path.open(encoding="utf-8") as f:
            for raw in f:
                row = json.loads(raw)
                if row["language"] != "ja" or row["style"] != "speech":
                    continue
                source = row["series"]
                scanned[source] += 1
                family = row["character_variant"]
                if row["from_quarantine"] or row["quality_tier"] not in ("A", "B"):
                    excluded["quality"] += 1
                    continue
                text = cleaned(row["transcription"])
                if not text:
                    excluded["nonverbal"] += 1
                    continue
                lines[family].add(text)
                accepted[source] += 1
                examples.setdefault(source, set()).add(text)
                scenes.setdefault(source, set()).add(row["scene"])
    primary = len(set.union(*lines.values()))
    for path in sorted(game):
        source = path.name.partition("-train-")[0] + " (game labels)"
        with path.open(encoding="utf-8") as f:
            for raw in f:
                row = json.loads(raw)
                family = SPEAKERS.get(row["speaker"])
                if not family:
                    continue
                scanned[source] += 1
                text = cleaned(row["transcription"] or "")
                if not text:
                    excluded["nonverbal"] += 1
                    continue
                accepted[source] += 1
                lines[family].add(text)
                examples.setdefault(source, set()).add(text)
    unique = len(set.union(*lines.values()))
    return {
        "sources": {
            s: {
                "scanned": n,
                "accepted": accepted[s],
                "distinct": len(examples[s]),
                "scenes": len(scenes[s]) if s in scenes else None,
            }
            for s, n in sorted(scanned.items())
        },
        "scanned": scanned.total(),
        "accepted": accepted.total(),
        "excluded": dict(excluded),
        "distinct": unique,
        "added_by_game_labels": unique - primary,
        "variants": {
            name: {
                "distinct": len(group),
                "median_chars": statistics.median(map(len, group)),
                "contains": {key: sum(key in text for text in group) for key in PARTICLES},
                "polite": sum("です" in text or "ます" in text for text in group),
            }
            for name, group in lines.items()
        },
    }


def report(data: dict[str, Any]) -> str:
    out = [
        "# 红莉栖日语对白统计",
        "",
        f"筛选前 {data['scanned']} 条，保留 {data['accepted']} 条。跨作品按文字去重后 "
        f"{data['distinct']} 条，第二套游戏标注补充 {data['added_by_game_labels']} 条。",
        "",
        "| 来源 | 输入 | 保留 | 来源内去重 | 场景标签数 |",
        "|---|---:|---:|---:|---:|",
    ]
    for source, row in data["sources"].items():
        out.append(
            f"| {source} | {row['scanned']} | {row['accepted']} | "
            f"{row['distinct']} | {row['scenes'] or '—'} |"
        )
    out += [
        "",
        "同一句在两个角色版本出现时，各版本分别计一次。字数不含标点与发声标签。",
        "",
        "| 版本 | 独立对白 | 字数中位数 | 含です或ます | 含あんた | 含別に |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for variant, row in data["variants"].items():
        out.append(
            f"| {FAMILIES[variant]} | {row['distinct']} | {row['median_chars']} | "
            f"{row['polite']} | {row['contains']['あんた']} | {row['contains']['別に']} |"
        )
    return "\n".join(out) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metadata", type=Path, nargs="+", required=True)
    parser.add_argument("--game", type=Path, nargs="*", default=[])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = summarize(args.metadata, args.game)
    args.out.parent.mkdir(exist_ok=True, parents=True)
    args.out.with_suffix(".json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    args.out.with_suffix(".md").write_text(report(data), encoding="utf-8")


if __name__ == "__main__":
    main()
