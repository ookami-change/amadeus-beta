"""WebSocket server: one ``Engine`` per connection.

    python -m agent.server --port 8765            # real vendors, keys from the environment / .env
    python -m agent.server --port 8765 --mock     # in-process vendors, energy VAD, costs nothing

Protocol: ``packages/protocol/spec.json``. Each session writes its turn reports
and errors as JSON lines under ``--log-dir`` (transcripts included, so the
directory stays on the server and out of git). Audio is never written.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import time
import uuid
from collections.abc import Callable
from dataclasses import asdict, replace
from pathlib import Path
from typing import TextIO

import httpx
from websockets.asyncio.server import ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from agent import cast, cue
from agent import protocol as p
from agent.cast import DEFAULT_VERBOSITY, SHOP, Address
from agent.engine import Engine, TurnConfig
from agent.knowledge import Knowledge
from agent.memory.consolidate import QwenJSON
from agent.memory.recall import opening_instruction, remembered, system_prompt
from agent.memory.service import Memory, valid_user
from agent.memory.store import Store
from agent.ratelimit import RateGate
from agent.settings import AGENT_ROOT, Settings, load_dotenv
from agent.style import Style
from agent.vad import SileroVAD, SpeechTracker
from agent.vendors.asr_volc import VolcASR
from agent.vendors.llm_qwen import QwenLLM, http_client
from agent.vendors.mock import MockASR, MockJSON, MockLLM, MockVoice
from agent.vendors.tts_local import FrierenModel, LocalModel, LocalVoice
from agent.vendors.tts_mac import OFFLINE, MacVoice
from agent.vendors.tts_minimax import MiniMaxVoice
from agent.vendors.types import ASR, LLM, Voice
from agent.voices import Voices

PERSONAS = cast.PERSONAS
# xiaoman (2026-12-17) matches the Live2D model; kelaode is persona v1, the maid;
# kurisu (2026-12-18) is Makise Kurisu, for the owner's private use only.
DEFAULT_PERSONA = cast.DEFAULT_PERSONA


def persona_settings(settings: Settings, name: str) -> Settings:
    """The persona's own voice from ``personas/personas.json``, if it has one."""
    own = cast.manifest().get(name)
    if own is None:
        return settings
    voice_id = ""
    if name == "kurisu" and not settings.kurisu_tts_socket:
        voice_id = settings.kurisu_voice_id
        # An account-specific voice ID stays out of this public repository.
        private_id = AGENT_ROOT / "models" / "kurisu" / "voice-id"
        if not voice_id and private_id.is_file():
            voice_id = private_id.read_text(encoding="utf-8").strip()
    return replace(
        settings,
        speech_language=own.get("language", "Chinese"),
        kurisu_voice_id=voice_id,
        kurisu_local_dir=settings.kurisu_local_dir if name == "kurisu" else "",
        kurisu_tts_socket=settings.kurisu_tts_socket if name == "kurisu" else "",
        frieren_local_dir=settings.frieren_local_dir if name == "frieren" else "",
        minimax_voice=voice_id or own.get("voice") or settings.minimax_voice,
        minimax_emotion=own.get("emotion", settings.minimax_emotion),
    )


def persona_path(name: str) -> Path:
    path = PERSONAS / f"{name}.md"
    if not path.is_file():
        raise SystemExit(f"unknown persona {name!r} (have: {', '.join(cast.names())})")
    return path


log = logging.getLogger("agent")
IDLE_S = 600.0
"""Ten minutes with nobody talking ends the session (and starts consolidation, MEM-0b)."""
OPENING_DELAY_S = 0.8
"""After the welcome, before she speaks first: the page has just come in."""


def energy_probability(hop: bytes) -> float:
    """A stand-in for Silero in ``--mock`` runs: loud is speech."""
    import numpy as np

    samples = np.frombuffer(hop, dtype=np.int16).astype(np.float32)
    rms = float(np.sqrt(np.mean(samples * samples))) if samples.size else 0.0
    return 1.0 if rms > 500.0 else 0.0


class Vendors:
    """Process-wide clients: one HTTP pool for the LLM, one MiniMax rate gate and socket pool."""

    def __init__(self, settings: Settings, *, mock: bool) -> None:
        self.mock = mock
        if settings.mac_voice and settings.local_voice:
            raise ValueError("choose one of KURISU_LOCAL_DIR and KURISU_TTS_SOCKET")
        self.local: LocalModel | None = None
        if settings.local_voice and not mock:
            self.local = (
                FrierenModel(settings.frieren_local_dir)
                if settings.frieren_local_dir
                else LocalModel(settings.kurisu_local_dir)
            )
        self.settings = settings
        # 1.5 s of slack on the window: at 10/min with no slack MiniMax still
        # refused 3 opens in the first M1-2 replay, so its clock and ours differ.
        self.gate = RateGate(
            settings.minimax_rpm if not mock and not self.local else 600, window_s=61.5
        )
        self.http: httpx.AsyncClient | None = None
        self.llm: LLM
        self.asr: ASR
        if mock:
            self.asr = MockASR(lambda heard_ms: "店长，你来了。" if heard_ms > 300 else "")
            self.llm = (
                MockLLM(
                    "连上了啊。|つながったのね。\n今天过得怎么样？|今日はどうだった？",
                    first_token_s=0.3,
                )
                if settings.speech_language == "Japanese"
                else MockLLM(first_token_s=0.3)
            )
        else:
            self.http = http_client()
            self.asr = VolcASR(settings)
            self.llm = QwenLLM(settings, self.http)
        # One warm socket for the process, not one per session: a session that
        # ends would otherwise throw away a socket it paid quota for.
        self.voices = (
            Voices(self.voice, RateGate(600), max_idle_s=5)
            if settings.mac_voice
            else Voices(self.voice, self.gate)
        )

    def voice_label(self) -> str:
        """Describe the active adapter without exposing a private speaker ID."""
        if self.mock:
            return "mock"
        if self.settings.mac_voice:
            return "Mac Qwen3-TTS (round 6 only)"
        if isinstance(self.local, FrierenModel):
            return "local Qwen3-TTS CustomVoice (Ono_Anna)"
        if self.local:
            return "local Qwen3-TTS"
        if self.settings.kurisu_voice_id:
            return "custom Japanese"
        return self.settings.minimax_voice

    def voice(self) -> Voice:
        if self.mock:
            return MockVoice(first_audio_s=0.15)
        if self.local is not None:
            return LocalVoice(self.local)
        if self.settings.mac_voice:
            return MacVoice(self.settings.kurisu_tts_socket)
        return MiniMaxVoice(self.settings, emotion=self.settings.minimax_emotion or None)

    def probability(self) -> Callable[[bytes], float]:
        if self.mock:
            return energy_probability
        return SileroVAD(self.settings.vad_model).probability

    async def warm(self) -> None:
        if self.local is not None:
            await self.local.warm()
        if isinstance(self.llm, QwenLLM):
            await self.llm.warm()

    async def close(self) -> None:
        await self.voices.close()
        if self.local is not None:
            await self.local.close()
        if self.http is not None:
            await self.http.aclose()


class WsSink:
    def __init__(self, ws: ServerConnection, log_file: TextIO | None) -> None:
        self.ws = ws
        self.log_file = log_file

    def log(self, message: p.Message) -> None:
        if self.log_file is not None:
            row = {"type": message.TYPE, "at": time.time(), **asdict(message)}
            self.log_file.write(json.dumps(row, ensure_ascii=False) + "\n")
            self.log_file.flush()

    async def message(self, message: p.Message) -> None:
        if isinstance(message, (p.TurnReport, p.Error)):
            self.log(message)
        if isinstance(message, p.Error) and message.code == "voice_offline":
            await self.ws.close(4001, message.message)
            return
        try:
            await self.ws.send(message.to_json())
        except ConnectionClosed:
            pass

    async def audio(self, utterance: int, pcm: bytes) -> None:
        try:
            await self.ws.send(p.speech_frame(utterance, pcm))
        except ConnectionClosed:
            pass


async def session(
    ws: ServerConnection,
    vendors: Vendors,
    *,
    system: str,
    history: list[dict[str, str]],
    config: TurnConfig,
    log_dir: Path | None,
    memory: Memory | None = None,
    idle_s: float = IDLE_S,
    frozen: bool = False,
    address: Address = SHOP,
    knowledge: Knowledge | None = None,
    style: Style | None = None,
    prompts: Callable[[p.Verbosity], str] | None = None,
    reminders: Callable[[p.Verbosity], str | None] | None = None,
    verbosity: p.Verbosity = DEFAULT_VERBOSITY,
) -> None:
    """``frozen``: memory is read and injected, but she does not speak first and nothing is
    written or consolidated (the latency replay with memory, MEM-0's "不阻塞" check).

    ``prompts`` gives the persona at each length (``Persona.prompt``); without it ``system``
    is used whatever the client asks. ``verbosity`` is the length when the client does not
    say; a ``settings`` message changes it for her next reply."""
    try:
        first = await asyncio.wait_for(ws.recv(), timeout=10)
        hello = p.parse(first)
    except (TimeoutError, p.ProtocolError, ConnectionClosed) as exc:
        await ws.close(1002, f"expected hello: {exc}"[:120])
        return
    if not isinstance(hello, p.Hello) or hello.sample_rate != p.MIC_SAMPLE_RATE:
        await ws.close(1002, "expected hello at 16 kHz")
        return
    mac = (
        vendors.settings.kurisu_tts_socket
        if vendors.settings.mac_voice and not vendors.mock
        else ""
    )
    if mac and not await MacVoice.available(mac):
        # Fail before opening the microphone stream or touching conversation memory.
        await ws.close(4001, OFFLINE)
        return
    session_id = uuid.uuid4().hex[:12]
    log_file = None
    if log_dir is not None:
        log_dir.mkdir(parents=True, exist_ok=True)
        log_file = (log_dir / f"{time.strftime('%Y%m%d-%H%M%S')}-{session_id}.jsonl").open(
            "a", encoding="utf-8"
        )
    sink = WsSink(ws, log_file)
    user = valid_user(hello.user) if memory is not None else None
    length: p.Verbosity = hello.verbosity or verbosity
    block: str | None = None
    if memory is not None and user is not None:
        if not frozen:
            memory.store.start_session(user, session_id)
        block = remembered(memory.store, user, now=time.time(), session=session_id, address=address)

    expressions = bool(hello.expressions)

    def compose(chosen: p.Verbosity) -> str:
        base = prompts(chosen) if prompts is not None else system
        if expressions:
            base = f"{base}\n\n{cue.instruction(address.who)}"
        return base if block is None else system_prompt(base, block)

    def remind(chosen: p.Verbosity) -> str | None:
        note = reminders(chosen) if reminders is not None else None
        if not expressions:
            return note
        return cue.REMINDER if note is None else f"{note}\n{cue.REMINDER}"

    system = compose(length)
    engine = Engine(
        asr=vendors.asr,
        llm=vendors.llm,
        voices=vendors.voices,
        tracker=SpeechTracker(vendors.probability()),
        sink=sink,
        system=system,
        history=history,
        config=config,
        knowledge=knowledge,
        style=style,
        japanese=vendors.settings.speech_language == "Japanese",
    )
    engine.reminder = remind(length)
    engine.cues = expressions
    log.info(
        "session %s from %s (%s)%s, %s%s",
        session_id,
        ws.remote_address,
        hello.client,
        " with memory" if user is not None else "",
        length,
        ", with expressions" if expressions else "",
    )
    background: list[asyncio.Task[None]] = []
    try:
        await ws.send(p.Welcome(p.PROTOCOL_VERSION, session_id, p.SPEECH_SAMPLE_RATE).to_json())
        if mac:
            await vendors.voices.refresh()
            background.append(asyncio.create_task(_watch_mac(ws, mac)))
        await engine.start()
        background.append(asyncio.create_task(_watch_idle(ws, engine, idle_s)))
        if memory is not None and user is not None and not frozen:
            background.append(asyncio.create_task(_open(engine, memory, user, session_id, address)))
        async for frame in ws:
            if isinstance(frame, bytes):
                await engine.feed(p.mic_pcm(frame))
                continue
            message = p.parse(frame)
            if isinstance(message, p.Ping):
                await ws.send(
                    p.Pong(message.id, message.client_ms, round(engine.now_ms(), 1)).to_json()
                )
            elif isinstance(message, p.Bye):
                break
            elif isinstance(message, p.Playback):
                await engine.playback(message)
            elif isinstance(message, p.ClientTurn):
                sink.log(message)  # M1-5: the client's T1, next to the turn report
            elif isinstance(message, p.Stall):
                sink.log(message)  # the stutters the owner heard on 12-19, where and how long
                log.info(
                    "session %s stall: utterance %d at %.0f ms, %.0f ms",
                    session_id,
                    message.utterance,
                    message.played_ms,
                    message.stall_ms,
                )
            elif isinstance(message, p.Settings):
                if message.verbosity != length:
                    length = message.verbosity
                    engine.system = compose(length)  # from her next launch on
                    engine.reminder = remind(length)
                    sink.log(message)
                    log.info("session %s verbosity %s", session_id, length)
    except p.ProtocolError as exc:
        await sink.message(p.Error("protocol", str(exc), False))
    except ConnectionClosed:
        pass
    finally:
        for task in background:
            task.cancel()
        await asyncio.gather(*background, return_exceptions=True)
        await engine.close()
        if memory is not None and user is not None and not frozen:
            memory.store.end_session(session_id, engine.history)
            memory.later(user, session_id)
        if log_file is not None:
            log_file.close()
        log.info("session %s closed", session_id)


async def _open(
    engine: Engine, memory: Memory, user: str, session: str, address: Address = SHOP
) -> None:
    """MEM-0d: the prepared line if there is one, otherwise one made up now."""
    await asyncio.sleep(OPENING_DELAY_S)
    store = memory.store
    prepared = store.next_opening(user)
    if prepared is not None and engine.japanese:
        # The stored cue can be Chinese, including openings saved before the switch.
        # Render it afresh, without leaking either the cue or the translation into history.
        ask = (
            f"（对方连上了。按这个话题自然打招呼，使用中文：字幕|日语：口语格式：{prepared.line}）"
        )
        att = await engine.open_with(None, ask, cue=address.cue)
        if att is not None:
            await att.done.wait()
            if att.error is None and att.clauses and att.fate == "kept":
                store.use_opening(user, prepared)
        return
    if prepared is not None:
        if await engine.open_with(prepared.line, cue=address.cue) is not None:
            store.use_opening(user, prepared)
        return
    ask = opening_instruction(store, user, session=session, address=address)
    att = await engine.open_with(None, ask, cue=address.cue)
    if att is None:
        return
    await att.done.wait()
    said = "".join(att.clauses)
    if said and att.error is None:
        store.add_opening(user, said, "now", session=session, used=True)  # for variety (I3)


async def _watch_mac(ws: ServerConnection, path: str) -> None:
    """Release the client's microphone and show the reconnect action on loss."""
    while True:
        await asyncio.sleep(5)
        if not await MacVoice.available(path):
            await asyncio.sleep(0.4)
            if not await MacVoice.available(path):
                await ws.close(4001, OFFLINE)
                return


async def _watch_idle(ws: ServerConnection, engine: Engine, idle_s: float) -> None:
    loop = asyncio.get_running_loop()
    last = loop.time()
    while True:
        await asyncio.sleep(min(30.0, idle_s / 4))
        if engine.turn is not None or engine.speech is not None:
            last = loop.time()
        elif loop.time() - last >= idle_s:
            await ws.close(1000, "idle")
            return


async def main_async(args: argparse.Namespace) -> None:
    load_dotenv()
    persona = cast.load(args.persona, knowledge=not args.no_knowledge)
    settings = persona_settings(Settings.from_environ(), args.persona)
    if not args.mock:
        missing = settings.missing()
        if missing:
            raise SystemExit("missing " + ", ".join(missing))
        if not settings.vad_model.is_file():
            raise SystemExit(
                f"VAD model not found: {settings.vad_model} (run scripts/download_models.sh)"
            )
    vendors = Vendors(settings, mock=args.mock)
    await vendors.warm()
    memory: Memory | None = None
    if not args.no_memory:
        # A mock run keeps its memory in RAM unless told where: no test data in the real file.
        db = args.memory_db or (Path(":memory:") if args.mock else settings.memory_db)
        llm = MockJSON() if args.mock else QwenJSON(settings)
        memory = Memory(Store(db), llm, persona.address)
        memory.recover()
        log.info("memory in %s (%s)", db, "mock" if args.mock else settings.qwen_memory_model)
    system = persona.system
    log.info(
        "persona %s, voice %s (%s), %s",
        args.persona,
        vendors.voice_label(),
        settings.minimax_emotion or "any emotion",
        f"knowledge {len(persona.knowledge.entries)} entries"
        if persona.knowledge is not None
        else "no knowledge",
    )
    history: list[dict[str, str]] = []
    if args.history:
        history = json.loads(Path(args.history).read_text(encoding="utf-8"))
    launch_ms = args.launch_ms
    if launch_ms is None:
        launch_ms = 220.0 if settings.mac_voice else 400.0
    config = TurnConfig(launch_ms=None if args.serial else launch_ms)
    if settings.mac_voice and not args.serial:
        # Overlap inference with endpoint detection. Keep the same playback gate.
        config = replace(config, synth_lead_ms=850.0)

    active = 0

    async def handler(ws: ServerConnection) -> None:
        nonlocal active
        # A public test page must not let a leaked link run up the vendors' bills.
        if args.max_sessions and active >= args.max_sessions:
            await ws.close(1013, "busy")
            return
        active += 1
        try:
            await session(
                ws,
                vendors,
                system=system,
                history=history,
                config=config,
                log_dir=args.log_dir,
                memory=memory,
                frozen=args.memory_frozen,
                address=persona.address,
                knowledge=persona.knowledge,
                style=persona.style,
                prompts=persona.prompt,
                reminders=persona.reminder,
                verbosity=args.verbosity,
            )
        finally:
            active -= 1

    async with serve(handler, args.host, args.port, max_size=1 << 20) as server:
        log.info("listening on %s:%s (%s)", args.host, args.port, "mock" if args.mock else "live")
        try:
            await server.serve_forever()
        finally:
            await vendors.close()
            if memory is not None:
                await memory.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Amadeus conversation server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument(
        "--persona",
        default=os.environ.get("AGENT_PERSONA") or DEFAULT_PERSONA,
        help="prompts/personas/<name>.md (env AGENT_PERSONA)",
    )
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--mock", action="store_true", help="in-process vendors; costs nothing")
    parser.add_argument("--history", help="JSON list of prior messages to start every session with")
    parser.add_argument(
        "--launch-ms", type=float, help="speculate at 220 ms for Mac, 400 ms otherwise"
    )
    parser.add_argument("--serial", action="store_true", help="no speculative launch (baseline)")
    parser.add_argument("--log-dir", type=Path, default=AGENT_ROOT / "logs")
    parser.add_argument("--memory-db", type=Path, help="MEM-0's file (default AGENT_MEMORY_DB)")
    parser.add_argument("--no-memory", action="store_true", help="no memory, no opening line")
    parser.add_argument(
        "--memory-frozen",
        action="store_true",
        help="inject memory but never write it and never speak first (latency replays)",
    )
    parser.add_argument(
        "--verbosity",
        choices=["concise", "balanced", "talkative"],
        default=os.environ.get("AGENT_VERBOSITY") or DEFAULT_VERBOSITY,
        help="how much she says when the client does not say (env AGENT_VERBOSITY)",
    )
    parser.add_argument(
        "--no-knowledge",
        action="store_true",
        help="leave out prompts/knowledge/<persona>.md (KB-0's control runs)",
    )
    parser.add_argument(
        "--max-sessions", type=int, default=0, help="refuse more at once (close 1013); 0 = no cap"
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(main_async(args))


if __name__ == "__main__":
    main()
