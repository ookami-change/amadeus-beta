"""Settings from the environment. Secrets stay in the process environment, never in logs."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

AGENT_ROOT = Path(__file__).resolve().parents[2]


def load_dotenv(start: Path | None = None) -> Path | None:
    """Load the nearest ``.env`` without overriding variables already set.

    Values are not shell-quoted: ``MINIMAX_TTS_VOICE`` contains parentheses.
    """
    here = (start or Path.cwd()).resolve()
    for directory in (here, *here.parents):
        candidate = directory / ".env"
        if candidate.is_file():
            for raw in candidate.read_text(encoding="utf-8").splitlines():
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                if key.strip():
                    os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))
            return candidate
    return None


def _get(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Settings:
    volc_speech_key: str
    volc_asr_resource: str
    volc_asr_url: str
    dashscope_key: str
    dashscope_base_url: str
    qwen_model: str
    qwen_memory_model: str
    """The flagship tier for consolidation (MEM-0b; owner chose qwen3.8-max 2026-12-18)."""
    memory_db: Path
    """MEM-0's SQLite file; outside the repository by default."""
    minimax_key: str
    minimax_base_url: str
    minimax_model: str
    minimax_voice: str
    minimax_emotion: str
    minimax_rpm: int
    vad_model: Path
    speech_language: str = "Chinese"
    kurisu_voice_id: str = ""
    kurisu_local_dir: str = ""
    kurisu_tts_socket: str = ""
    frieren_local_dir: str = ""

    @classmethod
    def from_environ(cls) -> Settings:
        return cls(
            kurisu_voice_id=_get("KURISU_VOICE_ID"),
            kurisu_local_dir=_get("KURISU_LOCAL_DIR"),
            kurisu_tts_socket=_get("KURISU_TTS_SOCKET"),
            frieren_local_dir=_get("FRIEREN_LOCAL_DIR"),
            volc_speech_key=_get("VOLC_SPEECH_API_KEY"),
            volc_asr_resource=_get("VOLC_ASR_RESOURCE", "volc.seedasr.sauc.duration"),
            volc_asr_url=_get(
                "VOLC_ASR_URL", "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async"
            ),
            dashscope_key=_get("DASHSCOPE_API_KEY"),
            dashscope_base_url=_get(
                "DASHSCOPE_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1"
            ).rstrip("/"),
            qwen_model=_get("QWEN_MODEL", "qwen3.8-flash"),
            qwen_memory_model=_get("QWEN_MEMORY_MODEL", "qwen3.8-max"),
            memory_db=Path(
                _get(
                    "AGENT_MEMORY_DB",
                    str(Path.home() / ".local" / "share" / "amadeus" / "memory.sqlite3"),
                )
            ).expanduser(),
            minimax_key=_get("MINIMAX_API_KEY"),
            minimax_base_url=_get("MINIMAX_BASE_URL", "https://api.minimaxi.com").rstrip("/"),
            minimax_model=_get("MINIMAX_TTS_MODEL", "speech-2.8-turbo"),
            minimax_voice=_get("MINIMAX_TTS_VOICE", "Chinese (Mandarin)_IntellectualGirl"),
            # 02 §3.2 / R8c: calm by default. Left unset, MiniMax picks an emotion per
            # request, and happy or angry can change her timbre. Empty means "let it pick".
            minimax_emotion=os.environ.get("MINIMAX_TTS_EMOTION", "calm").strip(),
            # The account's synchronous T2A quota (console, raised 2026-12-09): 60 RPM.
            # Counted per synthesis request (each open and each send), not per socket.
            minimax_rpm=int(_get("MINIMAX_RPM", "60")),
            vad_model=Path(
                _get("AMADEUS_VAD_MODEL", str(AGENT_ROOT / "models" / "silero_vad.onnx"))
            ),
        )

    @property
    def local_voice(self) -> bool:
        return bool(
            self.speech_language == "Japanese" and (self.kurisu_local_dir or self.frieren_local_dir)
        )

    @property
    def mac_voice(self) -> bool:
        return bool(self.speech_language == "Japanese" and self.kurisu_tts_socket)

    def missing(self) -> list[str]:
        out = []
        if not self.volc_speech_key:
            out.append("VOLC_SPEECH_API_KEY")
        if not self.dashscope_key:
            out.append("DASHSCOPE_API_KEY")
        if not self.minimax_key and not (self.local_voice or self.mac_voice):
            out.append("MINIMAX_API_KEY")
        return out
