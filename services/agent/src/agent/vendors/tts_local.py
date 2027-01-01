"""Optional MLX voice for Apple Silicon. One model and one inference thread per process.

Only the worker touches MLX, including model loading and the decoder's mutable
streaming cache. Cancellation is checked between short audio blocks.
"""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from importlib import import_module
from pathlib import Path
from typing import Any

import numpy as np

from agent.streams import Channel
from agent.vendors.types import AudioChunk, TTSEvent
from agent.vendors.voice_profile import Equalizer, Persona, Profile


class LocalModel:
    persona: Persona = "kurisu"
    warmup_phrase = "なによ。"
    gain = 1.0
    pause_samples = 0

    def __init__(self, directory: str) -> None:
        self.directory = Path(directory).expanduser().resolve()
        self._thread = ThreadPoolExecutor(1, thread_name_prefix="local-tts")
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
        if profiled:
            config = json.loads((directory / "base/config.json").read_text())
            if config.get("tts_model_type") != "base":
                raise ValueError("voice profiles require Qwen3-TTS Base")
        else:
            self._ref_text = (directory / "ref.txt").read_text(encoding="utf-8").strip()
            if not self._ref_text:
                raise ValueError("empty reference transcript")
        # Optional dependencies only in the Mac voice environment.
        self._model = import_module("mlx_audio.tts.utils").load_model(str(directory / "base"))
        if profiled:
            self._profile = Profile(directory, self._model, persona=self.persona)
            self._generate(self.warmup_phrase, threading.Event(), lambda _: None)
        # Compile kernels and populate the reference cache off the dialogue path.
        self._generate("はい。", threading.Event(), lambda _: None)

    def _options(self, text: str) -> dict[str, Any]:
        if self._profile:
            return self._profile.options(text)
        return dict(
            lang_code="japanese",
            ref_audio=str(self.directory / "ref.wav"),
            ref_text=self._ref_text,
            temperature=0.7,
            top_p=0.9,
            stream=True,
            streaming_interval=0.24,
            max_tokens=min(500, max(55, len(text) * 5)),
        )

    def _generate(
        self, text: str, stop: threading.Event, emit: Callable[[AudioChunk], None]
    ) -> None:
        if stop.is_set():
            return
        if self._model is None:
            raise RuntimeError("local TTS was not warmed")
        eq = Equalizer(self._profile.taps) if self._profile else None
        blocks = self._model.generate(text=text, **self._options(text))
        emitted = False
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
                else:
                    output *= self.gain
                pcm = (np.clip(output, -1, 1) * 32767).astype("<i2").tobytes()
                emit(AudioChunk(pcm, 32000))
                emitted = True
            # Let the next line synthesize during the pause. Silence is cancellable
            # in the same playback queue as speech, never a sleep on the worker.
            if eq is not None and not stop.is_set():
                # Flush the filter before silence so the last consonant stays attached.
                tail = eq.apply(np.zeros(self.pause_samples or 3200))
                if tail.size:
                    emit(AudioChunk((np.clip(tail, -1, 1) * 32767).astype("<i2").tobytes(), 32000))
            elif emitted and self.pause_samples and not stop.is_set():
                emit(AudioChunk(bytes(2 * self.pause_samples), 32000))
        finally:
            blocks.close()

    async def run(self, text: str, stop: threading.Event, events: Channel[TTSEvent]) -> None:
        loop = asyncio.get_running_loop()

        def emit(chunk: AudioChunk) -> None:
            loop.call_soon_threadsafe(events.put, chunk)

        await loop.run_in_executor(self._thread, self._generate, text, stop, emit)

    async def close(self) -> None:
        await asyncio.to_thread(self._thread.shutdown, cancel_futures=True)


class FrierenModel(LocalModel):
    """Opt into a private Frieren profile or use the original Japanese preset."""

    persona: Persona = "frieren"
    warmup_phrase = "その魔法、教えて。"
    gain = 10 ** (4 / 20)
    pause_samples = 5760  # 180 ms at 32 kHz

    @property
    def voice_label(self) -> str:
        if self._profile is not None:
            return "local Qwen3-TTS Base (Frieren)"
        return "local Qwen3-TTS CustomVoice (Ono_Anna)"

    def _load(self) -> None:
        if (self.directory / "profile.json").is_file():
            super()._load()
            return
        config = json.loads((self.directory / "config.json").read_text(encoding="utf-8"))
        if config.get("tts_model_type") != "custom_voice" or "ono_anna" not in config.get(
            "talker_config", {}
        ).get("spk_id", {}):
            raise ValueError("FRIEREN_LOCAL_DIR requires Qwen3-TTS CustomVoice with Ono_Anna")
        self._model = import_module("mlx_audio.tts.utils").load_model(str(self.directory))
        self._generate("そうだね。", threading.Event(), lambda _: None)

    def _options(self, text: str) -> dict[str, Any]:
        if self._profile is not None:
            return self._profile.options(text)
        # She perks up when asking to learn something. Keep the same speaker.
        curious = any(word in text for word in ("教えて", "覚えたい", "習いたい"))
        import_module("mlx.core").random.seed(41 if curious else 178)
        return dict(
            lang_code="japanese",
            voice="ono_anna",
            instruct="用偏低的轻柔女声，平静淡然，带着一点倦意和温柔。"
            "语气自然亲近，语速舒缓，音调平稳，句尾轻轻落下。",
            temperature=0.68,
            top_p=0.9,
            stream=True,
            streaming_interval=0.24,
            max_tokens=min(500, max(60, len(text) * 6)),
        )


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
