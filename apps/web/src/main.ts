import "./style.css";
import { startCubism } from "./live2d/core";
import { avatarProfile } from "./live2d/profile";
import type { Framing, Live2DAvatar, GL } from "./live2d/avatar";
import { Gaze } from "./gaze";
import { Idle } from "./idle";
import { LipSync, elementSource, type VisemeKey } from "./lipsync";
import { VoiceIO } from "./audio/voice-io";
import { Conversation, browserUser, storeVerbosity, storedVerbosity } from "./conversation";
import { VERBOSITIES, type DirectorState, type Expression, type Verbosity } from "@amadeus/protocol";
import type { Acting } from "./live2d/kurisu/acting";
import { PRESET_NAMES, storeThreshold, storedThreshold, type Preset } from "./live2d/kurisu/cue";
import { FEELING_NAMES, type Feeling } from "./live2d/kurisu/emotion";
import { neutralPose } from "./pose";
import { PerfMonitor } from "./perf";
import { Bench } from "./bench";

// Public files resolve against the page, so the build also works under /l/<slug>/.
const asset = (path: string): string => `${import.meta.env.BASE_URL}${path}`;
const params = new URLSearchParams(location.search);
const benchOn = import.meta.env.VITE_BENCH === "1" || params.has("bench");
/** The old demo (a recorded line, no server) stays for the bench and for `?demo`. */
const demoOn = benchOn || params.has("demo");
const debugOn = demoOn || params.has("debug");
/**
 * `?agent=wss://…`. By default: behind HTTPS, `agent` next to the page (the proxy forwards it);
 * on plain HTTP (local development), port 8765 on this host.
 */
const AGENT_URL =
  params.get("agent") ??
  (location.protocol === "https:"
    ? `wss://${location.host}${new URL("agent", new URL(import.meta.env.BASE_URL, location.href)).pathname}`
    : `ws://${location.hostname || "127.0.0.1"}:8765`);

const devPersona = import.meta.env.DEV ? import.meta.env.VITE_PERSONA : undefined;
const MODEL = avatarProfile(devPersona || document.documentElement.dataset.persona, benchOn);
const kurisu = MODEL.id === "kurisu-v4";
const frieren = MODEL.id === "frieren";
const translated = kurisu || frieren;
const SDK_VERSION = "5-r.5";
/** Live2D is cheap to draw and 2D art blurs at 1x, so use the device ratio up to 2. */
const PIXEL_RATIO = Math.min(window.devicePixelRatio || 1, 2);

const canvas = document.querySelector<HTMLCanvasElement>("#stage");
const statusNode = document.querySelector<HTMLElement>("#status");
const fpsNode = document.querySelector<HTMLElement>("#fps");
const frameNode = document.querySelector<HTMLElement>("#frame");
const gpuNode = document.querySelector<HTMLElement>("#gpu");
const mouthNode = document.querySelector<HTMLElement>("#mouth");
const licenseNode = document.querySelector<HTMLElement>("#license");
const audio = document.querySelector<HTMLAudioElement>("#line");
const playButton = document.querySelector<HTMLButtonElement>("#play");
const stopButton = document.querySelector<HTMLButtonElement>("#stop");
const audioMode = document.querySelector<HTMLInputElement>("#mode-audio");
const timeMode = document.querySelector<HTMLInputElement>("#mode-time");
const talkNode = document.querySelector<HTMLElement>("#talk");
const pauseButton = document.querySelector<HTMLButtonElement>("#pause");
const captionNode = document.querySelector<HTMLElement>("#caption");
const heardNode = document.querySelector<HTMLElement>("#heard");
const t1Node = document.querySelector<HTMLElement>("#t1");
const rttNode = document.querySelector<HTMLElement>("#rtt");
const stallsNode = document.querySelector<HTMLElement>("#stalls");
const verbosityInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="verbosity"]'));
const matchNode = document.querySelector<HTMLLabelElement>("#match");
const faceNode = document.querySelector<HTMLElement>("#face");

if (
  !canvas ||
  !statusNode ||
  !fpsNode ||
  !frameNode ||
  !gpuNode ||
  !mouthNode ||
  !licenseNode ||
  !audio ||
  !playButton ||
  !stopButton ||
  !audioMode ||
  !timeMode ||
  !talkNode ||
  !pauseButton ||
  !captionNode ||
  !heardNode ||
  !t1Node ||
  !rttNode
) {
  throw new Error("demo markup is missing a node");
}

const stage = canvas;
const status = statusNode;
const license = licenseNode;
const lineAudio = audio;
const mouthLabel = mouthNode;
const caption = captionNode;
const heard = heardNode;
const enterBtn = pauseButton;
const t1Label = t1Node;
const rttLabel = rttNode;
if (!frieren) lineAudio.src = asset("audio/sample.wav");
document.body.classList.toggle("demo", demoOn);
document.body.classList.toggle("debug", debugOn);

let framing: Framing;
const perf = new PerfMonitor(fpsNode, frameNode, gpuNode);

const audioContext = new AudioContext();
const source = audioContext.createMediaElementSource(lineAudio);
const analyser = audioContext.createAnalyser();
source.connect(analyser);
analyser.connect(audioContext.destination);

const gaze = new Gaze();
let frierenDialogue: import("./frieren/dialogue").Dialogue | undefined;
let lips = new LipSync(analyser, elementSource(lineAudio));
let avatar: Live2DAvatar | null = null;
let bench: Bench | null = null;

// ---- Conversation (M1-5) -------------------------------------------------------------

let io: VoiceIO | null = null;
let talk: Conversation | null = null;
/** Her clauses by utterance; shown once that utterance is audible, so the text never runs ahead. */
const lines = new Map<number, { text: string; audible: boolean }>();

const STATE_TEXT = { idle: "在听。", listening: "在听你说。", thinking: "在想。", speaking: "在说话。", interrupted: "停下了。" };
/** Utterances of hers coming out of the speaker now. The server's state runs ahead of playback. */
const audibleNow = new Set<number>();
let serverState: DirectorState = "idle";
let captionTimer = 0;

/** She is speaking while her voice plays, whatever the server has moved on to, unless the user took the turn. */
function showState(): void {
  const state = audibleNow.size > 0 && (serverState === "idle" || serverState === "speaking") ? "speaking" : serverState;
  gaze.setAttention(state);
  status.textContent = STATE_TEXT[state];
}

// How much she says: kept on this browser, sent in hello, changed live while talking.
let verbosity: Verbosity = storedVerbosity();
for (const input of verbosityInputs) {
  input.checked = input.value === verbosity;
  input.addEventListener("change", () => {
    if (!input.checked || !(VERBOSITIES as readonly string[]).includes(input.value)) return;
    verbosity = input.value as Verbosity;
    storeVerbosity(verbosity);
    talk?.setVerbosity(verbosity);
  });
}
let stallCount = 0;

// Her face (12-27): a preset clip when the cue fits at least this well, else feelings.
let acting: Acting | null = null;
let threshold = storedThreshold();
/** Cues by utterance, acted on once that utterance is audible, with her voice. */
const cues = new Map<number, Expression>();
if (kurisu && matchNode) {
  const input = matchNode.querySelector("input")!;
  const shown = matchNode.querySelector("output")!;
  input.value = String(threshold);
  shown.textContent = threshold.toFixed(2);
  matchNode.hidden = false;
  input.addEventListener("input", () => {
    threshold = Number(input.value);
    shown.textContent = threshold.toFixed(2);
    storeThreshold(threshold);
    if (acting) acting.threshold = threshold;
  });
}

function act(utterance: number): void {
  const cue = cues.get(utterance);
  cues.delete(utterance);
  if (!cue || !acting) return;
  const choice = acting.cue(cue);
  if (!faceNode) return;
  const feelings = choice.feelings;
  const named = (Object.keys(feelings) as Feeling[])
    .map((one) => `${FEELING_NAMES[one]}${Math.round((feelings[one] ?? 0) * 100)}`)
    .join(" ");
  faceNode.textContent = choice.kind === "preset"
    ? `${PRESET_NAMES[choice.preset as Preset]} ${cue.confidence.toFixed(2)} · ${named}`
    : `${cue.preset ? `(${cue.preset} ${cue.confidence.toFixed(2)}) ` : ""}${named || "—"}`;
}

// No entrance (12-20): the talk starts with the page; the one button pauses and carries on.
// Pausing ends the session (the mic is released); carrying on opens a new one.
let waitingForTap = false;
let enteredAt = -Infinity;
pauseButton.addEventListener("click", () => {
  // The tap that started a waiting page ends in a click on this button too: not a pause.
  if (performance.now() - enteredAt < 1000) return;
  if (talk !== null) leave("暂停了。她没在听，点「继续」接着聊。");
  else if (!enterBtn.disabled) void start();
});

/** The page may make sound: a tap earlier, or the browser lets this site autoplay. */
async function audioAllowed(): Promise<boolean> {
  if (audioContext.state === "running") return true;
  // Without permission resume() neither resolves nor fails until a tap, so give it a moment.
  const resumed = audioContext.resume().then(
    () => true,
    () => false,
  );
  const later = new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 400));
  const ok = await Promise.race([resumed, later]);
  return ok && (audioContext.state as AudioContextState) === "running"; // resume() changed it
}

async function start(): Promise<void> {
  if (talk !== null || enterBtn.disabled || waitingForTap) return;
  if (await audioAllowed()) {
    void enter();
    return;
  }
  waitingForTap = true;
  enterBtn.textContent = "开始";
  status.textContent = "点一下屏幕就开始。";
  const go = () => {
    document.removeEventListener("pointerdown", go);
    document.removeEventListener("keydown", go);
    waitingForTap = false;
    void enter(); // inside the tap, so the browser lets her sound play
  };
  document.addEventListener("pointerdown", go);
  document.addEventListener("keydown", go);
}

async function enter(): Promise<void> {
  enterBtn.disabled = true;
  enterBtn.textContent = "暂停";
  enteredAt = performance.now();
  status.textContent = "正在请求麦克风…";
  try {
    io = new VoiceIO(audioContext);
    if (translated) {
      io.onCaption = (utterance, text) => {
        if (audibleNow.has(utterance)) caption.textContent = text;
      };
    }
    await io.start();
    lips = new LipSync(io.analyser, { playing: () => io?.playing() ?? false, time: () => audioContext.currentTime });
    status.textContent = "正在连接…";
    talk = new Conversation(AGENT_URL, io, {
      state: (state) => {
        serverState = state;
        showState();
      },
      prepare: () => gaze.cue(),
      heard: (text, final) => {
        if (final) frierenDialogue?.heard(text);
        heard.textContent = text ? `你：${text}${final ? "" : "…"}` : "";
      },
      said: (utterance, text) => {
        if (translated) {
          io?.caption(utterance, text);
          return;
        }
        const line = lines.get(utterance) ?? { text: "", audible: false };
        line.text += text.replace(/\((sighs|breath)\)/gi, "");
        lines.set(utterance, line);
        if (line.audible) caption.textContent = line.text;
      },
      audible: (utterance) => {
        const line = lines.get(utterance) ?? { text: "", audible: true };
        line.audible = true;
        lines.set(utterance, line);
        window.clearTimeout(captionTimer);
        caption.textContent = line.text;
        audibleNow.add(utterance);
        act(utterance);
        showState();
      },
      quiet: (utterance) => {
        lines.delete(utterance);
        audibleNow.delete(utterance);
        cues.delete(utterance);
        if (audibleNow.size === 0) acting?.quiet();
        showState();
        // Her words stay up a moment after she stops, as a subtitle would.
        window.clearTimeout(captionTimer);
        captionTimer = window.setTimeout(() => {
          if (audibleNow.size === 0) caption.textContent = "";
        }, 3000);
      },
      t1: (ms, turn) => {
        t1Label.textContent = `${Math.round(ms)} ms（第 ${turn} 轮）`;
      },
      report: (report) => {
        if (report.speak_ms !== null && report.speech_end_ms !== null) {
          const server = Math.round(report.speak_ms - report.speech_end_ms);
          t1Label.textContent += ` · 服务端 ${server} ms`;
        }
      },
      rtt: (ms) => {
        rttLabel.textContent = `${Math.round(ms)} ms`;
      },
      problem: (text) => {
        status.textContent = text;
      },
      closed: (reason) => leave(reason),
      stall: (ms) => {
        stallCount += 1;
        if (stallsNode) stallsNode.textContent = `${stallCount} 次 · 上次 ${Math.round(ms)} ms`;
      },
      expression: (message) => {
        cues.set(message.utterance, message);
        if (audibleNow.has(message.utterance)) act(message.utterance);
      },
    }, params.has("nomemory") ? null : browserUser(frieren ? "frieren" : undefined), verbosity, kurisu);
    await talk.open();
    gaze.converse(true);
    document.body.classList.add("talking");
    enterBtn.disabled = false;
    status.textContent = "在听。直接说话就可以。";
  } catch (error) {
    const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
    leave(denied ? "没有拿到麦克风权限。请在浏览器地址栏旁边允许麦克风，再点一次。" : errorText(error));
  }
}

function leave(reason: string): void {
  const conversation = talk;
  talk = null;
  conversation?.close();
  io?.stop();
  io = null;
  lines.clear();
  audibleNow.clear();
  cues.clear();
  acting?.calm();
  serverState = "idle";
  window.clearTimeout(captionTimer);
  lips = new LipSync(analyser, elementSource(lineAudio));
  gaze.converse(false);
  frierenDialogue?.release();
  document.body.classList.remove("talking");
  enterBtn.disabled = false;
  enterBtn.textContent = "继续";
  caption.textContent = "";
  heard.textContent = "";
  status.textContent = reason;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

playButton.addEventListener("click", () => {
  void audioContext.resume();
  lineAudio.currentTime = 0;
  void lineAudio.play();
});
stopButton.addEventListener("click", () => {
  lineAudio.pause();
  lineAudio.currentTime = 0;
});
audioMode.addEventListener("change", () => {
  if (audioMode.checked) lips.mode = "audio";
});
timeMode.addEventListener("change", () => {
  if (timeMode.checked) lips.mode = "timestamp";
});

// The talk starts once she is on screen (or the model failed): not a voice before a face.
void boot().then(() => {
  if (!demoOn) void start();
});

/** Loading messages; once the user has walked in, the conversation owns the status line. */
function bootStatus(text: string): void {
  if (talk === null && !enterBtn.disabled && !waitingForTap) status.textContent = text;
}

async function boot(): Promise<void> {
  try {
    if (frieren && import.meta.env.VITE_BENCH !== "1") {
      if (demoOn) {
        const { listen } = await import("./frieren/listen");
        await listen();
        return;
      }
      await import("./frieren/portrait.css");
      document.body.classList.add("frieren-call");
      document.title = "芙莉莲 · Amadeus";
    }
    const gl = createContext(stage);
    if (!gl) {
      if (frieren && import.meta.env.VITE_BENCH !== "1") {
        const { portrait } = await import("./frieren/portrait");
        await portrait(stage);
        bootStatus("WebGL 不可用，已切换到静态立绘。");
        return;
      }
      bootStatus(
        "这个浏览器拿不到 WebGL，画不了模型。请确认硬件加速开着（Chrome：设置 → 系统 → 使用图形加速，改完重启浏览器），" +
        "或者打开 chrome://gpu 看 WebGL 那一项。",
      );
      enterBtn.disabled = true;
      return;
    }
    const version = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? 2 : 1;
    perf.setGpu(`${gpuName(gl)} · WebGL ${version}`);
    const resize = () => {
      stage.width = Math.round(window.innerWidth * PIXEL_RATIO);
      stage.height = Math.round(window.innerHeight * PIXEL_RATIO);
      framing = MODEL.framing(stage.width / stage.height);
      avatar?.resize(stage.width, stage.height);
    };
    resize();
    window.addEventListener("resize", resize);
    if (MODEL.id === "hiyori") {
      // Express Hiyori's eye line as a fraction of the two-unit viewport.
      const { y, height } = framing;
      gaze.setOrigin(0.5, (1 - (y + MODEL.eyes * height)) / 2);
      window.addEventListener("pointermove", (event) => gaze.pointer(event.clientX, event.clientY));
    }
    bootStatus("正在下载 Live2D 运行库…");
    await startCubism(asset("live2d/live2dcubismcore.min.js"));
    // Imported only now: the Framework reads the Core global at module load.
    const { Live2DAvatar } = await import("./live2d/avatar");
    bootStatus("正在下载模型…");
    avatar = await Live2DAvatar.load(gl, asset(MODEL.dir), MODEL.file, asset("live2d/shaders/"), (loaded, total) => {
      bootStatus(`正在下载模型：${megabytes(loaded)} / ${megabytes(total)} MB`);
    });
    if (!frieren) lips.setTimeline(await loadTimeline(asset("lipsync/demo-timeline.json")));
    license.textContent = frieren ? "芙莉莲 · 旅装 V2" : kurisu ? "牧濑红莉栖 · 白大褂 V4" :
      `${avatar.name}（Live2D 官方示例模型）。This content uses sample data owned and copyrighted by Live2D Inc. ` +
      "来源与许可见 public/models/SOURCE.md。";
    // The face layer imports the Framework, so only load it after Core starts.
    let perform: Perform;
    if (kurisu) {
      const { Acting } = await import("./live2d/kurisu/acting");
      acting = new Acting(threshold);
      void acting.load(asset(MODEL.dir));
      const { performanceFor } = await import("./live2d/kurisu/perform");
      perform = performanceFor(avatar, gl, gaze, acting, debugOn ? stage : undefined);
    } else if (frieren && import.meta.env.VITE_BENCH !== "1") {
      const { performanceFor } = await import("./frieren/perform");
      const actor = performanceFor(avatar, gaze);
      frierenDialogue = actor.dialogue;
      perform = actor.perform;
    } else perform = samplePerformance(avatar);
    stage.dataset.model = MODEL.id;
    bootStatus(frieren ? "芙莉莲在这里。" : kurisu ? "红莉栖在这里。" : demoOn ? "待机。鼠标会带动视线，头部跟得慢一些。" : "店里只开了一半的灯。");
    clock(avatar, perform, gl);
    if (benchOn) bench = startBench(avatar, gl, version);
  } catch (error) {
    bootStatus(error instanceof Error ? error.message : "模型没有加载");
  }
}

function startBench(model: Live2DAvatar, gl: GL, version: number): Bench {
  return new Bench({
    play: () =>
      new Promise<void>((resolve) => {
        void audioContext.resume();
        lineAudio.currentTime = 0;
        lineAudio.addEventListener("ended", () => resolve(), { once: true });
        lineAudio.addEventListener("error", () => resolve(), { once: true });
        void lineAudio.play().catch(() => resolve());
      }),
    mouth: () => lips.readout,
    mouthWeight: () => model.mouthWeight(),
    renderer: () => ({
      gpu: gpuName(gl),
      webgl: version,
      pixelRatio: PIXEL_RATIO,
      bufferWidth: gl.drawingBufferWidth,
      bufferHeight: gl.drawingBufferHeight,
    }),
    avatar: () => ({ kind: "live2d", model: model.name, sdk: SDK_VERSION }),
  });
}

type Perform = (pose: ReturnType<typeof neutralPose>, delta: number, audioTime?: number) => void;

function samplePerformance(model: Live2DAvatar): Perform {
  const idle = new Idle();
  return (pose, delta, audioTime) => {
    idle.update(pose, delta, audioTime);
    gaze.update(pose, delta);
    model.apply(pose, delta);
  };
}

function clock(model: Live2DAvatar, perform: Perform, gl: GL): void {
  function loop(now: number): void {
    const delta = perf.tick(now);
    bench?.frame(now);
    const pose = neutralPose();
    const audioTime = lips.update(pose);
    perform(pose, delta, audioTime);
    mouthLabel.textContent = lips.readout;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    model.draw(gl, framing);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

/** WebGL 2 unless it is missing or `?gl=1` forces WebGL 1 (for testing the fallback). */
function createContext(target: HTMLCanvasElement): GL | null {
  const options: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: true };
  const forceV1 = new URLSearchParams(location.search).get("gl") === "1";
  const v2 = forceV1 ? null : target.getContext("webgl2", options);
  return v2 ?? target.getContext("webgl", options);
}

function megabytes(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1);
}

function gpuName(gl: GL): string {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) as string;
}

async function loadTimeline(url: string): Promise<VisemeKey[]> {
  try {
    const response = await fetch(url);
    if (!response.ok) return [];
    const body = (await response.json()) as { visemes?: VisemeKey[] };
    return body.visemes ?? [];
  } catch {
    return [];
  }
}
