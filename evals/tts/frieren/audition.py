"""Render the listening page's Japanese lines with the live MLX adapter, offline."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import time
import wave
from importlib.metadata import version
from pathlib import Path

import numpy as np
from agent import bilingual
from agent.vendors.tts_local import FrierenModel, LocalVoice
from agent.vendors.types import AudioChunk

RATE = 32000


async def render(model: FrierenModel, text: str) -> tuple[bytes, int]:
    voice = LocalVoice(model)
    samples = bytearray()
    first = 0
    try:
        await voice.open()
        begin = time.perf_counter()
        await voice.say(text)
        await voice.finish()
        async for block in voice.events:
            if isinstance(block, AudioChunk) and block.pcm:
                if block.sample_rate != RATE:
                    raise ValueError("unexpected sample rate")
                if not samples:
                    first = round((time.perf_counter() - begin) * 1000)
                samples.extend(block.pcm)
    finally:
        await voice.close()
    if not samples or not any(samples):
        raise ValueError(f"silent audio for {text}")
    return bytes(samples), first


async def main(model_dir: Path, out: Path, script: Path) -> None:
    os.environ.update(HF_HUB_OFFLINE="1", TOKENIZERS_PARALLELISM="false")
    out.mkdir(parents=True, exist_ok=False)
    model = FrierenModel(str(model_dir))
    scenes = []
    seen: set[str] = set()
    rows = ["| 场景 | 日语 | 首包 ms | 起点 s | 时长 s | 削波采样数 |", "|---|---|---:|---:|---:|---:|"]
    try:
        await model.warm()
        for row in script.read_text(encoding="utf-8").splitlines():
            if not row or row.startswith("#"):
                continue
            name, user, *pairs = row.split("\t")
            if not name.isidentifier() or not pairs or name in seen:
                raise ValueError(f"invalid scene {name!r}")
            seen.add(name)
            lines = []
            clip = bytearray()
            for pair in pairs:
                line = bilingual.parse_line(pair)
                if not line:
                    raise ValueError(pair)
                audio, latency = await render(model, line.spoken)
                start = len(clip) / (2 * RATE)
                duration = len(audio) / (2 * RATE)
                pcm = np.frombuffer(audio, dtype="<i2").astype(float)
                clipped = int((np.abs(pcm) >= 32767).sum())
                lines.append(
                    dict(
                        zh=line.subtitle,
                        ja=line.spoken,
                        start=start,
                        seconds=duration,
                        first_ms=latency,
                        clipped=clipped,
                        peak=float(np.abs(pcm).max()) / 32768,
                    )
                )
                clip.extend(audio)
                rows.append(f"| {name} | {line.spoken} | {latency} | {start:.2f} | {duration:.2f} | {clipped} |")
                print(rows[-1], flush=True)
            with wave.open(str(out / f"{name}.wav"), "wb") as stream:
                stream.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
                stream.writeframes(clip)
            scenes.append(dict(id=name, user=user, lines=lines))
    finally:
        await model.close()
    summary = dict(model=model_dir.name, mlx_audio=version("mlx-audio"), rate=RATE, scenes=scenes)
    (out / "report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
    header = "# 芙莉莲日语试音\n\n本机模型预热后逐句测量，从发起合成至第一块非空 PCM。起点按每段音频的采样数计算。\n\n"
    (out / "report.md").write_text(header + "\n".join(rows) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--script", type=Path, default=Path(__file__).with_name("lines.tsv"))
    args = parser.parse_args()
    asyncio.run(main(args.model, args.out, args.script))
