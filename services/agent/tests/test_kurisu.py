"""Kurisu speech, live captions and persona isolation. No real audio or credentials."""

import asyncio
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from agent import bilingual, cast
from agent import protocol as p
from agent.engine import TurnConfig
from agent.memory.service import Memory
from agent.memory.store import Store
from agent.server import _open, persona_settings
from agent.settings import Settings
from agent.text import ends_with_connector, is_backchannel
from agent.vendors.mock import MockJSON, MockLLM
from tests.test_engine import Rig

PAIR = "稍等。|待って。\n你确定吗？|本当なの？"


class BilingualTests(unittest.TestCase):
    def test_fragmentation(self) -> None:
        expected = [
            bilingual.Line("稍等。", "待って。"),
            bilingual.Line("你确定吗？", "本当なの？"),
        ]
        for i in range(len(PAIR) + 1):
            parser = bilingual.Lines()
            self.assertEqual(parser.push(PAIR[:i]) + parser.push(PAIR[i:]), expected)
            self.assertIsNone(parser.flush())
        parser = bilingual.Lines()
        self.assertEqual(parser.push("中文：稍等。｜日本語：待って。"), expected[:1])
        self.assertEqual(parser.push("嗯|うん"), [])
        self.assertEqual(parser.flush(), bilingual.Line("嗯", "うん"))

    def test_multi_sentence_line_and_previous_replies(self) -> None:
        line = "中文：温度计？它有误差吗？|日语：温度計？それ、誤差ある？"
        parser = bilingual.Lines()
        paired = [item for c in line + "\n" for item in parser.push(c)]
        self.assertEqual(
            paired, [bilingual.Line("温度计？它有误差吗？", "温度計？それ、誤差ある？")]
        )
        spoken = paired[0].spoken
        history = [
            {"role": "user", "content": spoken},
            {"role": "assistant", "content": spoken},
            {"role": "assistant", "content": "温度計？…"},
        ]
        prompt = bilingual.for_prompt(history, {spoken: bilingual.script(paired)})
        self.assertEqual(prompt[0], history[0])
        self.assertEqual(prompt[1]["content"], line)
        self.assertEqual(prompt[2], history[2])
        self.assertEqual(history[1]["content"], spoken)
        self.assertIsNotNone(bilingual.parse_line("7月25日。|7月25日。"))

    def test_never_voice_labels_or_missing_pairs(self) -> None:
        for raw in ("中文|你好吗", "そうだね", "|はい", "你|我|はい", "(breath)|うん", "你好"):
            self.assertIsNone(bilingual.parse_line(raw))
        self.assertEqual(bilingual.parse_line("はい|好的。"), bilingual.Line("好的。", "はい"))
        self.assertEqual(
            bilingual.parse_line("（笑）稍等。|(sighs)待って。"),
            bilingual.Line("稍等。", "待って。"),
        )

    def test_japanese_backchannel_and_pause(self) -> None:
        self.assertTrue(is_backchannel("うん、うん。", japanese=True))
        self.assertFalse(is_backchannel("うん、待って", japanese=True))
        self.assertTrue(ends_with_connector("それから、", japanese=True))
        self.assertFalse(ends_with_connector("それから、"))
        self.assertFalse(is_backchannel("うん"))

    def test_profiles_do_not_leak(self) -> None:
        base = replace(
            Settings.from_environ(), kurisu_voice_id="test_kurisu", kurisu_local_dir="local"
        )
        kurisu = persona_settings(base, "kurisu")
        self.assertEqual(kurisu.speech_language, "Japanese")
        self.assertTrue(kurisu.local_voice)
        self.assertEqual(kurisu.minimax_voice, "test_kurisu")
        for name in ("kelaode", "xiaoman"):
            other = persona_settings(base, name)
            self.assertEqual(other.speech_language, "Chinese")
            self.assertFalse(other.local_voice)
            self.assertNotEqual(other.minimax_voice, "test_kurisu")
            self.assertIsNone(cast.load(name).style)

    def test_machine_voice_id_only_affects_kurisu(self) -> None:
        base = replace(Settings.from_environ(), kurisu_voice_id="", kurisu_local_dir="")
        with TemporaryDirectory() as tmp, patch("agent.server.AGENT_ROOT", Path(tmp)):
            voice = Path(tmp) / "models" / "kurisu" / "voice-id"
            self.assertEqual(
                persona_settings(base, "kurisu").minimax_voice, "Japanese_IntellectualSenior"
            )
            voice.parent.mkdir(parents=True)
            voice.write_text("PrivateTestVoice\n")
            self.assertEqual(persona_settings(base, "kurisu").minimax_voice, "PrivateTestVoice")
            self.assertNotEqual(persona_settings(base, "xiaoman").minimax_voice, "PrivateTestVoice")
            custom = replace(base, kurisu_voice_id="EnvironmentTest")
            self.assertEqual(persona_settings(custom, "kurisu").minimax_voice, "EnvironmentTest")

    def test_all_examples_survive_streaming_in_both_languages(self) -> None:
        style = cast.load("kurisu").style
        assert style is not None
        for scene in style.scenes:
            for line in scene.examples:
                with self.subTest(scene=scene.name, text=line.spoken):
                    raw = bilingual.script([line]) + "\n"
                    parser = bilingual.Lines()
                    self.assertEqual([p for char in raw for p in parser.push(char)], [line])

    def test_scene_selection(self) -> None:
        kurisu = cast.load("kurisu")
        style = kurisu.style
        assert style is not None and kurisu.knowledge is not None
        self.assertGreaterEqual(len(style.scenes), 100)
        self.assertIn("被叫助手", style.pick("助手你好") or "")
        self.assertIn("被叫助手", style.pick("それで？", "助手") or "")
        self.assertIn("熬夜", style.pick("昨日、徹夜したよ", "助手") or "")
        self.assertIsNone(style.pick("西瓜", "助手"))
        self.assertEqual(kurisu.knowledge.pick("誕生日はいつ？")[0].title, "生日和年龄")


class JapaneseEngineTests(unittest.IsolatedAsyncioTestCase):
    async def test_early_launch_rechecks_text_before_synthesis_and_holds_audio(self) -> None:
        rig = Rig(
            [(0, 600)],
            lambda ms: "明天" if ms < 1000 else "明天不去。",
            llm=MockLLM(reply="知道了。|わかった。"),
            config=TurnConfig(launch_ms=220, synth_lead_ms=850),
        )
        rig.engine.japanese = True
        await rig.run(2900)
        report = rig.report()
        self.assertIsNone(report.error)
        self.assertEqual(rig.llm.calls, ["明天", "明天不去。"])
        self.assertEqual([v.said for v in rig.made if v.said], [["わかった。"]])
        self.assertLess(report.launch_ms, report.commit_ms - 700)
        self.assertGreaterEqual(report.speak_ms, report.commit_ms)

    async def test_changed_partial_during_held_audio_corrected_before_commit(self) -> None:
        rig = Rig(
            [(0, 600)],
            lambda ms: "明天" if ms < 1300 else "明天不去。",
            llm=MockLLM(reply="知道了。|わかった。"),
            config=TurnConfig(launch_ms=220, synth_lead_ms=850),
        )
        rig.engine.japanese = True
        await rig.run(2900)
        report = rig.report()
        self.assertIsNone(report.error)
        self.assertEqual(rig.llm.calls, ["明天", "明天不去。"])
        self.assertEqual(report.restarts, 1)
        self.assertLess(report.launch_ms, report.commit_ms - 600)
        self.assertGreaterEqual(report.speak_ms, report.commit_ms)
        self.assertEqual(len(rig.sink.of(p.SpeakText)), 1)
        self.assertEqual(len(rig.sink.of(p.SpeakStart)), 1)

    async def test_early_launch_does_not_restart_for_casing(self) -> None:
        rig = Rig(
            [(0, 600)],
            lambda ms: "hello" if ms < 1300 else "Hello.",
            llm=MockLLM(reply="你好。|こんにちは。"),
            config=TurnConfig(launch_ms=220, synth_lead_ms=850),
        )
        rig.engine.japanese = True
        await rig.run(2900)
        report = rig.report()
        self.assertEqual(report.restarts, 0)
        self.assertLess(report.launch_ms - report.speech_end_ms, 250)
        self.assertGreaterEqual(report.speak_ms, report.commit_ms)

    async def test_subtitle_positions_history_and_marks(self) -> None:
        rig = Rig([(0, 1000)], lambda ms: "助手你好" if ms > 300 else "", llm=MockLLM(reply=PAIR))
        rig.engine.japanese = True
        rig.engine.style = cast.load("kurisu").style
        await rig.run(3300)
        self.assertIsNone(rig.report().error)
        self.assertIn("被叫助手", rig.llm.contexts[0] or "")
        self.assertEqual([v.said for v in rig.made if v.said], [["待って。"], ["本当なの？"]])
        timeline = [
            e.text if isinstance(e, p.SpeakText) else "pcm"
            for e in rig.sink.events
            if isinstance(e, (p.SpeakText, tuple))
        ]
        self.assertEqual(timeline, ["稍等。", "pcm", "你确定吗？", "pcm"])
        self.assertEqual(rig.engine.history[-1]["content"], "待って。本当なの？")
        marks = [e.marks[0] for e in rig.sink.events if isinstance(e, p.Lipsync)]
        self.assertEqual([m.start_ms for m in marks], [0.0, 400.0])
        self.assertEqual(len(rig.sink.of(p.SpeakEnd)), 1)

    async def test_face_cue_before_the_first_pair(self) -> None:
        reply = (
            "〔被夸9｜害羞7〕中文：这很正常吧。|日语：当然でしょ。\n中文：谢谢。|日语：ありがと。"
        )
        rig = Rig([(0, 1000)], lambda ms: "你好聪明" if ms > 300 else "", llm=MockLLM(reply=reply))
        rig.engine.japanese = True
        rig.engine.cues = True
        rig.engine.reminder = "（表情）"
        await rig.run(3300)
        self.assertIsNone(rig.report().error)
        self.assertEqual([v.said for v in rig.made if v.said], [["当然でしょ。"], ["ありがと。"]])
        captions = [e.text for e in rig.sink.of(p.SpeakText) if isinstance(e, p.SpeakText)]
        self.assertEqual(captions, ["这很正常吧。", "谢谢。"])
        start = rig.sink.index(lambda e: isinstance(e, p.SpeakStart))
        face = rig.sink.events[start + 1]
        assert isinstance(face, p.Expression)
        self.assertEqual((face.preset, face.confidence), ("Deflect", 0.9))
        self.assertIn("开头先写表情标记", rig.llm.contexts[0] or "")

    async def test_broken_output_has_one_japanese_recovery_line(self) -> None:
        rig = Rig(
            [(0, 1000)], lambda ms: "试试" if ms > 300 else "", llm=MockLLM(reply="只有中文。")
        )
        rig.engine.japanese = True
        await rig.run(3300)
        self.assertEqual([v.said for v in rig.made if v.said], [["ごめん、もう一度言ってくれる？"]])
        self.assertNotIn("只有中文", str(rig.engine.history))

    async def test_first_audio_does_not_wait_for_the_rest(self) -> None:
        unblocked = asyncio.Event()

        class Delayed(MockLLM):
            async def stream(self, **kwargs):
                yield "我在听。|聞いてるよ。"
                await unblocked.wait()
                yield "\n继续。|続けて。"

        rig = Rig([], lambda _: "", llm=Delayed())
        rig.engine.japanese = True
        await rig.engine.start()
        try:
            attempt = await rig.engine.open_with(None, "问好")
            assert attempt
            async with asyncio.timeout(2):
                while not any(isinstance(e, tuple) for e in rig.sink.events):
                    await asyncio.sleep(0.005)
            self.assertFalse(attempt.done.is_set())
            unblocked.set()
            await asyncio.wait_for(attempt.done.wait(), 1)
            self.assertEqual(attempt.clauses, ["聞いてるよ。", "続けて。"])
        finally:
            await rig.engine.close()
            await rig.voices.close()

    async def test_chinese_saved_opening_is_a_cue_not_spoken(self) -> None:
        address = cast.load("kurisu").address
        store = Store(":memory:")
        memory = Memory(store, MockJSON(), address)
        store.add_opening("guest1", "面试怎么样了？", "test")
        rig = Rig(
            [], lambda _: "", llm=MockLLM(reply="中文：面试怎么样？|日语：面接、どうだった？")
        )
        rig.engine.japanese = True
        await rig.engine.start()
        try:
            with patch("agent.server.OPENING_DELAY_S", 0):
                await _open(rig.engine, memory, "guest1", "visit", address)
            self.assertIsNone(store.next_opening("guest1"))
            self.assertIn("面试怎么样了", rig.llm.calls[0])
            self.assertEqual(rig.engine.history[-1]["content"], "面接、どうだった？")
            self.assertEqual([e.text for e in rig.sink.of(p.SpeakText)], ["面试怎么样？"])
        finally:
            await rig.engine.close()
            await rig.voices.close()
            store.db.close()

    async def test_cancel_never_speaks_second_line(self) -> None:
        release = asyncio.Event()
        stopped = asyncio.Event()

        class Controlled(MockLLM):
            async def stream(self, **kwargs):
                try:
                    yield "中文：我在听。|日语：聞いてるよ。\n"
                    await release.wait()
                    yield "中文：继续。|日语：続けて。"
                finally:
                    stopped.set()

        rig = Rig([], lambda _: "", llm=Controlled())
        rig.engine.japanese = True
        await rig.engine.start()
        try:
            att = await rig.engine.open_with(None, "开始")
            assert att
            async with asyncio.timeout(2):
                while not rig.sink.of(p.SpeakText):
                    await asyncio.sleep(0.005)
            await rig.engine.close()
            release.set()
            await asyncio.wait_for(stopped.wait(), 1)
            self.assertEqual([e.text for e in rig.sink.of(p.SpeakText)], ["我在听。"])
            self.assertFalse(rig.engine.history)
        finally:
            await rig.voices.close()
