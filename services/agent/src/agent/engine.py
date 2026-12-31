"""The turn engine: one per conversation, independent of the transport.

The rules are the ones M0 measured (``evals/latency/REPORT.md``, R3c and R6b):

* **Commit** (end of the user's turn): adaptive silence. 1800 ms when the
  partial ends on a connector or filler, otherwise 1400 ms.
* **Speculative launch**: at 400 ms of silence (220 ms for the Mac worker) start on the
  partial held at that moment. Speech resuming cancels it.
* **Hold**: a reply may be prepared early but is never played before the commit
  point. R6 played as soon as audio existed and cut in on 21/50 human
  recordings.
* **Late synthesis**: a speculation only thinks until the silence is within
  ``synth_lead_ms`` of the commit point; then it takes the synthesizer socket.
  A socket that has been sent text cannot be reused, and MiniMax allows 10 a
  minute on this account. The first M1-2 replay synthesized every speculation
  and queued for sockets for up to 13 s.
* **Japanese with translated captions**: each paired line uses a separate TTS task
  so the next caption starts at the exact PCM boundary. Opens and sends share the
  gate. The next task opens in the background while the current audio drains.
* **Chinese, two sends a reply**: MiniMax counts each ``task_continue`` against the
  same quota (the second replay met RPM refusals mid-synthesis at 5 opens a
  minute). The first send waits for ``first_send_chars``; the rest of the reply
  goes in one send when the LLM is done. Every send passes the rate gate.
* **Same-turn check**: at the commit point, and again on the final transcript
  while nothing has been played, an attempt whose text is not the same turn
  (R6's ``texts_continue``) is dropped and restarted.

Everything is timed on the session audio clock: milliseconds of mic audio
received, extended by wall time since the last frame. ``turn_report`` carries
those times so a replay can line them up with its annotations.

Talking over her (M1-3):

* **Pause first.** The moment speech is confirmed (~130 ms of voice) while her
  audio is playing, the client pauses it: nothing is decided yet, but she has
  stopped. A new turn starts listening.
* **Backchannel.** Over within ``backchannel_ms`` and the transcript is only
  「嗯」「对」「好的」 (or empty, once she is past ``yield_ms``: a cough): she
  carries on from the paused sample.
* **Interruption.** Anything longer, or other words: her utterance is dropped,
  the state goes to ``interrupted``, and history keeps only what was played
  (cut by word marks, else by the share of audio played) with a closing 「——」.
* **Yield.** If the user came back within ``yield_ms`` of her starting, or
  before she started at all, her commit was early: the user had not finished.
  Her reply is forgotten (not kept in history) and the next turn answers the
  user's two halves joined into one sentence (``Turn.carry``). R6b's false
  barge-ins (f02, f03, f10, f11, f12) and M1-2's f15 are all this case.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from contextlib import aclosing
from dataclasses import dataclass, field
from typing import Literal, Protocol

from agent import bilingual
from agent import protocol as p
from agent.cast import SHOP
from agent.cue import Cue, CueReader
from agent.knowledge import Knowledge, context
from agent.persona import TagRation, speakable
from agent.streams import Channel
from agent.style import Style
from agent.text import (
    ClauseBuffer,
    content,
    cut_heard,
    ends_with_connector,
    is_backchannel,
    join_turns,
    texts_continue,
)
from agent.vad import SpeechTracker
from agent.vendors.types import (
    ASR,
    LLM,
    ASRStream,
    AudioChunk,
    TTSEvent,
    VoiceUnavailable,
    WordMark,
    redact,
    retryable,
)
from agent.voices import Voices

BYTES_PER_MS = 32  # 16 kHz s16le
FALLBACK_LINE = "嗯？刚才没听清，你再说一遍？"
TAIL_MS = 300.0
"""Audio sent but not yet played: the client's jitter buffer and the hop to it."""
MS_PER_CHAR = 230.0
"""Her speaking pace, for cutting history while the rest of the reply is still being synthesized."""


OPENING_CUE = SHOP.cue
"""History's user entry before her opening line (MEM-0d) for the coffee-shop personas;
``Engine.open_with`` takes the persona's own (``Address.cue``)."""
log = logging.getLogger("agent.engine")


@dataclass(frozen=True)
class TurnConfig:
    short_ms: float = 1400.0
    long_ms: float = 1800.0
    launch_ms: float | None = 400.0
    """``None`` launches only at the commit point (the serial cascade)."""
    preroll_ms: float = 300.0
    """Audio before the confirmed onset that still goes to the recogniser."""
    retries: int = 2
    retry_wait_s: float = 1.0
    synth_lead_ms: float = 400.0
    """Start synthesizing this long before the commit point (MiniMax first audio: P95 ~360 ms)."""
    first_send_chars: int = 8
    """The first synthesis request carries at least this much text (「嗯。」 alone waits)."""
    backchannel_ms: float = 600.0
    """Talking over her for longer than this is an interruption, whatever the words."""
    backchannel_wait_ms: float = 300.0
    """After a short overlap ends, how long the transcript may take before she carries on."""
    yield_ms: float = 1500.0
    """Talking over her this soon after she starts means her commit was early: yield."""


class Sink(Protocol):
    async def message(self, message: p.Message) -> None: ...

    async def audio(self, utterance: int, pcm: bytes) -> None: ...


@dataclass
class Attempt:
    text: str
    reason: str
    """speculate, revised, commit, final, retry or fallback."""
    launch_ms: float
    fixed: str | None = None
    """Say this instead of asking the LLM (the fallback line)."""
    fate: str = "kept"
    voice_unavailable: bool = False
    released: bool = False
    user: str = ""
    """What the LLM is asked: ``text`` after any carried words."""
    owner: Turn | None = field(default=None, repr=False)
    utterance: int | None = None
    pairs: list[bilingual.Line] = field(default_factory=list)
    segments: list[tuple[float, float, str]] = field(default_factory=list)
    audio_ms: float = 0.0
    """Audio sent to the client so far."""
    synth_done: bool = False
    """The synthesizer delivered all of it."""
    marks: list[WordMark] = field(default_factory=list)
    first_token_ms: float | None = None
    ready_ms: float | None = None
    speak_ms: float | None = None
    spoke: bool = False
    voice_wait_ms: float | None = None
    error: str | None = None
    clauses: list[str] = field(default_factory=list)
    context: str | None = None
    cue: Cue | None = None
    """Her face for this reply, from the tag the model wrote first (``Engine.cues``)."""
    """KB-0: what she recalls for this line, sent after the history."""
    recalled: tuple[str, ...] = ()
    """Titles of the knowledge entries in ``context``, for the log."""
    held: list[AudioChunk | WordMark | str] = field(default_factory=list)
    task: asyncio.Task[None] | None = field(default=None, repr=False)
    done: asyncio.Event = field(default_factory=asyncio.Event, repr=False)
    may_speak: asyncio.Event = field(default_factory=asyncio.Event, repr=False)
    """Set near the commit point or on release; until then the attempt only thinks."""


@dataclass
class Turn:
    id: int
    onset_ms: float
    partial: str = ""
    final: str | None = None
    committed: bool = False
    commit_ms: float | None = None
    speech_end_ms: float | None = None
    """Where the VAD last heard the user before the commit; T1 runs from here (M1-5)."""
    commit_text: str = ""
    asr: ASRStream | None = None
    asr_task: asyncio.Task[None] | None = None
    asr_error: str | None = None
    attempts: list[Attempt] = field(default_factory=list)
    active: Attempt | None = None
    speculated: bool = False
    retries: int = 0
    ended: bool = False
    sockets_before: int = 0
    carry: str = ""
    """The user's words from a turn she yielded; this turn answers them joined with its own."""
    opening: bool = False
    """Her opening line (MEM-0d): no user words; a failure is dropped, not apologized for."""


@dataclass
class Speech:
    """Her utterance as the client plays it, estimated on the session clock."""

    att: Attempt
    turn: Turn
    start_ms: float
    paused_at: float | None = None
    paused_ms: float = 0.0
    reported_ms: float | None = None
    """``played_ms`` from the client's playback report, when it has sent one."""
    finished: bool = False
    entries: tuple[dict[str, str], dict[str, str]] | None = None
    """Its user and assistant entries in history, once written."""

    def played_ms(self, now_ms: float) -> float:
        if self.reported_ms is not None:
            return self.reported_ms
        end = self.paused_at if self.paused_at is not None else now_ms
        return max(0.0, min(self.att.audio_ms, end - self.start_ms - self.paused_ms))


@dataclass
class Overlap:
    """The user started talking while she was audible; undecided until it ends or runs long."""

    speech: Speech
    turn: Turn
    """The new turn listening to the user."""
    onset_ms: float
    early: bool
    """Within ``yield_ms`` of her starting: a real interruption here is a yield."""
    offset_ms: float | None = None


class Engine:
    def __init__(
        self,
        *,
        asr: ASR,
        llm: LLM,
        voices: Voices,
        tracker: SpeechTracker,
        sink: Sink,
        system: str,
        history: list[dict[str, str]] | None = None,
        config: TurnConfig | None = None,
        clock: Callable[[], float] = time.monotonic,
        knowledge: Knowledge | None = None,
        style: Style | None = None,
        japanese: bool = False,
    ) -> None:
        self.asr = asr
        self.llm = llm
        self.voices = voices
        self.tracker = tracker
        self.sink = sink
        self.system = system
        self.history: list[dict[str, str]] = list(history or [])
        self.config = config or TurnConfig()
        self.knowledge = knowledge
        self.style = style
        self.japanese = japanese
        self._scripts: dict[str, str] = {}
        self.reminder: str | None = None
        self.cues = False
        """Read a face cue off the start of each reply and send it as ``expression``."""
        """A note for every free reply, after any recalled knowledge (how much to say)."""
        self._clock = clock
        self._audio_ms = 0.0
        self._last_frame = clock()
        self._recent = bytearray()
        self._turns = 0
        self._utterances = 0
        self.turn: Turn | None = None
        self.speech: Speech | None = None
        self.overlap: Overlap | None = None
        self._cut: Speech | None = None
        """The last interrupted utterance: a playback report may still correct its history."""
        self._tasks: set[asyncio.Task[None]] = set()
        self.reports: list[p.TurnReport] = []
        self.tags = TagRation()

    # ---- clock and lifecycle ----

    def now_ms(self) -> float:
        """Session audio clock, extended by wall time since the last mic frame."""
        return self._audio_ms + (self._clock() - self._last_frame) * 1000.0

    async def start(self) -> None:
        self.voices.prefetch()
        await self.sink.message(p.State("idle", None))

    async def close(self) -> None:
        turn, self.turn = self.turn, None
        if turn is not None:
            await self._abandon(turn, "closed")
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        # The voice pool belongs to whoever made it (process-wide in the server).

    def _spawn(self, coro: object) -> asyncio.Task[None]:
        task: asyncio.Task[None] = asyncio.create_task(coro)  # type: ignore[arg-type]
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def open_with(
        self, line: str | None, instruction: str = "", cue: str = OPENING_CUE
    ) -> Attempt | None:
        """MEM-0d: she speaks first. ``line`` is said as it is; without one the LLM answers
        ``instruction`` (which history does not keep). None if the user is already talking."""
        if self.turn is not None or self.speech is not None:
            return None
        self._turns += 1
        now = self.now_ms()
        turn = Turn(
            id=self._turns,
            onset_ms=now,
            committed=True,
            commit_ms=now,
            commit_text=cue,
            sockets_before=self.voices.opened,
            opening=True,
        )
        self.turn = turn
        await self.sink.message(p.Prepare(turn.id))
        await self.sink.message(p.State("thinking", turn.id))
        att = self._launch(turn, cue, "opening", fixed=line)
        if line is None:
            att.user = instruction
        await self._release(att)
        return att

    # ---- mic audio ----

    async def feed(self, pcm: bytes) -> None:
        self._audio_ms += len(pcm) / BYTES_PER_MS
        self._last_frame = self._clock()
        keep = int(self.config.preroll_ms * BYTES_PER_MS) + 256 * BYTES_PER_MS
        self._recent.extend(pcm)
        if len(self._recent) > keep:
            del self._recent[: len(self._recent) - keep]
        events = self.tracker.feed(pcm)
        turn = self.turn
        if turn is not None and not turn.committed and turn.asr is not None:
            await turn.asr.send(pcm)
        if "onset" in events:
            await self._onset()
        if self.overlap is not None:
            await self._settle_overlap(self.overlap)
        turn = self.turn
        if turn is not None and not turn.committed:
            await self._listen(turn)

    async def playback(self, report: p.Playback) -> None:
        """The client's account of what it played. Corrects the history of a cut reply."""
        speech = self.speech
        if speech is not None and speech.att.utterance == report.utterance:
            if report.event == "finished":
                speech.finished = True
                self.speech = None
                if self.turn is None and self.overlap is None:
                    await self.sink.message(p.State("idle", None))
            elif report.event == "stopped":
                speech.reported_ms = report.played_ms
        cut = self._cut
        if cut is not None and cut.att.utterance == report.utterance and report.event == "stopped":
            cut.reported_ms = report.played_ms
            if cut.entries is not None:
                cut.entries[1]["content"] = self._heard(cut)

    async def _onset(self) -> None:
        turn = self.turn
        if turn is not None and not turn.committed:
            # The speaker went on: a speculative reply is no longer the turn.
            turn.speculated = False
            if turn.active is not None:
                await self._retire(turn, turn.active, "cancelled")
            return
        speech = self._audible()
        if speech is not None:
            await self._pause(speech)
            return
        if turn is not None and (turn.active is None or turn.active.utterance is None):
            # Committed, but nothing played yet: the user had not finished. Answer both halves.
            await self._yield(turn)
            return
        await self._begin_turn()

    async def _begin_turn(self, carry: str = "") -> None:
        self._turns += 1
        start = (
            self.tracker.speech_start_ms
            if self.tracker.speech_start_ms is not None
            else self.now_ms()
        )
        turn = Turn(id=self._turns, onset_ms=start, sockets_before=self.voices.opened, carry=carry)
        self.turn = turn
        await self.voices.refresh()
        await self.sink.message(p.State("listening", turn.id))
        try:
            turn.asr = await self.asr.start()
        except Exception as exc:
            turn.asr_error = redact(str(exc))
            return
        # Everything since a little before the onset: the confirmed onset lags the first voiced hop.
        back_ms = self._audio_ms - start + self.config.preroll_ms
        await turn.asr.send(bytes(self._recent[-int(back_ms * BYTES_PER_MS) // 2 * 2 :]))
        turn.asr_task = self._spawn(self._read_asr(turn, turn.asr))

    async def _read_asr(self, turn: Turn, stream: ASRStream) -> None:
        try:
            async for update in stream.updates:
                if self.turn is not turn:
                    return
                if update.text:
                    turn.partial = update.text
                if update.is_final:
                    turn.final = update.text
                await self.sink.message(p.Transcript(turn.id, update.text, update.is_final))
        except Exception as exc:
            turn.asr_error = redact(str(exc))
        if self.turn is turn and turn.committed:
            await self._settle_final(turn)

    async def _listen(self, turn: Turn) -> None:
        silence = self.tracker.silence_ms(self.now_ms())
        if silence is None:
            return
        text = turn.partial
        need = (
            self.config.long_ms
            if ends_with_connector(text, japanese=self.japanese)
            else self.config.short_ms
        )
        if silence + 1e-6 >= need:
            await self._commit(turn, text)
            return
        launch = self.config.launch_ms
        if launch is not None and turn.active is None and not turn.speculated and text.strip():
            if silence + 1e-6 >= launch:
                turn.speculated = True
                self._launch(turn, text, "speculate")
        active = turn.active
        if active is not None and silence + 1e-6 >= need - self.config.synth_lead_ms:
            # Correct incomplete ASR once while the reply is still held.
            # Subsequent revisions are checked at commit and final as before.
            if (
                self.japanese
                and active.reason == "speculate"
                and active.text != text
                and not texts_continue(active.text, text)
            ):
                await self._retire(turn, active, "restart-partial")
                active = self._launch(turn, text, "revised")
            active.may_speak.set()

    async def _commit(self, turn: Turn, text: str) -> None:
        turn.committed = True
        turn.commit_ms = self.now_ms()
        turn.speech_end_ms = self.tracker.speech_end_ms
        turn.commit_text = text
        await self.sink.message(p.Prepare(turn.id))
        await self.sink.message(p.State("thinking", turn.id))
        if turn.active is not None and not texts_continue(turn.active.text, text):
            await self._retire(turn, turn.active, "restart-commit")
        if turn.active is None and text.strip():
            self._launch(turn, text, "commit")
        if turn.asr is not None:
            await turn.asr.finish()
        att = turn.active
        if att is not None:
            await self._release(att)
            if att.done.is_set():
                # It finished while held; nothing else will close the turn.
                await self._attempt_over(turn, att)
        if turn.asr is None and not turn.ended:
            await self._settle_final(turn)

    async def _settle_final(self, turn: Turn) -> None:
        """The recogniser has closed: check the final transcript against what is being said."""
        final = (turn.final if turn.final is not None else turn.partial).strip()
        active = turn.active
        if (
            active is not None
            and final
            and active.utterance is None
            and not texts_continue(active.text, final)
        ):
            await self._retire(turn, active, "restart-final")
            active = None
        if active is None and turn.active is None:
            if final:
                await self._release(self._launch(turn, final, "final"))
            else:
                await self._finish_turn(turn, turn.asr_error or "nothing heard")

    # ---- attempts ----

    def _launch(self, turn: Turn, text: str, reason: str, fixed: str | None = None) -> Attempt:
        att = Attempt(
            text=text,
            reason=reason,
            launch_ms=self.now_ms(),
            fixed=fixed,
            user=join_turns(turn.carry, text),
            owner=turn,
        )
        if self.knowledge is not None and fixed is None and not turn.opening:
            picked = self.knowledge.pick(att.user, self._previous_user())
            att.context = context(picked)
            att.recalled = tuple(entry.title for entry in picked)
        if self.style is not None and fixed is None and not turn.opening:
            last = self.history[-1]["content"] if self.history else ""
            hint = self.style.pick(att.user, self._previous_user(), last)
            if hint:
                att.context = f"{att.context}\n\n{hint}" if att.context else hint
        if self.reminder is not None and fixed is None:
            att.context = f"{att.context}\n\n{self.reminder}" if att.context else self.reminder
        if self.japanese and fixed is None:
            att.context = bilingual.instructions(att.context, cued=self.cues)
        turn.attempts.append(att)
        turn.active = att
        att.task = self._spawn(self._drive(turn, att))
        return att

    def _previous_user(self) -> str:
        return next((m["content"] for m in reversed(self.history) if m.get("role") == "user"), "")

    async def _translated(self, att: Attempt) -> None:
        """One TTS task per line gives the exact caption boundary, even without word marks.

        Read tokens continuously while the current line is playing. A separate consumer
        drains the paired lines in order. Both belong to this speculative attempt.
        """
        lines: Channel[bilingual.Line] = Channel()

        async def read() -> None:
            try:
                if att.fixed is not None:
                    att.first_token_ms = self.now_ms()
                    line = bilingual.parse_line(att.fixed)
                    if line:
                        lines.put(line)
                    return
                tokens = self.llm.stream(
                    system=self.system,
                    history=bilingual.for_prompt(self.history, self._scripts),
                    user=att.user,
                    context=att.context,
                )
                parser = bilingual.Lines()
                face = CueReader() if self.cues else None
                async with aclosing(tokens):
                    async for token in tokens:
                        if att.first_token_ms is None:
                            att.first_token_ms = self.now_ms()
                        if face is not None:
                            token = face.push(token)  # the face cue, before 「中文：」
                            att.cue = face.cue
                        for line in parser.push(token):
                            lines.put(line)
                if face is not None:
                    for line in parser.push(face.flush()):
                        lines.put(line)
                tail = parser.flush()
                if tail:
                    lines.put(tail)
            except Exception as exc:
                lines.close(exc)
            finally:
                lines.close()

        producer = asyncio.create_task(read())
        try:
            offset = 0.0
            async for pair in lines:
                await att.may_speak.wait()
                asked = self.now_ms()
                voice, _ = await self.voices.take()
                sent = False
                try:
                    await self.voices.request()
                    if not att.spoke:
                        att.voice_wait_ms = self.now_ms() - asked
                    att.spoke = sent = True
                    await voice.say(pair.spoken)
                    await voice.finish()
                    self.voices.prefetch()
                    start = offset
                    async with asyncio.timeout(30):
                        async for event in voice.events:
                            if isinstance(event, WordMark):
                                mark = WordMark(
                                    start + event.start_ms, start + event.end_ms, event.text
                                )
                                att.marks.append(mark)
                                await self._emit(att, mark)
                                continue
                            if not event.pcm:
                                continue
                            if offset == start:
                                if att.ready_ms is None:
                                    att.ready_ms = self.now_ms()
                                att.clauses.append(pair.spoken)
                                att.pairs.append(pair)
                                att.segments.append((start, start, pair.spoken))
                                await self._emit(att, pair.subtitle)
                            offset += len(event.pcm) * 500 / event.sample_rate
                            att.segments[-1] = (start, offset, pair.spoken)
                            await self._emit(att, event)
                    if start == offset:
                        raise ValueError("empty Japanese audio")
                finally:
                    await self.voices.give_back(voice, spoke=sent)
            if not att.clauses:
                raise ValueError("missing Japanese and Chinese pair")
            att.synth_done = True
        finally:
            producer.cancel()
            await asyncio.gather(producer, return_exceptions=True)

    async def _drive(self, turn: Turn, att: Attempt) -> None:
        if self.japanese:
            try:
                await self._translated(att)
            except VoiceUnavailable as exc:
                att.voice_unavailable = True
                att.error = str(exc)
            except Exception as exc:
                att.error = redact(str(exc)) or type(exc).__name__
            finally:
                att.done.set()
            if turn.active is att:
                await self._attempt_over(turn, att)
            return
        voice = None
        reader: asyncio.Task[None] | None = None
        try:
            buffer = ClauseBuffer()
            pending: list[str] = []
            sends = 0

            async def send() -> None:
                nonlocal sends
                if voice is None or not pending:
                    return
                text = "".join(pending)
                pending.clear()
                asked = self.now_ms()
                await self.voices.request()
                if sends == 0:
                    att.voice_wait_ms = (att.voice_wait_ms or 0.0) + self.now_ms() - asked
                sends += 1
                await voice.say(text)

            async def say(raw: str) -> None:
                nonlocal voice, reader
                clause = speakable(raw)
                if not clause:
                    return
                if voice is None:
                    await att.may_speak.wait()
                    asked = self.now_ms()
                    voice, _how = await self.voices.take()
                    att.voice_wait_ms = self.now_ms() - asked
                    reader = asyncio.create_task(self._read_voice(att, voice.events))
                # Rationed only once the reply is being spoken, so a cancelled speculation
                # does not use up her one sigh.
                clause = self.tags.clause(att, clause)
                if not clause:
                    return
                att.spoke = True
                att.clauses.append(clause)
                await self._emit(att, clause)
                pending.append(clause)
                if sends == 0 and len("".join(pending)) >= self.config.first_send_chars:
                    await send()

            if att.fixed is not None:
                att.first_token_ms = self.now_ms()
                await say(att.fixed)
            else:
                stream = self.llm.stream(
                    system=self.system, history=self.history, user=att.user, context=att.context
                )
                face = CueReader() if self.cues else None
                async with aclosing(stream) as tokens:
                    async for token in tokens:
                        if att.first_token_ms is None:
                            att.first_token_ms = self.now_ms()
                        if face is not None:
                            token = face.push(token)
                            att.cue = face.cue
                        for clause in buffer.push(token):
                            await say(clause)
                if face is not None:
                    for clause in buffer.push(face.flush()):
                        await say(clause)
                tail = buffer.flush()
                if tail:
                    await say(tail)
            await send()
            if voice is not None and reader is not None:
                await voice.finish()
                await asyncio.wait_for(asyncio.shield(reader), timeout=30.0)
                reader.result()
                att.synth_done = True
            elif att.error is None:
                att.error = "the reply was empty"
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            att.error = redact(str(exc)) or type(exc).__name__
        finally:
            if reader is not None and not reader.done():
                reader.cancel()
            if voice is not None:
                await self.voices.give_back(voice, spoke=att.spoke)
            att.done.set()
        if turn.active is att:
            await self._attempt_over(turn, att)

    async def _read_voice(self, att: Attempt, events: Channel[TTSEvent]) -> None:
        async for event in events:
            if isinstance(event, AudioChunk) and att.ready_ms is None:
                att.ready_ms = self.now_ms()
            if isinstance(event, WordMark):
                att.marks.append(event)
            await self._emit(att, event)

    async def _emit(self, att: Attempt, item: AudioChunk | WordMark | str) -> None:
        """Send now if the attempt has been released, otherwise hold it until the commit point."""
        if not att.released:
            att.held.append(item)
            return
        if isinstance(item, str):
            if att.utterance is not None:
                await self.sink.message(p.SpeakText(att.utterance, item))
            else:
                att.held.append(item)
            return
        if isinstance(item, WordMark):
            if att.utterance is not None:
                mark = p.LipsyncMark(item.start_ms, item.end_ms, item.text)
                await self.sink.message(p.Lipsync(att.utterance, [mark]))
            else:
                att.held.append(item)
            return
        if att.utterance is None:
            await self._start_utterance(att)
        assert att.utterance is not None
        att.audio_ms += len(item.pcm) / (item.sample_rate * 2 / 1000.0)
        await self.sink.audio(att.utterance, item.pcm)

    async def _start_utterance(self, att: Attempt) -> None:
        self._utterances += 1
        att.utterance = self._utterances
        att.speak_ms = self.now_ms()
        turn = att.owner or self.turn
        turn_id = turn.id if turn is not None else 0
        if turn is not None:
            self.speech = Speech(att=att, turn=turn, start_ms=att.speak_ms)
        await self.sink.message(p.SpeakStart(att.utterance, turn_id))
        if att.cue is not None:
            await self.sink.message(att.cue.message(att.utterance))
        await self.sink.message(p.State("speaking", turn_id))
        held = [one for one in att.held if not isinstance(one, AudioChunk)]
        att.held = [one for one in att.held if isinstance(one, AudioChunk)]
        for one in held:
            await self._emit(att, one)

    async def _release(self, att: Attempt) -> None:
        att.released = True
        att.may_speak.set()
        held, att.held = att.held, []
        audio = [one for one in held if isinstance(one, AudioChunk)]
        rest = [one for one in held if not isinstance(one, AudioChunk)]
        if audio:
            await self._start_utterance(att)
        # Translated captions immediately precede their PCM, including after speculation.
        for one in held if self.japanese else rest + audio:
            await self._emit(att, one)

    async def _retire(self, turn: Turn, att: Attempt, fate: str) -> None:
        att.fate = fate
        if turn.active is att:
            turn.active = None
        task = att.task
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except BaseException:
                pass
        if att.utterance is not None:
            await self._stop(att, "interrupted")

    async def _stop(self, att: Attempt, reason: Literal["interrupted", "error"]) -> None:
        assert att.utterance is not None
        if self.speech is not None and self.speech.att is att:
            self.speech = None
        await self.sink.message(p.StopAudio(att.utterance))
        await self.sink.message(p.SpeakEnd(att.utterance, reason))

    async def _attempt_over(self, turn: Turn, att: Attempt) -> None:
        if not turn.committed:
            if att.error is not None and not att.voice_unavailable:
                turn.active = None  # a failed speculation; the commit will launch again
            return
        if att.error is None:
            if att.utterance is not None:
                await self.sink.message(p.SpeakEnd(att.utterance, "done"))
            reader = turn.asr_task
            if reader is not None and reader is not asyncio.current_task() and not reader.done():
                # Audio is already out; let the final transcript reach history and the report.
                await asyncio.wait({reader}, timeout=1.0)
            entries = (
                {"role": "user", "content": _said(turn, att)},
                {"role": "assistant", "content": "".join(att.clauses)},
            )
            self.history += entries
            if att.pairs:
                self._scripts[entries[1]["content"]] = bilingual.script(att.pairs)
            if self.speech is not None and self.speech.att is att:
                self.speech.entries = entries  # still playing: an interruption may cut it
            await self._finish_turn(turn, None)
            return
        if att.utterance is not None:
            await self._stop(att, "error")
        att.fate = "failed"
        turn.active = None
        if att.voice_unavailable:
            await self.sink.message(p.Error("voice_offline", att.error, False))
            await self._finish_turn(turn, att.error)
            return
        if turn.opening:
            await self._finish_turn(turn, att.error)  # no greeting beats an apology
            return
        if att.reason == "fallback":
            await self.sink.message(p.Error("tts", att.error, retryable(att.error)))
            await self._finish_turn(turn, att.error)
        elif retryable(att.error) and turn.retries < self.config.retries:
            turn.retries += 1
            await asyncio.sleep(self.config.retry_wait_s * turn.retries)
            if self.turn is turn and turn.active is None:
                await self._release(self._launch(turn, att.text, "retry"))
        else:
            await self.sink.message(p.Error("reply", att.error, retryable(att.error)))
            line = bilingual.FALLBACK if self.japanese else FALLBACK_LINE
            await self._release(self._launch(turn, att.text, "fallback", fixed=line))

    # ---- turn end ----

    # ---- talking over her ----

    def _audible(self) -> Speech | None:
        """Her utterance if the client is still playing it (or holding it paused)."""
        speech = self.speech
        if speech is None or speech.finished:
            return None
        att = speech.att
        if (
            att.synth_done
            and speech.paused_at is None
            and speech.played_ms(self.now_ms()) >= att.audio_ms + TAIL_MS
        ):
            self.speech = None
            return None
        return speech

    async def _pause(self, speech: Speech) -> None:
        assert speech.att.utterance is not None
        now = self.now_ms()
        onset = self.tracker.speech_start_ms if self.tracker.speech_start_ms is not None else now
        speech.paused_at = now
        await self.sink.message(p.PauseAudio(speech.att.utterance))
        early = speech.played_ms(onset) <= self.config.yield_ms
        await self._begin_turn()
        assert self.turn is not None
        self.overlap = Overlap(speech=speech, turn=self.turn, onset_ms=onset, early=early)

    async def _settle_overlap(self, overlap: Overlap) -> None:
        if self.speech is not overlap.speech or self.turn is not overlap.turn:
            self.overlap = None  # her reply failed meanwhile: an ordinary turn
            return
        now = self.now_ms()
        text = overlap.turn.partial
        if text.strip() and not is_backchannel(text, japanese=self.japanese):
            await self._cut_in(overlap)  # words that ask her to stop: no need to wait
            return
        if self.tracker.speaking:
            overlap.offset_ms = None
            if now - overlap.onset_ms >= self.config.backchannel_ms:
                await self._cut_in(overlap)
            return
        if overlap.offset_ms is None:
            end = self.tracker.speech_end_ms
            overlap.offset_ms = end if end is not None else now
        if overlap.offset_ms - overlap.onset_ms >= self.config.backchannel_ms:
            await self._cut_in(overlap)
        elif now - overlap.offset_ms >= self.config.backchannel_wait_ms:
            if overlap.early and not text.strip():
                # A wordless sound just after a commit is the user hesitating (f03: 「呃」),
                # not a reply to her: yield. Late on it is a cough; carry on.
                await self._cut_in(overlap)
            else:
                await self._carry_on(overlap)

    async def _carry_on(self, overlap: Overlap) -> None:
        """A backchannel: resume her where she paused and drop the turn that listened to it."""
        self.overlap = None
        speech = overlap.speech
        if speech.paused_at is not None:
            speech.paused_ms += self.now_ms() - speech.paused_at
            speech.paused_at = None
        assert speech.att.utterance is not None
        await self.sink.message(p.ResumeAudio(speech.att.utterance))
        heard = overlap.turn
        self.turn = None if speech.turn.ended else speech.turn
        if heard.active is not None:
            await self._retire(heard, heard.active, "cancelled")
        await self._finish_turn(heard, "backchannel")
        await self.sink.message(p.State("speaking", speech.turn.id))

    async def _cut_in(self, overlap: Overlap) -> None:
        """A real interruption: stop her for good. Early on it is a yield."""
        self.overlap = None
        speech, before = overlap.speech, overlap.speech.turn
        att = speech.att
        if before.active is not None:
            await self._retire(before, before.active, "yielded" if overlap.early else "interrupted")
        if self.speech is speech:  # synthesis had finished; the client still held the audio
            await self._stop(att, "interrupted")
        if overlap.early:
            if speech.entries is not None:
                for entry in speech.entries:
                    self.history.remove(entry)
            if not before.opening:
                overlap.turn.carry = join_turns(_said(before, att), overlap.turn.carry)
            if not before.ended:
                await self._finish_turn(before, "yielded")
        else:
            if speech.entries is not None:
                speech.entries[1]["content"] = self._heard(speech)
            else:
                speech.entries = (
                    {"role": "user", "content": _said(before, att)},
                    {"role": "assistant", "content": self._heard(speech)},
                )
                self.history += speech.entries
            self._cut = speech
            if not before.ended:
                await self._finish_turn(before, "interrupted")
        await self.sink.message(p.State("interrupted", overlap.turn.id))

    def _heard(self, speech: Speech) -> str:
        """Her reply cut where playback stopped."""
        att = speech.att
        text = "".join(att.clauses)
        played = speech.played_ms(self.now_ms())
        total = len(content(text))
        if att.marks and total:
            spoken = sum(len(content(m.text)) for m in att.marks if m.end_ms <= played + 1e-6)
            return cut_heard(text, spoken / total)
        if att.segments and total:
            # Without word timings, apportion only the phrase actually being heard.
            said = 0.0
            for index, (start, end, clause) in enumerate(att.segments):
                size = len(content(clause))
                duration = end - start
                if not att.synth_done and index == len(att.segments) - 1:
                    duration = max(duration, size * MS_PER_CHAR)
                said += size * min(1.0, max(0.0, (played - start) / max(1.0, duration)))
            return cut_heard(text, said / total)
        length = att.audio_ms if att.synth_done else max(att.audio_ms, total * MS_PER_CHAR)
        return cut_heard(text, played / length if length > 0 else 0.0)

    async def _yield(self, turn: Turn) -> None:
        """The user spoke again before she was heard: drop the reply, answer the whole thing."""
        active = turn.active
        said = "" if turn.opening else _said(turn, active)
        if active is not None:
            await self._retire(turn, active, "yielded")
        await self._finish_turn(turn, "yielded")
        await self._begin_turn(carry=said)

    async def _abandon(self, turn: Turn, reason: str) -> None:
        if turn.active is not None:
            await self._retire(turn, turn.active, reason)
        await self._finish_turn(turn, reason)

    async def _finish_turn(self, turn: Turn, error: str | None) -> None:
        if turn.ended:
            return
        turn.ended = True
        if turn.asr is not None:
            stream, turn.asr = turn.asr, None
            await stream.close()
        task = turn.asr_task
        if task is not None and task is not asyncio.current_task() and not task.done():
            task.cancel()
        kept = next((a for a in reversed(turn.attempts) if a.fate == "kept"), None)
        if kept is not None and kept.recalled:
            log.info("turn %d recalled: %s", turn.id, "、".join(kept.recalled))
        report = p.TurnReport(
            turn=turn.id,
            onset_ms=round(turn.onset_ms, 1),
            commit_ms=None if turn.commit_ms is None else round(turn.commit_ms, 1),
            speech_end_ms=_round(turn.speech_end_ms),
            commit_text=turn.commit_text,
            final_text=turn.final or "",
            launches=len(turn.attempts),
            cancelled=sum(1 for a in turn.attempts if a.fate == "cancelled"),
            restarts=sum(1 for a in turn.attempts if a.fate.startswith("restart")),
            launch_ms=_round(kept.launch_ms if kept else None),
            first_token_ms=_round(kept.first_token_ms if kept else None),
            ready_ms=_round(kept.ready_ms if kept else None),
            speak_ms=_round(kept.speak_ms if kept else None),
            sockets=self.voices.opened - turn.sockets_before,
            voice_wait_ms=_round(kept.voice_wait_ms if kept else None),
            user_text=turn.commit_text
            if turn.opening
            else kept.user
            if kept
            else join_turns(turn.carry, turn.commit_text),
            error=error,
        )
        self.reports.append(report)
        await self.sink.message(report)
        if self.turn is turn:
            self.turn = None
            await self.sink.message(p.State("idle", None))


def _said(turn: Turn, att: Attempt | None) -> str:
    """Everything the user said for this turn, carried words included."""
    own = turn.final or turn.commit_text or (att.text if att is not None else "")
    return join_turns(turn.carry, own)


def _round(value: float | None) -> float | None:
    return None if value is None else round(value, 1)
