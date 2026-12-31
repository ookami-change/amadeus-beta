"""One Japanese line per private Unix connection, with a cold standby MiniMax pool.

Optionally exchange a ready byte before sending text. Wire format after the
handshake: bounded UTF-8 line, then big-endian length-prefixed mono s16le
32 kHz blocks. A zero length ends the line. Hangup is an interrupt in either
direction. Only the user-owned socket is forwarded by OpenSSH.
"""

from __future__ import annotations

import asyncio
import logging

from agent.streams import Channel
from agent.vendors.types import AudioChunk, TTSEvent, VoiceUnavailable
from agent.voices import Voices

MAX_LINE = 2048
MAX_PCM = 65536
HELLO = b"\0\n"
READY = b"\x06"
OFFLINE = "红莉栖的本地声线暂时离线，请唤醒 Mac 并等待连接恢复。"
log = logging.getLogger("agent.mac_tts")


class MacVoice:
    def __init__(self, path: str, backup: Voices | None, *, timeout: float = 1.5) -> None:
        self.path = path
        self.backup = backup
        self.timeout = timeout
        self.events: Channel[TTSEvent] = Channel()
        self._task: asyncio.Task[None] | None = None
        self._started = False
        self._stream: tuple[asyncio.StreamReader, asyncio.StreamWriter] | None = None
        self._failed_at: float | None = None

    async def open(self) -> None:
        # Voices.prefetch runs while waiting for speech or the next line. An
        # SSH listener can accept locally long after the Mac went to sleep.
        try:
            async with asyncio.timeout(min(self.timeout, 0.55)):
                reader, writer = await asyncio.open_unix_connection(self.path)
                try:
                    writer.write(HELLO)
                    await writer.drain()
                    if await reader.readexactly(1) != READY:
                        raise ValueError("invalid worker handshake")
                except BaseException:
                    writer.close()
                    raise
                self._stream = reader, writer
                self._failed_at = None
        except (OSError, EOFError, ValueError):
            self._failed_at = asyncio.get_running_loop().time()
            if self.backup is not None:
                self.backup.prefetch()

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
        if self._stream is not None:
            self._stream[1].close()
            self._stream = None
        self.events.close()

    async def _receive(self, text: str) -> None:
        payload = text.strip().encode()
        if not 0 < len(payload) <= MAX_LINE or b"\n" in payload:
            raise ValueError("invalid Japanese line")
        loop = asyncio.get_running_loop()
        start = loop.time()
        if self._stream and (self._stream[0].at_eof() or self._stream[0].exception()):
            self._stream[1].close()
            self._stream = None
        if self._stream is None and (self._failed_at is None or start - self._failed_at > 5):
            await self.open()
        if self._stream is None:
            raise ConnectionError("Mac handshake unavailable")
        (reader, writer), self._stream = self._stream, None
        async with asyncio.timeout(self.timeout) as deadline:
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
            if self.backup is None:
                log.warning("Mac TTS unavailable (%s), no private backup", type(exc).__name__)
                self.events.close(VoiceUnavailable(OFFLINE))
                return
            log.warning("Mac TTS unavailable (%s), using private MiniMax", type(exc).__name__)
            try:
                await self._fallback(text)
            except Exception as error:
                log.warning("Private backup failed (%s)", type(error).__name__)
                self.events.close(VoiceUnavailable(OFFLINE))
        except Exception as exc:
            self.events.close(exc)
        finally:
            self.events.close()

    async def _fallback(self, text: str) -> None:
        assert self.backup is not None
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
