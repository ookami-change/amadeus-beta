"""The replay client's player: a pause in her audio is a stall, as a listener hears it."""

from __future__ import annotations

import unittest

from latency.replay_agent import SPEECH_BYTES_PER_MS, Player


def ms(duration: float) -> int:
    return int(duration * SPEECH_BYTES_PER_MS)


class PlayerStallTests(unittest.TestCase):
    def play(self, frames: list[tuple[float, float]], end_at: float) -> list[list[float]]:
        player = Player()
        at = 0.0
        queue = list(frames)
        while at <= end_at:
            while queue and queue[0][0] <= at:
                arrive, length = queue.pop(0)
                player.audio(1, ms(length), arrive)
            if at == end_at:
                player.control({"type": "speak_end", "utterance": 1, "reason": "done"}, at)
            player.tick(at)
            at += 10.0
        stalls = player.summary()[1]["stalls"]
        if not isinstance(stalls, list):
            self.fail("expected a list of playback stalls")
        for stall in stalls:
            self.assertIsInstance(stall, list)
            self.assertEqual(len(stall), 2)
            self.assertTrue(all(isinstance(value, float) for value in stall))
        return stalls

    def test_audio_arriving_after_the_buffer_ran_out_is_a_stall(self) -> None:
        # 300 ms of audio, then the next 500 ms only at 700 ms: about 400 ms of silence.
        stalls = self.play([(0.0, 300.0), (700.0, 500.0)], 1300.0)
        self.assertEqual(len(stalls), 1)
        position, stall = stalls[0]
        self.assertEqual(position, 300.0)
        self.assertAlmostEqual(stall, 400.0, delta=10.0)

    def test_audio_ahead_of_playback_and_the_end_are_not_stalls(self) -> None:
        stalls = self.play([(0.0, 300.0), (200.0, 500.0)], 1500.0)
        self.assertEqual(stalls, [])


if __name__ == "__main__":
    unittest.main()
