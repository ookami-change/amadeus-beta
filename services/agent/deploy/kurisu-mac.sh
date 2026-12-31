#!/bin/bash
# Two phases. First install the worker and tunnel. Activate the agent only
# after a successful independent synthesis from the unprivileged service user.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
: "${KURISU_HOST:?set KURISU_HOST to the SSH destination used by the existing deployment}"
key="${KURISU_KEY:-$HOME/.ssh/id_ed25519}"
[[ "$KURISU_HOST" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.@-]+$ && -f "$key" ]]
remote() {
    ssh -F /dev/null -T -i "$key" -o IdentitiesOnly=yes -o IdentityAgent=none \
        -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8 \
        -o ForwardAgent=no "$KURISU_HOST" "$@"
}
rev=$(git rev-parse HEAD)
test "$(git branch --show-current)" = main
test "$(git ls-remote --exit-code origin refs/heads/main | cut -f1)" = "$rev"
git diff --quiet "$rev" -- services/agent/deploy
root="$HOME/.local/share/amadeus-tts"
release="$root/$rev"
case "$1" in
    prepare)
        : "${KURISU_REFS:?set private reference directory}" "${KURISU_SELECTION:?set private selection directory}"
        model=services/agent/models/kurisu
        mkdir -p "$release"
        chmod 700 "$root" "$release"
        git archive "$rev" services/agent/src services/agent/deploy | tar -xf - -C "$release"
        if ! test -d "$root/env"; then cp -cR "$model/.venv" "$root/env"; fi
        if ! test -d "$root/base"; then cp -cR "$model/base" "$root/base"; fi
        ln -sfn "$root/base" "$release/base"
        scripts="$release/services/agent/deploy"
        "$root/env/bin/python" -Bs "$scripts/pack-kurisu.py" "$KURISU_REFS" "$KURISU_SELECTION" "$release"
        remote 'set -eu
            systemctl is-active --quiet amadeus-agent
            install -d -m0710 -o root -g amadeus /opt/amadeus/kurisu-tts'
        "$root/env/bin/python" -Bs "$scripts/kurisu-launch.py" "$root" "$rev" "$KURISU_HOST" "$key"
        for n in {1..15}; do
            if remote 'test -S /opt/amadeus/kurisu-tts/live.sock'; then
                echo "Mac and private tunnel up from origin/main $rev"
                exit 0
            fi
            sleep 2
        done
        echo "Check tunnel log in $root" >&2
        exit 1
        ;;
    activate)
        test "$(cat "$root/revision")" = "origin/main $rev"
        git archive "$rev:services/agent" src pyproject.toml uv.lock deploy/kurisu-activate.sh |
            remote "rev=$rev;" 'set -eu
                stage=$(mktemp -d /opt/amadeus/kurisu-tts/release.XXXXXXXX)
                cd "$stage"
                tar -xf -
                bash deploy/kurisu-activate.sh "$rev"'
        ;;
    *) echo "usage: bash $0 prepare|activate" >&2; exit 2 ;;
esac
