"""Frieren's conversation and Japanese voice, with no private files or network."""

from __future__ import annotations

import threading
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

from agent import bilingual, cast
from agent import protocol as p
from agent.server import Vendors, persona_settings
from agent.settings import Settings
from agent.vendors.mock import MockLLM
from agent.vendors.tts_local import FrierenModel, LocalVoice
from agent.vendors.types import AudioChunk
from tests.test_engine import Rig


class FrierenTests(unittest.IsolatedAsyncioTestCase):
    def test_conversation_boundaries_and_followups(self) -> None:
        persona = cast.load("frieren")
        kb, style = persona.knowledge, persona.style
        assert kb and style
        self.assertEqual(persona.address.who, "对方")
        self.assertIn("休塔尔克", persona.system)
        for text in [persona.address.scene, persona.address.cue, persona.prompt("balanced")]:
            self.assertNotIn("店长", text)
            self.assertNotIn("红莉栖", text)
        self.assertEqual(kb.pick("フェルンは誰？")[0].title, "菲伦")
        self.assertEqual(kb.pick("后来呢", "你和辛美尔看过流星雨？")[0].title, "半世纪的约定")
        self.assertEqual(kb.pick("一级魔法使考试结果呢？")[0].title, "不知道的以后")
        self.assertIn("安静陪伴", style.pick("今天好累，不想说话。") or "")
        self.assertIn("小魔法", style.pick("为什么？", "有个魔法") or "")
        self.assertIn("早起", style.pick("明天一早出发？", "有个魔法") or "")
        for scene in style.scenes:
            for example in scene.examples:
                parser = bilingual.Lines()
                script = bilingual.script([example]) + "\n"
                self.assertEqual([line for ch in script for line in parser.push(ch)], [example])

    async def test_streaming_prompt_captions_and_history(self) -> None:
        persona = cast.load("frieren")
        reply = (
            "中文：好啊。|日语：いいよ。\n"
            "中文：中午之前都算早上吧？|日语：お昼より前なら、朝だよね？"
        )
        rig = Rig([(0, 1000)], lambda ms: "明天一早出发？" if ms > 300 else "", llm=MockLLM(reply))
        rig.engine.system = persona.system
        rig.engine.japanese = True
        rig.engine.style = persona.style
        rig.engine.knowledge = persona.knowledge
        await rig.run(3300)
        self.assertIsNone(rig.report().error)
        self.assertIn("早起", rig.llm.contexts[0] or "")
        self.assertNotIn("红莉栖", rig.llm.contexts[0] or "")
        captions = [e.text for e in rig.sink.of(p.SpeakText) if isinstance(e, p.SpeakText)]
        self.assertEqual(captions, ["好啊。", "中午之前都算早上吧？"])
        self.assertEqual(
            [v.said for v in rig.made if v.said], [["いいよ。"], ["お昼より前なら、朝だよね？"]]
        )
        self.assertNotIn("中午", rig.engine.history[-1]["content"])

    async def test_independent_voices(self) -> None:
        base = replace(
            Settings.from_environ(),
            kurisu_voice_id="private",
            kurisu_local_dir="other-model",
            kurisu_tts_socket="other-socket",
            frieren_local_dir="",
            minimax_key="",
        )
        cloud = persona_settings(base, "frieren")
        self.assertEqual(cloud.speech_language, "Japanese")
        self.assertEqual(cloud.minimax_voice, "Japanese_CalmLady")
        self.assertFalse(cloud.local_voice or cloud.mac_voice or cloud.kurisu_voice_id)
        self.assertIn("MINIMAX_API_KEY", cloud.missing())
        base = replace(base, frieren_local_dir="new-model")
        local = persona_settings(base, "frieren")
        self.assertNotIn("MINIMAX_API_KEY", local.missing())
        with patch("agent.server.http_client", return_value=None):
            vendors = Vendors(local, mock=False)
        self.addAsyncCleanup(vendors.close)
        self.assertIsInstance(vendors.voice(), LocalVoice)
        self.assertIsInstance(vendors.local, FrierenModel)
        self.assertIn("Ono_Anna", vendors.voice_label())
        self.assertEqual(persona_settings(base, "kurisu").kurisu_local_dir, "other-model")
        for name in ["kurisu", "xiaoman", "kelaode"]:
            self.assertEqual(persona_settings(base, name).frieren_local_dir, "")

    async def test_no_fallback_to_a_base_voice_or_silent_model(self) -> None:
        with TemporaryDirectory() as directory:
            model = FrierenModel(directory)
            self.addAsyncCleanup(model.close)
            Path(directory, "config.json").write_text('{"tts_model_type":"base"}')
            with self.assertRaisesRegex(ValueError, "CustomVoice"):
                await model.warm()
            audio = SimpleNamespace(audio=np.ones(1920) * 0.15, sample_rate=24000)
            for blocks in ([], [audio]):
                model._model = SimpleNamespace(
                    generate=lambda batch=blocks, **kw: (b for b in batch)
                )
                emitted: list[AudioChunk] = []
                with patch("agent.vendors.tts_local.import_module"):
                    model._generate("その魔法、教えて。", threading.Event(), emitted.append)
                if blocks:
                    self.assertEqual(len(emitted[0].pcm), 2 * 2560)
                    self.assertEqual(emitted[1].pcm, bytes(2 * 5760))
                else:
                    self.assertEqual(emitted, [])
