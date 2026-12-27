"""The face cue at the start of each reply (agent.cue) and its path through the engine."""

import unittest

from agent import protocol as p
from agent.cue import CueReader, instruction, parse
from agent.persona import speakable


def read(tokens: list[str]) -> tuple[str, CueReader]:
    reader = CueReader()
    out = "".join(reader.push(token) for token in tokens) + reader.flush()
    return out, reader


class ParseTest(unittest.TestCase):
    def test_preset_and_feelings(self) -> None:
        cue = parse("被夸 0.9｜害羞 0.7 恼火 0.2")
        assert cue is not None
        self.assertEqual((cue.preset, cue.confidence), ("Deflect", 0.9))
        self.assertEqual(cue.feelings, [p.Feeling("shy", 0.7), p.Feeling("cross", 0.2)])

    def test_compact_digits(self) -> None:
        cue = parse("被夸9｜害羞7恼火2")
        assert cue is not None
        self.assertEqual((cue.preset, cue.confidence), ("Deflect", 0.9))
        self.assertEqual(cue.feelings, [p.Feeling("shy", 0.7), p.Feeling("cross", 0.2)])
        none = parse("无0｜思考1")
        assert none is not None
        self.assertEqual((none.preset, none.feelings), (None, [p.Feeling("think", 0.1)]))

    def test_no_preset(self) -> None:
        cue = parse("无 0|思考 0.5")
        assert cue is not None
        self.assertEqual((cue.preset, cue.confidence), (None, 0.0))
        self.assertEqual(cue.feelings, [p.Feeling("think", 0.5)])

    def test_feelings_only_and_loose_spelling(self) -> None:
        cue = parse("开心:0.8，得意0.3")
        assert cue is not None
        self.assertIsNone(cue.preset)
        self.assertEqual([f.name for f in cue.feelings], ["joy", "smug"])

    def test_clamps_and_keeps_three(self) -> None:
        cue = parse("忍笑 1.4｜开心 0.9 得意 0.6 害羞 0.4 惊讶 0.3")
        assert cue is not None
        self.assertEqual(cue.confidence, 1.0)
        self.assertEqual(len(cue.feelings), 3)

    def test_unknown_is_none(self) -> None:
        self.assertIsNone(parse("跳舞 0.9｜狂喜 1"))

    def test_message(self) -> None:
        cue = parse("追问 0.6｜思考 0.4")
        assert cue is not None
        raw = cue.message(3).to_json()
        self.assertEqual(p.parse(raw), p.Expression(3, "Question", 0.6, [p.Feeling("think", 0.4)]))

    def test_instruction_lists_every_preset(self) -> None:
        text = instruction("你")
        for label in ("回眸", "慌忙否认", "忍笑"):
            self.assertIn(label, text)


class ReaderTest(unittest.TestCase):
    def test_tag_split_over_tokens(self) -> None:
        out, reader = read(["〔被", "夸 0.", "9｜害羞 0.6", "〕这", "很正常吧。"])
        self.assertEqual(out, "这很正常吧。")
        assert reader.cue is not None
        self.assertEqual(reader.cue.preset, "Deflect")

    def test_no_tag_passes_at_once(self) -> None:
        reader = CueReader()
        self.assertEqual(reader.push("嗯，"), "嗯，")
        self.assertEqual(reader.push("然后呢"), "然后呢")
        self.assertIsNone(reader.cue)

    def test_holds_until_the_tag_closes(self) -> None:
        reader = CueReader()
        self.assertEqual(reader.push("〔思考 0.7"), "")
        self.assertEqual(reader.push("〕让我想想"), "让我想想")

    def test_unclosed_tag_is_given_back(self) -> None:
        out, reader = read(["〔这不是标记", "就是普通的话"])
        self.assertIn("普通的话", out)
        self.assertIsNone(reader.cue)

    def test_stray_tag_is_not_spoken(self) -> None:
        self.assertEqual(speakable("好吧。〔无 0｜开心 0.3〕谢谢。"), "好吧。谢谢。")


if __name__ == "__main__":
    unittest.main()
