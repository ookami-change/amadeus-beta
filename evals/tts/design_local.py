"""Offline VL0 audition. No playback, recording, cloning or paid APIs."""

import argparse
import hashlib
import html
import json
import os
import random
import re
import tempfile
import wave
from datetime import UTC, datetime
from importlib.metadata import version
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-4bit"
REVISION = "5c390979e4b93af5f2932f90742ca99c7dd04687"


def read_inputs(line: int, candidates: list[str]) -> tuple[str, dict[str, str]]:
    guide = (REPO / "docs/08-voicebox-guide.md").read_text(encoding="utf-8")
    descriptions = dict(re.findall(r"^\*\*(C[123]) [^\n]+\n\n> (.+)$", guide, re.M))
    match = re.search(rf"^\| {line} \| ([^|\n]+) \| ([^|\n]+) \|$", guide, re.M)
    if not match or not set(candidates) <= descriptions.keys():
        raise ValueError("Expected VL0 descriptions and numbered audition lines in the guide")
    return match[1], {key: descriptions[key] + match[2] for key in candidates}


def write_wav(path: Path, samples: object, rate: int) -> dict:
    import numpy as np

    audio = np.asarray(samples, dtype=np.float32).reshape(-1)
    if rate != 24000 or not 0.12 <= audio.size / rate <= 30 or not np.isfinite(audio).all():
        raise ValueError("Unexpected sample rate, duration or non-finite samples")
    rms = float(np.sqrt(np.mean(audio**2)))
    if rms < 0.001:
        raise ValueError("Silent output")
    pcm = np.rint(np.clip(audio, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        stream.writeframes(pcm.tobytes())
    return {
        "duration": audio.size / rate,
        "sample_rate": rate,
        "rms": rms,
        "peak": float(np.abs(audio).max()),
        "clipped_samples": int(np.count_nonzero(np.abs(audio) >= 1)),
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Local directory for the pinned MLX snapshot")
    parser.add_argument("out", type=Path, help="Existing private output directory outside Git")
    parser.add_argument("--line", type=int, choices=range(1, 15), default=2)
    parser.add_argument("--seed", type=int, default=3)
    parser.add_argument("--candidate", choices=["C1", "C2", "C3"], action="append")
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(REPO):
        parser.error("Keep auditions outside the public repository")
    text, prompts = read_inputs(args.line, args.candidate or ["C1", "C2", "C3"])
    model_path = args.model.resolve()
    config = json.loads((model_path / "config.json").read_text())
    if config.get("tts_model_type") != "voice_design" or model_path.name != REVISION:
        parser.error(f"Use the verified {MODEL} snapshot at {REVISION}")
    os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false")
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load

    mx.set_cache_limit(512 * 1024 * 1024)
    model = load(str(model_path))
    out = Path(tempfile.mkdtemp(dir=args.out.resolve(), prefix="vl0-"))
    print(out, flush=True)
    items = []
    rows = []
    for key, description in prompts.items():
        mx.random.seed(args.seed)
        random.seed(args.seed)
        np.random.seed(args.seed)
        results = list(
            model.generate(text=text, instruct=description, lang_code="chinese", max_tokens=300, verbose=False)
        )
        if len(results) != 1:
            raise ValueError("Expected one non-streamed utterance")
        take = results[0]
        filename = f"{key}.wav"
        data = write_wav(out / filename, np.asarray(take.audio), take.sample_rate)
        print(key, data["duration"], "s", data["clipped_samples"], "clipped", flush=True)
        items.append(dict(candidate=key, description=description, file=filename, **data))
        rows.append(f'<p>{key} <audio controls preload="none" src="{filename}"></audio> {data["duration"]:.2f} s</p>')
        mx.clear_cache()
    source = {
        "generated": datetime.now(UTC).isoformat(),
        "model": MODEL,
        "revision": REVISION,
        "mlx_audio": version("mlx-audio"),
        "seed": args.seed,
        "line": args.line,
        "text": text,
        "candidates": items,
    }
    (out / "source.json").write_text(json.dumps(source, ensure_ascii=False, indent=2) + "\n")
    (out / "index.html").write_text(
        '<!doctype html><meta charset="utf-8"><title>Amadeus · VL0</title>'
        "<style>body{max-width:40rem;margin:8vh auto;font:18px system-ui;padding:1rem}"
        "audio{vertical-align:middle;margin:1rem;width:65%}</style>"
        f"<h1>Amadeus · 声线初选</h1><p>{html.escape(text)}</p>" + "".join(rows) + '<a href="source.json">生成记录</a>'
    )


if __name__ == "__main__":
    main()
