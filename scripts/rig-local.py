"""Build and check a local PSD2Live rig without opening the Cubism Editor (macOS arm64)."""

import argparse
import fcntl
import hashlib
import json
import os
import platform
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
WEB = REPO / "apps/web"
HOME = Path(
    os.getenv("AMADEUS_MEDIA_HOME", Path.home() / ".local/share/amadeus-background")
).resolve()
ROOT = HOME / "autorig"
TOOL = ROOT / "PSD2Live-headless"
VERSION = "3.15.0"
JAR = TOOL / "app/psd2live-headless.jar"
BASE = f"https://github.com/tsunehimatoi/psd2live/releases/download/v{VERSION}/PSD2Live-{VERSION}-"
LOW = ["/usr/sbin/taskpolicy", "-b", "/usr/bin/nice", "-n", "16"]


def sha(path: Path) -> str:
    with path.open("rb") as fp:
        return hashlib.file_digest(fp, "sha256").hexdigest()


def package(name: str, suffix: str, digest: str) -> Path:
    target = ROOT / name
    archive = target if target.exists() else target.with_suffix(".part")
    if archive != target:
        subprocess.run(
            [
                *LOW,
                "curl",
                "-qfsSL",
                "--limit-rate",
                "3M",
                "--proto",
                "=https",
                BASE + suffix,
                "-o",
                archive,
            ],
            check=True,
        )
    if sha(archive) != digest:
        raise ValueError(f"Unexpected release digest for {archive}")
    if archive != target:
        archive.rename(target)
    return target


def plugins() -> set[str]:
    if sha(JAR) != "e58e12a9f09eda2b9e45a56f41e560295ff63bae86e7f7b173d68754ff36840f":
        raise ValueError("Unexpected headless JAR")
    with zipfile.ZipFile(JAR) as z:
        return {
            digest
            for name in z.namelist()
            if name.startswith("algorithm-plugins/") and name.endswith("/plugin.json")
            for digest in json.loads(z.read(name))["files"].values()
        }


def setup() -> None:
    archive = package(
        "psd2live.tar.gz",
        "macos-arm64-headless.tar.gz",
        "122d02890cd88307b30a538aab2f12138009aa1a3a18e7fdbcb468ffbb3074f8",
    )
    if not TOOL.exists():
        with tarfile.open(archive) as tf:
            tf.extractall(ROOT, filter="data")
    # The headless distribution omits seven separate JVM algorithm modules.
    # Read only JARs whose exact hashes the macOS plugin manifests require.
    bundle = package(
        "modules.tar.gz",
        "linux-arm64.tar.gz",
        "17f57ecb6ceef190b89e27579a5807001b63f59b5c07411ac95d733c75b5dae9",
    )
    needed = plugins()
    with tarfile.open(bundle, "r|gz") as tf:
        for item in tf:
            if (
                item.isfile()
                and item.name.startswith("PSD2Live/lib/app/")
                and item.name.endswith(".jar")
            ):
                payload = tf.extractfile(item).read()
                key = hashlib.sha256(payload).hexdigest()
                if key in needed:
                    (JAR.parent / f"{key}.jar").write_bytes(payload)
                    needed.remove(key)
    if needed:
        raise RuntimeError("Missing algorithm modules")


def bind(args: argparse.Namespace) -> None:
    source = args.psd.resolve(strict=True)
    if source.suffix.lower() != ".psd" or not source.is_file():
        raise ValueError("Expected a layered PSD")
    job = Path(tempfile.mkdtemp(prefix="bind-", dir=ROOT / "jobs"))
    print(job, flush=True)
    model = job / "model"
    work = job / "work"
    work.mkdir()
    export = work / "avatar.psd"
    if args.guide_mouth:
        flags = ["--split-eyes"] if args.split_eyes else []
        if args.outfit == "book":
            flags.append("--cape")
        if args.double_resolution:
            flags.append("--double-resolution")
        if args.clean_lashes:
            flags.append("--clean-lashes")
        subprocess.run(
            [*LOW, "node", "scripts/mouth-guide.cjs", source, export, *flags],
            cwd=WEB,
            check=True,
        )
    else:
        shutil.copyfile(source, export)
    profile = f"""(version 1)(allow default)(deny network*)
        (deny file-read-data (require-all (subpath "/Users")
            (require-not (subpath "{TOOL}")) (require-not (subpath "{job}"))))
        (deny file-write* (subpath "/Users"))(allow file-write* (subpath "{job}"))"""
    # Give the compiler neither a user profile nor inherited provider credentials.
    env = {
        "PATH": "/usr/bin:/bin",
        "TMPDIR": str(work),
        "HOME": str(work),
        "LANG": "en_US.UTF-8",
    }
    command = [
        *LOW,
        "/usr/bin/sandbox-exec",
        "-p",
        profile,
        TOOL / "runtime/bin/java",
        "-Djava.awt.headless=true",
        f"-Duser.home={work}",
        f"-Djava.io.tmpdir={work}",
        "-XX:ActiveProcessorCount=2",
        "-Xmx2400m",
        "--enable-native-access=ALL-UNNAMED",
        "-jar",
        JAR,
        "--input",
        export,
        "--output",
        model,
        "--atlas",
        "2048",
        "--lang",
        "en",
        "--mesh-spacing",
        str(args.mesh),
    ]
    with (job / "compiler.log").open("wb") as fp:
        subprocess.run(
            command,
            cwd=work,
            env=env,
            stdout=fp,
            stderr=subprocess.STDOUT,
            check=True,
            timeout=600,
        )
    summary = json.loads((model / "avatar.psd2live.json").read_text())
    manifest = model / "avatar.model3.json"
    if args.outfit:
        # Explicit opt-in for the Amadeus Web rig, never inferred for other models.
        settings = json.loads(manifest.read_text())
        settings["AmadeusOutfit"] = args.outfit
        manifest.write_text(json.dumps(settings, indent=2) + "\n")
    if args.reactions:
        subprocess.run(
            [*LOW, "node", "scripts/reactions.mjs", model], cwd=WEB, check=True
        )
    inputs = {
        "reactions": args.reactions,
        "outfit": args.outfit,
        "sourceSha256": sha(source),
        "bindingInputSha256": sha(export),
        "syntheticMouth": args.guide_mouth,
        "splitEyes": args.split_eyes,
        "cleanLashes": args.clean_lashes,
        "doubleResolution": args.double_resolution,
        "meshSpacing": args.mesh,
        "generator": summary["generator"],
        "summary": summary["summary"],
        "warnings": summary["warnings"],
        "moc3": sha(model / "avatar.moc3"),
        "cmo3": sha(model / "avatar.cmo3"),
    }
    (job / "source.json").write_text(json.dumps(inputs, indent=2) + "\n")
    wav = args.wav.resolve(strict=True)
    subprocess.run(
        [*LOW, "node", "scripts/headless.mjs", job, wav],
        cwd=WEB,
        env={**os.environ, "AMADEUS_MODEL": str(manifest)},
        check=True,
        timeout=240,
    )
    print("Review export warnings:", len(inputs["warnings"]))
    print("Offline preview:", next(job.glob("cubism-*/player.html")))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("psd", type=Path, nargs="?")
    parser.add_argument(
        "--setup", action="store_true", help="Fetch verified tools only"
    )
    parser.add_argument(
        "--guide-mouth",
        action="store_true",
        help="Replace the closed line in a derived test rig",
    )
    parser.add_argument(
        "--split-eyes",
        action="store_true",
        help="Separate paired eye artwork on a guide rig",
    )
    parser.add_argument(
        "--clean-lashes",
        action="store_true",
        help="Trim the attached grey fold on high-resolution dark lash guides",
    )
    parser.add_argument(
        "--double-resolution",
        action="store_true",
        help="Double the fitting grid on small cropped raster guides",
    )
    parser.add_argument(
        "--outfit",
        choices=["portrait", "book"],
        help="Apply the Amadeus portrait or full-body book rig profile",
    )
    parser.add_argument("--mesh", type=int, default=64, choices=[48, 64])
    parser.add_argument(
        "--reactions", action="store_true", help="Include conversational Cubism motions"
    )
    parser.add_argument("--wav", type=Path, default=WEB / "public/audio/sample.wav")
    args = parser.parse_args()
    if args.reactions and (not args.psd or args.outfit):
        parser.error(
            "Use --reactions with a PSD without the book/portrait mesh overrides"
        )
    if args.setup == bool(args.psd) or (
        (args.split_eyes or args.clean_lashes or args.double_resolution or args.outfit)
        and not args.guide_mouth
    ):
        parser.error("Choose --setup or one PSD. Guide options require --guide-mouth")
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("This runner requires Apple Silicon macOS")
    if ROOT.is_relative_to(REPO) or any(c in str(ROOT) for c in '"\\\n'):
        parser.error("Use a private media home outside the repository")
    os.umask(0o077)
    (ROOT / "jobs").mkdir(parents=True, exist_ok=True)
    (HOME / "checks").mkdir(exist_ok=True)
    with (HOME / "checks/.media.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.setup:
            setup()
        for digest in plugins():
            if sha(JAR.parent / f"{digest}.jar") != digest:
                raise ValueError("Invalid plugin, run --setup")
        if not args.setup:
            bind(args)


if __name__ == "__main__":
    main()
