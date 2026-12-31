#!/bin/bash
# Run as the logged-in Mac user. Neither end listens on TCP. A new connection
# publishes its own socket, so an old half-open tunnel cannot block reconnects.
set -euo pipefail
umask 077
base="$HOME/.local/share/amadeus-tts"
id=$(/usr/bin/uuidgen)
dir=/opt/amadeus/kurisu-tts
# The first cold start can take longer than launchd's restart interval.
while [[ ! -S "$base/worker.sock" ]]; do sleep 1; done
while true; do echo alive; sleep 10; done |
    /usr/bin/ssh -F /dev/null -T -i "$2" -o IdentitiesOnly=yes -o IdentityAgent=none \
    -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no \
    -o ExitOnForwardFailure=yes -o ConnectTimeout=8 \
    -o ServerAliveInterval=10 -o ServerAliveCountMax=2 \
    -R "$dir/$id.sock:$base/worker.sock" "$1" "id=$id" '
    set -eu
    cd /opt/amadeus/kurisu-tts
    test -S "$id.sock"
    cleanup() { rm -f -- "$id.sock" "$id.link"; }
    trap cleanup EXIT
    chgrp amadeus "$id.sock"
    chmod 0660 "$id.sock"
    ln -s "$id.sock" "$id.link"
    mv -Tf "$id.link" live.sock
    while read -r -t 45 pulse && test "$(readlink live.sock)" = "$id.sock"; do :; done'
