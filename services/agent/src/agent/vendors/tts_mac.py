"""One Japanese line per private Unix connection, with a cold standby MiniMax pool.

Wire format: bounded UTF-8 line, then big-endian length-prefixed mono s16le
32 kHz blocks. A zero length ends the line. Hangup is an interrupt in either
direction. Only the user-owned socket is forwarded by OpenSSH.
"""

from __future__ import annotations

import asyncio
import logging

from agent.streams import Channel
from agent.vendors.types import AudioChunk, TTSEvent
from agent.voices import Voices

MAX_LINE = 2048
MAX_PCM = 65536
log = logging.getLogger("agent.mac_tts")


class MacVoice:
    def __init__(self, path: str, backup: Voices, *, timeout: float = 1.5) -> None:
        self.path = path
        self.backup = backup
        self.timeout = timeout
        self.events: Channel[TTSEvent] = Channel()
        self._task: asyncio.Task[None] | None = None
        self._started = False

    async def open(self) -> None:
        pass  # Connect only when the engine releases a phrase, never for idle spares.

    async def say(self, text: str) -> None:
        if self._task is not None:
            raise RuntimeError("only one Japanese line per task")
        self._task = asyncio.create_task(self._run(text))

    async def finish(self) -> None:
        if self._task is None:
            self.events.close()

    async def close(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
        self.events.close()

    async def _receive(self, text: str) -> None:
        payload = text.strip().encode()
        if not 0 < len(payload) <= MAX_LINE or b"\n" in payload:
            raise ValueError("invalid Japanese line")
        loop = asyncio.get_running_loop()
        start = loop.time()
        async with asyncio.timeout(self.timeout) as deadline:
            reader, writer = await asyncio.open_unix_connection(self.path)
            try:
                writer.write(payload + b"\n")
                await writer.drain()
                while True:
                    size = int.from_bytes(await reader.readexactly(4), "big")
                    if not size and self._started:
                        return
                    if not 0 < size <= MAX_PCM or size % 2:
                        raise ValueError("bad Mac PCM block")
                    pcm = await reader.readexactly(size)
                    if not self._started:
                        log.info("Mac TTS first PCM %.0f ms", (loop.time() - start) * 1000)
                        self._started = True
                    self.events.put(AudioChunk(pcm, 32000))
                    deadline.reschedule(loop.time() + self.timeout)
            finally:
                writer.close()

    async def _run(self, text: str) -> None:
        try:
            await self._receive(text)
        except (OSError, EOFError, ValueError) as exc:
            if self._started:
                # Her first words are already playing. Never replay them in a second voice.
                log.warning("Mac TTS interrupted after PCM (%s)", type(exc).__name__)
                return
            log.warning("Mac TTS unavailable (%s), using MiniMax", type(exc).__name__)
            try:
                await self._fallback(text)
            except Exception as error:
                self.events.close(error)
        except Exception as exc:
            self.events.close(exc)
        finally:
            self.events.close()

    async def _fallback(self, text: str) -> None:
        voice, _ = await self.backup.take()
        spoke = False
        try:
            await self.backup.request()
            spoke = True
            await voice.say(text)
            await voice.finish()
            async for event in voice.events:
                self.events.put(event)
        finally:
            await self.backup.give_back(voice, spoke=spoke)
