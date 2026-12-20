"""Persona v1 (M1-4): the spoken-text guard and the reply checks."""

from __future__ import annotations

import unittest

from agent import cast
from agent.persona import TagRation, display, sentences, speakable, violations
from agent.server import PERSONAS, persona_settings
from agent.settings import Settings


class Speakable(unittest.TestCase):
    def test_plain_text_is_unchanged(self) -> None:
        plain = ("店长，你来了。", "嗯……这个我没有把握。", "3.14 是圆周率。", "17 乘 23 是 391。")
        for text in plain:
            self.assertEqual(speakable(text), text)

    def test_markup_emoji_and_asides_are_dropped(self) -> None:
        self.assertEqual(speakable("（笑）好吧。"), "好吧。")
        self.assertEqual(speakable("*点头* 嗯。"), "嗯。")
        self.assertEqual(speakable("**真的**吗？😊"), "真的吗？")
        self.assertEqual(speakable("- 第一步，烧水。"), "第一步，烧水。")
        self.assertEqual(speakable("1. 烧水"), "烧水")
        self.assertEqual(speakable("好的！！！"), "好的！")
        self.assertEqual(speakable("(laughs)"), "")

    def test_cleared_tags_pass_and_chinese_ones_map_onto_them(self) -> None:
        self.assertEqual(speakable("(sighs)好吧。"), "(sighs)好吧。")
        self.assertEqual(speakable("(Breath)等一下。"), "(breath)等一下。")
        self.assertEqual(speakable("（叹气）算了。"), "(sighs)算了。")

    def test_display_hides_tags(self) -> None:
        self.assertEqual(display("(sighs)好吧。"), "好吧。")


class Ration(unittest.TestCase):
    def test_one_tag_every_five_replies(self) -> None:
        ration = TagRation(every=5)
        kept = []
        for reply in range(12):
            first = ration.clause(reply, "(breath)好。")
            second = ration.clause(reply, "(sighs)算了。")
            kept.append((first, second))
        self.assertEqual(kept[0], ("(breath)好。", "算了。"))  # one per reply
        self.assertEqual(kept[1], ("好。", "算了。"))
        self.assertEqual([i for i, (a, _) in enumerate(kept) if a.startswith("(")], [0, 5, 10])

    def test_untagged_text_passes(self) -> None:
        self.assertEqual(TagRation().clause(1, "嗯。"), "嗯。")


class Checks(unittest.TestCase):
    def test_counts_sentences(self) -> None:
        self.assertEqual(sentences("嗯。"), 1)
        self.assertEqual(sentences("嗯……这个我没有把握。让我想想。"), 2)
        self.assertEqual(sentences("诶？真的吗？"), 2)
        self.assertEqual(sentences("等一下……"), 1)

    def test_good_reply_passes(self) -> None:
        self.assertEqual(violations("店长，你来了。今天也很晚啊。"), [])
        self.assertEqual(violations("(sighs)好吧，这次就算了。"), [])

    def test_breaks_are_found(self) -> None:
        self.assertIn("禁用语「首先」", violations("首先，烧水。"))
        self.assertTrue(any("句" in v for v in violations("一。二。三。四。")))
        self.assertEqual(violations("一。二。三。四。", explain=True), [])
        self.assertIn("分点", violations("要这样：\n- 烧水\n- 磨豆"))
        self.assertEqual(violations("嗯……不会。\n\n这种安静，我挺喜欢的。"), [])
        self.assertIn("感叹号连用", violations("好的！！"))
        self.assertTrue(any("旁白" in v for v in violations("（笑）嗯。")))
        self.assertTrue(any("声音记号" in v for v in violations("(sighs)嗯。(breath)好。")))
        self.assertIn("禁用语「还有什么可以帮」", violations("还有什么可以帮你的吗？"))

    def test_persona_prompt_obeys_its_own_rules(self) -> None:
        paths = sorted(PERSONAS.glob("*.md"))
        self.assertGreaterEqual(len(paths), 2)
        for path in paths:
            text = cast.load(path.stem).system
            self.assertNotIn("{", text)  # every length slot filled
            self.assertNotIn("称他为", text)  # the user's gender is unknown (product, 2026-12-17)
            self.assertIn("最多三句", text)
            self.assertIn("也不去猜", text)  # no guessing the user's gender

    def test_every_persona_has_a_voice(self) -> None:
        base = Settings.from_environ()
        for path in PERSONAS.glob("*.md"):
            settings = persona_settings(base, path.stem)
            self.assertTrue(settings.minimax_voice, path.stem)
        self.assertIs(persona_settings(base, "nobody"), base)


if __name__ == "__main__":
    unittest.main()
