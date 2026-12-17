// Local inspection only. Cubism Core is loaded by the offline page before this bundle.
import { CubismFramework } from "@framework/live2dcubismframework";
import { Live2DAvatar } from "../src/live2d/avatar";
import { Idle } from "../src/idle";
import { Gaze } from "../src/gaze";
import { neutralPose, VOWELS } from "../src/pose";
import { estimateVowel } from "../src/vowel";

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
  const controls = document.querySelector("button")!;
  const zoom = document.querySelector("input")!;
  let paused = false;
  controls.onclick = () => {
    paused = !paused;
    if (paused) audio.pause();
    controls.textContent = paused ? "继续" : "暂停动作";
  };
  audio.onplay = () => { if (paused) controls.click(); };
  window.onpointermove = e => gaze.pointer(e.clientX, e.clientY);
  document.onvisibilitychange = () => { if (document.hidden) audio.pause(); };
  const weight = neutralPose().vowels;
  let previous = 0;
  status.textContent = "移动鼠标控制视线 · 点击播放测试口型";
  function draw(now: number) {
    requestAnimationFrame(draw);
    if (paused || document.hidden || now - previous < 32) return;
    const dt = Math.min(0.08, (now - previous) / 1000);
    previous = now;
    const pose = neutralPose();
    idle.update(pose, dt);
    gaze.update(pose, dt);
    const offset = Math.floor(audio.currentTime * 24000);
    const voice = audio.paused || offset + 1024 > pcm.length ? null :
      estimateVowel(pcm.subarray(offset, offset + 1024), 24000);
    for (const k of VOWELS) {
      const to = voice?.top ? voice.level * voice.weights[k] : 0;
      weight[k] += (to - weight[k]) * (1 - Math.exp(-dt / (to > weight[k] ? 0.04 : 0.09)));
      pose.vowels[k] = weight[k];
    }
    rig.apply(pose, dt);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    const height = Number(zoom.value);
    rig.draw(gl!, { height, x: 0, y: -(height - 1.95) * 0.46 });
    canvas.dataset.mouth = String(rig.mouthWeight());
  }
  requestAnimationFrame(draw);
}
start().catch(error => { status.textContent = String(error); throw error; });
