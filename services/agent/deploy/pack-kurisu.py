"""Package only the two selected private references for the offline worker."""

import json
import os
import shutil
import sys
from pathlib import Path


def pack(references: Path, selection: Path, target: Path) -> None:
    src = json.loads((references / "manifest.json").read_text())
    spec = json.loads((selection / "manifest.json").read_text())
    if any(src[k] != spec[k] for k in ("speaker_hash", "model_sha256")):
        raise ValueError("mismatched model or speaker")
    if spec["style_profiles"] != ["normal", "retort"] or spec["fir"]["sr"] != 32000:
        raise ValueError("unexpected profile")
    os.umask(0o077)
    slim = {k: spec[k] for k in ("speaker_hash", "model_sha256", "synthesis", "fir")}
    slim["styles"] = {
        name: {key: src["styles"][name][key] for key in ("text", "sha256")}
        for name in spec["style_profiles"]
    }
    for name in ("normal.wav", "retort.wav", "speaker.npy"):
        shutil.copyfile(references / name, target / name)
    (target / "profile.json").write_text(json.dumps(slim))


if __name__ == "__main__":
    pack(*(Path(arg) for arg in sys.argv[1:]))
