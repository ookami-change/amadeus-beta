"""The turn engine on scripted VAD and in-process vendors."""

from __future__ import annotations

import asyncio
import math
import struct
import unittest
from collections.abc import Callable

from agent import protocol as p
from agent.engine import FALLBACK_LINE, Engine, TurnConfig
from agent.ratelimit import RateGate
from agent.text import cut_heard, is_backchannel, join_turns
from agent.vad import HOP_MS, SpeechTracker
from agent.vendors.mock import MockASR, MockLLM, MockVoice
from agent.voices import Voices

FRAME_MS = 20.0
FRAME = b"\x00\x00" * 320


def scripted(speech: list[tuple[float, float]]) -> Callable[[bytes], float]:
    """A VAD that says 'speech' for hops whose start falls in one of the ranges."""
    hops = {"n": 0}

    def probability(hop: bytes) -> float:
        start = hops["n"] * HOP_MS
        hops["n"] += 1
        return 1.0 if any(a <= start < b for a, b in speech) else 0.0

    return probability


class Sink:
    def __init__(self) -> None:
        self.events: list[p.Message | tuple[str, int, int]] = []

    async def message(self, message: p.Message) -> None:
        self.events.append(message)

    async def audio(self, utterance: int, pcm: bytes) -> None:
        self.events.append(("audio", utterance, len(pcm)))

    def of(self, kind: type[p.Message]) -> list[p.Message]:
        return [e for e in self.events if isinstance(e, kind)]

    def index(self, pred: Callable[[object], bool]) -> int:
        return next(i for i, e in enumerate(self.events) if pred(e))


class Rig:
    def __init__(
        self,
        speech: list[tuple[float, float]],
        script: Callable[[float], str],
        *,
        llm: MockLLM | None = None,
        voice_delay_s: float = 0.0,
        config: TurnConfig | None = None,
    ) -> None:
        MockVoice.opened = 0
        MockVoice.failures = []
        self.sink = Sink()
        self.asr = MockASR(script)
        self.llm = llm or MockLLM(reply="嗯。店长，你来了。")
        self.made: list[MockVoice] = []

        def make() -> MockVoice:
            voice = MockVoice(first_audio_s=voice_delay_s)
            self.made.append(voice)
            return voice

        self.voices = Voices(make, RateGate(100), backoff_s=0.0)
        self.engine = Engine(
            asr=self.asr,
            llm=self.llm,
            voices=self.voices,
            tracker=SpeechTracker(scripted(speech)),
            sink=self.sink,
            system="你是克劳德。",
            config=config or TurnConfig(retry_wait_s=0.0),
            clock=lambda: 0.0,  # the session clock is the audio clock
        )

    async def run(self, total_ms: float, *, wait_reports: int = 1, settle_s: float = 3.0) -> None:
        await self.engine.start()
        t = 0.0
        while t < total_ms:
            await self.engine.feed(FRAME)
            t += FRAME_MS
            for _ in range(4):
                await asyncio.sleep(0)
        loop = asyncio.get_running_loop()
        deadline = loop.time() + settle_s
        while len(self.sink.of(p.TurnReport)) < wait_reports and loop.time() < deadline:
            await asyncio.sleep(0.01)
        await self.engine.close()
        await self.voices.close()

    def report(self, index: int = 0) -> p.TurnReport:
        found = self.sink.of(p.TurnReport)[index]
        assert isinstance(found, p.TurnReport)
        return found


class EngineTests(unittest.TestCase):
    def test_hold_until_commit_and_reuse_the_warm_socket(self) -> None:
        rig = Rig([(0, 1000)], lambda ms: "店长，你来了。" if ms > 300 else "")
        asyncio.run(rig.run(3200))
        report = rig.report()
        self.assertIsNone(report.error)
        self.assertEqual((report.launches, report.cancelled, report.restarts), (1, 0, 0))
        assert (
            report.commit_ms is not None
            and report.launch_ms is not None
            and report.ready_ms is not None
        )
        assert report.speak_ms is not None
        # Speech ends at 1024 ms (hop grid); launch at +400 ms, commit at +1400 ms.
        self.assertAlmostEqual(report.launch_ms, 1024 + 400, delta=FRAME_MS)
        self.assertAlmostEqual(report.commit_ms, 1024 + 1400, delta=FRAME_MS)
        self.assertLess(report.ready_ms, report.commit_ms)  # prepared early...
        self.assertGreaterEqual(report.speak_ms, report.commit_ms)  # ...but held until the commit
        first_audio = rig.sink.index(lambda e: isinstance(e, tuple))
        prepare = rig.sink.index(lambda e: isinstance(e, p.Prepare))
        self.assertLess(prepare, first_audio)
        self.assertEqual(MockVoice.opened, 2)  # the warm one spoke; the next spare was prefetched
        self.assertEqual(rig.llm.calls, ["店长，你来了。"])
        texts = [e.text for e in rig.sink.of(p.SpeakText) if isinstance(e, p.SpeakText)]
        self.assertEqual(texts, ["嗯。", "店长，你来了。"])
        self.assertEqual(
            rig.engine.history[-1], {"role": "assistant", "content": "嗯。店长，你来了。"}
        )

    def test_speech_resuming_cancels_the_speculation(self) -> None:
        rig = Rig(
            [(0, 800), (1500, 2100)],
            lambda ms: "我想想，" if ms < 1600 else "我想想，明天再说。",
        )
        asyncio.run(rig.run(4500))
        report = rig.report()
        self.assertIsNone(report.error)
        self.assertEqual((report.launches, report.cancelled, report.restarts), (2, 1, 0))
        self.assertEqual(rig.llm.calls, ["我想想，", "我想想，明天再说。"])
        fates = [r for r in rig.sink.of(p.SpeakStart)]
        self.assertEqual(len(fates), 1)  # the cancelled reply was never played
        # It was cancelled at 1500 ms, before the synthesis point (commit - 400 ms),
        # so it never took the socket: the warm one spoke the kept reply.
        self.assertEqual(len([v for v in rig.made if v.said]), 1)
        self.assertEqual(MockVoice.opened, 2)
        self.assertEqual(report.sockets, 1)  # the spare opened after the reply

    def test_a_reply_is_at_most_two_synthesis_requests(self) -> None:
        reply = "嗯。店长，你来了。今天好冷。外面下雨了吗？"
        rig = Rig([(0, 600)], lambda ms: "你好。", llm=MockLLM(reply=reply))
        asyncio.run(rig.run(2600))
        spoken = [v.said for v in rig.made if v.said]
        self.assertEqual(spoken, [["嗯。店长，你来了。", "今天好冷。外面下雨了吗？"]])

    def test_speculation_waits_for_the_synthesis_point(self) -> None:
        rig = Rig([(0, 1000)], lambda ms: "店长，你来了。" if ms > 300 else "")
        asyncio.run(rig.run(3200))
        report = rig.report()
        assert report.ready_ms is not None and report.commit_ms is not None
        # Thought at +400 ms, but synthesized only from +1000 ms (1400 - 400).
        self.assertGreaterEqual(report.ready_ms, 1024 + 1000 - FRAME_MS)
        self.assertLess(report.ready_ms, report.commit_ms)
        self.assertIsNotNone(report.voice_wait_ms)

    def test_partial_that_lagged_restarts_at_commit(self) -> None:
        rig = Rig([(0, 600)], lambda ms: "好" if ms < 1300 else "好的。")
        asyncio.run(rig.run(2600))
        report = rig.report()
        self.assertEqual((report.launches, report.restarts), (2, 1))
        self.assertEqual(rig.llm.calls, ["好", "好的。"])
        self.assertEqual(report.commit_text, "好的。")

    def test_capitalized_short_final_keeps_the_early_answer(self) -> None:
        rig = Rig([(0, 600)], lambda ms: "hello" if ms < 1300 else "Hello.")
        asyncio.run(rig.run(2600))
        report = rig.report()
        self.assertEqual((report.launches, report.restarts), (1, 0))
        self.assertEqual(rig.llm.calls, ["hello"])
        self.assertEqual(report.final_text, "Hello.")
        self.assertGreaterEqual(report.speak_ms, report.commit_ms)

    def test_connector_waits_for_the_long_silence(self) -> None:
        rig = Rig([(0, 600)], lambda ms: "然后" if ms > 200 else "")
        asyncio.run(rig.run(3000))
        report = rig.report()
        assert report.commit_ms is not None
        self.assertAlmostEqual(report.commit_ms, 608 + 1800, delta=FRAME_MS)

    def test_quota_error_on_open_is_retried(self) -> None:
        rig = Rig([(0, 600)], lambda ms: "你好。")
        MockVoice.failures = ["minimax-tts: rate limit exceeded(RPM)"]
        asyncio.run(rig.run(2600))
        self.assertIsNone(rig.report().error)
        self.assertEqual(len(rig.voices.retries), 1)

    def test_llm_failure_says_the_fallback_line(self) -> None:
        rig = Rig([(0, 600)], lambda ms: "你好。", llm=MockLLM(fail="HTTP 400 bad request"))
        asyncio.run(rig.run(2600))
        self.assertIsNone(rig.report().error)
        errors = rig.sink.of(p.Error)
        self.assertTrue(errors)
        texts = [e.text for e in rig.sink.of(p.SpeakText) if isinstance(e, p.SpeakText)]
        self.assertEqual("".join(texts), FALLBACK_LINE)

    # ---- M1-3: talking over her ----

    # 26 characters with punctuation: 2.6 s of mock audio.
    LONG = "店长，你先坐一下。我去热咖啡。外面下雨了，记得带伞。"

    def overlap_rig(
        self,
        second: tuple[float, float],
        first_text: str,
        second_text: str,
        *,
        llm: MockLLM | None = None,
    ) -> Rig:
        """She answers ``first_text`` from ~2008 ms; the user talks again over ``second``."""
        texts = [first_text, second_text]
        rig: Rig | None = None

        def script(ms: float) -> str:
            assert rig is not None
            return texts[min(rig.asr.started, 2) - 1] if ms > 100 else ""

        rig = Rig(
            [(0, 600), second],
            script,
            llm=llm or MockLLM(reply=self.LONG),
            config=TurnConfig(launch_ms=None, retry_wait_s=0.0),
        )
        return rig

    def kinds(self, rig: Rig) -> list[str]:
        wanted = (p.PauseAudio, p.ResumeAudio, p.StopAudio)
        return [e.TYPE for e in rig.sink.events if isinstance(e, wanted)]

    def test_a_backchannel_pauses_her_and_she_carries_on(self) -> None:
        rig = self.overlap_rig((3800, 4100), "你好。", "嗯。")
        asyncio.run(rig.run(7000, wait_reports=2))
        self.assertEqual(self.kinds(rig), ["pause_audio", "resume_audio"])
        reports = [r for r in rig.sink.of(p.TurnReport) if isinstance(r, p.TurnReport)]
        # Her reply was fully synthesized (and reported) before the user spoke.
        self.assertEqual([r.error for r in reports], [None, "backchannel"])
        self.assertEqual(rig.llm.calls, ["你好。"])
        self.assertEqual(rig.engine.history[-1], {"role": "assistant", "content": self.LONG})

    def test_a_late_interruption_stops_her_and_cuts_history(self) -> None:
        rig = self.overlap_rig((3800, 4600), "你好。", "等一下，我有话说。")
        asyncio.run(rig.run(8000, wait_reports=3))
        self.assertEqual(self.kinds(rig), ["pause_audio", "stop_audio"])
        reports = [r for r in rig.sink.of(p.TurnReport) if isinstance(r, p.TurnReport)]
        ends = [e.reason for e in rig.sink.of(p.SpeakEnd) if isinstance(e, p.SpeakEnd)]
        self.assertIn("interrupted", ends)
        # No carry after a real interruption.
        self.assertEqual(reports[-1].user_text, "等一下，我有话说。")
        states = [e.state for e in rig.sink.of(p.State) if isinstance(e, p.State)]
        self.assertIn("interrupted", states)
        self.assertEqual(rig.llm.calls, ["你好。", "等一下，我有话说。"])
        cut = rig.engine.history[-3]["content"]  # her first reply, before the second exchange
        self.assertTrue(cut.endswith("——"), cut)
        # Paused ~1.9 s in. The mock marks one word per synthesis request (0-0.9 s, 0.9-2.6 s),
        # so only the first request counts as heard.
        self.assertEqual(cut, "店长，你先坐一下——")
        # The client says it had played all of it: history follows the client.
        stop = next(e for e in rig.sink.of(p.StopAudio) if isinstance(e, p.StopAudio))

        async def report() -> None:
            await rig.engine.playback(p.Playback(stop.utterance, "stopped", 2600.0, 0.0))

        asyncio.run(report())
        self.assertEqual(rig.engine.history[-3]["content"], self.LONG)

    def test_talking_again_early_yields_and_joins_the_two_halves(self) -> None:
        rig = self.overlap_rig((2500, 3300), "我在看书。", "讲的是批判性思考。")
        asyncio.run(rig.run(6500, wait_reports=2))
        self.assertEqual(self.kinds(rig)[:2], ["pause_audio", "stop_audio"])
        pause = rig.sink.index(lambda e: isinstance(e, p.PauseAudio))
        stop = rig.sink.index(lambda e: isinstance(e, p.StopAudio))
        listening = [
            i
            for i, e in enumerate(rig.sink.events)
            if isinstance(e, p.State) and e.state == "listening"
        ]
        self.assertLess(pause, listening[1])  # paused before anything else, even the new turn
        self.assertLess(pause, stop)
        reports = [r for r in rig.sink.of(p.TurnReport) if isinstance(r, p.TurnReport)]
        joined = "我在看书，讲的是批判性思考。"
        self.assertEqual(rig.llm.calls, ["我在看书。", joined])
        self.assertEqual(reports[-1].user_text, joined)
        self.assertEqual(
            [m["content"] for m in rig.engine.history], [joined, self.LONG]
        )  # the half-answer is forgotten

    def test_a_wordless_sound_early_on_is_hesitation_not_a_backchannel(self) -> None:
        rig = self.overlap_rig((2500, 2800), "早点睡啦。", "")
        asyncio.run(rig.run(6500, wait_reports=2))
        self.assertEqual(self.kinds(rig)[:2], ["pause_audio", "stop_audio"])
        self.assertNotIn("resume_audio", self.kinds(rig))

    def test_a_wordless_sound_late_is_a_cough(self) -> None:
        rig = self.overlap_rig((3800, 4000), "你好。", "")
        asyncio.run(rig.run(7000, wait_reports=2))
        self.assertEqual(self.kinds(rig), ["pause_audio", "resume_audio"])

    def test_talking_again_before_she_speaks_yields_too(self) -> None:
        rig = self.overlap_rig(
            (2300, 3000),
            "我在看书。",
            "讲的是批判性思考。",
            llm=MockLLM(reply="嗯。", first_token_s=0.3),
        )
        asyncio.run(rig.run(6000, wait_reports=2, settle_s=4.0))
        self.assertFalse(rig.sink.of(p.PauseAudio))  # nothing was playing
        reports = [r for r in rig.sink.of(p.TurnReport) if isinstance(r, p.TurnReport)]
        self.assertEqual(reports[0].error, "yielded")
        self.assertEqual(rig.llm.calls[-1], "我在看书，讲的是批判性思考。")


class CueTests(unittest.TestCase):
    def test_the_face_cue_goes_out_as_expression_and_is_never_said(self) -> None:
        llm = MockLLM(reply="〔被夸9｜害羞6〕这很正常吧。谢谢。")
        rig = Rig([(0, 1000)], lambda ms: "你好厉害" if ms > 300 else "", llm=llm)
        rig.engine.cues = True
        asyncio.run(rig.run(3200))
        self.assertIsNone(rig.report().error)
        texts = [e.text for e in rig.sink.of(p.SpeakText) if isinstance(e, p.SpeakText)]
        self.assertEqual("".join(texts), "这很正常吧。谢谢。")
        start = rig.sink.index(lambda e: isinstance(e, p.SpeakStart))
        face = rig.sink.index(lambda e: isinstance(e, p.Expression))
        self.assertEqual(face, start + 1)
        expression = rig.sink.events[face]
        assert isinstance(expression, p.Expression)
        self.assertEqual((expression.preset, expression.utterance), ("Deflect", 1))
        self.assertEqual(rig.engine.history[-1]["content"], "这很正常吧。谢谢。")

    def test_off_by_default(self) -> None:
        rig = Rig([(0, 1000)], lambda ms: "你好" if ms > 300 else "")
        asyncio.run(rig.run(3200))
        self.assertEqual(rig.sink.of(p.Expression), [])


class TextTests(unittest.TestCase):
    def test_backchannels(self) -> None:
        for text in ("", "嗯", "嗯嗯。", "对对对", "好的", "嗯，是的。", "哦，原来", "OK"):
            self.assertTrue(is_backchannel(text), text)
        for text in ("等一下", "不是", "好了好了", "是吗", "对了，我想问"):
            self.assertFalse(is_backchannel(text), text)

    def test_join_turns(self) -> None:
        self.assertEqual(join_turns("我在看书。", "讲的是思考。"), "我在看书，讲的是思考。")
        self.assertEqual(join_turns("然后，", "饼再转过来"), "然后，饼再转过来")
        self.assertEqual(join_turns("你吃了吗？", "我吃了。"), "你吃了吗？我吃了。")
        self.assertEqual(join_turns("", "好。"), "好。")

    def test_cut_heard(self) -> None:
        self.assertEqual(cut_heard("店长，你先坐一下。", 3 / 7), "店长，你——")
        self.assertEqual(cut_heard("店长。你好", 0.5), "店长——")
        self.assertEqual(cut_heard("店长，你先坐一下。", 1.0), "店长，你先坐一下。")
        self.assertEqual(cut_heard("店长。", 0.0), "——")


class TrackerTests(unittest.TestCase):
    def feed(
        self, speech: list[tuple[float, float]], total_ms: float
    ) -> tuple[SpeechTracker, list[str]]:
        tracker = SpeechTracker(scripted(speech))
        events: list[str] = []
        for _ in range(int(total_ms / FRAME_MS)):
            events += tracker.feed(FRAME)
        return tracker, events

    def test_blips_shorter_than_100_ms_are_ignored(self) -> None:
        tracker, events = self.feed([(0, 500), (1000, 1064)], 1500)
        self.assertEqual(events, ["onset", "offset"])
        self.assertAlmostEqual(tracker.silence_ms() or 0, 1500 - 512, delta=HOP_MS)

    def test_gaps_under_80_ms_do_not_split_speech(self) -> None:
        tracker, events = self.feed([(0, 300), (340, 600)], 1000)
        self.assertEqual(events.count("onset"), 1)
        self.assertAlmostEqual(tracker.speech_end_ms or 0, 608, delta=HOP_MS)


class GateTests(unittest.TestCase):
    def test_window(self) -> None:
        now = {"t": 0.0}
        slept: list[float] = []

        async def sleep(s: float) -> None:
            slept.append(s)
            now["t"] += s

        gate = RateGate(2, clock=lambda: now["t"], sleep=sleep)

        async def go() -> list[float]:
            waits = [await gate.acquire(), await gate.acquire()]
            now["t"] = 10.0
            waits.append(await gate.acquire())
            return waits

        waits = asyncio.run(go())
        self.assertEqual(waits[:2], [0.0, 0.0])
        self.assertTrue(math.isclose(waits[2], 50.01, abs_tol=1e-3))


class VoicesTests(unittest.TestCase):
    def test_unspoken_socket_is_reused_and_stale_spare_replaced(self) -> None:
        now = {"t": 0.0}

        async def go() -> tuple[str, str, str, int]:
            MockVoice.opened = 0
            MockVoice.failures = []
            voices = Voices(MockVoice, RateGate(100), clock=lambda: now["t"])
            first, how1 = await voices.take()
            await voices.give_back(first, spoke=False)
            again, how2 = await voices.take()
            assert again is first
            await voices.give_back(again, spoke=False)
            now["t"] = 120.0
            await voices.refresh()
            fresh, how3 = await voices.take()
            assert fresh is not first
            await voices.close()
            return how1, how2, how3, MockVoice.opened

        how1, how2, how3, opened = asyncio.run(go())
        self.assertEqual((how1, how2, how3), ("new", "warm", "prefetched"))
        self.assertEqual(opened, 2)

    def test_a_socket_opened_in_the_background_goes_stale_too(self) -> None:
        """12-19: after she spoke, the next socket opened in the background and sat there;
        the next session's opening took it minutes later, dead, and she said nothing."""
        now = {"t": 0.0}

        async def go() -> tuple[str, str, bool, bool]:
            MockVoice.opened = 0
            MockVoice.failures = []
            voices = Voices(MockVoice, RateGate(100), clock=lambda: now["t"])
            spoken, _ = await voices.take()
            await voices.give_back(spoken, spoke=True)  # opens the next one in the background
            await asyncio.sleep(0.01)
            pending = voices._pending
            assert pending is not None and pending.done()
            old = pending.result()
            now["t"] = 30.0
            recent, how_recent = await voices.take()  # still fresh: handed out
            await voices.give_back(recent, spoke=True)
            await asyncio.sleep(0.01)
            pending = voices._pending
            assert pending is not None
            stale = pending.result()
            now["t"] = 30.0 + 19 * 60  # the next session, 19 minutes later
            fresh, how_fresh = await voices.take()
            await voices.close()
            return how_recent, how_fresh, recent is old, fresh is not stale and stale.closed

        how_recent, how_fresh, reused, replaced = asyncio.run(go())
        self.assertEqual((how_recent, how_fresh), ("prefetched", "new"))
        self.assertTrue(reused and replaced)


def tone(ms: float, amplitude: int = 3000) -> bytes:
    n = int(ms * 16)
    return b"".join(struct.pack("<h", int(amplitude * math.sin(i * 0.2))) for i in range(n))


if __name__ == "__main__":
    unittest.main()
