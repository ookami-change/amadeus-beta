"""Private MLX voice profile shared by the local adapter and the Mac worker."""

from __future__ import annotations

import hashlib
import json
from importlib import import_module
from pathlib import Path
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray


def _check(path: Path, digest: str) -> None:
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != digest:
            raise ValueError(f"voice profile mismatch: {path.name}")


Persona = Literal["kurisu", "frieren"]


def frieren_delivery(text: str) -> tuple[str, int]:
    # Reserve the brighter voice for wanting to learn something. Offering to
    # teach Fern or thanking someone should still sound conversational.
    phrase = text.rstrip("。？?！!…")
    if phrase.endswith(
        ("教えて", "教えてくれる", "教えてほしい", "覚えたい", "習いたい", "試してみたい")
    ):
        return "curious", 178
    # Long phrases need room to breathe. Short answers and gentle
    # reassurances sounded too bright with the same sampling seed.
    if phrase.startswith(("じゃあ、", "そばに", "ここに")):
        return "normal", 87
    if len(phrase) <= 6:
        return "normal", 235
    return "normal", 178


def kurisu_delivery(text: str) -> tuple[str, int]:
    # Most lines, including soft replies and apologies, used the same reference.
    if any(t in text for t in ("なによ", "な、何", "聞かなかったことに", "あんた、", "誰が助手")):
        return "retort", 146
    if text.startswith(("うん", "そっか", "私も", "いいよ", "大丈夫")):
        return "normal", 178
    if text.startswith(("ごめん", "ちょっと", "うるさい")):
        return "normal", 41
    if text.startswith(("あ、", "ねえ", "ほら")):
        return "normal", 68
    return "normal", 146


class Profile:
    def __init__(self, directory: Path, model: Any, *, persona: Persona) -> None:
        spec = json.loads((directory / "profile.json").read_text())
        # Existing round-six packages predate the persona field.
        if spec.get("persona", "kurisu") != persona:
            raise ValueError(f"expected a {persona} voice profile")
        self._delivery = frieren_delivery if persona == "frieren" else kurisu_delivery
        styles = ("normal", "curious" if persona == "frieren" else "retort")
        if set(spec["styles"]) != set(styles):
            raise ValueError(f"unexpected voice styles for {persona}")
        if not spec["synthesis"].get("stream") or spec["fir"]["sr"] != 32000:
            raise ValueError("expected streaming synthesis with 32 kHz output EQ")
        self._mx = import_module("mlx.core")
        self._mx.set_cache_limit(256 * 1024 * 1024)
        self._directory = directory
        self._styles = spec["styles"]
        _check(directory / "base/model.safetensors", spec["model_sha256"])
        _check(directory / "speaker.npy", spec["speaker_hash"])
        for style in styles:
            if not self._styles[style]["text"].strip():
                raise ValueError(f"empty {style} transcript")
            _check(directory / f"{style}.wav", self._styles[style]["sha256"])
        speaker = np.load(directory / "speaker.npy", allow_pickle=False)
        if speaker.shape != (2048,) or not np.isfinite(speaker).all():
            raise ValueError("invalid speaker vector")
        vector = self._mx.array(speaker[None, :])
        self._mx.eval(vector)
        # Use the averaged speaker for both references. Avoid changing the MLX
        # class globally: a separate instance may use the ordinary ref.wav.
        self.used = False

        def extract(audio: Any, sr: int = 24000) -> Any:
            self.used = True
            return vector

        object.__setattr__(model, "extract_speaker_embedding", extract)
        self._synthesis = spec["synthesis"]
        fir = spec["fir"]
        self.taps = import_module("scipy.signal").firwin2(
            fir["length"], fir["freq"], 10 ** (np.asarray(fir["db"]) / 20), fs=fir["sr"]
        )

    def options(self, text: str) -> dict[str, Any]:
        name, seed = self._delivery(text)
        self._mx.random.seed(seed)
        self.used = False
        return {
            **self._synthesis,
            "ref_audio": str(self._directory / f"{name}.wav"),
            "ref_text": self._styles[name]["text"],
            "max_tokens": min(400, max(self._synthesis["max_tokens"], len(text) * 5)),
        }


class Equalizer:
    """Stream the listening EQ. Keep 45 ms of pre-roll before the first onset."""

    def __init__(self, taps: NDArray[np.float64]) -> None:
        self.taps = taps
        self.history = np.zeros(len(taps) - 1)
        self._leading: NDArray[np.float64] | None = np.zeros(0)

    def apply(self, samples: NDArray[np.float64]) -> NDArray[np.float64]:
        joined = np.concatenate((self.history, samples))
        self.history = joined[-len(self.history) :].copy()
        filtered = np.convolve(joined, self.taps, "valid")
        if self._leading is not None:
            filtered = np.concatenate((self._leading, filtered))
            voiced = np.flatnonzero(np.abs(filtered) >= 0.002)
            if not voiced.size:
                self._leading = filtered[-1440:].copy()
                return filtered[:0]
            filtered = filtered[max(0, int(voiced[0]) - 1440) :]
            self._leading = None
        # Fixed +4 dB from the listening calibration. No per-block gain pumping.
        return filtered * 10 ** (4 / 20)
