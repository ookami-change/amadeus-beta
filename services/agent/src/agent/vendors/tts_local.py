"""Optional MLX voice for Apple Silicon. One model and one inference thread per process.

Only the worker touches MLX, including model loading and the decoder's mutable
streaming cache. Cancellation is checked between short audio blocks.
"""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from importlib import import_module
from pathlib import Path
from typing import Any

import numpy as np

from agent.streams import Channel
from agent.vendors.kurisu_profile import Equalizer, Profile
from agent.vendors.types import AudioChunk, TTSEvent


class LocalModel:
    def __init__(self, directory: str) -> None:
        self.directory = Path(directory).expanduser().resolve()
        self._thread = ThreadPoolExecutor(1, thread_name_prefix="kurisu-tts")
        self._model: Any = None
        self._profile: Profile | None = None

    async def warm(self) -> None:
        await asyncio.get_running_loop().run_in_executor(self._thread, self._load)

    def _load(self) -> None:
        directory = self.directory
        profiled = (directory / "profile.json").is_file()
        required_files = (
            ("base/config.json",) if profiled else ("base/config.json", "ref.wav", "ref.txt")
        )
        for required in required_files:
            if not (directory / required).is_file():
                raise FileNotFoundError(directory / required)
        if not profiled:
            self._ref_text = (directory / "ref.txt").read_text(encoding="utf-8").strip()
            if not self._ref_text:
                raise ValueError("empty reference transcript")
        # Optional dependencies only in the Mac voice environment.
        self._model = import_module("mlx_audio.tts.utils").load_model(str(directory / "base"))
        if profiled:
            self._profile = Profile(directory, self._model)
            self._generate("なによ。", threading.Event(), lambda _: None)
        # Compile kernels and populate the reference cache off the dialogue path.
        self._generate("はい。", threading.Event(), lambda _: None)

    def _generate(
        self, text: str, stop: threading.Event, emit: Callable[[AudioChunk], None]
    ) -> None:
        if stop.is_set():
            return
        if self._model is None:
            raise RuntimeError("local TTS was not warmed")
        eq = Equalizer(self._profile.taps) if self._profile else None
        options = (
            self._profile.options(text)
            if self._profile
            else dict(
                lang_code="japanese",
                ref_audio=str(self.directory / "ref.wav"),
                ref_text=self._ref_text,
                temperature=0.7,
                top_p=0.9,
                stream=True,
                streaming_interval=0.24,
                max_tokens=min(500, max(55, len(text) * 5)),
            )
        )
        blocks = self._model.generate(text=text, **options)
        try:
            for block in blocks:
                if stop.is_set():
                    break
                samples = np.asarray(block.audio, dtype=np.float32).reshape(-1)
                if not samples.size:
                    continue
                if block.sample_rate != 24000 or not np.isfinite(samples).all():
                    raise ValueError("invalid local TTS block")
                if self._profile and not self._profile.used:
                    raise RuntimeError("model did not use the speaker vector")
                # 12.5 Hz codec frames are exactly 1920 samples -> 2560 at 32 kHz.
                position = np.arange(round(samples.size * 4 / 3)) * 0.75
                output = np.interp(position, np.arange(samples.size), samples)
                if eq is not None:
                    output = eq.apply(output)
                    if not output.size:
                        continue
                pcm = (np.clip(output, -1, 1) * 32767).astype("<i2").tobytes()
                emit(AudioChunk(pcm, 32000))
            if eq is not None and not stop.is_set():
                tail = eq.apply(np.zeros(3200))
                if tail.size:
                    emit(AudioChunk((np.clip(tail, -1, 1) * 32767).astype("<i2").tobytes(), 32000))
        finally:
            blocks.close()

    async def run(self, text: str, stop: threading.Event, events: Channel[TTSEvent]) -> None:
        loop = asyncio.get_running_loop()

        def emit(chunk: AudioChunk) -> None:
            loop.call_soon_threadsafe(events.put, chunk)

        await loop.run_in_executor(self._thread, self._generate, text, stop, emit)

    async def close(self) -> None:
        await asyncio.to_thread(self._thread.shutdown, cancel_futures=True)


class LocalVoice:
    """One segmented Japanese phrase. Synthesis starts on say, before finish."""

    def __init__(self, model: LocalModel) -> None:
        self._model = model
        self._stop = threading.Event()
        self.events: Channel[TTSEvent] = Channel()
        self._task: asyncio.Task[None] | None = None

    async def open(self) -> None:
        pass

    async def say(self, text: str) -> None:
        if self._task is not None:
            raise RuntimeError("local voice takes one Japanese phrase per task")
        self._task = asyncio.create_task(self._run(text))

    async def _run(self, text: str) -> None:
        try:
            await self._model.run(text, self._stop, self.events)
        except Exception as exc:
            self.events.close(exc)
        finally:
            self.events.close()

    async def finish(self) -> None:
        if self._task is None:
            self.events.close()

    async def close(self) -> None:
        self._stop.set()
        if self._task is not None:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        self.events.close()
