// Local inspection only. Cubism Core is loaded by the offline page before this bundle.
import { CubismFramework } from "@framework/live2dcubismframework";
import { CubismMotion } from "@framework/motion/cubismmotion";
import { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import { Live2DAvatar } from "../src/live2d/avatar";
import { Idle, blinkAt, BLINK_DURATION } from "../src/idle";
import { applyGesture, durations, type Gesture } from "../src/gestures";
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
  const wind = document.querySelector<HTMLInputElement>("#wind")!;
  const mode = document.querySelector<HTMLSelectElement>("#pose")!;
  const torso = document.querySelector<HTMLButtonElement>("#torso")!;
  const clips = Array.from(document.querySelectorAll<HTMLButtonElement>("#reactions button"));
  const reacting = clips.length > 0;
  const yaw = CubismFramework.getIdManager().getId("ParamAngleX");
  document.querySelector<HTMLElement>("#outfit")!.hidden = !rig.outfitProfile && !reacting;
  wind.closest("label")!.hidden = !rig.outfitProfile;
  document.querySelector<HTMLButtonElement>("#wave")!.hidden = !rig.outfitProfile;
  torso.hidden = rig.outfitProfile !== "book";
  let action: { kind: Gesture; time: number } | undefined;
  const actions = new Map<Gesture, HTMLButtonElement>();
  let reaction: { file: string; time: number; motion: CubismMotion; entry: CubismMotionQueueEntry } | undefined;
  for (const button of clips) {
    const file = button.dataset.file!;
    const buffer = await (await fetch("/rig/" + file)).arrayBuffer();
    const motion = CubismMotion.create(buffer, buffer.byteLength, undefined, undefined, true);
    if (!motion || !(motion.getDuration() > 0)) throw Error("无法读取动作 " + file);
    motion.setEffectIds([], []);
    button.onclick = () => {
      if (action || reaction) return;
      if (paused) controls.click();
      const entry = new CubismMotionQueueEntry();
      entry.setIsStarted(true);
      entry.setStartTime(0);
      entry.setFadeInStartTime(0);
      entry.setEndTime(motion.getDuration());
      reaction = { file, time: 0, motion, entry };
      button.setAttribute("aria-pressed", "true");
      for (const b of [...clips, ...actions.values()]) b.disabled = true;
    };
  }
  for (const kind of Object.keys(durations) as Gesture[]) {
    const button = document.querySelector<HTMLButtonElement>("#" + kind)!;
    actions.set(kind, button);
    button.onclick = () => {
      if (paused) controls.click();
      if (action || reaction) return;
      if (kind === "wave" && Number(zoom.value) > (upperBody ? 3.25 : 1.96)) {
        upperBody = rig.outfitProfile === "book";
        zoom.value = upperBody ? "3.25" : zoom.min;
      }
      action = { kind, time: 0 };
      for (const b of clips) b.disabled = true;
      for (const [key, btn] of actions) {
        btn.disabled = true;
        btn.setAttribute("aria-pressed", String(key === kind));
      }
    };
  }
  let inspection: number | null = null;
  let cycle = 0;
  let upperBody = false;
  wind.onchange = () => { rig.setWind(wind.checked); };
  mode.onchange = () => {
    cycle = 0;
    dirty = true;
    if (paused) controls.click();
  };
  torso.onclick = () => {
    upperBody = !upperBody;
    zoom.value = upperBody ? "3.25" : zoom.min;
    dirty = true;
  };
  detail.hidden = !focus;
  detail.onclick = () => {
    zoom.value = !upperBody && Number(zoom.value) > 1.96 ? zoom.min : String(focus.height);
    upperBody = false;
    dirty = true;
  };
  slow.onchange = () => { audio.playbackRate = slow.checked ? 0.5 : 1; };
  blink.onclick = () => {
    if (paused) controls.click();
    inspection = 0;
  };
  let paused = false;
  let dirty = true;
  zoom.oninput = () => { upperBody = false; dirty = true; };
  audio.onseeked = () => { dirty = true; };
  controls.onclick = () => {
    paused = !paused;
    if (paused) audio.pause();
    controls.textContent = paused ? "继续" : "暂停动作";
  };
  audio.onplay = () => { if (paused) controls.click(); };
  canvas.onpointermove = e => {
    const rect = canvas.getBoundingClientRect();
    gaze.pointer(
      (e.clientX - rect.left) / rect.width * window.innerWidth,
      (e.clientY - rect.top) / rect.height * window.innerHeight,
    );
  };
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
    if (mode.value === "idle") {
      idle.update(pose, dt, audio.paused || audio.seeking ? undefined : audio.currentTime);
      gaze.update(pose, dt);
    } else if (mode.value === "turn") {
      cycle += dt;
      pose.headYaw = 26 * Math.sin(cycle * Math.PI / 3.2);
    } else if (mode.value === "tilt") {
      cycle += dt;
      const turn = Math.sin(cycle * Math.PI / 3.2);
      pose.headRoll = 15 * turn;
      pose.headYaw = 12 * turn;
      pose.bodyRoll = 3 * turn;
      pose.bodyYaw = 5 * turn;
    }
    if (action) {
      action.time += dt;
      applyGesture(pose, action.kind, action.time);
      if (action.time >= durations[action.kind]) {
        action = undefined;
        for (const b of clips) b.disabled = false;
        for (const btn of actions.values()) {
          btn.disabled = false;
          btn.setAttribute("aria-pressed", "false");
        }
      }
    }
    canvas.dataset.gesture = action?.kind ?? "";
    canvas.dataset.lift = String(pose.wave?.lift ?? 0);
    canvas.dataset.yaw = String(pose.headYaw);
    canvas.dataset.roll = String(pose.headRoll);
    if (inspection !== null) {
      Object.assign(pose, blinkAt(inspection));
      inspection += dt / 4;
      if (inspection > BLINK_DURATION) inspection = null;
    }
    if (reaction) {
      reaction.time += dt;
      if (reaction.time >= reaction.motion.getDuration()) {
        reaction.entry.release();
        reaction = undefined;
        for (const b of [...clips, ...actions.values()]) {
          b.disabled = false;
          b.setAttribute("aria-pressed", "false");
        }
      }
    }
    const active = reaction;
    rig.apply(pose, dt, active && (() =>
      active.motion.updateParameters(rig.getModel(), active.entry, active.time)));
    if (reacting) {
      canvas.dataset.reaction = active?.file ?? "";
      canvas.dataset.yaw = String(rig.getModel().getParameterValueById(yaw));
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    const height = Number(zoom.value);
    const factor = focus ? Math.min(height / focus.height,
      (height - 1.95) / Math.max(0.01, focus.height - 1.95)) : 0;
    rig.draw(gl!, upperBody ? { height, x: 0, y: -0.66 } : { height, x: focus ? focus.x * factor : 0,
      y: focus ? focus.y * factor : -(height - 1.95) * 0.46 });
    detail.textContent = !upperBody && height > 1.96 ? "全图" : "面部特写";
    torso.textContent = upperBody ? "全图" : "上半身";
    canvas.dataset.focused = String(height > 1.96);
    canvas.dataset.eyes = String(pose.eyeOpen);
    canvas.dataset.mouth = String(rig.mouthWeight());
  }
  requestAnimationFrame(draw);
}
start().catch(error => { status.textContent = String(error); throw error; });
