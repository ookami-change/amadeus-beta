"""Real Unix sockets, no MLX environment, network, or vendor credentials."""

import asyncio
import threading
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

from agent import protocol as p
from agent.mac_tts import Worker
from agent.ratelimit import RateGate
from agent.server import Vendors, persona_settings
from agent.settings import Settings
from agent.streams import Channel
from agent.vendors.kurisu_profile import Equalizer, delivery
from agent.vendors.mock import MockLLM, MockVoice
from agent.vendors.tts_local import LocalModel
from agent.vendors.tts_mac import MAX_PCM, MacVoice
from agent.vendors.types import AudioChunk, TTSEvent
from agent.voices import Voices
from tests.test_engine import Rig


class Stub(LocalModel):
    def __init__(self) -> None:
        self.texts: list[str] = []
        self.release = asyncio.Event()
        self.stopped = asyncio.Event()
        self.interrupt: threading.Event | None = None

    async def run(self, text: str, stop: threading.Event, events: Channel[TTSEvent]) -> None:
        self.texts.append(text)
        self.interrupt = stop
        events.put(AudioChunk(b"ab", 32000))
        try:
            await self.release.wait()
            events.put(AudioChunk(b"cd", 32000))
        finally:
            self.stopped.set()


class MacTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        # Darwin limits a Unix socket address to 104 bytes.
        root = TemporaryDirectory(dir="/tmp")
        self.addCleanup(root.cleanup)
        self.path = str(Path(root.name) / "worker.sock")
        self.gate = RateGate(60)
        self.backup = Voices(MockVoice, self.gate)
        self.addAsyncCleanup(self.backup.close)
        self.model = Stub()

    async def listen(self, handler=None) -> None:
        server = await asyncio.start_unix_server(handler or Worker(self.model).handle, self.path)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)

    async def speak(self, timeout: float = 1.0) -> MacVoice:
        voice = MacVoice(self.path, self.backup, timeout=timeout)
        self.addAsyncCleanup(voice.close)
        await voice.open()
        await voice.say("待って。")
        await voice.finish()
        return voice

    async def test_stream_before_completion_interrupt_then_reuse(self) -> None:
        await self.listen()
        voice = await self.speak()
        self.assertEqual(await asyncio.wait_for(anext(voice.events), 1), AudioChunk(b"ab", 32000))
        await voice.close()
        await asyncio.wait_for(self.model.stopped.wait(), 1)
        self.assertTrue(self.model.interrupt and self.model.interrupt.is_set())
        self.model.release.set()
        next_voice = await self.speak()
        self.assertEqual(len([e async for e in next_voice.events]), 2)
        self.assertEqual(self.gate.acquired, 0)

    async def test_missing_socket_falls_back_once_and_recovers_next_line(self) -> None:
        made = []

        def make() -> MockVoice:
            made.append(MockVoice())
            return made[-1]

        self.backup = Voices(make, self.gate)
        self.addAsyncCleanup(self.backup.close)
        voice = await self.speak()
        self.assertTrue([e async for e in voice.events if isinstance(e, AudioChunk)])
        self.assertEqual([v.said for v in made if v.said], [["待って。"]])
        self.assertGreaterEqual(self.gate.acquired, 2)
        await self.listen()
        self.model.release.set()
        recovered = await self.speak()
        self.assertEqual(await anext(recovered.events), AudioChunk(b"ab", 32000))

    async def test_no_retry_after_partial_audio(self) -> None:
        async def partial(reader, writer):
            await reader.readline()
            writer.write((2).to_bytes(4, "big") + b"ok")
            writer.close()

        await self.listen(partial)
        voice = await self.speak()
        self.assertEqual([e async for e in voice.events], [AudioChunk(b"ok", 32000)])
        self.assertEqual(self.gate.acquired, 0)

    async def test_cancel_before_first_byte_never_starts_cloud(self) -> None:
        ready = asyncio.Event()
        ended = asyncio.Event()

        async def hang(reader, writer):
            await reader.readline()
            ready.set()
            await reader.read(1)
            writer.close()
            ended.set()

        await self.listen(hang)
        voice = await self.speak()
        await asyncio.wait_for(ready.wait(), 1)
        await voice.close()
        await asyncio.wait_for(ended.wait(), 1)
        self.assertEqual(self.gate.acquired, 0)

    async def test_stalled_worker_times_out_and_falls_back(self) -> None:
        async def hang(reader, writer):
            await reader.read()
            writer.close()

        await self.listen(hang)
        voice = await self.speak(0.08)
        self.assertTrue([e async for e in voice.events if isinstance(e, AudioChunk)])
        self.assertGreaterEqual(self.gate.acquired, 2)

    async def test_oversize_rejected_before_reading_body(self) -> None:
        async def invalid(reader, writer):
            await reader.readline()
            writer.write((MAX_PCM + 2).to_bytes(4, "big"))
            await reader.read()
            writer.close()

        await self.listen(invalid)
        voice = await self.speak()
        self.assertTrue([e async for e in voice.events if isinstance(e, AudioChunk)])

    async def test_real_engine_pairs_and_persona_isolation(self) -> None:
        await self.listen()
        self.model.release.set()
        base = replace(Settings.from_environ(), kurisu_tts_socket=self.path, kurisu_local_dir="")
        self.assertFalse(persona_settings(base, "xiaoman").mac_voice)
        settings = persona_settings(base, "kurisu")
        self.assertTrue(settings.mac_voice)
        self.assertIn("MINIMAX_API_KEY", replace(settings, minimax_key="").missing())
        with self.assertRaises(ValueError):
            Vendors(replace(settings, kurisu_local_dir="conflict"), mock=False)
        with (
            patch("agent.server.http_client", return_value=None),
            patch.object(Vendors, "minimax", side_effect=AssertionError("unexpected cloud")),
        ):
            vendors = Vendors(settings, mock=False)
        self.addAsyncCleanup(vendors.close)
        rig = Rig(
            [(0, 1000)],
            lambda ms: "你好" if ms > 300 else "",
            llm=MockLLM(reply="稍等。|待って。\n真的？|本当なの？"),
        )
        rig.engine.japanese = True
        rig.engine.voices = vendors.voices
        await rig.run(3300)
        self.assertIsNone(rig.report().error)
        self.assertEqual(self.model.texts, ["待って。", "本当なの？"])
        self.assertEqual(vendors.gate.acquired, 0)
        self.assertEqual(
            [
                e.text if isinstance(e, p.SpeakText) else "pcm"
                for e in rig.sink.events
                if isinstance(e, (p.SpeakText, tuple))
            ],
            ["稍等。", "pcm", "pcm", "真的？", "pcm", "pcm"],
        )

    def test_delivery_and_chunk_continuity(self) -> None:
        self.assertEqual(delivery("ごめん。")[0], "normal")
        self.assertEqual(delivery("なによ。")[0], "retort")
        taps = np.array([0.4, 0.3, 0.3])
        x = np.concatenate([np.zeros(4000), np.ones(1000) * 0.15])
        eq = Equalizer(taps)
        result = np.concatenate([eq.apply(a) for a in np.split(x, [2000, 4000, 4002])])
        np.testing.assert_allclose(result, Equalizer(taps).apply(x))
        self.assertEqual(len(result), 1440 + 1000)
