#!/usr/bin/env bash
# Deploy the conversation server and the web page to the test machine (M1-5).
#
#   SSH="ssh root@<machine>" SITE=<www host> SLUG=<random> CADDY_CONTAINER=<name> \
#     CADDYFILE=<host path of its Caddyfile> CADDY_VOLUME=<host path of its /config volume> \
#     services/agent/deploy/deploy.sh install
#   SSH=... SITE=... SLUG=... CADDY_VOLUME=... services/agent/deploy/deploy.sh web
#   SSH=... services/agent/deploy/deploy.sh keys        # vendor keys from 1Password into /dev/shm, restart
#   SSH=... services/agent/deploy/deploy.sh persona kurisu   # which persona the server plays
#   SSH=... services/agent/deploy/deploy.sh status
#   SSH=... services/agent/deploy/deploy.sh uninstall   # stop, remove, and take the route out of Caddy
#
# The machine is shared with other sites behind one Caddy in Docker, its
# Caddyfile bind-mounted from the host. We add one `import` line to that
# Caddyfile (before the catch-all `handle {`) and keep our route in Caddy's
# /config volume. The address, the slug and the other sites' names are not kept
# in this public repository; ask the architect.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
: "${SSH:?set SSH=\"ssh root@<machine>\" (any ssh command line)}"
remote() { $SSH "$@"; }
# "NAME=value ..." quoted for the remote shell (IMPORT_LINE has spaces).
envs() { for name; do printf '%s=%q ' "$name" "${!name}"; done; }

need_caddy() {
	: "${CADDY_CONTAINER:?set CADDY_CONTAINER}" "${CADDYFILE:?set CADDYFILE}" "${CADDY_VOLUME:?set CADDY_VOLUME}"
	VOLUME="$CADDY_VOLUME"
}
IMPORT_LINE='    import /config/amadeus/route*.caddy'
PY_MIRROR=https://registry.npmmirror.com/-/binary/python-build-standalone
PYPI_MIRROR=https://mirrors.cloud.tencent.com/pypi/simple

build_web() {
	: "${SLUG:?set SLUG}"
	[[ "$SLUG" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo "invalid page path" >&2; exit 1; }
	(cd "$repo/apps/web" && bash scripts/download-live2d.sh --check && node_modules/.bin/tsc --noEmit &&
		node_modules/.bin/vite build --base "/amadeus/$SLUG/" --outDir "$1" --emptyOutDir)
}

# Run on the host. The marker is outside the inline script hashed by Caddy.
# Remember the web root so the existing 'persona NAME' command can update it.
select_web_persona() {
	local page="$1/index.html" selected="${2:-}" conf=/etc/systemd/system/amadeus-agent.service.d/persona.conf
	if [ -z "$selected" ] && [ -f "$conf" ]; then
		selected=$(sed -n 's/^Environment=AGENT_PERSONA=//p' "$conf")
	fi
	selected=${selected:-xiaoman}
	[[ "$selected" =~ ^[a-z0-9_-]+$ ]] && grep -q 'data-persona="' "$page" || return 1
	sed -i -E "s/data-persona=\"[a-z0-9_-]+\"/data-persona=\"$selected\"/" "$page"
	grep -qF "data-persona=\"$selected\"" "$page"
}

remote_with_web() {
	{ declare -f select_web_persona; cat; } | remote "$(envs "$@") bash -s"
}

script_hash() {
	# CSP hash of the one inline script in index.html (the error fallback).
	python3 - "$1/index.html" <<'PY'
import base64, hashlib, re, sys
page = open(sys.argv[1], encoding="utf-8").read()
scripts = re.findall(r"<script>(.*?)</script>", page, re.S)
assert len(scripts) == 1, f"expected one inline script, found {len(scripts)}"
print("sha256-" + base64.b64encode(hashlib.sha256(scripts[0].encode()).digest()).decode())
PY
}

vendor_keys() {
	if "$repo/scripts/amadeus-unlock.sh" status >/dev/null 2>&1; then
		"$repo/scripts/amadeus-unlock.sh" run cat "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/amadeus/keys.env"
	else
		grep -vE '^\s*(#|$)' "$repo/.env.tpl" | op inject
	fi
}

case "${1:-}" in
web)
	# Same build and same route as install. Leave the running agent, its keys,
	# the memory database and the shared Caddy configuration alone.
	: "${SITE:?set SITE}" "${SLUG:?set SLUG}" "${CADDY_VOLUME:?set CADDY_VOLUME}"
	VOLUME="$CADDY_VOLUME"
	REV=$(git -C "$repo" rev-parse HEAD)
	work="$(mktemp -d)"
	trap 'rm -rf "$work"' EXIT
	build_web "$work/web"
	HASH="$(script_hash "$work/web")"
	STAGE=$(remote "$(envs SITE SLUG VOLUME HASH) bash -s" <<'REMOTE'
set -euo pipefail
cd "$VOLUME/amadeus"
test -d web && test ! -L web
grep -Fq "host $SITE" route.caddy
grep -Fq "path /amadeus/$SLUG/agent" route.caddy
grep -Fq "'$HASH'" route.caddy || { echo "CSP changed, use install" >&2; exit 1; }
mktemp -d .web-stage.XXXXXXXX
REMOTE
	)
	[[ "$STAGE" =~ ^\.web-stage\.[a-zA-Z0-9]+$ ]] || exit 1
	COPYFILE_DISABLE=1 tar -C "$work/web" -cf - . |
		remote "cd $(printf '%q' "$VOLUME/amadeus/$STAGE") && tar -xf -"
	remote_with_web VOLUME STAGE REV <<'REMOTE'
set -euo pipefail
cd "$VOLUME/amadeus"
test -s "$STAGE/models/kurisu-v4/avatar.moc3"
test -s "$STAGE/models/kurisu-v4/avatar.2048/texture_00.png"
test -s "$STAGE/models/kurisu-v4/avatar.2048/texture_01.png"
test -s "$STAGE/live2d/live2dcubismcore.min.js"
select_web_persona "$STAGE"
chmod -R a+rX "$STAGE"
backup="web.previous-$(date -u +%Y%m%dT%H%M%SZ)"
test ! -e "$backup"
printf '%s\n' "$VOLUME/amadeus/web" > /opt/amadeus/web-root
mv web "$backup"
mv "$STAGE" web || { mv "$backup" web; exit 1; }
printf '%s\n' "$REV" > /opt/amadeus/web-revision
echo "web $REV installed, previous site in $backup"
REMOTE
	;;
install)
	need_caddy
	: "${SITE:?set SITE}" "${SLUG:?set SLUG}"
	work="$(mktemp -d)"
	trap 'rm -rf "$work"' EXIT
	build_web "$work/web"
	hash="$(script_hash "$work/web")"
	sed -e "s#__HOST__#$SITE#g" -e "s#__SLUG__#$SLUG#g" -e "s#__SCRIPT_HASH__#$hash#g" \
		"$here/route.caddy" >"$work/route.caddy"

	# Server code: sources, lock file and the VAD model. No logs, no caches.
	tar -C "$repo/services/agent" -cf - pyproject.toml uv.lock src models/silero_vad.onnx |
		remote 'mkdir -p /opt/amadeus/agent.new && tar -C /opt/amadeus/agent.new -xf -'
	tar -C "$work" -cf - web route.caddy | remote "mkdir -p /opt/amadeus/stage && tar -C /opt/amadeus/stage -xf -"
	remote "cat > /etc/systemd/system/amadeus-agent.service" <"$here/amadeus-agent.service"

	remote_with_web PY_MIRROR PYPI_MIRROR CADDYFILE VOLUME IMPORT_LINE CADDY_CONTAINER <<'REMOTE'
set -euo pipefail
id amadeus >/dev/null 2>&1 || useradd --system --home-dir /opt/amadeus --shell /sbin/nologin amadeus

# Python 3.12 where the service user can read it (root's own copy is under /root).
export UV_PYTHON_INSTALL_DIR=/opt/amadeus/python UV_PYTHON_INSTALL_MIRROR="$PY_MIRROR"
export UV_DEFAULT_INDEX="$PYPI_MIRROR" UV_CACHE_DIR=/opt/amadeus/uv-cache
uv python install 3.12 >/dev/null
rm -rf /opt/amadeus/agent.old
[ -d /opt/amadeus/agent/.venv ] && mv /opt/amadeus/agent/.venv /opt/amadeus/agent.new/.venv
# The lock file pins pypi.org URLs, which crawl from mainland China. Same versions
# and hashes, fetched from a domestic mirror instead.
(
	cd /opt/amadeus/agent.new
	uv export --frozen --no-dev --no-emit-project --format requirements-txt -o requirements.txt >/dev/null
	[ -d .venv ] || uv venv --python 3.12 --python-preference only-managed .venv >/dev/null
	uv pip install --python .venv/bin/python --index-url "$PYPI_MIRROR" --require-hashes -r requirements.txt >/dev/null
)
[ -d /opt/amadeus/agent ] && mv /opt/amadeus/agent /opt/amadeus/agent.old
mv /opt/amadeus/agent.new /opt/amadeus/agent
chown -R root:root /opt/amadeus && chmod -R go-w /opt/amadeus && chmod 755 /opt/amadeus

# Web page and route into Caddy's config volume.
mkdir -p "$VOLUME/amadeus"
select_web_persona /opt/amadeus/stage/web
printf '%s\n' "$VOLUME/amadeus/web" > /opt/amadeus/web-root
rm -rf "$VOLUME/amadeus/web" && mv /opt/amadeus/stage/web "$VOLUME/amadeus/web"
mv /opt/amadeus/stage/route.caddy "$VOLUME/amadeus/route.caddy"
chmod -R a+rX "$VOLUME/amadeus" && rmdir /opt/amadeus/stage

# One import line before the catch-all. The Caddyfile is a single-file bind
# mount, so it must be rewritten in place (same inode), never replaced.
if ! grep -qF "$IMPORT_LINE" "$CADDYFILE"; then
	cp -p "$CADDYFILE" "$CADDYFILE.bak-amadeus-$(date +%Y%m%d%H%M%S)"
	[ "$(grep -c '^    handle {$' "$CADDYFILE")" = 1 ] || { echo "catch-all not found once" >&2; exit 1; }
	python3 - "$CADDYFILE" "$IMPORT_LINE" <<'PY'
import sys
path, line = sys.argv[1], sys.argv[2]
text = open(path, encoding="utf-8").read()
marker = "    handle {\n"
text = text.replace(marker, "    # Amadeus conversation page (services/agent/deploy in the Amadeus repo)\n" + line + "\n\n" + marker, 1)
with open(path, "r+", encoding="utf-8") as handle:  # same inode
    handle.seek(0)
    handle.write(text)
    handle.truncate()
PY
fi
docker exec "$CADDY_CONTAINER" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl daemon-reload
systemctl enable amadeus-agent >/dev/null 2>&1 || true
if [ -s /dev/shm/amadeus-agent.env ]; then systemctl restart amadeus-agent; fi
echo "installed"
REMOTE
	;;
keys)
	# Only the variables the server reads, resolved by the local 1Password CLI and
	# piped straight into tmpfs on the machine. Nothing touches either disk.
	# Resolved into memory first: if 1Password refuses, nothing reaches the machine.
	# From today's unlock (scripts/amadeus-unlock.sh) if there is one, else ask 1Password.
	if ! env_text="$(vendor_keys | grep -E '^(VOLC_SPEECH_API_KEY|VOLC_ASR_RESOURCE|VOLC_ASR_URL|DASHSCOPE_API_KEY|DASHSCOPE_BASE_URL|QWEN_MODEL|MINIMAX_API_KEY|MINIMAX_BASE_URL|MINIMAX_TTS_MODEL|MINIMAX_TTS_VOICE)=')" ||
		! grep -q '^MINIMAX_API_KEY=.' <<<"$env_text"; then
		echo "1Password did not resolve the keys; nothing was sent" >&2
		exit 1
	fi
	# Only the voice ID goes to the server, never the local reference audio or weights.
	voice_file="$repo/services/agent/models/kurisu/voice-id"
	voice_id="${KURISU_VOICE_ID:-}"
	if [[ -z "$voice_id" && -f "$voice_file" ]]; then voice_id=$(<"$voice_file"); fi
	if [[ -n "$voice_id" ]]; then
		[[ "$voice_id" =~ ^[A-Za-z][a-zA-Z0-9_-]{7,255}$ ]] || { echo "invalid Kurisu voice ID" >&2; exit 1; }
		env_text+=$'\n'"KURISU_VOICE_ID=$voice_id"
	fi
	printf '%s\n' "$env_text" |
		remote 'umask 077; cat > /dev/shm/amadeus-agent.env && chown amadeus:amadeus /dev/shm/amadeus-agent.env && systemctl restart amadeus-agent && sleep 3 && systemctl is-active amadeus-agent'
	unset env_text
	;;
persona)
	# Which persona the server plays (prompts/personas/<name>.md), kept in a systemd
	# drop-in so `install` leaves it alone. The code on the box must already have it.
	persona="${2:?usage: deploy.sh persona <name>}"  # not "name": envs() loops with that
	[[ "$persona" =~ ^[a-z0-9_-]+$ && -f "$repo/services/agent/src/agent/prompts/personas/$persona.md" ]] ||
		{ echo "unknown persona: $persona" >&2; exit 1; }
	remote_with_web persona <<'REMOTE'
set -euo pipefail
[ -f "/opt/amadeus/agent/src/agent/prompts/personas/$persona.md" ] || { echo "not on the machine yet: run install" >&2; exit 1; }
mkdir -p /etc/systemd/system/amadeus-agent.service.d
printf '[Service]\nEnvironment=AGENT_PERSONA=%s\n' "$persona" >/etc/systemd/system/amadeus-agent.service.d/persona.conf
systemctl daemon-reload
if [ -s /dev/shm/amadeus-agent.env ]; then systemctl restart amadeus-agent && sleep 3 && systemctl is-active amadeus-agent; fi
if [ -f /opt/amadeus/web-root ]; then
	select_web_persona "$(cat /opt/amadeus/web-root)" "$persona"
fi
echo "persona: $persona"
REMOTE
	;;
status)
	remote 'systemctl is-active amadeus-agent; systemctl show amadeus-agent -p Environment --value; journalctl -u amadeus-agent -n 20 --no-pager -o cat; ls -1t /var/lib/amadeus-agent/logs 2>/dev/null | head -3'
	;;
uninstall)
	need_caddy
	remote "$(envs CADDYFILE VOLUME IMPORT_LINE CADDY_CONTAINER) bash -s" <<'REMOTE'
set -euo pipefail
systemctl disable --now amadeus-agent 2>/dev/null || true
rm -f /etc/systemd/system/amadeus-agent.service /dev/shm/amadeus-agent.env
systemctl daemon-reload
python3 - "$CADDYFILE" "$IMPORT_LINE" <<'PY'
import sys
path, line = sys.argv[1], sys.argv[2]
text = open(path, encoding="utf-8").read()
text = text.replace("    # Amadeus conversation page (services/agent/deploy in the Amadeus repo)\n" + line + "\n\n", "")
with open(path, "r+", encoding="utf-8") as handle:
    handle.seek(0)
    handle.write(text)
    handle.truncate()
PY
docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
rm -rf "$VOLUME/amadeus"
echo "removed (code in /opt/amadeus and logs in /var/lib/amadeus-agent are kept)"
REMOTE
	;;
*)
	sed -n '2,12p' "$0"
	exit 2
	;;
esac
