// The offline viewer uses the same Cubism portrait, face and cloth as chat.
import { CubismFramework } from "@framework/live2dcubismframework";
import { CubismMotion } from "@framework/motion/cubismmotion";
import { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import { Live2DAvatar } from "../../src/live2d/avatar";
import { Gaze } from "../../src/gaze";
import { neutralPose } from "../../src/pose";
import { speechTrack } from "../../src/facial";
import { LivingIdle, blinkAt, BLINK_DURATION } from "../../src/live2d/kurisu/life";
import { amadeusDisplay } from "../../src/live2d/kurisu/display";
import { finish, type Reaction } from "../../src/live2d/kurisu/face";
import { ConversationPose, portraitDrape } from "../../src/live2d/kurisu/portrait";
import { Acting } from "../../src/live2d/kurisu/acting";
import { DEFAULT_THRESHOLD, PRESET_NAMES, type Cue, type Preset } from "../../src/live2d/kurisu/cue";
import { FEELINGS, FEELING_NAMES, type Feeling } from "../../src/live2d/kurisu/emotion";

// Cues as the fast model would write them for a few lines (agent/cue.py).
const SAMPLES: { say: string; cue: Cue }[] = [
  { say: "你好聪明啊", cue: { preset: "Deflect", confidence: 0.9, feelings: [{ name: "shy", level: 0.7 }, { name: "cross", level: 0.2 }] } },
  { say: "克里斯蒂娜！", cue: { preset: "Angry", confidence: 0.85, feelings: [{ name: "cross", level: 0.8 }] } },
  { say: "月亮是奶酪做的吧", cue: { preset: "Question", confidence: 0.65, feelings: [{ name: "think", level: 0.5 }, { name: "smug", level: 0.2 }] } },
  { say: "我今天好累", cue: { preset: "Stay", confidence: 0.7, feelings: [{ name: "sad", level: 0.5 }] } },
  { say: "实验成功了！", cue: { preset: null, confidence: 0, feelings: [{ name: "joy", level: 0.8 }, { name: "smug", level: 0.3 }] } },
  { say: "已经凌晨三点了", cue: { preset: null, confidence: 0, feelings: [{ name: "sleepy", level: 0.7 }] } },
];

const status = document.querySelector("output")!;
const button = (id: string) => document.querySelector<HTMLButtonElement>("#" + id)!;
const hint = "可直接切换动作，视线不跟随鼠标。";

async function start() {
  const canvas = document.querySelector("canvas")!;
  amadeusDisplay(canvas);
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
  const zoom = document.querySelector<HTMLInputElement>(".zoom input[type=range]")!;
  const focus = JSON.parse(canvas.dataset.focus!);
  focus.height /= 1.075;
  const slow = document.querySelector<HTMLInputElement>("#slow")!;
  const mode = document.querySelector<HTMLSelectElement>("#pose")!;
  const clips = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-file]"));
  const motions = new Map<HTMLButtonElement, CubismMotion>();
  const yaw = CubismFramework.getIdManager().getId("ParamAngleX");
  let reaction: Reaction | undefined;
  const acting = new Acting(DEFAULT_THRESHOLD);
  await acting.load("/rig/");
  (window as unknown as { kurisuActing: Acting }).kurisuActing = acting;
  const model = rig.getModel();
  const paramIds = new Map<string, typeof yaw>();
  const pid = (name: string) => {
    let id = paramIds.get(name);
    if (!id) paramIds.set(name, (id = CubismFramework.getIdManager().getId("Param" + name)));
    return id;
  };
  const readParam = (name: string) => model.getParameterValueById(pid(name));
  const writeParam = (name: string, value: number) => model.setParameterValueById(pid(name), value);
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
    acting.stop();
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

  // Feelings by hand, and the preset-or-feelings decision on sample cues.
  const sliders = new Map<Feeling, HTMLInputElement>();
  const sliderBox = document.querySelector(".sliders")!;
  for (const feeling of FEELINGS) {
    const label = document.createElement("label");
    label.innerHTML = `<span>${FEELING_NAMES[feeling]}</span><input type="range" min="0" max="100" value="0">`;
    const input = label.querySelector("input")!;
    input.oninput = () => {
      acting.stop();
      acting.emotion.set({ [feeling]: Number(input.value) / 100 });
    };
    sliders.set(feeling, input);
    sliderBox.append(label);
  }
  const showFeelings = () => {
    const targets = acting.last?.feelings ?? {};
    for (const [feeling, input] of sliders) input.value = String(Math.round((targets[feeling] ?? 0) * 100));
  };
  const leaveDialogue = () => {
    if (paused) controls.click();
    if (mode.value === "dialogue") {
      mode.value = "idle";
      gaze.converse(false);
    }
    stopList();
    reaction?.entry.release();
    reaction = undefined;
    for (const b of clips) b.setAttribute("aria-pressed", "false");
  };
  button("replay").onclick = () => { leaveDialogue(); acting.emotion.replay(); };
  button("calm").onclick = () => {
    acting.calm();
    for (const input of sliders.values()) input.value = "0";
  };
  const speak = () => {
    audio.currentTime = 0;
    audio.muted = false;
    void audio.play();
  };
  button("say").onclick = () => { leaveDialogue(); speak(); };
  const match = document.querySelector<HTMLInputElement>("#match")!;
  match.oninput = () => {
    acting.threshold = Number(match.value);
    match.nextElementSibling!.textContent = acting.threshold.toFixed(2);
  };
  const cueBox = document.getElementById("cues")!;
  for (const sample of SAMPLES) {
    const b = document.createElement("button");
    const { preset, confidence } = sample.cue;
    const hint = preset ? `${PRESET_NAMES[preset as Preset]} ${confidence.toFixed(2)}` : "无预设";
    b.innerHTML = `「${sample.say}」<small>${hint}</small>`;
    b.onclick = () => {
      leaveDialogue();
      const choice = acting.cue(sample.cue);
      showFeelings();
      status.textContent = choice.kind === "preset"
        ? `契合度 ${confidence.toFixed(2)} ≥ 门槛 ${acting.threshold.toFixed(2)}：播预设「${PRESET_NAMES[choice.preset]}」，之后留下情绪`
        : `${preset ? `契合度 ${confidence.toFixed(2)} < 门槛 ${acting.threshold.toFixed(2)}，` : "没有合适的预设，"}按情绪动态表情`;
      speak();
    };
    cueBox.append(b);
  }
  audio.addEventListener("ended", () => acting.quiet());
  const voiceAt = (time: number) => {
    const from = Math.max(0, Math.floor(time * 24000) - 360), to = Math.min(pcm.length, from + 720);
    let sum = 0;
    for (let i = from; i < to; i++) sum += pcm[i]! * pcm[i]!;
    return Math.min(1, Math.sqrt(sum / Math.max(1, to - from)) / (peak * 0.35));
  };
  let peak = 1e-4;
  for (let i = 0; i < pcm.length; i += 240) peak = Math.max(peak, Math.abs(pcm[i]!));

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

    const speaking = !audio.paused && !audio.ended && audio.currentTime > 0;
    acting.update(dt, speaking ? voiceAt(audio.currentTime) : 0);
    const cued = reaction ? undefined : acting.reaction;
    const rehearsal = mode.value === "dialogue" && !reaction;
    if (rehearsal) rehearse(dt);
    const natural = mode.value === "idle" || mode.value === "dialogue";
    let stance;
    if (rehearsal) {
      stance = conversation.direct(pose, dt, idle, gaze, clock);
    } else if (natural) {
      idle.update(pose, dt, clock, !!(reaction || cued), !!(reaction || cued) || inspection !== null);
      if (!reaction) acting.pose(pose, dt);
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
    const active = reaction ?? cued;
    rig.apply(pose, dt, () => {
      if (!reaction) acting.before(readParam, writeParam);
      makeup(active, manual, voice, idle, dt, natural ? "idle" : mode.value, stance);
      if (!reaction && natural) acting.after(readParam, writeParam, speaking);
    });
    canvas.dataset.emotion = JSON.stringify(acting.emotion.deltas());
    canvas.dataset.headPitch = String(pose.headPitch);
    canvas.dataset.headYaw = String(pose.headYaw);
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
