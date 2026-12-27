"""M1-2 and M1-3 acceptance: replay human recordings through the agent server over WebSocket.

Start the server first (``services/agent``, ``python -m agent.server``), then:

    python -m latency.replay_agent --url ws://127.0.0.1:8765 --out latency/results/m1-replay.json

Each recording gets its own session. The client streams the WAV plus 2.5 s of
silence in real time as mic frames, keeps streaming silence until the server is
idle again, and stamps everything it receives on the audio clock (ms of audio
sent). The server's ``turn_report`` carries its own timings on the same clock.

The client plays her audio the way the web client does (``Player``): in real
time from the first frame, paused, resumed and dropped on the server's word,
with ``playback`` reports back. Her voice is not fed back into the mic (the
browser's echo cancellation is assumed perfect).

* **False barge-in**: the first commit lands before the annotated speech end
  (``classify_human_endpoint``, the R3b/R3c/R6b rule).
* **Yield** (M1-3, false barge-ins only): the user resumes at the end of the
  pause the early commit fell in. ``stop_ms`` is from then (or from her first
  audio, if later) to the moment the client stopped playing; ``merged`` is
  whether the reply she finally gave answered the first half too.
* **End to end**: annotated speech end to the first speech frame of the reply
  she was not stopped in. Unlike R6b this includes the socket hop.

``--overlay DIR`` is the other M1-3 test: backchannel and interruption clips
(recorded with ``turns/record/index.html?list=overlap``) are spliced into the
mic stream ``--after-ms`` after she starts answering a base recording. A
backchannel passes if she is never stopped; an interruption passes if playback
stops within 200 ms of the clip's first voiced frame.

``--wav`` replays one file with a given speech end, for smoke tests against
``--mock`` servers where the recordings are not available.
"""

from __future__ import annotations

import argparse
import asyncio
import difflib
import json
import platform
import re
import statistics
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from websockets.asyncio.client import connect

from latency import turn_combo as tc
from latency.human_labels import classify_human_endpoint
from latency.pcm import read_wav, rms, silence
from latency.scoring import Pause, percentile

FRAME_MS = 20.0
FRAME_BYTES = 640
PAD_MS = 2500.0
SETTLE_TIMEOUT_S = 25.0
QUIET_S = 1.5
MIC_TAG = 1
SPEECH_TAG = 2
SPEECH_BYTES_PER_MS = 64  # 32 kHz s16le
STOP_LIMIT_MS = 200.0
PROTOCOL = "0.6.0"
STALL_MIN_MS = 20.0
"""Shorter pauses in her audio are frame jitter; at least this long is recorded."""
STALL_AUDIBLE_MS = 100.0
"""A pause this long in the middle of a sentence is heard as a stutter."""
USER: str | None = None
"""``--user``: sessions carry a memory (MEM-0); run the server with ``--memory-frozen``."""
RECORD_LIST = Path(__file__).resolve().parent / "turns" / "record" / "overlap.json"
_NOT_CONTENT = re.compile(r"[\s\W_]+", re.UNICODE)


class Player:
    """Her audio as a speaker would play it, one utterance at a time, on the client clock."""

    def __init__(self) -> None:
        self.utts: dict[int, dict[str, Any]] = {}
        self.outbox: list[dict[str, Any]] = []

    def _get(self, utterance: int) -> dict[str, Any]:
        return self.utts.setdefault(
            utterance,
            {
                "received_ms": 0.0,
                "played_ms": 0.0,
                "run_from": None,
                "paused": False,
                "stopped": False,
                "ended": None,
                "finished": False,
                "first_at": None,
                "halted_at": None,
                "events": [],
                "starved_at": None,
                "stalls": [],
            },
        )

    def _position(self, u: dict[str, Any], at: float) -> float:
        if u["run_from"] is None:
            return float(u["played_ms"])
        return min(float(u["received_ms"]), float(u["played_ms"]) + at - float(u["run_from"]))

    def _report(self, utterance: int, event: str, played: float, at: float) -> None:
        self.outbox.append(
            {
                "type": "playback",
                "utterance": utterance,
                "event": event,
                "played_ms": round(played, 1),
                "client_ms": round(at, 1),
            }
        )

    def audio(self, utterance: int, nbytes: int, at: float) -> None:
        u = self._get(utterance)
        if u["stopped"]:
            return
        if u["starved_at"] is not None:
            # A real player stops when it runs out and goes on when audio arrives: that pause
            # is what the listener hears as a stutter (the owner heard 3-4 on 12-19).
            stall = at - float(u["starved_at"])
            if stall >= STALL_MIN_MS:
                u["stalls"].append([round(float(u["received_ms"]), 1), round(stall, 1)])
            u["starved_at"] = None
        u["received_ms"] += nbytes / SPEECH_BYTES_PER_MS
        if u["first_at"] is None:
            u["first_at"] = at
            u["run_from"] = at
            self._report(utterance, "started", 0.0, at)

    def control(self, message: dict[str, Any], at: float) -> None:
        kind = message.get("type")
        if kind not in ("pause_audio", "resume_audio", "stop_audio", "speak_end"):
            return
        utterance = int(message["utterance"])
        u = self._get(utterance)
        u["events"].append([kind, round(at, 1)])
        if kind == "speak_end":
            u["ended"] = message.get("reason")
            return
        if u["stopped"] or u["finished"]:
            return
        if kind == "pause_audio":
            if u["run_from"] is not None:
                u["played_ms"] = self._position(u, at)
                u["run_from"] = None
            u["paused"] = True
            u["halted_at"] = u["halted_at"] or at
        elif kind == "resume_audio":
            u["paused"] = False
            u["halted_at"] = None
            if u["first_at"] is not None:
                u["run_from"] = at
        elif kind == "stop_audio":
            u["played_ms"] = self._position(u, at)
            u["run_from"] = None
            u["stopped"] = True
            u["halted_at"] = u["halted_at"] or at
            self._report(utterance, "stopped", u["played_ms"], at)

    def tick(self, at: float) -> None:
        for utterance, u in self.utts.items():
            if u["run_from"] is None or u["stopped"] or u["finished"]:
                continue
            position = self._position(u, at)
            if position >= u["received_ms"]:
                # Underrun or the end: hold the position until more audio or speak_end.
                u["played_ms"], u["run_from"] = position, at
                if u["ended"] is None and not u["paused"] and u["starved_at"] is None:
                    u["starved_at"] = at
                if u["ended"] is not None:
                    u["finished"] = True
                    u["run_from"] = None
                    self._report(utterance, "finished", position, at)

    def busy(self) -> bool:
        return any(not u["stopped"] and not u["finished"] and u["first_at"] is not None for u in self.utts.values())

    def summary(self) -> dict[int, dict[str, Any]]:
        return {
            k: {
                key: (round(v, 1) if isinstance(v, float) else v)
                for key, v in u.items()
                if key not in ("run_from", "starved_at")
            }
            for k, u in self.utts.items()
        }


async def replay(
    url: str, item_id: str, pcm: bytes, *, splice: bytes | None = None, after_ms: float = 0.0
) -> dict[str, Any]:
    """One session. Returns everything received, stamped on the audio clock.

    With ``splice``, that audio replaces the mic stream from ``after_ms`` after her
    first audio frame arrives.
    """
    received: list[dict[str, Any]] = []
    first_speech: dict[int, float] = {}
    player = Player()
    state: dict[str, Any] = {"value": "", "reports": 0, "last": 0.0}
    async with connect(url, max_size=1 << 22) as ws:
        hello = {
            "type": "hello",
            "protocol": PROTOCOL,
            "client": "replay",
            "sample_rate": 16000,
            "user": USER,
            "verbosity": None,  # the server's default (concise), what the baselines ran at
            "expressions": None,  # no hidden cue: the baselines ran without one
        }
        await ws.send(json.dumps(hello))
        welcome = json.loads(await asyncio.wait_for(ws.recv(), timeout=10))
        if welcome.get("type") != "welcome":
            raise RuntimeError(f"expected welcome, got {welcome.get('type')}")
        origin = time.perf_counter()

        def clock() -> float:
            return (time.perf_counter() - origin) * 1000.0

        async def read() -> None:
            async for frame in ws:
                at = clock()
                state["last"] = at
                if isinstance(frame, bytes):
                    if frame and frame[0] == SPEECH_TAG:
                        utterance = int.from_bytes(frame[1:5], "little")
                        first_speech.setdefault(utterance, at)
                        player.audio(utterance, len(frame) - 5, at)
                    continue
                message = json.loads(frame)
                message["at_ms"] = round(at, 1)
                received.append(message)
                player.control(message, at)
                if message.get("type") == "state":
                    state["value"] = str(message.get("state"))
                if message.get("type") == "turn_report":
                    state["reports"] += 1

        reader = asyncio.create_task(read())
        sent_ms = 0.0
        audio = pcm + silence(PAD_MS)
        offset = 0
        deadline: float | None = None
        splice_at: float | None = None
        spliced = 0
        try:
            while True:
                if offset < len(audio):
                    chunk = audio[offset : offset + FRAME_BYTES]
                    offset += FRAME_BYTES
                else:
                    chunk = silence(FRAME_MS)
                if splice is not None and splice_at is None and first_speech:
                    splice_at = min(first_speech.values()) + after_ms
                if splice is not None and splice_at is not None and sent_ms >= splice_at:
                    if spliced < len(splice):
                        chunk = splice[spliced : spliced + FRAME_BYTES]
                        spliced += FRAME_BYTES
                if len(chunk) < FRAME_BYTES:
                    chunk += silence(FRAME_MS)[: FRAME_BYTES - len(chunk)]
                await ws.send(bytes([MIC_TAG]) + chunk)
                sent_ms += FRAME_MS
                player.tick(clock())
                while player.outbox:
                    await ws.send(json.dumps(player.outbox.pop(0)))
                delay = sent_ms - clock()
                if delay > 0:
                    await asyncio.sleep(delay / 1000.0)
                if offset >= len(audio):
                    if deadline is None:
                        deadline = time.perf_counter() + SETTLE_TIMEOUT_S
                    if time.perf_counter() > deadline:
                        break
                    if splice is None:
                        if state["reports"] and state["value"] == "idle":
                            break
                    elif (
                        (splice_at is not None and spliced >= len(splice))
                        and not player.busy()
                        and state["value"] in ("idle", "speaking")
                        and clock() - state["last"] > QUIET_S * 1000
                    ):
                        break
            await ws.send(json.dumps({"type": "bye"}))
        finally:
            reader.cancel()
            try:
                await reader
            except BaseException:
                pass
    return {
        "id": item_id,
        "received": received,
        "first_speech": first_speech,
        "player": player.summary(),
        "splice_at": splice_at,
    }


def content(text: str | None) -> str:
    return _NOT_CONTENT.sub("", text or "")


def answered_utterance(run: dict[str, Any]) -> int | None:
    """Her reply that played without being stopped: the first one heard through."""
    for utterance, _at in sorted(run["first_speech"].items(), key=lambda kv: kv[1]):
        if not run["player"].get(utterance, {}).get("stopped"):
            return int(utterance)
    return None


def score(item_id: str, speech_end_ms: float, pauses: list[Pause], run: dict[str, Any]) -> dict[str, Any]:
    reports = [m for m in run["received"] if m.get("type") == "turn_report"]
    starts = {m["utterance"]: m["turn"] for m in run["received"] if m.get("type") == "speak_start"}
    errors = [m for m in run["received"] if m.get("type") == "error"]
    committed = [r for r in reports if r.get("commit_ms") is not None]
    first_commit = committed[0]["commit_ms"] if committed else None
    barge = False
    if first_commit is not None:
        barge, _ = classify_human_endpoint(
            speech_end_ms=speech_end_ms, pauses=pauses, t_endpoint_ms=float(first_commit)
        )
    # The server never plays before a commit, so the first speech frame of the reply
    # that was not stopped is the answer.
    # (The client clock trails the server's by up to one frame; do not compare them.)
    utterance = answered_utterance(run)
    heard = run["first_speech"].get(utterance) if utterance is not None else None
    answered = next((r for r in reports if r["turn"] == starts.get(utterance)), None)
    answered = answered or (committed[-1] if committed else None)
    error = None
    if heard is None:
        error = next((r.get("error") for r in reports if r.get("error")), None) or "nothing heard"

    def rel(value: object) -> float | None:
        return None if not isinstance(value, (int, float)) else round(float(value) - speech_end_ms, 1)

    yielded = None
    if barge and first_commit is not None:
        yielded = score_yield(run, pauses, float(first_commit), committed[0], answered)

    return {
        "id": item_id,
        "ok": heard is not None,
        "error": error,
        "speech_end_ms": speech_end_ms,
        "false_barge_in": barge,
        "yield": yielded,
        "e2e_ms": rel(heard),
        "turns": len(reports),
        "launches": sum(int(r["launches"]) for r in reports),
        "cancelled": sum(int(r["cancelled"]) for r in reports),
        "restarts": sum(int(r["restarts"]) for r in reports),
        "sockets": sum(int(r.get("sockets", 0)) for r in reports),
        "voice_wait_ms": answered.get("voice_wait_ms") if answered else None,
        "vendor_errors": [e.get("message") for e in errors],
        "breakdown": {
            "commit": rel(answered.get("commit_ms")) if answered else None,
            "launch": rel(answered.get("launch_ms")) if answered else None,
            "first_token": rel(answered.get("first_token_ms")) if answered else None,
            "ready": rel(answered.get("ready_ms")) if answered else None,
            "speak": rel(answered.get("speak_ms")) if answered else None,
            "heard": rel(heard),
        },
        "commit_text": answered.get("commit_text") if answered else None,
        "final_text": answered.get("final_text") if answered else None,
        "user_text": answered.get("user_text") if answered else None,
        "reports": reports,
        "player": run["player"],
    }


def score_yield(
    run: dict[str, Any],
    pauses: list[Pause],
    first_commit: float,
    early: dict[str, Any],
    answered: dict[str, Any] | None,
) -> dict[str, Any]:
    """After an early commit: did she stop within 200 ms of the user resuming, and merge?"""
    resume = next((p.end_ms for p in pauses if p.start_ms <= first_commit <= p.end_ms + FRAME_MS), None)
    if resume is None:
        # The live VAD's pause did not line up with an annotated one: use the server's onset
        # of the next turn (speech start, back-dated to the first voiced hop).
        later = [m for m in run["received"] if m.get("type") == "turn_report"]
        resume = next((float(m["onset_ms"]) for m in later if m["turn"] == early["turn"] + 1), None)
    first = min(run["first_speech"].items(), key=lambda kv: kv[1], default=None)
    stop_ms = None
    played_before = False
    if first is not None and resume is not None:
        utterance, started = first
        u = run["player"].get(utterance, {})
        played_before = started < resume
        halted = u.get("halted_at")
        if halted is not None and u.get("stopped"):
            stop_ms = round(halted - max(resume, started), 1)
    head = content(early.get("final_text") or early.get("commit_text"))
    tail = content(answered.get("user_text")) if answered else ""
    similarity = difflib.SequenceMatcher(a=head, b=tail[: len(head)]).ratio() if head else 0.0
    merged = bool(head) and similarity >= 0.85 and len(tail) > len(head)
    stopped = first is None or not played_before or (stop_ms is not None and stop_ms <= STOP_LIMIT_MS)
    return {
        "resume_ms": resume,
        "played_before_resume": played_before,
        "stop_ms": stop_ms,
        "stopped_in_time": stopped,
        "merged": merged,
        "first_text": early.get("commit_text"),
        "answered_text": answered.get("user_text") if answered else None,
    }


def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    clean = [r for r in rows if r["ok"] and not r["false_barge_in"]]
    e2e = [float(r["e2e_ms"]) for r in clean]
    parts: dict[str, Any] = {}
    for key in ("commit", "launch", "first_token", "ready", "speak", "heard"):
        values = [float(v) for r in clean if (v := r["breakdown"][key]) is not None]
        parts[key] = {"p50": percentile(values, 50), "p95": percentile(values, 95)}
    tokens = [
        float(r["breakdown"]["first_token"]) - float(r["breakdown"]["launch"])
        for r in clean
        if r["breakdown"]["first_token"] is not None and r["breakdown"]["launch"] is not None
    ]
    waits = [float(w) for r in clean if (w := r.get("voice_wait_ms")) is not None]
    stalls = [(r["id"], s) for r in rows for u in (r.get("player") or {}).values() for s in u.get("stalls", [])]
    audible = [(i, s) for i, s in stalls if s[1] >= STALL_AUDIBLE_MS]
    yields = [r for r in rows if r.get("yield")]
    stops = [float(y["stop_ms"]) for r in yields if (y := r["yield"])["stop_ms"] is not None]
    return {
        "n": len(rows),
        "ok": sum(1 for r in rows if r["ok"]),
        "failed": [r["id"] for r in rows if not r["ok"]],
        "false_barge_in": sum(1 for r in rows if r["ok"] and r["false_barge_in"]),
        "barge_ids": [r["id"] for r in rows if r["ok"] and r["false_barge_in"]],
        "yield": {
            "n": len(yields),
            "stopped_in_time": [r["id"] for r in yields if r["yield"]["stopped_in_time"]],
            "merged": [r["id"] for r in yields if r["yield"]["merged"]],
            "stop_ms": {"p50": percentile(stops, 50), "max": max(stops) if stops else None},
        },
        "e2e_ms": {
            "p50": percentile(e2e, 50),
            "p95": percentile(e2e, 95),
            "mean": round(statistics.mean(e2e), 1) if e2e else None,
            "n": len(e2e),
        },
        "first_token_after_launch_ms": {"p50": percentile(tokens, 50), "p95": percentile(tokens, 95)},
        "breakdown_ms": parts,
        "launches": sum(r["launches"] for r in rows),
        "cancelled": sum(r["cancelled"] for r in rows),
        "restarts": sum(r["restarts"] for r in rows),
        "sockets": sum(r.get("sockets", 0) for r in rows),
        "voice_wait_ms": {"p50": percentile(waits, 50), "p95": percentile(waits, 95)},
        "trial_retries": sum(r.get("trial_retries", 0) for r in rows),
        "stalls": {
            "audible": len(audible),
            "rows_with_audible": len({i for i, _ in audible}),
            "ms": {
                "p50": percentile([s[1] for _, s in audible], 50),
                "max": max((s[1] for _, s in audible), default=None),
            },
            "where": [[i, *s] for i, s in audible],
        },
        "vendor_errors": sum(len(r["vendor_errors"]) for r in rows),
    }


def voice_onset_ms(pcm: bytes) -> float:
    """First 20 ms frame louder than a tenth of the clip's loudest (clean recordings only)."""
    frames = [pcm[i : i + FRAME_BYTES] for i in range(0, len(pcm), FRAME_BYTES)]
    levels = [rms(f) for f in frames]
    peak = max(levels, default=0.0)
    for index, level in enumerate(levels):
        if level >= max(0.01, peak * 0.1):
            return index * FRAME_MS
    return 0.0


def score_overlay(clip: dict[str, Any], base: str, pcm: bytes, run: dict[str, Any]) -> dict[str, Any]:
    splice_at = run.get("splice_at")
    first = min(run["first_speech"].items(), key=lambda kv: kv[1], default=None)
    row: dict[str, Any] = {"id": clip["id"], "kind": clip["kind"], "text": clip["text"], "base": base}
    if splice_at is None or first is None:
        return {**row, "valid": False, "why": "she never spoke"}
    utterance = first[0]
    u = run["player"].get(utterance, {})
    onset = splice_at + voice_onset_ms(pcm)
    events = u.get("events", [])
    halted = next((at for kind, at in events if kind in ("pause_audio", "stop_audio")), None)
    ended_before = u.get("finished") and not any(k in ("pause_audio", "stop_audio") for k, _ in events)
    if ended_before and u.get("received_ms", 0) + first[1] < onset:
        return {**row, "valid": False, "why": "she had finished before the clip"}
    reports = [m for m in run["received"] if m.get("type") == "turn_report"]
    stop_ms = round(halted - onset, 1) if halted is not None else None
    if clip["kind"] == "backchannel":
        passed = not u.get("stopped")
    else:
        passed = bool(u.get("stopped")) and stop_ms is not None and stop_ms <= STOP_LIMIT_MS
    return {
        **row,
        "valid": True,
        "passed": passed,
        "onset_ms": round(onset, 1),
        "stop_ms": stop_ms,
        "events": events,
        "stopped": bool(u.get("stopped")),
        "played_ms": u.get("played_ms"),
        "reports": reports,
    }


def _again(row: dict[str, Any]) -> bool:
    text = " ".join([str(row.get("error") or "")] + [str(e) for e in row.get("vendor_errors", [])]).lower()
    return not row.get("ok", row.get("valid", False)) and any(
        t in text for t in ("rate limit", "429", "closed", "timed out", "timeout")
    )


async def campaign(args: argparse.Namespace) -> dict[str, Any]:
    jobs: list[tuple[str, bytes, float, list[Pause]]] = []
    if args.wav:
        jobs.append((args.wav.stem, read_wav(args.wav), float(args.speech_end_ms), []))
    else:
        items = tc.load(args.annotations, args.volc)
        wanted = [one for one in args.ids.split(",") if one]
        items = [i for i in items if not wanted or i.id in wanted]
        if args.limit:
            items = items[: args.limit]
        jobs = [(i.id, read_wav(args.audio / f"{i.id}.wav"), i.speech_end_ms, i.pauses) for i in items]
    rows: list[dict[str, Any]] = []
    started = datetime.now(UTC).isoformat()
    for item_id, pcm, speech_end, pauses in jobs:
        row: dict[str, Any] = {}
        for trial in range(1, 4):
            try:
                run = await replay(args.url, item_id, pcm)
                row = score(item_id, speech_end, pauses, run)
            except Exception as exc:
                row = {"id": item_id, "ok": False, "error": f"replay: {exc}", "vendor_errors": []}
            row["trial_retries"] = trial - 1
            if row.get("ok") or not _again(row) or trial == 3:
                break
            print(f"{item_id} retry after {row.get('error')} {row['vendor_errors']}", flush=True)
            await asyncio.sleep(20.0)
        rows.append(row)
        y = row.get("yield") or {}
        print(
            f"{item_id} {'ok' if row.get('ok') else row.get('error')} e2e={row.get('e2e_ms')} "
            f"barge={row.get('false_barge_in')} launches={row.get('launches')} "
            f"cancel={row.get('cancelled')} restart={row.get('restarts')} "
            f"sockets={row.get('sockets')} voice_wait={row.get('voice_wait_ms')}"
            + (f" stop_ms={y.get('stop_ms')} merged={y.get('merged')}" if y else ""),
            flush=True,
        )
        await asyncio.sleep(args.gap_s)
    good = [r for r in rows if "breakdown" in r]
    return {
        "kind": "m1-replay",
        "started_at": started,
        "finished_at": datetime.now(UTC).isoformat(),
        "python": platform.python_version(),
        "summary": summarize(good) if good else {},
        "rows": rows,
    }


async def overlay_campaign(args: argparse.Namespace) -> dict[str, Any]:
    clips = json.loads(args.overlay_list.read_text(encoding="utf-8"))
    wanted = [one for one in args.ids.split(",") if one]
    clips = [c for c in clips if not wanted or c["id"] in wanted]
    bases = [one for one in args.bases.split(",") if one]
    rows: list[dict[str, Any]] = []
    started = datetime.now(UTC).isoformat()
    for index, clip in enumerate(clips):
        base = bases[index % len(bases)]
        base_pcm = read_wav(args.audio / f"{base}.wav")
        clip_pcm = read_wav(args.overlay / f"{clip['id']}.wav")
        row: dict[str, Any] = {}
        for trial in range(1, 4):
            try:
                run = await replay(args.url, clip["id"], base_pcm, splice=clip_pcm, after_ms=args.after_ms)
                row = score_overlay(clip, base, clip_pcm, run)
            except Exception as exc:
                row = {"id": clip["id"], "kind": clip["kind"], "valid": False, "error": f"replay: {exc}"}
            row["trial_retries"] = trial - 1
            if row.get("valid") or not _again(row) or trial == 3:
                break
            await asyncio.sleep(20.0)
        rows.append(row)
        print(
            f"{clip['id']} {clip['kind']} base={base} "
            + (
                f"passed={row.get('passed')} stop_ms={row.get('stop_ms')}"
                if row.get("valid")
                else str(row.get("why") or row.get("error"))
            ),
            flush=True,
        )
        await asyncio.sleep(args.gap_s)
    valid = [r for r in rows if r.get("valid")]
    stops = [float(r["stop_ms"]) for r in valid if r["kind"] == "interrupt" and r.get("stop_ms") is not None]
    summary: dict[str, Any] = {
        kind: {
            "n": sum(1 for r in valid if r["kind"] == kind),
            "passed": [r["id"] for r in valid if r["kind"] == kind and r["passed"]],
            "failed": [r["id"] for r in valid if r["kind"] == kind and not r["passed"]],
        }
        for kind in ("backchannel", "interrupt")
    }
    summary["invalid"] = [r["id"] for r in rows if not r.get("valid")]
    summary["interrupt_stop_ms"] = {"p50": percentile(stops, 50), "max": max(stops) if stops else None}
    return {
        "kind": "m1-overlay",
        "started_at": started,
        "finished_at": datetime.now(UTC).isoformat(),
        "after_ms": args.after_ms,
        "summary": summary,
        "rows": rows,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", default="ws://127.0.0.1:8765")
    parser.add_argument("--audio", type=Path, default=Path("/var/lib/amadeus/turns"))
    parser.add_argument("--annotations", type=Path, default=tc.RESULTS / "turns-human-annotations.json")
    parser.add_argument("--volc", type=Path, default=tc.RESULTS / "turns-human-volc.json")
    parser.add_argument("--ids", default="")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--gap-s", type=float, default=3.0)
    parser.add_argument("--wav", type=Path, help="replay one file instead of the annotated set")
    parser.add_argument("--speech-end-ms", type=float, default=0.0)
    parser.add_argument("--overlay", type=Path, help="directory of backchannel/interruption clips")
    parser.add_argument("--overlay-list", type=Path, default=RECORD_LIST)
    parser.add_argument("--bases", default="t03,t06,t09,t13,t17", help="recordings she answers")
    parser.add_argument("--after-ms", type=float, default=2000.0, help="clip starts this long into her reply")
    parser.add_argument("--out", type=Path, default=tc.RESULTS / "m1-replay.json")
    parser.add_argument("--user", help="send this user in hello (memory injected, MEM-0)")
    args = parser.parse_args()
    global USER
    USER = args.user
    payload = asyncio.run(overlay_campaign(args) if args.overlay else campaign(args))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(payload["summary"], ensure_ascii=False, indent=1))
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
