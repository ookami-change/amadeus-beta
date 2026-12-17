// Local inspection only. Cubism Core is loaded by the offline page before this bundle.
import { CubismFramework } from "@framework/live2dcubismframework";
import { Live2DAvatar } from "../src/live2d/avatar";
import { Idle, blinkAt, BLINK_DURATION } from "../src/idle";
import { Gaze } from "../src/gaze";
import { neutralPose } from "../src/pose";
import { speechTrack } from "../src/facial";

const status = document.querySelector("output")!;
async function start() {
  const canvas = document.querySelector("canvas")!;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl || !CubismFramework.startUp()) throw Error("需要 WebGL 2 和 Cubism Core");
  CubismFramework.initialize();
  const rig = await Live2DAvatar.load(gl, "/rig/", "rig.model3.json", "/live2d/shaders/");
  const idle = new Idle();
  const gaze = new Gaze();
  const audio = document.querySelector("audio")!;
  const bytes = await (await fetch("/input.wav")).arrayBuffer();
  const pcm = (await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.slice(0))).getChannelData(0);
  audio.src = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  const controls = document.querySelector<HTMLButtonElement>("#pause")!;
  const zoom = document.querySelector<HTMLInputElement>("input[type=range]")!;
  const focus = JSON.parse(canvas.dataset.focus!);
  const detail = document.querySelector<HTMLButtonElement>("#focus")!;
  const slow = document.querySelector<HTMLInputElement>("#slow")!;
  const blink = document.querySelector<HTMLButtonElement>("#blink")!;
  let inspection: number | null = null;
  detail.hidden = !focus;
  detail.onclick = () => {
    zoom.value = Number(zoom.value) > 1.96 ? zoom.min : String(focus.height);
    dirty = true;
  };
  slow.onchange = () => { audio.playbackRate = slow.checked ? 0.5 : 1; };
  blink.onclick = () => {
    if (paused) controls.click();
    inspection = 0;
  };
  let paused = false;
  let dirty = true;
  zoom.oninput = () => { dirty = true; };
  audio.onseeked = () => { dirty = true; };
  controls.onclick = () => {
    paused = !paused;
    if (paused) audio.pause();
    controls.textContent = paused ? "继续" : "暂停动作";
  };
  audio.onplay = () => { if (paused) controls.click(); };
  canvas.onpointermove = e => gaze.pointer(e.clientX, e.clientY);
  document.onvisibilitychange = () => { if (document.hidden) audio.pause(); };
  const sampleMouth = speechTrack(pcm, 24000);
  let previous = 0;
  status.textContent = "移动鼠标控制视线 · 播放或拖动音轨检查口型 · 默认静音";
  function draw(now: number) {
    requestAnimationFrame(draw);
    if ((paused && !dirty) || document.hidden || now - previous < 32) return;
    dirty = false;
    const dt = paused ? 0 : Math.min(0.08, (now - previous) / 1000);
    previous = now;
    const pose = neutralPose();
    // Pausing or scrubbing here intentionally holds a pose for inspection.
    if (!audio.ended && audio.currentTime > 0) sampleMouth(audio.currentTime, pose.vowels);
    idle.update(pose, dt, audio.paused || audio.seeking ? undefined : audio.currentTime);
    gaze.update(pose, dt);
    if (inspection !== null) {
      Object.assign(pose, blinkAt(inspection));
      inspection += dt / 4;
      if (inspection > BLINK_DURATION) inspection = null;
    }
    rig.apply(pose, dt);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    const height = Number(zoom.value);
    const factor = focus ? Math.min(height / focus.height,
      (height - 1.95) / Math.max(0.01, focus.height - 1.95)) : 0;
    rig.draw(gl!, { height, x: focus ? focus.x * factor : 0,
      y: focus ? focus.y * factor : -(height - 1.95) * 0.46 });
    detail.textContent = height > 1.96 ? "全图" : "面部特写";
    canvas.dataset.focused = String(height > 1.96);
    canvas.dataset.eyes = String(pose.eyeOpen);
    canvas.dataset.mouth = String(rig.mouthWeight());
  }
  requestAnimationFrame(draw);
}
start().catch(error => { status.textContent = String(error); throw error; });
