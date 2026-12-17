// Independent stills. No animation clock, sound, microphone or pointer events.
import { startCubism } from "../src/live2d/core";
import { estimateVowel } from "../src/vowel";
import { neutralPose, VOWELS } from "../src/pose";

export async function measure(custom = false) {
  const canvas = document.createElement("canvas");
  canvas.width = custom ? 1024 : 768;
  canvas.height = custom ? 1024 : 480;
  const context = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!context) throw Error("WebGL 2 unavailable");
  const gl = context;
  await startCubism("/live2d/live2dcubismcore.min.js");
  const { Live2DAvatar } = await import("../src/live2d/avatar");
  const rig = await Live2DAvatar.load(gl, custom ? "/rig/" : "/models/hiyori/",
    custom ? "rig.model3.json" : "Hiyori.model3.json", "/live2d/shaders/");
  const framing = custom ? { height: 1.95, x: 0, y: 0 } : { height: 2.9, x: 0, y: -0.48 };
  function render(pose: ReturnType<typeof neutralPose>) {
    // Freeze physics so changes to a single channel can be compared directly.
    rig.apply(pose, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    rig.draw(gl, framing);
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const error = gl.getError();
    if (error !== gl.NO_ERROR || gl.isContextLost()) throw Error("WebGL failure " + error);
    return pixels;
  }
  // The renderer may load shader programs lazily.
  let base = render(neutralPose());
  for (let i = 0; i < 50 && !base.some(Boolean); i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
    base = render(neutralPose());
  }
  let visible = 0;
  for (let i = 3; i < base.length; i += 4) if (base[i] > 128) visible++;
  if (visible < canvas.width * canvas.height * 0.02) throw Error("Blank or incomplete model");
  const preview = canvas.toDataURL("image/png");
  const stills: Record<string, string> = { neutral: preview };
  function changed(other: Uint8Array) {
    let count = 0;
    for (let i = 0; i < base.length; i += 4) {
      for (let c = i; c < i + 4; c++) {
        if (Math.abs(base[c] - other[c]) > 8) { count++; break; }
      }
    }
    return count;
  }
  const mouth = neutralPose();
  mouth.vowels.aa = 1;
  const samples = {
    mouth,
    blink: { ...neutralPose(), eyeOpen: 0 },
    gaze: { ...neutralPose(), eyeX: 0.8 },
    yaw: { ...neutralPose(), headYaw: 15 },
  };
  const checks = [];
  for (const [channel, pose] of Object.entries(samples)) {
    const changedPixels = changed(render(pose));
    if (custom) stills[channel] = canvas.toDataURL("image/png");
    const mouthWeight = rig.mouthWeight();
    const returnPixels = changed(render(neutralPose()));
    checks.push({ channel, changedPixels, returnPixels, mouthWeight });
    if (rig.mouthWeight() !== 0) throw Error("Mouth did not reset");
  }
  // Decode in memory. No AudioContext connected to the speakers.
  const wav = await (await fetch("/input.wav")).arrayBuffer();
  const offline = new OfflineAudioContext(1, 1, 24000);
  const clip = await offline.decodeAudioData(wav);
  if (clip.duration > 30) throw Error("Use a short voice sample (<= 30s)");
  const samplesPCM = clip.getChannelData(0);
  let peakLevel = 0;
  let peakPose = neutralPose();
  let active = 0;
  const vowels = new Set<string>();
  for (let i = 0; i + 1024 <= samplesPCM.length; i += 480) {
    const v = estimateVowel(samplesPCM.subarray(i, i + 1024), clip.sampleRate);
    if (!v.top || v.level < 0.1) continue;
    active++;
    vowels.add(v.top);
    if (v.level <= peakLevel) continue;
    peakLevel = v.level;
    peakPose = neutralPose();
    for (const k of VOWELS) peakPose.vowels[k] = v.weights[k] * v.level;
  }
  const speechPixels = changed(render(peakPose));
  if (custom) stills.speech = canvas.toDataURL("image/png");
  const audio = {
    seconds: clip.duration, activeWindows: active, vowels: [...vowels], peakLevel,
    changedPixels: speechPixels, mouthWeight: rig.mouthWeight(),
    returnPixels: changed(render(neutralPose())),
  };
  const passed = checks.every(c => c.changedPixels >= 8 && c.returnPixels <= 2
    && c.mouthWeight === (c.channel === "mouth" ? 1 : 0))
    && active >= 2 && audio.mouthWeight > 0 && audio.changedPixels >= 4 && audio.returnPixels <= 2;
  return { passed, audio, model: rig.name, width: canvas.width, height: canvas.height, visible, checks, stills };
}
