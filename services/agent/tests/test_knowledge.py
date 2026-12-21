"""KB-0: persona manifest (what she calls the user) and the knowledge base."""

from __future__ import annotations

import asyncio
import time
import unittest

from websockets.asyncio.client import connect
from websockets.asyncio.server import ServerConnection, serve

from agent import cast
from agent import protocol as p
from agent.engine import TurnConfig
from agent.knowledge import (
    PICK_CHARS,
    PICK_MAX,
    Knowledge,
    KnowledgeError,
    context,
    load_knowledge,
    parse,
)
from agent.memory.consolidate import instructions, transcript_text
from agent.memory.recall import opening_instruction, remembered
from agent.memory.service import Memory
from agent.memory.store import Store
from agent.server import Vendors, session
from agent.settings import Settings
from agent.vendors.mock import MockJSON, MockLLM
from tests.test_engine import Rig

U = "u-test-kb-0001"
TINY = """# 测试
# 常驻
你是测试角色。
# 条目
## 生日
关键词：你生日、几岁
来源：原作
你生于七月。
## 爸爸
关键词：你爸、你父亲
来源：原作
你父亲是物理学家。
## 睡眠
关键词：熬夜、睡不着
来源：常识
睡眠帮助记忆巩固。
"""


def kurisu() -> Knowledge:
    knowledge = load_knowledge("kurisu")
    assert knowledge is not None
    return knowledge


class ParseTests(unittest.TestCase):
    def test_kurisu_file(self) -> None:
        knowledge = kurisu()
        self.assertLessEqual(len(knowledge.always), 300)
        self.assertGreaterEqual(len(knowledge.entries), 40)
        self.assertIn("2010", knowledge.always)

    def test_personas_without_a_file_have_none(self) -> None:
        self.assertIsNone(load_knowledge("kelaode"))
        self.assertIsNone(cast.load("xiaoman").knowledge)

    def test_mistakes_name_the_entry(self) -> None:
        cases = {
            TINY.replace("关键词：熬夜、睡不着", "关键词：熬夜、你爸"): "你爸",
            TINY.replace("关键词：熬夜、睡不着", "关键词：熬夜、困"): "太短",
            TINY.replace("来源：常识", "来源：听说"): "睡眠",
            TINY.replace("睡眠帮助记忆巩固。", "长" * 151): "睡眠",
            TINY.replace("你是测试角色。", "长" * 301): "常驻",
            TINY.replace("# 常驻", "# 别的"): "常驻",
        }
        for source, needle in cases.items():
            with self.assertRaises(KnowledgeError) as caught:
                parse(source)
            self.assertIn(needle, str(caught.exception))


class PickTests(unittest.TestCase):
    def test_what_a_line_brings_up(self) -> None:
        knowledge = kurisu()

        def titles(text: str, previous: str = "") -> list[str]:
            return [entry.title for entry in knowledge.pick(text, previous)]

        self.assertEqual(titles("你生日是哪天？"), ["生日和年龄"])
        self.assertEqual(titles("你爸是做什么的"), ["父亲"])
        self.assertEqual(titles("人真的只用了百分之十的大脑吗"), ["只用了百分之十"])
        self.assertEqual(titles("我爸今天又骂我了"), [])  # the user's father, not hers
        self.assertEqual(titles("你好，今天好冷"), [])
        self.assertEqual(titles("AI 有意识吗"), titles("ai有意识吗"))  # case and spaces
        self.assertEqual(titles("那后来呢", previous="你爸是做什么的"), ["父亲"])

    def test_what_a_line_brings_up_with_many_entries(self) -> None:
        """KB-1: with more entries, words are shared (生日, 血型, 你爸, AI); the entry asked
        about most specifically goes first, the other still comes second."""
        knowledge = kurisu()

        def titles(text: str) -> list[str]:
            return [entry.title for entry in knowledge.pick(text)]

        self.assertEqual(titles("生日悖论是什么"), ["生日悖论", "生日和年龄"])
        self.assertEqual(titles("血型能决定性格吗"), ["血型性格", "身高和血型"])
        self.assertEqual(titles("你爸对你怎么样"), ["小时候和父亲", "父亲"])
        self.assertEqual(titles("你爸研究什么"), ["父亲的研究", "研究所和工作"])
        self.assertEqual(titles("人工智能什么时候超过人"), ["人工智能离人有多远", "Amadeus 是什么"])
        self.assertEqual(titles("你会死吗"), ["会不会被关掉"])
        self.assertEqual(titles("多巴胺是快乐激素吗"), ["多巴胺"])
        for line in ("今天好热啊", "我刚吃完饭", "我在喝可乐", "晚安"):
            self.assertEqual(titles(line), [], line)

    def test_the_more_specific_keyword_goes_first(self) -> None:
        paradox = (
            "## 生日悖论\n关键词：生日悖论\n来源：常识\n二十三人里可能两人生日相同。\n## 爸爸\n"
        )
        knowledge = parse(
            TINY.replace("关键词：你生日、几岁", "关键词：生日、几岁").replace("## 爸爸\n", paradox)
        )
        self.assertEqual([e.title for e in knowledge.pick("生日悖论")], ["生日悖论", "生日"])
        self.assertEqual([e.title for e in knowledge.pick("你生日是哪天")], ["生日"])

    def test_at_most_two_entries_and_the_char_budget(self) -> None:
        knowledge = kurisu()
        line = "你生日几岁，你爸，你的工作，你喜欢喝什么，做饭，熬夜，光速，量子"
        picked = knowledge.pick(line)
        self.assertEqual(len(picked), PICK_MAX)
        self.assertLessEqual(sum(len(e.text) for e in picked), PICK_CHARS)

    def test_this_line_beats_the_last_one(self) -> None:
        knowledge = parse(TINY)
        picked = knowledge.pick("我老熬夜", previous="你生日是哪天")
        self.assertEqual([e.title for e in picked], ["睡眠", "生日"])

    def test_context(self) -> None:
        knowledge = parse(TINY)
        self.assertIsNone(context([]))
        text = context(knowledge.pick("你爸呢"))
        assert text is not None
        self.assertIn("你父亲是物理学家。", text)
        self.assertTrue(text.startswith("你此刻想得起来的"))

    def test_fast_enough_for_the_live_path(self) -> None:
        knowledge = kurisu()
        line = "我最近总是熬夜，你说人真的只用了百分之十的大脑吗？"
        start = time.perf_counter()
        for _ in range(1000):
            knowledge.pick(line, "你生日是哪天")
        self.assertLess((time.perf_counter() - start) / 1000, 0.001)


class PersonaTests(unittest.TestCase):
    def test_kurisu_system_carries_the_always_part_after_the_persona(self) -> None:
        persona = cast.load("kurisu")
        self.assertTrue(persona.system.startswith(persona.text.split("{")[0]))
        self.assertIn("# 关于你自己", persona.system)
        without = cast.load("kurisu", knowledge=False).system
        self.assertNotIn("# 关于你自己", without)
        self.assertTrue(persona.system.startswith(without.rstrip()))
        self.assertNotIn("# 关于你自己", cast.load("kelaode").system)

    def test_what_she_calls_the_user(self) -> None:
        self.assertEqual(cast.load("kelaode").address, cast.SHOP)
        self.assertEqual(cast.load("xiaoman").address.who, "店长")
        address = cast.load("kurisu").address
        self.assertEqual((address.who, address.cue), ("对方", "（对方连上了）"))
        self.assertTrue(cast.is_cue(address.cue) and cast.is_cue(cast.SHOP.cue))
        self.assertFalse(cast.is_cue("我叫阿杰"))

    def test_no_shop_words_in_kurisu_memory(self) -> None:
        address = cast.load("kurisu").address
        store = Store(":memory:")
        now = time.time()
        first = remembered(store, U, now=now, address=address)
        ask = opening_instruction(store, U, session=None, address=address)
        store.start_session(U, "s1", at=now - 86400)
        store.end_session("s1", [{"role": "user", "content": address.cue}], at=now - 86000)
        store.add_fact(U, "对方叫阿杰")
        again = remembered(store, U, now=now, address=address)
        prompt = instructions(address)
        said = transcript_text(
            [{"role": "user", "content": address.cue}, {"role": "user", "content": "我叫阿杰"}],
            address.who,
        )
        for text in (first, ask, again, prompt, said):
            self.assertNotIn("店长", text)
        self.assertIn("关于对方：", again)
        self.assertEqual(said, "（对方进门）\n对方：我叫阿杰")
        self.assertTrue(ask.startswith("（对方连上了。"))
        self.assertNotIn("{who}", prompt + instructions())
        self.assertIn("店长", instructions())  # the coffee shop keeps its words


class EngineKnowledgeTests(unittest.TestCase):
    def test_each_launch_gets_what_its_text_brings_up(self) -> None:
        rig = Rig(
            [(0, 1000)],
            lambda ms: "你生日" if ms < 700 else "你生日是哪天？",
            llm=MockLLM(reply="七月二十五日。"),
        )
        knowledge = kurisu()
        rig.engine.knowledge = knowledge
        asyncio.run(rig.run(3500))
        self.assertTrue(rig.llm.calls)
        for user, sent in zip(rig.llm.calls, rig.llm.contexts, strict=True):
            self.assertEqual(sent, context(knowledge.pick(user)))
        self.assertIn("1992 年 7 月 25 日", rig.llm.contexts[-1] or "")
        self.assertEqual(rig.llm.systems[-1], "你是克劳德。")  # the cached prefix is untouched

    def test_no_knowledge_no_context(self) -> None:
        rig = Rig([(0, 1000)], lambda ms: "你生日是哪天？" if ms > 300 else "")
        asyncio.run(rig.run(3500))
        self.assertTrue(rig.llm.calls)
        self.assertEqual(set(rig.llm.contexts), {None})

    def test_the_opening_turn_recalls_nothing(self) -> None:
        rig = Rig([], lambda ms: "")
        rig.engine.knowledge = kurisu()

        async def go() -> None:
            await rig.engine.start()
            att = await rig.engine.open_with(
                None, "（你生日快到了吧，打个招呼）", cue="（对方连上了）"
            )
            assert att is not None
            await asyncio.wait_for(att.done.wait(), 3)
            await asyncio.sleep(0.05)
            await rig.engine.close()
            await rig.voices.close()

        asyncio.run(go())
        self.assertEqual(rig.llm.contexts, [None])
        self.assertEqual(rig.engine.history[0], {"role": "user", "content": "（对方连上了）"})
        self.assertEqual(rig.report().user_text, "（对方连上了）")


class ServerAddressTests(unittest.TestCase):
    def test_kurisu_first_visit_uses_her_words(self) -> None:
        persona = cast.load("kurisu")

        async def go() -> tuple[Store, list[str]]:
            vendors = Vendors(Settings.from_environ(), mock=True)
            store = Store(":memory:")
            memory = Memory(store, MockJSON(), persona.address)

            async def handler(ws: ServerConnection) -> None:
                await session(
                    ws,
                    vendors,
                    system=persona.system,
                    history=[],
                    config=TurnConfig(),
                    log_dir=None,
                    memory=memory,
                    address=persona.address,
                    knowledge=persona.knowledge,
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
            llm = vendors.llm
            assert isinstance(llm, MockLLM)
            await vendors.close()
            return store, llm.calls

        store, calls = asyncio.run(go())
        self.assertTrue(calls[0].startswith("（对方连上了。"))
        self.assertNotIn("店长", calls[0])
        transcript = store.sessions(U)[0].transcript
        self.assertEqual(transcript[0], {"role": "user", "content": "（对方连上了）"})


if __name__ == "__main__":
    unittest.main()
