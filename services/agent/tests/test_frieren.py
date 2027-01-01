"""Frieren's conversation and Japanese voice, with no private files or network."""

from __future__ import annotations

import hashlib
import json
import threading
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

from agent import bilingual, cast
from agent import protocol as p
from agent.server import Vendors, persona_settings
from agent.settings import Settings
from agent.vendors.mock import MockLLM
from agent.vendors.tts_local import FrierenModel, LocalVoice
from agent.vendors.types import AudioChunk
from agent.vendors.voice_profile import Profile, frieren_delivery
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

    def test_frieren_delivery(self) -> None:
        for phrase in ("その魔法、私にも教えて。", "私も試してみたい。", "教えてくれる？"):
            self.assertEqual(frieren_delivery(phrase), ("curious", 178))
        for phrase in ("フェルンに教えているよ。", "教えてくれてありがとう。", "なによ。"):
            self.assertEqual(frieren_delivery(phrase)[0], "normal")
        self.assertEqual(frieren_delivery("じゃあ、ここにいるよ。"), ("normal", 87))
        self.assertEqual(frieren_delivery("そっか。"), ("normal", 235))

    async def test_profile_rejects_swapped_personas_before_speech(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "base").mkdir()
            (root / "base/config.json").write_text('{"tts_model_type":"base"}')
            (root / "profile.json").write_text("{}")  # Untagged profiles are legacy Kurisu.
            model = FrierenModel(directory)
            self.addAsyncCleanup(model.close)
            with patch("agent.vendors.tts_local.import_module") as api:
                with self.assertRaisesRegex(ValueError, "expected a frieren"):
                    await model.warm()
                api.return_value.load_model.return_value.generate.assert_not_called()
            (root / "profile.json").write_text('{"persona":"frieren"}')
            with self.assertRaisesRegex(ValueError, "expected a kurisu"):
                Profile(root, object(), persona="kurisu")

    async def test_profile_reuses_speaker_and_applies_gain_once(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "base").mkdir()
            (root / "base/config.json").write_text('{"tts_model_type":"base"}')
            (root / "base/model.safetensors").write_bytes(b"test")
            np.save(root / "speaker.npy", np.ones(2048, dtype=np.float32))

            def digest(file: str) -> str:
                return hashlib.sha256((root / file).read_bytes()).hexdigest()

            styles = {}
            for name in ("normal", "curious"):
                (root / f"{name}.wav").write_bytes(name.encode())
                styles[name] = {"text": name, "sha256": digest(f"{name}.wav")}
            spec = dict(
                persona="frieren",
                model_sha256=digest("base/model.safetensors"),
                speaker_hash=digest("speaker.npy"),
                styles=styles,
                synthesis={"stream": True, "max_tokens": 62},
                fir={"length": 3, "freq": [0, 16000], "db": [0, 0], "sr": 32000},
            )
            (root / "profile.json").write_text(json.dumps(spec))
            model = FrierenModel(directory)
            self.addAsyncCleanup(model.close)
            base = SimpleNamespace()
            vectors = []
            calls = []

            def generate(**options):
                vectors.append(base.extract_speaker_embedding(None))
                calls.append(options)
                yield SimpleNamespace(audio=np.full(1920, 0.2), sample_rate=24000)

            base.generate = generate
            mock = Mock()
            mock.array.side_effect = np.asarray
            mock.firwin2.return_value = np.array([0.0, 1.0, 0.0])
            with (
                patch("agent.vendors.voice_profile.import_module", return_value=mock),
                patch("agent.vendors.tts_local.import_module") as api,
            ):
                api.return_value.load_model.return_value = base
                await model.warm()
                self.assertIn("Base (Frieren)", model.voice_label)
                self.assertEqual([x["ref_text"] for x in calls], ["curious", "normal"])
                self.assertIs(vectors[0], vectors[1])
                self.assertEqual(vectors[0].shape, (1, 2048))
                blocks: list[AudioChunk] = []
                model._generate("その魔法、教えて。", threading.Event(), blocks.append)
                self.assertNotIn("voice", calls[-1])
                self.assertEqual(calls[-1]["ref_audio"], str(root.resolve() / "curious.wav"))
                pcm = np.frombuffer(b"".join(b.pcm for b in blocks), dtype="<i2")
                self.assertEqual(len(pcm), 2560 + 5760)
                self.assertAlmostEqual(pcm[2560] / 32767, 0.2 * 10**0.2, places=4)
                self.assertFalse(pcm[2561:].any())
                (root / "curious.wav").write_bytes(b"other")
                with self.assertRaisesRegex(ValueError, "mismatch: curious.wav"):
                    Profile(root, base, persona="frieren")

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
