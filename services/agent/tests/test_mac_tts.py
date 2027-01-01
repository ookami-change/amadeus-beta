"""Real Unix sockets, no MLX environment, network, or vendor credentials."""

import asyncio
import threading
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch

import numpy as np

from agent import protocol as p
from agent.engine import TurnConfig
from agent.mac_tts import Worker
from agent.ratelimit import RateGate
from agent.server import Vendors, _watch_mac, persona_settings, session
from agent.settings import Settings
from agent.streams import Channel
from agent.vendors.mock import MockLLM
from agent.vendors.tts_local import LocalModel
from agent.vendors.tts_mac import HELLO, MAX_PCM, OFFLINE, READY, MacVoice
from agent.vendors.types import AudioChunk, TTSEvent, VoiceUnavailable
from agent.vendors.voice_profile import Equalizer, kurisu_delivery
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
        self.model = Stub()

    async def listen(self, handler=None) -> None:
        async def connected(reader, writer):
            self.assertEqual(await reader.readline(), HELLO)
            writer.write(READY)
            await writer.drain()
            await handler(reader, writer)

        server = await asyncio.start_unix_server(
            connected if handler else Worker(self.model).handle, self.path
        )
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)

    async def speak(self, timeout: float = 1.0) -> MacVoice:
        voice = MacVoice(self.path, timeout=timeout)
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
        self.assertTrue(voice.events.closed)

    async def test_prefetch_checks_worker_without_speaking(self) -> None:
        await self.listen()
        voice = MacVoice(self.path)
        await voice.open()
        self.assertIsNotNone(voice._stream)
        self.assertFalse(self.model.texts)
        await voice.close()
        self.assertTrue(voice.events.closed)

    async def test_cold_start_warmup_has_no_audio_on_wire_and_yields_to_real_line(self) -> None:
        worker = Worker(self.model)
        worker._last_use -= 100
        async with await asyncio.start_unix_server(worker.handle, self.path):
            voice = MacVoice(self.path)
            self.addAsyncCleanup(voice.close)
            await voice.open()
            async with asyncio.timeout(1):
                while not self.model.texts:
                    await asyncio.sleep(0)
            self.assertEqual(self.model.texts, ["はい。"])
            stop = self.model.interrupt
            await voice.say("ちょっと。")
            self.assertEqual(
                await asyncio.wait_for(anext(voice.events), 1), AudioChunk(b"ab", 32000)
            )
            self.assertTrue(stop and stop.is_set())
            self.assertEqual(self.model.texts, ["はい。", "ちょっと。"])
            self.model.release.set()
            self.assertEqual([e async for e in voice.events], [AudioChunk(b"cd", 32000)])

    async def test_expired_healthy_prefetch_cannot_hide_offline_worker(self) -> None:
        clock = [0.0]
        pool = Voices(
            lambda: MacVoice(self.path),
            RateGate(600),
            max_idle_s=5,
            clock=lambda: clock[0],
        )
        server = await asyncio.start_unix_server(Worker(self.model).handle, self.path)
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        self.addAsyncCleanup(pool.close)
        first, _ = await pool.take()
        await pool.give_back(first, spoke=False)
        server.close()
        clock[0] = 6
        await pool.refresh()
        fresh, _ = await pool.take()
        self.assertIsNot(first, fresh)
        await fresh.say("待って。")
        with self.assertRaises(VoiceUnavailable):
            await anext(fresh.events)
        await fresh.close()

    async def test_sleeping_mac_detected_before_sending_text(self) -> None:
        seen = []

        async def stale_tunnel(reader, writer):
            seen.append(await reader.read())
            writer.close()

        server = await asyncio.start_unix_server(stale_tunnel, self.path)
        async with server:
            voice = MacVoice(self.path, timeout=0.08)
            self.addAsyncCleanup(voice.close)
            await voice.open()
            await asyncio.sleep(0.01)
            self.assertEqual(seen, [HELLO])
            self.assertIsNone(voice._stream)
            await voice.say("もしもし。")
            await voice.finish()
            with self.assertRaises(VoiceUnavailable):
                await anext(voice.events)
            self.assertEqual(seen, [HELLO])

    async def test_no_private_id_never_uses_a_generic_voice(self) -> None:
        base = replace(
            Settings.from_environ(),
            kurisu_tts_socket=self.path,
            kurisu_local_dir="",
            kurisu_voice_id="",
        )
        with patch("agent.server.AGENT_ROOT", Path(self.path).parent):
            settings = persona_settings(base, "kurisu")
        with patch("agent.server.http_client", return_value=None):
            vendors = Vendors(settings, mock=False)
        self.addAsyncCleanup(vendors.close)
        self.assertIsInstance(vendors.voice(), MacVoice)
        rig = Rig(
            [(0, 600)],
            lambda ms: "hello" if ms > 300 else "",
            llm=MockLLM(reply="在呢。|いるわよ。"),
        )
        rig.engine.japanese = True
        rig.engine.voices = vendors.voices
        await rig.run(3200)
        self.assertEqual([e.message for e in rig.sink.of(p.Error)], [OFFLINE])
        self.assertEqual(len(rig.llm.calls), 1)
        self.assertEqual(vendors.gate.acquired, 0)

    async def test_mac_mode_ignores_even_a_valid_private_id(self) -> None:
        base = replace(
            Settings.from_environ(),
            kurisu_tts_socket=self.path,
            kurisu_local_dir="",
            kurisu_voice_id="test_private_voice",
        )
        settings = persona_settings(base, "kurisu")
        with (
            patch("agent.server.http_client", return_value=None),
            patch("agent.server.MiniMaxVoice", side_effect=AssertionError("cloud")) as make,
        ):
            vendors = Vendors(settings, mock=False)
            try:
                voice = vendors.voice()
                await voice.open()
                await voice.say("もしもし。")
                await voice.finish()
                with self.assertRaises(VoiceUnavailable):
                    await anext(voice.events)
                await voice.close()
                make.assert_not_called()
                self.assertEqual(settings.kurisu_voice_id, "")
            finally:
                await vendors.close()

    async def test_offline_before_welcome_does_not_open_memory(self) -> None:
        settings = persona_settings(
            replace(Settings.from_environ(), kurisu_local_dir="", kurisu_tts_socket=self.path),
            "kurisu",
        )
        with patch("agent.server.http_client", return_value=None):
            vendors = Vendors(settings, mock=False)
        self.addAsyncCleanup(vendors.close)
        ws = AsyncMock()
        ws.recv.return_value = p.Hello(p.PROTOCOL_VERSION, "test", 16000, "test").to_json()
        memory = AsyncMock()
        await session(
            ws, vendors, system="", history=[], config=TurnConfig(), log_dir=None, memory=memory
        )
        ws.close.assert_awaited_once_with(4001, OFFLINE)
        ws.send.assert_not_awaited()
        self.assertFalse(memory.mock_calls)
        self.assertLessEqual(len(OFFLINE.encode()), 123)

    async def test_during_call_only_two_failed_checks_disconnect(self) -> None:
        ws = AsyncMock()
        with (
            patch("agent.server.asyncio.sleep", new_callable=AsyncMock),
            patch.object(
                MacVoice, "available", side_effect=[False, True, True, False, False]
            ) as check,
        ):
            await _watch_mac(ws, self.path)
        self.assertEqual(check.await_count, 5)
        ws.close.assert_awaited_once_with(4001, OFFLINE)

    async def test_missing_socket_prompts_and_recovers_on_reconnect(self) -> None:
        voice = await self.speak()
        with self.assertRaises(VoiceUnavailable):
            await anext(voice.events)
        self.assertFalse(await MacVoice.available(self.path))
        await self.listen()
        self.model.release.set()
        self.assertTrue(await MacVoice.available(self.path))
        recovered = await self.speak()
        self.assertEqual(await anext(recovered.events), AudioChunk(b"ab", 32000))

    async def test_no_retry_after_partial_audio(self) -> None:
        async def partial(reader, writer):
            await reader.readline()
            writer.write((2).to_bytes(4, "big") + b"ok")
            writer.close()

        await self.listen(partial)
        voice = await self.speak()
        self.assertEqual(await anext(voice.events), AudioChunk(b"ok", 32000))
        with self.assertRaises(VoiceUnavailable):
            await anext(voice.events)
        self.assertTrue(voice.events.closed)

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
        self.assertTrue(voice.events.closed)

    async def test_stalled_worker_times_out_and_prompts(self) -> None:
        async def hang(reader, writer):
            await reader.read()
            writer.close()

        await self.listen(hang)
        voice = await self.speak(0.08)
        with self.assertRaises(VoiceUnavailable):
            await anext(voice.events)
        self.assertTrue(voice.events.closed)

    async def test_oversize_rejected_before_reading_body(self) -> None:
        async def invalid(reader, writer):
            await reader.readline()
            writer.write((MAX_PCM + 2).to_bytes(4, "big"))
            await reader.read()
            writer.close()

        await self.listen(invalid)
        voice = await self.speak()
        with self.assertRaises(VoiceUnavailable):
            await anext(voice.events)

    async def test_real_engine_pairs_and_persona_isolation(self) -> None:
        await self.listen()
        self.model.release.set()
        base = replace(Settings.from_environ(), kurisu_tts_socket=self.path, kurisu_local_dir="")
        self.assertFalse(persona_settings(base, "xiaoman").mac_voice)
        settings = persona_settings(base, "kurisu")
        self.assertTrue(settings.mac_voice)
        self.assertNotIn("MINIMAX_API_KEY", replace(settings, minimax_key="").missing())
        with self.assertRaises(ValueError):
            Vendors(replace(settings, kurisu_local_dir="conflict"), mock=False)
        with (
            patch("agent.server.http_client", return_value=None),
            patch("agent.server.MiniMaxVoice", side_effect=AssertionError("unexpected cloud")),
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
        self.assertEqual(kurisu_delivery("ごめん。")[0], "normal")
        self.assertEqual(kurisu_delivery("なによ。")[0], "retort")
        taps = np.array([0.4, 0.3, 0.3])
        x = np.concatenate([np.zeros(4000), np.ones(1000) * 0.15])
        eq = Equalizer(taps)
        result = np.concatenate([eq.apply(a) for a in np.split(x, [2000, 4000, 4002])])
        np.testing.assert_allclose(result, Equalizer(taps).apply(x))
        self.assertEqual(len(result), 1440 + 1000)
