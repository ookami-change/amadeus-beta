// Local inspection only. Cubism Core is loaded by the offline page before this bundle.
import { CubismFramework } from "@framework/live2dcubismframework";
import { CubismMotion } from "@framework/motion/cubismmotion";
import { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import { Live2DAvatar } from "../../src/live2d/avatar";
import { applyGesture, durations, type Gesture } from "../../src/gestures";
import { neutralPose } from "../../src/pose";
import { speechTrack } from "../../src/facial";
import { LivingIdle, blinkAt, BLINK_DURATION } from "../../src/live2d/kurisu/life";
import { finish, type Reaction } from "../../src/live2d/kurisu/face";
import { Emotion, FEELINGS, FEELING_NAMES, type Feeling, type Feelings } from "../../src/live2d/kurisu/emotion";
const status = document.querySelector("output")!;
async function start() {
  const canvas = document.querySelector("canvas")!;
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl || !CubismFramework.startUp())
    throw Error("需要 WebGL 2 和 Cubism Core");
  CubismFramework.initialize();
  const rig = await Live2DAvatar.load(gl, "/rig/", "rig.model3.json", "/live2d/shaders/");
  const closeModel = location.hash !== "#full" && document.body.dataset.rig !== "full";
  const makeup = finish(rig, gl, closeModel ? "portrait" : "full", canvas);
  const idle = new LivingIdle();
  const audio = document.querySelector("audio")!;
  const bytes = await (await fetch("/input.wav")).arrayBuffer();
  const pcm = (await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.slice(0))).getChannelData(0);
  audio.src = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  const controls = document.querySelector<HTMLButtonElement>("#pause")!;
  const zoom = document.querySelector<HTMLInputElement>("#zoom")!;
  const focus = JSON.parse(canvas.dataset.focus!);
  if (closeModel && focus)
    focus.height /= 1.075;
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
  let action: {
    kind: Gesture;
    time: number;
  } | undefined;
  const actions = new Map<Gesture, HTMLButtonElement>();
  let reaction: Reaction | undefined;
  for (const button of clips) {
    const file = button.dataset.file!;
    const buffer = await (await fetch("/rig/" + file)).arrayBuffer();
    const motion = CubismMotion.create(buffer, buffer.byteLength, undefined, undefined, true);
    if (!motion || !(motion.getDuration() > 0))
      throw Error("无法读取动作 " + file);
    motion.setEffectIds([], []);
    button.onclick = () => {
      if (action || reaction)
        return;
      if (paused)
        controls.click();
      const entry = new CubismMotionQueueEntry();
      entry.setIsStarted(true);
      entry.setStartTime(0);
      entry.setFadeInStartTime(0);
      entry.setEndTime(motion.getDuration());
      reaction = { file, time: 0, motion, entry };
      button.setAttribute("aria-pressed", "true");
      for (const b of [...clips, ...actions.values()])
        b.disabled = true;
    };
  }
  for (const kind of Object.keys(durations) as Gesture[]) {
    const button = document.querySelector<HTMLButtonElement>("#" + kind)!;
    actions.set(kind, button);
    button.onclick = () => {
      if (paused)
        controls.click();
      if (action || reaction)
        return;
      if (kind === "wave" && Number(zoom.value) > (upperBody ? 3.25 : 1.96)) {
        upperBody = rig.outfitProfile === "book";
        zoom.value = upperBody ? "3.25" : zoom.min;
      }
      action = { kind, time: 0 };
      for (const b of clips)
        b.disabled = true;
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
    if (paused)
      controls.click();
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
    if (paused)
      controls.click();
    inspection = 0;
  };
  let paused = false;
  let dirty = true;
  zoom.oninput = () => { upperBody = false; dirty = true; };
  audio.onseeked = () => { dirty = true; };
  controls.onclick = () => {
    paused = !paused;
    resetClock();
    if (paused)
      audio.pause();
    controls.textContent = paused ? "继续" : "暂停动作";
  };
  audio.onplay = () => { if (paused) controls.click(); };
  document.onvisibilitychange = () => {
    if (document.hidden) audio.pause();
    resetClock();
  };

  const sampleMouth = speechTrack(pcm, 24000);
  // Continuous feelings (12-20): sliders set intensities; the face is computed every frame.
  const emotion = new Emotion();
  // Headless checks render a frame every few seconds; they settle the layer through this.
  (window as unknown as { kurisuEmotion: Emotion }).kurisuEmotion = emotion;
  const sliders = new Map<Feeling, HTMLInputElement>();
  const box = document.querySelector<HTMLElement>("#feelings")!;
  const show = () => {
    for (const input of sliders.values()) input.nextElementSibling!.textContent = input.value;
  };
  const setSliders = (mix: Feelings) => {
    for (const [feeling, input] of sliders) input.value = String(Math.round(100 * (mix[feeling] ?? 0)));
    show();
    emotion.setAll(mix);
    if (paused) controls.click();
  };
  for (const feeling of FEELINGS) {
    const label = document.createElement("label");
    label.innerHTML = `<span>${FEELING_NAMES[feeling]}</span><input type="range" min="0" max="100" value="0"><b>0</b>`;
    const input = label.querySelector("input")!;
    input.dataset.feeling = feeling;
    input.oninput = () => {
      show();
      emotion.set({ [feeling]: Number(input.value) / 100 });
      if (paused) controls.click();
    };
    sliders.set(feeling, input);
    box.append(label);
  }
  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>(".presets button"))) {
    button.onclick = () => {
      const mix: Feelings = {};
      for (const pair of button.dataset.mix!.split(",")) {
        const [name, value] = pair.split(":");
        mix[name as Feeling] = Number(value);
      }
      setSliders(mix);
    };
  }
  document.querySelector<HTMLButtonElement>("#replay")!.onclick = () => {
    emotion.replay();
    if (paused) controls.click();
  };
  document.querySelector<HTMLButtonElement>("#calm")!.onclick = () => setSliders({});
  document.querySelector<HTMLButtonElement>("#mix")!.onclick = () => {
    const pick = [...FEELINGS].sort(() => Math.random() - 0.5).slice(0, 1 + Math.floor(Math.random() * 2));
    setSliders(Object.fromEntries(pick.map((f, i) => [f, i ? 0.15 + 0.3 * Math.random() : 0.45 + 0.45 * Math.random()])));
  };
  document.querySelector<HTMLButtonElement>("#say")!.onclick = () => {
    audio.muted = false;
    audio.currentTime = 0;
    void audio.play();
  };
  // Her speech level from the test line itself, as the live page will have from her audio.
  let peak = 1e-4;
  for (let i = 0; i < pcm.length; i += 240) peak = Math.max(peak, Math.abs(pcm[i]!));
  const voiceAt = (time: number) => {
    const from = Math.max(0, Math.floor(time * 24000) - 360), to = Math.min(pcm.length, from + 720);
    let sum = 0;
    for (let i = from; i < to; i++) sum += pcm[i]! * pcm[i]!;
    return Math.min(1, Math.sqrt(sum / Math.max(1, to - from)) / (peak * 0.35));
  };
  const paramIds = new Map<string, typeof yaw>();
  const pid = (name: string) => {
    let id = paramIds.get(name);
    if (!id) paramIds.set(name, (id = CubismFramework.getIdManager().getId("Param" + name)));
    return id;
  };
  const model = rig.getModel();
  const readParam = (name: string) => model.getParameterValueById(pid(name));
  const writeParam = (name: string, value: number) => model.setParameterValueById(pid(name), value);
  let previous = 0, meterStart = 0, frameCount = 0;
  const meter = document.getElementById("fps");
  let zoomNow = Number(zoom.value);
  function resetClock() {
    previous = 0;
    meterStart = 0;
    frameCount = 0;
    if (meter)
      meter.textContent = paused ? "已暂停" : "··· fps";
  }
  status.textContent = "视线不跟随鼠标 · 可切换面部特写";

  function draw(now: number) {
    requestAnimationFrame(draw);
    if ((paused && !dirty) || document.hidden)
      return;
    dirty = false;
    const stepSeconds = previous ? Math.min(1 / 20, Math.max(0, now - previous) / 1000) : 1 / 60;
    const dt = paused ? 0 : stepSeconds;
    previous = now;
    const pose = neutralPose();
    // Pausing or scrubbing here intentionally holds a pose for inspection.
    if (!audio.ended && audio.currentTime > 0)
      sampleMouth(audio.currentTime, pose.vowels);
    const speaking = !audio.paused && !audio.ended && audio.currentTime > 0;
    emotion.update(dt, speaking ? voiceAt(audio.currentTime) : 0);
    if (mode.value === "idle") {
      const ownsLids = !!reaction && /-(Angry|Tsundere|Cute|Return)\./.test(reaction.file);
      idle.update(
        pose, dt, audio.paused || audio.seeking ? undefined : audio.currentTime,
        !!(reaction || action), ownsLids || action?.kind === "bow" || inspection !== null,
      );
    }
    else if (mode.value === "vertical") {
      cycle += dt;
      const phase = Math.sin(Math.PI * cycle / 3.2);
      pose.eyeY = .9 * Math.tanh(1.55 * phase);
      pose.headPitch = 14 * phase;
      pose.bodyPitch = 1.7 * phase;
    }
    else if (mode.value === "turn") {
      cycle += dt;
      pose.headYaw = 26 * Math.sin(cycle * Math.PI / 3.2);
    }
    else if (mode.value === "tilt") {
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
        for (const b of clips)
          b.disabled = false;
        for (const btn of actions.values()) {
          btn.disabled = false;
          btn.setAttribute("aria-pressed", "false");
        }
      }
    }
    canvas.dataset.gesture = action?.kind ?? "";
    canvas.dataset.lift = String(pose.wave?.lift ?? 0);
    canvas.dataset.roll = String(pose.headRoll);
    let manual: ReturnType<typeof blinkAt> | undefined;
    if (inspection !== null) {
      manual = blinkAt(inspection);
      Object.assign(pose, manual);
      inspection += dt / 4;
      if (inspection > BLINK_DURATION)
        inspection = null;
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
    if (mode.value === "idle" && !action) emotion.pose(pose, dt);
    rig.apply(pose, dt, () => {
      writeParam("Cheek", Math.max(readParam("Cheek"), emotion.blush())); // the face paint reads it
      makeup(active, manual, !audio.ended && (!audio.paused || audio.currentTime > 0), idle, dt, mode.value, action?.kind);
      if (!active) emotion.apply(readParam, writeParam, speaking);
    });
    canvas.dataset.emotion = JSON.stringify(emotion.deltas());
    canvas.dataset.headPitch = String(pose.headPitch);
    canvas.dataset.headYaw = String(pose.headYaw);
    if (reacting) {
      canvas.dataset.reaction = active?.file ?? "";
      canvas.dataset.yaw = String(rig.getModel().getParameterValueById(yaw));
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    const target = Number(zoom.value);
    if (Math.abs(zoomNow - target) > .004) {
      zoomNow += (target - zoomNow) * (1 - Math.exp(-stepSeconds / .075));
      dirty = true;
    }
    else
      zoomNow = target;
    const height = zoomNow;
    const factor = focus ? Math.min(height / focus.height, (height - 1.95) / Math.max(0.01, focus.height - 1.95)) : 0;
    rig.draw(gl!, upperBody ? { height, x: 0, y: -0.66 } : { height: closeModel ? height * 1.075 : height, x: focus ? focus.x * factor : 0,
      y: focus ? focus.y * factor - (location.hash === '#full' || document.body.dataset.rig === 'full' ? Math.max(0, Math.min(0.10, (height - 1.95) * 0.070, (7 - height) * 0.032)) : 0) : -(height - 1.95) * 0.46 });
    const zoomLabel = !upperBody && target > 1.96 ? "全图" : "面部特写";
    if (detail.textContent !== zoomLabel)
      detail.textContent = zoomLabel;
    if (meter && !paused) {
      if (!meterStart)
        meterStart = now;
      else
        frameCount++;
      if (now - meterStart >= 1000) {
        meter.textContent = Math.round(1000 * frameCount / (now - meterStart)) + " fps";
        frameCount = 0;
        meterStart = now;
      }
    }
    canvas.dataset.focused = String(height > 1.96);
    canvas.dataset.eyes = String(pose.eyeOpen);
    canvas.dataset.mouth = String(rig.mouthWeight());
  }
  requestAnimationFrame(draw);
}
start().catch(error => { status.textContent = String(error); throw error; });
