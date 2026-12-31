"""Write private user LaunchAgents. The model and SSH have independent lifetimes."""

import os
import plistlib
import subprocess
import sys
import time
from pathlib import Path


def install(root: Path, rev: str, host: str, key: str) -> None:
    release = root / rev
    agent = release / "services/agent"
    worker = root / "worker.sock"
    labels = ["local.amadeus.kurisu-tts", "local.amadeus.kurisu-tunnel"]
    domain = f"gui/{os.getuid()}"
    agents = Path.home() / "Library/LaunchAgents"
    agents.mkdir(parents=True, exist_ok=True)
    env = {
        "PYTHONPATH": str(agent / "src"),
        "TRANSFORMERS_OFFLINE": "1",
        "HF_HUB_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "TOKENIZERS_PARALLELISM": "false",
    }
    jobs = [
        [str(root / "env/bin/python"), "-Bus", "-m", "agent.mac_tts", str(release), str(worker)],
        ["/bin/bash", str(agent / "deploy/kurisu-tunnel.sh"), host, key],
    ]
    for label in reversed(labels):
        service = f"{domain}/{label}"
        if (
            subprocess.call(
                ["launchctl", "print", service],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            == 0
        ):
            subprocess.run(["launchctl", "bootout", service], check=True)
    for label, args in zip(labels, jobs, strict=True):
        output = root / f"{label}.log"
        output.touch(mode=0o600)
        config = {
            "Label": label,
            "ProgramArguments": args,
            "WorkingDirectory": str(root),
            "RunAtLoad": True,
            "KeepAlive": True,
            "ProcessType": "Interactive",
            "ThrottleInterval": 15,
            "StandardErrorPath": str(output),
            "StandardOutPath": str(output),
            "EnvironmentVariables": env if label == labels[0] else {},
        }
        plist = agents / f"{label}.plist"
        plist.write_bytes(plistlib.dumps(config))
        plist.chmod(0o600)
        subprocess.run(["launchctl", "bootstrap", domain, str(plist)], check=True)
    (root / "revision").write_text(f"origin/main {rev}\n")
    for _ in range(60):
        if worker.is_socket():
            return
        time.sleep(1)
    raise SystemExit(f"Worker unavailable, inspect {root}/{labels[0]}.log")


if __name__ == "__main__":
    install(Path(sys.argv[1]), *sys.argv[2:])
