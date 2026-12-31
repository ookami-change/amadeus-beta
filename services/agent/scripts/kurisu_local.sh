#!/usr/bin/env bash
# Apple Silicon, optional local speech. ASR and chat still use their configured adapters.
set -euo pipefail
agent=$(cd "$(dirname "$0")/.." && pwd)
export KURISU_LOCAL_DIR="${KURISU_LOCAL_DIR:-$agent/models/kurisu}"
export PYTHONPATH="$agent/src${PYTHONPATH:+:$PYTHONPATH}"
export HF_HUB_OFFLINE=1
cd "$agent"
exec "$KURISU_LOCAL_DIR/.venv/bin/python" -m agent.server --persona kurisu "$@"
