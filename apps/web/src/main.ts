import "./style.css";
import { startCubism } from "./live2d/core";
import type { Live2DAvatar, Framing, GL } from "./live2d/avatar";
import { Gaze } from "./gaze";
import { Idle } from "./idle";
import { LipSync, type VisemeKey } from "./lipsync";
import { neutralPose } from "./pose";
import { PerfMonitor } from "./perf";
import { Bench } from "./bench";

// Public files resolve against the page, so the build also works under /l/<slug>/.
const asset = (path: string): string => `${import.meta.env.BASE_URL}${path}`;
const benchOn = import.meta.env.VITE_BENCH === "1" || new URLSearchParams(location.search).has("bench");

/**
 * Sample model for development; Claude's own model replaces it. See public/models/SOURCE.md.
 * `eyes`: eye line above the model's centre, as a fraction of its height (read off a screenshot).
 */
const MODEL = { dir: "models/hiyori/", file: "Hiyori.model3.json", eyes: 0.315 };
const SDK_VERSION = "5-r.5";
/** Knee-up framing (owner, 2026-11-26): the model is scaled past the viewport and anchored at the top. */
const FRAMING: Framing = { height: 2.9, x: 0, y: -0.48 };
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
  !timeMode
) {
  throw new Error("demo markup is missing a node");
}

const stage = canvas;
const status = statusNode;
const license = licenseNode;
const lineAudio = audio;
const mouthLabel = mouthNode;
lineAudio.src = asset("audio/sample.wav");

const glContext = createContext(stage);
if (!glContext) {
  const message =
    "这个浏览器拿不到 WebGL，画不了模型。请确认硬件加速开着（Chrome：设置 → 系统 → 使用图形加速，改完重启浏览器），" +
    "或者打开 chrome://gpu 看 WebGL 那一项。";
  status.textContent = message;
  throw new Error(message);
}
const gl = glContext;
const WEBGL_VERSION = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? 2 : 1;
resizeCanvas();

const perf = new PerfMonitor(fpsNode, frameNode, gpuNode);
perf.setGpu(`${gpuName()} · WebGL ${WEBGL_VERSION}`);

const audioContext = new AudioContext();
const source = audioContext.createMediaElementSource(lineAudio);
const analyser = audioContext.createAnalyser();
source.connect(analyser);
analyser.connect(audioContext.destination);

const idle = new Idle();
const gaze = new Gaze();
// She is centred horizontally. The view is 2 units tall (+1 at the top), so this is
// her eye line as a fraction from the top, whatever the screen's aspect.
gaze.setOrigin(0.5, (1 - (FRAMING.y + MODEL.eyes * FRAMING.height)) / 2);
const lips = new LipSync(analyser, lineAudio);
let avatar: Live2DAvatar | null = null;
let bench: Bench | null = null;

window.addEventListener("pointermove", (event) => gaze.pointer(event.clientX, event.clientY));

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

void boot();

async function boot(): Promise<void> {
  try {
    status.textContent = "正在下载 Live2D 运行库…";
    await startCubism(asset("live2d/live2dcubismcore.min.js"));
    // Imported only now: the Framework reads the Core global at module load.
    const { Live2DAvatar } = await import("./live2d/avatar");
    status.textContent = "正在下载模型…";
    avatar = await Live2DAvatar.load(gl, asset(MODEL.dir), MODEL.file, asset("live2d/shaders/"), (loaded, total) => {
      status.textContent = `正在下载模型：${megabytes(loaded)} / ${megabytes(total)} MB`;
    });
    lips.setTimeline(await loadTimeline(asset("lipsync/demo-timeline.json")));
    license.textContent =
      `${avatar.name}（Live2D 官方示例模型）。This content uses sample data owned and copyrighted by Live2D Inc. ` +
      "来源与许可见 public/models/SOURCE.md。";
    status.textContent = "待机。鼠标会带动视线，头部跟得慢一些。";
    clock(avatar);
    if (benchOn) bench = startBench(avatar);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "模型没有加载";
  }
}

function startBench(model: Live2DAvatar): Bench {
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
      gpu: gpuName(),
      webgl: WEBGL_VERSION,
      pixelRatio: PIXEL_RATIO,
      bufferWidth: gl.drawingBufferWidth,
      bufferHeight: gl.drawingBufferHeight,
    }),
    avatar: () => ({ kind: "live2d", model: model.name, sdk: SDK_VERSION }),
  });
}

function clock(model: Live2DAvatar): void {
  function loop(now: number): void {
    const delta = perf.tick(now);
    bench?.frame(now);
    const pose = neutralPose();
    lips.update(pose);
    idle.update(pose, delta, lineAudio.paused || lineAudio.seeking ? undefined : lineAudio.currentTime);
    gaze.update(pose, delta);
    mouthLabel.textContent = lips.readout;
    model.apply(pose, delta);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    model.draw(gl, FRAMING);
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

function gpuName(): string {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) as string;
}

function resizeCanvas(): void {
  stage.width = Math.round(window.innerWidth * PIXEL_RATIO);
  stage.height = Math.round(window.innerHeight * PIXEL_RATIO);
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

window.addEventListener("resize", () => {
  resizeCanvas();
  avatar?.resize(stage.width, stage.height);
});
