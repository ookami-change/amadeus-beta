#!/bin/bash
# Apple Silicon only. Run with bash scripts/media-check.sh [--line 2] [--candidate C1].
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
home="${AMADEUS_MEDIA_HOME:-$HOME/.local/share/amadeus-background}"
python="$home/voice-env/bin/python"
revision="5c390979e4b93af5f2932f90742ca99c7dd04687"
model="$home/voicedesign/$revision"
out="$home/checks"
mkdir -p "$out"
if [[ ! -x "$python" || ! -f "$model/model.safetensors" ]]; then
  echo "缺少 VoiceDesign 环境或权重，见 docs/background-media.md" >&2
  exit 1
fi
bash apps/web/scripts/download-live2d.sh --check
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
export HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TOKENIZERS_PARALLELISM=false
run() { /usr/sbin/taskpolicy -b nice -n 16 "$@"; }
exec 9>"$out/.media.lock"
"$python" -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)' || {
  echo "无法取得任务锁，请检查是否已有任务在运行" >&2
  exit 1
}
batch="$(mktemp -d "$out/run-XXXXXXXX")"
echo "$batch"
run "$python" evals/tts/design_local.py "$model" "$batch" "$@"
for wav in "$batch"/vl0-*/C*.wav; do
  dest="$batch/$(basename "$wav" .wav)"
  mkdir "$dest"
  (cd apps/web && run node scripts/headless.mjs "$dest" "$wav")
done
echo "完成，试听文件位于" "$batch"/vl0-*/index.html
