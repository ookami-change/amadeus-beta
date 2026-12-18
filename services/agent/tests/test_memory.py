"""MEM-0: the store, the injected block, consolidation, the opening line."""

from __future__ import annotations

import asyncio
import json
import unittest
from datetime import datetime

from websockets.asyncio.client import connect
from websockets.asyncio.server import ServerConnection, serve

from agent import protocol as p
from agent.engine import OPENING_CUE, TurnConfig
from agent.memory.consolidate import BadReply, consolidate, parse
from agent.memory.recall import SHANGHAI, opening_instruction, remembered, since
from agent.memory.service import Memory, valid_user
from agent.memory.store import Store
from agent.server import Vendors, session
from agent.settings import Settings
from agent.vendors.mock import MockJSON, MockLLM
from tests.test_engine import Rig

U = "u-test-0001"


def at(text: str) -> float:
    return datetime.fromisoformat(text).replace(tzinfo=SHANGHAI).timestamp()


def reply(**overrides: object) -> str:
    base: dict[str, object] = {
        "summary": "店长说周五要面试，有点紧张。我让店长早点睡。",
        "mood": "有点担心店长",
        "facts_new": ["店长叫阿杰", "店长在游戏公司做策划"],
        "facts_update": [],
        "facts_forget": [],
        "todos_new": [{"text": "店长周五的面试", "due": "2026-12-18"}],
        "todos_close": [],
        "todos_forget": [],
        "previous_summary": None,
        "forgotten": None,
        "opening": {"line": "面试怎么样了？", "basis": "todo", "todo_id": "new"},
    }
    base.update(overrides)
    return json.dumps(base, ensure_ascii=False)


def finished(store: Store, session: str, said: list[str], start: str) -> None:
    store.start_session(U, session, at=at(start))
    transcript = []
    for line in said:
        transcript += [{"role": "user", "content": line}, {"role": "assistant", "content": "嗯。"}]
    store.end_session(session, transcript, at=at(start) + 600)


class StoreTests(unittest.TestCase):
    def test_write_supersede_forget_clear(self) -> None:
        store = Store(":memory:")
        old = store.add_fact(U, "店长在 A 公司")
        new = store.supersede(U, old, "店长上个月跳槽去了 B 公司")
        self.assertEqual([f.fact for f in store.facts(U)], ["店长上个月跳槽去了 B 公司"])
        history = store.facts(U, history=True)
        self.assertEqual(history[0].superseded_by, new)  # the old value is kept
        self.assertIsNotNone(history[0].superseded_at)
        self.assertTrue(store.forget_fact(U, new))
        self.assertEqual(store.facts(U, history=True), [])  # forgetting takes the history too
        store.add_fact(U, "店长喜欢猫")
        store.add_fact("someone-else", "别人的事")
        store.add_todo(U, "周五面试", "2026-12-19")
        self.assertGreater(store.clear(U), 0)
        self.assertEqual((store.facts(U), store.todos(U)), ([], []))
        self.assertEqual(len(store.facts("someone-else")), 1)

    def test_users_are_kept_apart(self) -> None:
        store = Store(":memory:")
        store.add_fact(U, "店长叫阿杰")
        self.assertEqual(store.facts("u-other-0002"), [])
        self.assertIsNone(valid_user("短"))
        self.assertIsNone(valid_user("../../etc"))
        self.assertEqual(valid_user(U), U)


class RecallTests(unittest.TestCase):
    def test_first_meeting(self) -> None:
        block = remembered(Store(":memory:"), U, now=at("2026-12-18T00:40"))
        self.assertIn("12月18日 星期五 凌晨0点40分", block)
        self.assertIn("第一次见面", block)
        self.assertNotIn("关于店长", block)
        self.assertIn("问问该怎么称呼", opening_instruction(Store(":memory:"), U, session=None))

    def test_return_visit_with_a_due_todo_and_an_overturned_fact(self) -> None:
        store = Store(":memory:")
        finished(store, "s1", ["我周五面试"], "2026-12-15T23:10")
        store.db.execute("UPDATE sessions SET summary = '店长说周五面试。', mood = '担心'")
        old = store.add_fact(U, "店长在 A 公司")
        store.supersede(U, old, "店长去了 B 公司")
        store.add_todo(U, "店长的面试", "2026-12-19")
        store.add_todo(U, "店长体检", "2026-12-17")
        block = remembered(store, U, now=at("2026-12-19T22:05"), session="s2")
        self.assertIn("上次见到店长是4天前", block)  # the 15th to the 19th
        self.assertIn("店长去了 B 公司", block)
        self.assertNotIn("A 公司", block)
        self.assertIn("上次聊的：店长说周五面试。", block)
        self.assertIn("店长的面试（就是今天）", block)
        self.assertIn("店长体检（12月17日，已经过了）", block)
        self.assertIn("离上次见面", opening_instruction(store, U, session="s2"))

    def test_since(self) -> None:
        self.assertEqual(since(120), "刚刚")
        self.assertEqual(since(3 * 3600), "3个小时前")
        self.assertEqual(since(30 * 3600), "昨天")
        self.assertEqual(since(20 * 86400), "2个星期前")
        late, early = datetime(2026, 12, 15, 23, 50), datetime(2026, 12, 18, 0, 10)
        self.assertEqual(since((early - late).total_seconds(), late, early), "3天前")
        self.assertEqual(since(1200, datetime(2026, 12, 17, 23, 55), early), "昨天")


class ConsolidateTests(unittest.TestCase):
    def test_parse_ignores_made_up_ids_and_forgetting_wins(self) -> None:
        change = parse(
            reply(
                facts_update=[{"id": 1, "fact": "新说法"}, {"id": 99, "fact": "编的"}],
                facts_forget=[1],
                todos_close=[7, 8],
            ),
            {1, 2},
            {7},
        )
        self.assertEqual(change.updated_facts, {})
        self.assertEqual(change.forget_facts, [1])
        self.assertEqual(change.close_todos, [7])
        with self.assertRaises(BadReply):
            parse("不是 JSON", set(), set())
        with self.assertRaises(BadReply):
            parse(reply(summary=""), set(), set())

    def test_a_bad_reply_is_retried_once(self) -> None:
        store = Store(":memory:")
        finished(store, "s1", ["我叫阿杰，周五面试"], "2026-12-16T23:00")
        llm = MockJSON(["{oops", reply()])
        asyncio.run(consolidate(store, llm, U, "s1"))
        self.assertEqual(len(llm.calls), 2)
        self.assertIn("店长：我叫阿杰，周五面试", llm.calls[0])
        self.assertEqual([f.fact for f in store.facts(U)], ["店长叫阿杰", "店长在游戏公司做策划"])
        todo = store.todos(U)[0]
        self.assertEqual((todo.text, todo.due), ("店长周五的面试", "2026-12-18"))
        opening = store.next_opening(U)
        assert opening is not None
        self.assertEqual((opening.line, opening.todo_id), ("面试怎么样了？", todo.id))
        row = store.session("s1")
        assert row is not None
        self.assertTrue(row.consolidated)
        self.assertEqual(row.mood, "有点担心店长")

    def test_two_bad_replies_keep_only_the_times(self) -> None:
        store = Store(":memory:")
        finished(store, "s1", ["我叫阿杰"], "2026-12-16T23:00")
        asyncio.run(consolidate(store, MockJSON(["{", "[]"]), U, "s1"))
        row = store.session("s1")
        assert row is not None
        self.assertTrue(row.consolidated)
        self.assertIsNone(row.summary)
        self.assertEqual(store.facts(U), [])
        self.assertEqual(store.unconsolidated(), [])

    def test_forget_request_deletes_the_fact(self) -> None:
        store = Store(":memory:")
        store.add_fact(U, "店长欠了朋友五万块")
        store.add_fact(U, "店长叫阿杰")
        finished(store, "s1", ["欠钱那件事你别记了，忘掉吧"], "2026-12-17T23:00")
        store.db.execute("UPDATE sessions SET summary = '店长说欠了朋友五万块。' WHERE id = 's1'")
        store.start_session(U, "s2", at=at("2026-12-18T23:00"))
        store.end_session("s2", [{"role": "user", "content": "欠钱那件事你忘掉吧"}])
        answer = reply(
            summary="店长让我忘掉欠钱的事。店长今天很累。",
            facts_new=[],
            todos_new=[],
            facts_forget=[],  # the model missed the id: the terms still catch it
            forgotten_terms=["欠钱", "欠了", "五万"],
        )
        asyncio.run(consolidate(store, MockJSON([answer]), U, "s2"))
        self.assertEqual([f.fact for f in store.facts(U, history=True)], ["店长叫阿杰"])
        summaries = [row.summary for row in store.sessions(U)]
        self.assertEqual(summaries, ["店长让我忘掉了一件事。", "店长今天很累。"])
        self.assertNotIn("五万", remembered(store, U, now=at("2026-12-19T23:00")))

    def test_an_opening_with_no_answer_is_not_consolidated(self) -> None:
        store = Store(":memory:")
        store.start_session(U, "s1")
        store.end_session(
            "s1", [{"role": "user", "content": OPENING_CUE}, {"role": "assistant", "content": "嗨"}]
        )
        llm = MockJSON()
        asyncio.run(consolidate(store, llm, U, "s1"))
        self.assertEqual(llm.calls, [])


class OpeningTests(unittest.TestCase):
    def test_she_speaks_first_and_history_marks_it(self) -> None:
        rig = Rig([], lambda ms: "")

        async def go() -> None:
            await rig.engine.start()
            att = await rig.engine.open_with("面试怎么样了？")
            assert att is not None
            await asyncio.wait_for(att.done.wait(), 3)
            await asyncio.sleep(0.05)
            await rig.engine.close()
            await rig.voices.close()

        asyncio.run(go())
        self.assertEqual(rig.llm.calls, [])  # a prepared line needs no model
        self.assertTrue(rig.sink.of(p.SpeakStart))
        self.assertEqual(
            rig.engine.history,
            [
                {"role": "user", "content": OPENING_CUE},
                {"role": "assistant", "content": "面试怎么样了？"},
            ],
        )
        report = rig.report()
        self.assertEqual((report.user_text, report.error), (OPENING_CUE, None))

    def test_talking_before_she_is_heard_drops_the_opening_cleanly(self) -> None:
        rig = Rig(
            [(0, 1000)],
            lambda ms: "我先说。" if ms > 300 else "",
            llm=MockLLM(reply="嗯。", first_token_s=0.5),
        )

        async def go() -> None:
            await rig.engine.start()
            await rig.engine.open_with(None, "（打个招呼）")
            await rig.run(3500, wait_reports=2)

        asyncio.run(go())
        reports = [r for r in rig.sink.of(p.TurnReport) if isinstance(r, p.TurnReport)]
        self.assertEqual(reports[0].error, "yielded")
        self.assertEqual(rig.llm.calls[0], "（打个招呼）")
        self.assertEqual(rig.llm.calls[-1], "我先说。")  # no cue joined to the user's words
        self.assertNotIn(OPENING_CUE, json.dumps(rig.engine.history, ensure_ascii=False))


class ServerMemoryTests(unittest.TestCase):
    def test_two_visits(self) -> None:
        async def visit(memory: Memory, vendors: Vendors) -> list[p.Message]:
            async def handler(ws: ServerConnection) -> None:
                await session(
                    ws,
                    vendors,
                    system="你是小满。",
                    history=[],
                    config=TurnConfig(),
                    log_dir=None,
                    memory=memory,
                )

            seen: list[p.Message] = []
            async with serve(handler, "127.0.0.1", 0) as server:
                port = server.sockets[0].getsockname()[1]
                async with connect(f"ws://127.0.0.1:{port}") as ws:
                    await ws.send(p.Hello(p.PROTOCOL_VERSION, "test", 16000, U).to_json())
                    while not any(isinstance(m, p.TurnReport) for m in seen):
                        frame = await asyncio.wait_for(ws.recv(), timeout=5)
                        if not isinstance(frame, bytes):
                            seen.append(p.parse(frame))
                    await ws.send(p.Bye().to_json())
            await asyncio.sleep(0.05)
            await memory.idle()
            return seen

        async def go() -> tuple[list[p.Message], list[p.Message], Store]:
            vendors = Vendors(Settings.from_environ(), mock=True)
            store = Store(":memory:")
            memory = Memory(store, MockJSON())
            first = await visit(memory, vendors)
            # The first visit had no words from the user: give consolidation something.
            row = store.sessions(U)[0]
            store.db.execute("UPDATE sessions SET consolidated = 0 WHERE id = ?", (row.id,))
            store.end_session(row.id, [*row.transcript, {"role": "user", "content": "我叫阿杰"}])
            memory.later(U, row.id)
            await memory.idle()
            second = await visit(memory, vendors)
            await vendors.close()
            return first, second, store

        first, second, store = asyncio.run(go())
        texts = [m.text for m in second if isinstance(m, p.SpeakText)]
        self.assertEqual("".join(texts), "店长，你又来啦。")  # the line prepared after visit one
        self.assertTrue(any(isinstance(m, p.SpeakStart) for m in first))
        sessions = store.sessions(U)
        self.assertEqual(len(sessions), 2)
        self.assertEqual(sessions[0].summary, "店长来坐了一会儿，我们聊了几句。")
        self.assertIsNone(store.next_opening(U))  # used


if __name__ == "__main__":
    unittest.main()
