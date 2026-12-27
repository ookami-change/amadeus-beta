"""How much she says (owner, 2026-12-20): three lengths, chosen in hello, changed mid-session."""

from __future__ import annotations

import asyncio
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from websockets.asyncio.client import connect
from websockets.asyncio.server import ServerConnection, serve

from agent import cast
from agent import protocol as p
from agent.engine import TurnConfig
from agent.server import Vendors, session
from agent.settings import Settings
from agent.vendors.mock import MockLLM
from tests.test_server import tone


class PromptTests(unittest.TestCase):
    def test_every_persona_at_every_length(self) -> None:
        marks = {"concise": "最多三句", "balanced": "一般说两三句", "talkative": "三到五句"}
        for name in cast.names():
            persona = cast.load(name)
            prompts = {v: persona.prompt(v) for v in marks}
            self.assertEqual(len(set(prompts.values())), 3, name)
            for verbosity, text in prompts.items():
                self.assertNotIn("{", text, f"{name} {verbosity}")
                self.assertIn(marks[verbosity], text, f"{name} {verbosity}")
            self.assertEqual(persona.system, prompts["concise"])

    def test_a_reminder_next_to_each_reply_except_at_concise(self) -> None:
        kurisu = cast.load("kurisu")
        self.assertIsNone(kurisu.reminder("concise"))
        self.assertIn("对方看不到", kurisu.reminder("balanced") or "")
        self.assertIn("一百字上下", kurisu.reminder("talkative") or "")

    def test_her_word_for_the_user(self) -> None:
        kurisu = cast.load("kurisu").prompt("balanced")
        self.assertIn("先接住对方的话", kurisu)
        self.assertIn("先接住店长的话", cast.load("xiaoman").prompt("balanced"))


class SessionTests(unittest.TestCase):
    def test_hello_picks_the_length_and_settings_change_it(self) -> None:
        persona = cast.load("kurisu")

        async def go(log_dir: Path) -> tuple[list[str], list[str | None]]:
            vendors = Vendors(Settings.from_environ(), mock=True)

            async def handler(ws: ServerConnection) -> None:
                await session(
                    ws,
                    vendors,
                    system="unused",
                    history=[],
                    config=TurnConfig(),
                    log_dir=log_dir,
                    prompts=persona.prompt,
                    reminders=persona.reminder,
                )

            async def turn(ws: object) -> None:
                audio = tone(800) + b"\x00\x00" * 16 * 2500
                for offset in range(0, len(audio), 640):
                    await ws.send(bytes([p.MIC_TAG]) + audio[offset : offset + 640])  # type: ignore[attr-defined]
                    await asyncio.sleep(0.002)
                seen: list[p.Message] = []
                while not any(isinstance(m, p.TurnReport) for m in seen):
                    frame = await asyncio.wait_for(ws.recv(), timeout=5)  # type: ignore[attr-defined]
                    if not isinstance(frame, bytes):
                        seen.append(p.parse(frame))

            async with serve(handler, "127.0.0.1", 0) as server:
                port = server.sockets[0].getsockname()[1]
                async with connect(f"ws://127.0.0.1:{port}") as ws:
                    hello = p.Hello(p.PROTOCOL_VERSION, "test", 16000, None, "talkative")
                    await ws.send(hello.to_json())
                    await ws.recv()
                    await turn(ws)
                    await ws.send(p.Settings("concise").to_json())
                    await ws.send(p.Stall(1, 1240.0, 310.5, 9000.0).to_json())
                    await turn(ws)
                    await ws.send(p.Bye().to_json())
            llm = vendors.llm
            assert isinstance(llm, MockLLM)
            await vendors.close()
            return llm.systems, llm.contexts

        with TemporaryDirectory() as tmp:
            systems, contexts = asyncio.run(go(Path(tmp)))
            rows = [
                json.loads(line)
                for log in Path(tmp).glob("*.jsonl")
                for line in log.read_text(encoding="utf-8").splitlines()
            ]
        self.assertIn("三到五句", systems[0])
        self.assertIn("最多三句", systems[-1])
        self.assertIn("一百字上下", contexts[0] or "")
        self.assertIsNone(contexts[-1])
        kinds = [r["type"] for r in rows]
        self.assertIn("settings", kinds)
        stall = next(r for r in rows if r["type"] == "stall")
        self.assertEqual((stall["played_ms"], stall["stall_ms"]), (1240.0, 310.5))

    def test_hello_with_expressions_asks_for_the_cue(self) -> None:
        persona = cast.load("kurisu")

        async def go() -> tuple[list[str], list[str | None], list[p.Message]]:
            vendors = Vendors(Settings.from_environ(), mock=True)

            async def handler(ws: ServerConnection) -> None:
                await session(
                    ws,
                    vendors,
                    system="unused",
                    history=[],
                    config=TurnConfig(),
                    log_dir=None,
                    prompts=persona.prompt,
                    reminders=persona.reminder,
                )

            seen: list[p.Message] = []
            async with serve(handler, "127.0.0.1", 0) as server:
                port = server.sockets[0].getsockname()[1]
                async with connect(f"ws://127.0.0.1:{port}") as ws:
                    hello = p.Hello(p.PROTOCOL_VERSION, "test", 16000, None, "concise", True)
                    await ws.send(hello.to_json())
                    await ws.recv()
                    audio = tone(800) + b"\x00\x00" * 16 * 2500
                    for offset in range(0, len(audio), 640):
                        await ws.send(bytes([p.MIC_TAG]) + audio[offset : offset + 640])
                        await asyncio.sleep(0.002)
                    while not any(isinstance(m, p.TurnReport) for m in seen):
                        frame = await asyncio.wait_for(ws.recv(), timeout=5)
                        if not isinstance(frame, bytes):
                            seen.append(p.parse(frame))
                    await ws.send(p.Bye().to_json())
            llm = vendors.llm
            assert isinstance(llm, MockLLM)
            await vendors.close()
            return llm.systems, llm.contexts, seen

        systems, contexts, _seen = asyncio.run(go())
        self.assertIn("表情标记", systems[0])
        self.assertIn("慌忙否认", systems[0])
        self.assertIn("表情标记", contexts[0] or "")

    def test_without_prompts_the_system_stands(self) -> None:
        self.assertEqual(p.Hello(p.PROTOCOL_VERSION, "t", 16000, None).verbosity, None)


if __name__ == "__main__":
    unittest.main()
