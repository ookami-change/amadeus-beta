// The offline viewer uses the same Cubism portrait, face and cloth as chat.
import { CubismFramework } from "@framework/live2dcubismframework";
import { CubismMotion } from "@framework/motion/cubismmotion";
import { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import { Live2DAvatar } from "../../src/live2d/avatar";
import { Gaze } from "../../src/gaze";
import { neutralPose } from "../../src/pose";
import { speechTrack } from "../../src/facial";
import { LivingIdle, blinkAt, BLINK_DURATION } from "../../src/live2d/kurisu/life";
import { finish, type Reaction } from "../../src/live2d/kurisu/face";
import { ConversationPose, portraitDrape } from "../../src/live2d/kurisu/portrait";

const status = document.querySelector("output")!;
const button = (id: string) => document.querySelector<HTMLButtonElement>("#" + id)!;
const hint = "可直接切换动作，视线不跟随鼠标。";

async function start() {
  const canvas = document.querySelector("canvas")!;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl || !CubismFramework.startUp()) throw Error("需要 WebGL 2 和 Cubism Core");
  CubismFramework.initialize();
  const rig = await Live2DAvatar.load(gl, "/rig/", "rig.model3.json", "/live2d/shaders/");
  const makeup = finish(rig, gl, "portrait", canvas);
  const drape = portraitDrape(rig);
  const conversation = new ConversationPose();
  const gaze = new Gaze();
  const idle = new LivingIdle(Math.random, true);
  const audio = document.querySelector("audio")!;
  const bytes = await (await fetch("/input.wav")).arrayBuffer();
  const pcm = (await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.slice(0))).getChannelData(0);
  audio.src = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  const sampleMouth = speechTrack(pcm, 24000);
  const controls = button("pause"), detail = button("focus");
  const zoom = document.querySelector<HTMLInputElement>("input[type=range]")!;
  const focus = JSON.parse(canvas.dataset.focus!);
  focus.height /= 1.075;
  const slow = document.querySelector<HTMLInputElement>("#slow")!;
  const mode = document.querySelector<HTMLSelectElement>("#pose")!;
  const clips = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-file]"));
  const motions = new Map<HTMLButtonElement, CubismMotion>();
  const yaw = CubismFramework.getIdManager().getId("ParamAngleX");
  let reaction: Reaction | undefined;
  let inspection: number | null = null;
  let cycle = 0, zoomNow = Number(zoom.value);
  let paused = false, dirty = true;
  let previous = 0, meterStart = 0, frameCount = 0;
  const meter = document.getElementById("fps")!;
  const lists = [button("playnew"), button("playmore"), button("playall")];
  let queue: HTMLButtonElement[] = [];

  function stopList() {
    queue = [];
    for (const b of lists) b.setAttribute("aria-pressed", "false");
  }

  function play(b: HTMLButtonElement) {
    if (paused) controls.click();
    if (mode.value === "dialogue") {
      mode.value = "idle";
      gaze.converse(false);
    }
    reaction?.entry.release();
    const motion = motions.get(b)!;
    const entry = new CubismMotionQueueEntry();
    entry.setIsStarted(true);
    entry.setStartTime(0);
    entry.setFadeInStartTime(0);
    entry.setEndTime(motion.getDuration());
    const file = b.dataset.file!;
    const name = b.dataset.name ?? file.slice(9, -13);
    reaction = { file, name, time: 0, motion, entry };
    for (const item of clips) item.setAttribute("aria-pressed", String(b === item));
    status.textContent = b.title;
  }

  for (const b of clips) {
    const file = b.dataset.file!;
    const buffer = await (await fetch("/rig/" + file)).arrayBuffer();
    const motion = CubismMotion.create(buffer, buffer.byteLength, undefined, undefined, true);
    if (!motion || !(motion.getDuration() > 0)) throw Error("无法读取动作 " + file);
    motion.setEffectIds([], []);
    motions.set(b, motion);
    b.onclick = () => { stopList(); play(b); };
  }
  for (const list of lists) list.onclick = () => {
    const running = list.getAttribute("aria-pressed") === "true";
    stopList();
    if (running) return;
    list.setAttribute("aria-pressed", "true");
    queue = clips.filter(b => list.id === "playall" || b.classList.contains(list.id === "playnew" ? "fresh" : "extra"));
    play(queue.shift()!);
  };

  mode.onchange = () => {
    cycle = 0;
    gaze.converse(mode.value === "dialogue");
    if (paused) controls.click();
    if (!reaction) status.textContent = hint;
  };
  function rehearse(dt: number) {
    const previousTime = cycle;
    cycle += dt;
    if (cycle >= 8.6) {
      mode.value = "idle";
      gaze.converse(false);
      status.textContent = hint;
      return;
    }
    const [state, label] = cycle < 2.6 ? ["listening", "侧耳听你说完"] as const
      : cycle < 4.36 ? ["thinking", "整理思路"] as const
      : cycle < 4.72 ? ["speaking", "吸气，正要接话"] as const
      : cycle < 5.55 ? ["interrupted", "被打断，收住话头"] as const
      : ["listening", "嗯？你说。"] as const;
    if (previousTime < 4.36 && cycle >= 4.36) gaze.cue();
    gaze.setAttention(state);
    if (status.textContent !== label) status.textContent = label;
  }
  detail.onclick = () => {
    zoom.value = Number(zoom.value) > 1.96 ? zoom.min : String(focus.height);
    dirty = true;
  };
  slow.onchange = () => { audio.playbackRate = slow.checked ? .5 : 1; };
  button("blink").onclick = () => {
    if (paused) controls.click();
    inspection = 0;
  };
  zoom.oninput = () => { dirty = true; };
  audio.onseeked = () => { dirty = true; };
  controls.onclick = () => {
    paused = !paused;
    resetClock();
    if (paused) audio.pause();
    controls.textContent = paused ? "继续" : "暂停";
    controls.setAttribute("aria-pressed", String(paused));
  };
  audio.onplay = () => { if (paused) controls.click(); };
  document.onvisibilitychange = () => {
    if (document.hidden) audio.pause();
    resetClock();
  };

  function resetClock() {
    previous = 0;
    meterStart = 0;
    frameCount = 0;
    meter.textContent = paused ? "已暂停" : "··· fps";
  }

  const panel = document.querySelector("aside")!;
  status.textContent = "正在绘制第一帧…";
  function draw(now: number) {
    requestAnimationFrame(draw);
    if ((paused && !dirty) || document.hidden) return;
    dirty = false;
    const step = previous ? Math.min(.05, Math.max(0, now - previous) / 1000) : 1 / 60;
    const dt = paused ? 0 : step;
    previous = now;
    const pose = neutralPose();
    const clock = audio.paused || audio.seeking ? undefined : audio.currentTime;
    const voice = !audio.ended && (!audio.paused || audio.currentTime > 0);
    if (voice) sampleMouth(audio.currentTime, pose.vowels);

    if (reaction) {
      reaction.time += dt;
      if (reaction.time >= reaction.motion.getDuration()) {
        reaction.entry.release();
        reaction = undefined;
        if (queue.length) play(queue.shift()!);
        else {
          stopList();
          for (const b of clips) b.setAttribute("aria-pressed", "false");
          status.textContent = hint;
        }
      }
    }

    const rehearsal = mode.value === "dialogue" && !reaction;
    if (rehearsal) rehearse(dt);
    const natural = mode.value === "idle" || mode.value === "dialogue";
    let stance;
    if (rehearsal) {
      stance = conversation.direct(pose, dt, idle, gaze, clock);
    } else if (natural) {
      idle.update(pose, dt, clock, !!reaction, !!reaction || inspection !== null);
    } else {
      cycle += dt;
      const phase = Math.sin(Math.PI * cycle / 3.2);
      if (mode.value === "vertical") {
        pose.eyeY = .9 * Math.tanh(1.55 * phase);
        pose.headPitch = 14 * phase;
        pose.bodyPitch = 1.7 * phase;
      } else if (mode.value === "turn") pose.headYaw = 26 * phase;
      else if (mode.value === "tilt") {
        pose.headRoll = 15 * phase;
        pose.headYaw = 12 * phase;
        pose.bodyRoll = 3 * phase;
        pose.bodyYaw = 5 * phase;
      }
    }
    let manual: ReturnType<typeof blinkAt> | undefined;
    if (inspection !== null) {
      manual = blinkAt(inspection);
      Object.assign(pose, manual);
      inspection += dt / 4;
      if (inspection > BLINK_DURATION) inspection = null;
    }
    stance ??= conversation.apply(pose, dt, "idle", clock);
    const active = reaction;
    rig.apply(pose, dt, () => makeup(active, manual, voice, idle, dt, natural ? "idle" : mode.value, stance));
    drape(dt);
    canvas.dataset.reaction = active?.file ?? "";
    canvas.dataset.yaw = String(rig.getModel().getParameterValueById(yaw));
    canvas.dataset.mouth = String(rig.mouthWeight());
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    const target = Number(zoom.value);
    if (Math.abs(zoomNow - target) > .004) {
      zoomNow += (target - zoomNow) * (1 - Math.exp(-step / .095));
      dirty = true;
    } else zoomNow = target;
    const factor = (zoomNow - 1.95) / (focus.height - 1.95);
    rig.draw(gl!, { height: zoomNow * 1.075, x: focus.x * factor, y: focus.y * factor });
    const label = target > 1.96 ? "恢复胸像" : "面部特写";
    if (detail.textContent !== label) detail.textContent = label;
    if (!paused) {
      if (!meterStart) meterStart = now;
      else frameCount++;
      if (now - meterStart >= 1000) {
        meter.textContent = Math.round(1000 * frameCount / (now - meterStart)) + " fps";
        frameCount = 0;
        meterStart = now;
      }
    }
    if (panel.inert) {
      panel.inert = false;
      status.textContent = hint;
    }
  }
  requestAnimationFrame(draw);
}
start().catch(error => { status.textContent = String(error); throw error; });
