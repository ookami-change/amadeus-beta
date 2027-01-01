# services/agent

The conversation server: Doubao streaming ASR, `qwen3.8-flash`, MiniMax `speech-2.8-turbo`, with the turn rules from M0 (`evals/latency/REPORT.md`, R3c and R6b). The protocol is `packages/protocol/spec.json`.

```bash
uv sync --directory services/agent
services/agent/scripts/download_models.sh      # Silero VAD, about 2 MB
pnpm agent --mock                              # in-process vendors, costs nothing
op run --env-file=.env.tpl -- pnpm agent        # real vendors; keys from 1Password
```

Kurisu speaks Japanese with Simplified Chinese captions. Use `--persona kurisu` and set `KURISU_VOICE_ID` or supply a private `models/kurisu/voice-id` file. The Japanese preset is a fallback. See [voice selection, optional Mac synthesis and corpus coverage](../../docs/13-kurisu-japanese.md).

[Frieren](../../assets/live2d/frieren/v2/README.md) uses a Live2D portrait, Japanese speech and Simplified Chinese captions. Select `--persona frieren` with `VITE_PERSONA=frieren` on the dev client. The default voice is `Japanese_CalmLady`. For local MLX speech, set `FRIEREN_LOCAL_DIR` to the original Qwen3-TTS 1.7B CustomVoice snapshot or a [private Frieren Base profile](../../evals/tts/frieren/round2.md). The two candidates are opt-in. Voice recordings and speaker vectors stay outside Git.

| Flag | Meaning |
|---|---|
| `--mock` | Mock ASR / LLM / TTS and an energy VAD. No keys, no network. |
| `--history FILE` | Seed every session with prior messages (the replay uses `evals/latency/prompts/history.json`, as R6b did). |
| `--launch-ms N` | Silence before the speculative launch (default 400). |
| `--serial` | No speculative launch; the baseline. |
| `--log-dir DIR` | Turn reports and errors per session as JSON lines (default `services/agent/logs/`, not in git: they hold transcripts). |

`MINIMAX_TTS_EMOTION` is the voice's emotion, `calm` by default (02 §3.2, R8c); set it empty to let MiniMax pick per request, which R8c found can change her timbre. `MINIMAX_RPM` sets the client-side synthesizer gate (default 60, the account's quota for `speech-2.8-turbo` since 2026-12-09; MiniMax counts each open and each text send).

## Layout

| File | What |
|---|---|
| `engine.py` | Turn engine: VAD silence, adaptive commit 1400/1800, speculative launch at 400 ms, hold until commit, same-turn restarts, retries and the fallback line; talking over her (pause, then backchannel / interruption / yield) and history cut to what was played |
| `server.py` | WebSocket server, one engine per connection |
| `protocol.py` | Python binding of the protocol spec |
| `vad.py` | Streaming Silero with the offline segment rules (≥ 100 ms speech, < 80 ms gaps merged) |
| `voices.py` | Warm synthesizer socket per session, reused when unspoken, refreshed when stale |
| `ratelimit.py` | Process-wide MiniMax gate |
| `persona.py` | M1-4: `speakable` strips markdown, emoji and stage directions from every clause before synthesis (keeps `(sighs)` / `(breath)`); `violations` is the eval's rule check |
| `prompts/personas/` | System prompts, one per character: `xiaoman` (default, 2026-12-17, a twelve-year-old who matches the sample Live2D model), `kelaode` (persona v1, the maid) and `kurisu`. Pick with `--persona` or `AGENT_PERSONA`; `pnpm persona --persona <name>` evaluates one. `personas.json` holds each one's voice and what the prompts around her call the user (`who`: 店长 or 对方, `arrival`: the opening cue, `scene`: for consolidation) |
| Lengths (2026-12-20) | How much she says: `concise` (the old one-to-three sentences, the default), `balanced` (two or three, ~45 chars) or `talkative` (three to five, ~120 chars). Each persona file has `{长短}`, `{打招呼}` and `{结尾长短}` slots that `cast.LENGTHS` fills; balanced and talkative also put `cast.REMINDERS` next to every reply, because a history of one-liners outweighed the system prompt alone. The page picks one (protocol 0.5.0 `hello.verbosity`, `settings` to change it mid-session); `--verbosity` / `AGENT_VERBOSITY` is the default when a client does not say |
| Face cues (2026-12-27) | When the hello asks for `expressions` (protocol 0.6.0; the Kurisu page does), the system prompt gains `cue.instruction`, and every reply starts with a hidden tag the model writes, 〔被夸9｜害羞7恼火2〕: the preset reaction that fits best and how well (0-9), and up to two feelings. On qwen3.8-flash it costs about 118 ms before her first word (P50, 14 lines ×2; the 0.9-style spelling cost about 220 ms). `cue.CueReader` takes the tag off the token stream before anything is spoken or shown; the engine sends it as `expression` right after `speak_start`. The page plays the preset when the fit reaches its own threshold, otherwise it shows the feelings. `cue.REMINDER` goes next to each reply too, because her history holds replies without their tags |
| Stalls (2026-12-20) | The page reports each time her audio ran dry mid-utterance (`stall`: where, how long); the server logs it to the journal and the session log. The replay player (`evals/latency/replay_agent.py`) counts the same thing |
| `cast.py` | KB-0a: loads a persona with its `personas.json` entry and knowledge base; memory, consolidation and the opening take the user's name from `Persona.address` instead of a hard-coded 店长 |
| `knowledge.py`, `prompts/knowledge/` | KB-0: what she knows about herself and her field (`docs/12-character-knowledge.md`). The always-on part follows the persona; up to two entries per launch are picked by keyword from the user's line (no network, under a millisecond) and sent as a system message after the history. `python -m agent.knowledge check kurisu` / `pick kurisu "一句话"`; `--no-knowledge` leaves it out; `pnpm knowledge-eval [--no-knowledge]` scores it |
| `vendors/` | Doubao ASR, Qwen (one shared HTTP client), MiniMax TTS, mocks |

The session log also gets the web client's `client_turn` rows (its own T1, M1-5) next to each `turn_report`; the server's T1 is `speak_ms − speech_end_ms`.

## Test machine (M1-5)

`deploy/deploy.sh` puts the server and the web page on the shared test machine: the server as the systemd unit `amadeus-agent` on the Docker bridge (`172.18.0.1:3140`, one session at a time), the page and a WebSocket route under a random path behind the machine's existing Caddy (one `import` line in its Caddyfile, validated before reload). Dependencies come from a domestic PyPI mirror with the lock file's versions and hashes. Vendor keys go from the local 1Password CLI straight into `/dev/shm` (`deploy.sh keys`); after a reboot the service stays down until they are injected again. Session logs go to `/var/lib/amadeus-agent/logs` (a systemd state directory owned by the service user). `deploy.sh uninstall` takes it all out. The address, the path and the machine's other names are not in this repository.

### Updating the test page

Build from the verified remote `main` commit with the Web dependencies and Cubism SDK installed. For an existing site, reuse the host's `SSH`, `SITE`, `SLUG` and `CADDY_VOLUME` settings and run `services/agent/deploy/deploy.sh web`. This checks the route and inline script hash, backs up the previous page next to the web root, and replaces the static files without restarting Caddy or the agent. A changed route or CSP needs a full install.

The page reads its persona from the HTML marker set by `install`, `web` or `persona NAME`. Reload after a persona change. Kurisu uses [white-coat V4](../../assets/live2d/kurisu/v4/README.md). Frieren uses her [travel outfit](../../assets/live2d/frieren/v2/README.md) with a still fallback when WebGL is unavailable. Other personas and the R4 benchmark use Hiyori. The web release prints the backup directory and records the Git commit in `/opt/amadeus/web-revision`. To roll back, move the current web directory aside and rename the printed backup to `web` in the same directory.

## Persona eval (M1-4)

```bash
pnpm persona --mock                               # plumbing only
op run --env-file=.env.tpl -- pnpm persona        # the 30 lines through qwen3.8-flash
```

Replies and the rule checks go to `evals/persona/results/<run>.md` / `.json`; the owner's blind review page is `evals/persona/review/<run>.html` (works from disk, exports a JSON of ratings).

## Acceptance replay (M1-2, M1-3)

On the test machine, with the server running:

```bash
cd evals && .venv/bin/python -m latency.replay_agent --url ws://127.0.0.1:8765
```

The same run scores M1-3's yields on the false barge-ins (`summary.yield`). For backchannels and interruptions, record the clips in `evals/latency/turns/record/index.html?list=overlap` and splice them into her replies:

```bash
cd evals && .venv/bin/python -m latency.replay_agent --overlay /var/lib/amadeus/overlap --out latency/results/m1-overlay.json
```
