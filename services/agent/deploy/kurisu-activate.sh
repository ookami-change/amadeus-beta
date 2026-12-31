#!/bin/bash
# Run by kurisu-mac.sh on an existing, idle test agent. No dependency,
# credential, proxy, web, persona, or database changes.
set -euo pipefail
stage=$PWD
test "$stage" != /opt/amadeus/agent
cd /opt/amadeus/agent
cmp -s pyproject.toml "$stage/pyproject.toml"
cmp -s uv.lock "$stage/uv.lock"
test -s /dev/shm/amadeus-agent.env
systemctl is-active --quiet amadeus-agent
config=/etc/systemd/system/amadeus-agent.service.d
grep -qx 'Environment=AGENT_PERSONA=kurisu' "$config/persona.conf"
sock=/opt/amadeus/kurisu-tts/live.sock
test -S "$sock"
runuser -u amadeus -- .venv/bin/python -B - "$sock" <<'PY'
import socket, sys, time
start = time.monotonic()
size = blocks = 0
with socket.socket(socket.AF_UNIX) as sock:
    sock.settimeout(2)
    sock.connect(sys.argv[1])
    sock.sendall(b"\0\n")
    assert sock.recv(1) == b"\x06", "Mac worker is not ready or too old"
    sock.sendall("ねえ、ちゃんと聞こえてる？\n".encode())
    stream = sock.makefile("rb")
    while True:
        raw = stream.read(4)
        assert len(raw) == 4
        n = int.from_bytes(raw, "big")
        if not n:
            break
        assert 0 < n <= 65536 and not n % 2 and len(stream.read(n)) == n
        if not blocks:
            elapsed = time.monotonic() - start
            assert elapsed < 1.5
        size += n
        blocks += 1
assert blocks > 1 and size > 16000
print(f"Mac TTS ready: {elapsed*1000:.0f} ms, {blocks} blocks, {size/64000:.2f} s")
PY
conf="$config/kurisu-tts.conf"
if test -e "$conf"; then cp -p "$conf" "$stage/previous.conf"; fi
if test -e ../agent-revision; then cp -p ../agent-revision "$stage/previous.revision"; fi
if [ -n "$(ss -Htn state established '( sport = :3140 )')" ]; then
    echo 'Agent has an active session, activation deferred' >&2
    exit 1
fi
rollback() {
    if test -d "$stage/previous"; then
        if test -d src; then mv src "$stage/failed"; fi
        mv "$stage/previous" src
        if test -e "$stage/previous.conf"; then
            cp -p "$stage/previous.conf" "$conf"
        else
            rm -f "$conf"
        fi
        systemctl daemon-reload
        systemctl restart amadeus-agent
    fi
}
trap rollback ERR
mv src "$stage/previous"
mv "$stage/src" src
printf '[Service]\nEnvironment=KURISU_TTS_SOCKET=%s\n' "$sock" > "$conf"
systemctl daemon-reload
systemctl restart amadeus-agent
sleep 4
systemctl is-active --quiet amadeus-agent
test -n "$(ss -Hltn '( sport = :3140 )')"
printf 'origin/main %s\n' "$1" > ../agent-revision
trap - ERR
echo "Agent active from origin/main $1, previous code in $stage/previous"
