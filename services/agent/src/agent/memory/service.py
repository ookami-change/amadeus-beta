"""MEM-0 in the server: one store, consolidation in the background, one at a time."""

from __future__ import annotations

import asyncio
import logging
import re

from agent.cast import SHOP, Address
from agent.memory.consolidate import JsonLLM, consolidate
from agent.memory.store import Store

log = logging.getLogger("agent.memory")
USER_ID = re.compile(r"[A-Za-z0-9_-]{6,64}")


def valid_user(user: str | None) -> str | None:
    return user if user is not None and USER_ID.fullmatch(user) else None


class Memory:
    def __init__(self, store: Store, llm: JsonLLM, address: Address = SHOP) -> None:
        self.store = store
        self.llm = llm
        self.address = address
        self._lock = asyncio.Lock()
        self._tasks: set[asyncio.Task[None]] = set()

    def later(self, user: str, session: str) -> None:
        """Consolidate after the session, off the live path."""
        task = asyncio.create_task(self._run(user, session))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def recover(self) -> None:
        """Sessions a restart cut off before consolidation."""
        for user, session in self.store.unconsolidated():
            self.later(user, session)

    async def _run(self, user: str, session: str) -> None:
        async with self._lock:  # one at a time: each reads what the last one wrote
            try:
                await consolidate(self.store, self.llm, user, session, self.address)
            except Exception:
                log.exception("consolidation of %s failed", session)

    async def idle(self) -> None:
        while self._tasks:
            await asyncio.wait(set(self._tasks))

    async def close(self, timeout: float = 90.0) -> None:
        if self._tasks:
            await asyncio.wait(set(self._tasks), timeout=timeout)
        aclose = getattr(self.llm, "aclose", None)
        if aclose is not None:
            await aclose()
        self.store.close()
