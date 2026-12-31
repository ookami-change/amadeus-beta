"""Offline Apple Silicon worker. No TCP listener and no vendor credentials."""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
import time
from pathlib import Path

from agent.vendors.tts_local import LocalModel, LocalVoice
from agent.vendors.tts_mac import HELLO, MAX_LINE, MAX_PCM, PING, READY
from agent.vendors.types import AudioChunk

log = logging.getLogger("amadeus.mac")


class Worker:
    def __init__(self, model: LocalModel) -> None:
        self.model = model
        self._gpu = asyncio.Lock()
        self._last_use = time.monotonic()
        self._warmup: asyncio.Task[None] | None = None

    async def _prime(self) -> None:
        """Wake the GPU after a long idle. A real line always has priority."""
        voice = LocalVoice(self.model)
        try:
            await voice.say("はい。")
            async for _ in voice.events:
                pass
        except Exception as exc:
            log.warning("idle warmup failed (%s)", type(exc).__name__)
        finally:
            await voice.close()

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            async with asyncio.timeout(2):
                raw = await reader.readuntil(b"\n")
            if raw in (HELLO, PING):
                writer.write(READY)
                await writer.drain()
                if raw == PING:
                    return
                if time.monotonic() - self._last_use > 90 and not self._gpu.locked():
                    self._last_use = time.monotonic()
                    self._warmup = asyncio.create_task(self._prime())
                async with asyncio.timeout(55):
                    raw = await reader.readuntil(b"\n")
            text = raw.decode().strip()
            if not text or len(raw) > MAX_LINE + 1:
                return
            # A client closes its own connection to interrupt. Detect this even
            # during the first GPU pass, before there is anything to write.
            async with asyncio.timeout(32):
                send = asyncio.create_task(self._stream(text, writer))
                watch = asyncio.create_task(reader.read(1))
                try:
                    done, _ = await asyncio.wait([send, watch], return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        task.result()
                finally:
                    send.cancel()
                    watch.cancel()
                    await asyncio.gather(send, watch, return_exceptions=True)
        except (OSError, EOFError, UnicodeError, asyncio.LimitOverrunError):
            pass
        except Exception as exc:
            log.error("synthesis failed (%s)", type(exc).__name__)
        finally:
            writer.close()

    async def _stream(self, text: str, writer: asyncio.StreamWriter) -> None:
        async with asyncio.timeout(0.4):
            await self._gpu.acquire()
        voice = LocalVoice(self.model)
        try:
            if self._warmup is not None:
                self._warmup.cancel()
                await asyncio.gather(self._warmup, return_exceptions=True)
                self._warmup = None
            self._last_use = time.monotonic()
            await voice.say(text)
            async for event in voice.events:
                if not isinstance(event, AudioChunk) or event.sample_rate != 32000:
                    raise ValueError("expected 32 kHz audio")
                for pos in range(0, len(event.pcm), MAX_PCM):
                    block = event.pcm[pos : pos + MAX_PCM]
                    writer.write(len(block).to_bytes(4, "big") + block)
                    await writer.drain()
            writer.write(bytes(4))
            await writer.drain()
        finally:
            self._gpu.release()
            await voice.close()


async def serve(directory: Path, path: Path) -> None:
    os.umask(0o077)
    if path.parent.stat().st_mode & 0o077:
        raise ValueError("use a private socket directory (0700)")
    if not (directory / "profile.json").is_file():
        raise FileNotFoundError("a verified voice profile is required")
    model = LocalModel(str(directory))
    try:
        await model.warm()
        worker = Worker(model)
        async with await asyncio.start_unix_server(
            worker.handle, path=path, limit=MAX_LINE
        ) as server:
            log.info("Kurisu ready (MLX, normal + retort, 32 kHz)")
            await server.serve_forever()
    finally:
        await model.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("socket", type=Path)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    asyncio.run(serve(args.directory, args.socket))
