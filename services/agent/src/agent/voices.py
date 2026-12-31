"""Synthesizer sockets (R6b's warm socket, made long-lived; the server shares one pool).

One socket is kept open and handed to whichever attempt reaches its first
clause. An attempt cancelled before it spoke gives the socket back; one that
spoke closes it, and the next one is opened in the background. A socket that
has idled too long is replaced, since the vendor drops it (MiniMax: about 120 s
without a message). That holds for the one opened in the background too: until
2026-12-19 it was handed out however old it was, so the first line of a session
that began minutes after the last one (her opening) went to a dead socket and
she said nothing.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Callable

from agent.ratelimit import RateGate
from agent.vendors.types import Voice, redact, retryable

MAX_IDLE_S = 50.0


class Voices:
    def __init__(
        self,
        make: Callable[[], Voice],
        gate: RateGate,
        *,
        clock: Callable[[], float] = time.monotonic,
        attempts: int = 3,
        backoff_s: float = 1.0,
        max_idle_s: float = MAX_IDLE_S,
    ) -> None:
        self._make = make
        self._gate = gate
        self._clock = clock
        self._attempts = attempts
        self._backoff_s = backoff_s
        self._max_idle_s = max_idle_s
        self._spare: tuple[Voice, float] | None = None
        self._pending: asyncio.Task[Voice] | None = None
        self._pending_ready: float | None = None
        """When the background open finished; None while it runs."""
        self.opened = 0
        self.retries: list[str] = []

    async def _open(self) -> Voice:
        for attempt in range(1, self._attempts + 1):
            await self._gate.acquire()
            voice = self._make()
            try:
                await voice.open()
            except Exception as exc:
                await _quiet_close(voice)
                error = redact(str(exc))
                if attempt == self._attempts or not retryable(error):
                    raise
                self.retries.append(error)
                await asyncio.sleep(self._backoff_s * 2 ** (attempt - 1))
                continue
            self.opened += 1
            return voice
        raise AssertionError("unreachable")

    async def request(self) -> float:
        """One synthesis request (``task_continue``) against the same quota as an open."""
        return await self._gate.acquire()

    def prefetch(self) -> None:
        """Open a spare in the background if there is none."""
        if self._spare is None and self._pending is None:
            self._pending_ready = None
            task = asyncio.create_task(self._open())
            task.add_done_callback(lambda done: self._ready(done))
            self._pending = task

    def _ready(self, task: asyncio.Task[Voice]) -> None:
        if task is self._pending:
            self._pending_ready = self._clock()

    async def _drop_stale_pending(self) -> None:
        pending, ready = self._pending, self._pending_ready
        if pending is None or ready is None or self._clock() - ready <= self._max_idle_s:
            return
        self._pending, self._pending_ready = None, None
        try:
            await _quiet_close(pending.result())
        except BaseException:
            pass

    async def refresh(self) -> None:
        """Replace a spare that has idled too long. Called when the user starts talking."""
        if self._spare is not None and self._clock() - self._spare[1] > self._max_idle_s:
            voice, _ = self._spare
            self._spare = None
            await _quiet_close(voice)
        await self._drop_stale_pending()
        self.prefetch()

    async def take(self) -> tuple[Voice, str]:
        """A ready socket and how it was obtained: ``warm``, ``prefetched`` or ``new``."""
        if self._spare is not None:
            voice, since = self._spare
            self._spare = None
            if self._clock() - since <= self._max_idle_s:
                return voice, "warm"
            await _quiet_close(voice)
        await self._drop_stale_pending()
        if self._pending is not None:
            pending, self._pending = self._pending, None
            self._pending_ready = None
            try:
                return await pending, "prefetched"
            except Exception:
                pass  # fall through to a fresh open, which retries
        return await self._open(), "new"

    async def give_back(self, voice: Voice | None, *, spoke: bool) -> None:
        if voice is None:
            return
        if not spoke and self._spare is None:
            self._spare = (voice, self._clock())
            return
        await _quiet_close(voice)
        self.prefetch()

    async def close(self) -> None:
        pending, self._pending = self._pending, None
        self._pending_ready = None
        if pending is not None:
            pending.cancel()
            try:
                await _quiet_close(await pending)
            except BaseException:
                pass
        if self._spare is not None:
            await _quiet_close(self._spare[0])
            self._spare = None


async def _quiet_close(voice: Voice) -> None:
    try:
        await voice.close()
    except Exception:
        pass
