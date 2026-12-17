// Independent stills. No animation clock, sound, microphone or pointer events.
import { checkOutfit } from "./check-outfit";
import { startCubism } from "../src/live2d/core";
import { estimateVowel } from "../src/vowel";
import { blinkAt } from "../src/idle";
import { speechTrack } from "../src/facial";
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
  function render(pose: ReturnType<typeof neutralPose>, view = framing) {
    // Freeze physics so changes to a single channel can be compared directly.
    rig.apply(pose, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    rig.draw(gl, view);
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
  // Use only the model's own movement to locate its face. readPixels
  // starts at the bottom, the same orientation as the WebGL projection.
  function bounds(pixels: Uint8Array, reference = base) {
    const xs = new Uint32Array(canvas.width), ys = new Uint32Array(canvas.height);
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(reference[i] - pixels[i]) < 22 && Math.abs(reference[i+1] - pixels[i+1]) < 22) continue;
      xs[i / 4 % canvas.width]++;
      ys[Math.floor(i / 4 / canvas.width)]++;
      count++;
    }
    // Isolated moving vertices in the hair or jaw can skew the bounding
    // box. Discard the outer few percent of the difference histogram.
    function quantile(hist: Uint32Array, q: number) {
      let cumulative = 0;
      for (let i = 0; i < hist.length; i++) {
        cumulative += hist[i];
        if (cumulative > count * q) return (i + 0.5) / hist.length;
      }
      return 0;
    }
    const left = quantile(xs, 0.025), right = quantile(xs, 0.975);
    return { x: (left + right) / 2, y: quantile(ys, 0.5),
      width: right - left };
  }
  const checks = [];
  let eyes, lips;
  for (const [channel, pose] of Object.entries(samples)) {
    const frame = render(pose);
    const changedPixels = changed(frame);
    if (channel === "blink") eyes = bounds(frame);
    if (channel === "mouth") lips = bounds(frame);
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
  // Keep the original isolated pose checks above. Also exercise the
  // actual time-sampled path used in the offline player.
  const track = speechTrack(samplesPCM, clip.sampleRate);
  const sample = neutralPose();
  let peakWeight = 0, peakTime = 0;
  for (let i = 0; i / 100 < clip.duration; i++) {
    track(i / 100, sample.vowels);
    const weight = VOWELS.reduce((sum, k) => sum + sample.vowels[k], 0);
    if (weight > peakWeight) { peakWeight = weight; peakTime = i / 100; }
  }
  track(peakTime, sample.vowels);
  const trackPixels = changed(render(sample));
  track(clip.duration, sample.vowels);
  const finalPixels = changed(render(sample));
  const playback = { peakWeight, peakTime, trackPixels, finalPixels };
  let focus;
  if (custom && eyes && lips && eyes.width > 0 && lips.width > 0) {
    const scale = Math.max(1, Math.min(7, 0.54 / eyes.width, 0.4 / Math.max(0.01, eyes.y - lips.y)));
    focus = { height: framing.height * scale, x: (1 - 2 * eyes.x) * scale,
      y: (1 - eyes.y - lips.y) * scale };

    // Re-render at face scale, so a small full-body rig isn't just a
    // magnified thumbnail. All ten frames use identical framing.
    const still = render(neutralPose(), focus);
    const lids = bounds(render(samples.blink, focus), still);
    const jaw = bounds(render(mouth, focus), still);
    const strip = document.createElement("canvas");
    strip.width = 5 * 440; strip.height = 360;
    const ctx = strip.getContext("2d")!;
    const times = [0, 0.046, 0.115, 0.19, 0.25];
    for (const [i, k] of VOWELS.entries()) {
      render({ ...neutralPose(), ...blinkAt(times[i]) }, focus);
      const cy = (1 - lids.y) * canvas.height;
      ctx.drawImage(canvas, 112, cy - 180, 800, 360, i * 440, 0, 440, 198);
      const pose = neutralPose();
      pose.vowels[k] = 1;
      render(pose, focus);
      ctx.drawImage(canvas, jaw.x * canvas.width - 220, (1 - jaw.y) * canvas.height - 81, 440, 162, i * 440, 198, 440, 162);
    }
    stills.face = strip.toDataURL("image/png");
  }
  const outfit = checkOutfit(rig, canvas, render, stills);
  const passed = (outfit?.passed ?? true) && checks.every(c => c.changedPixels >= 8 && c.returnPixels <= 2
    && c.mouthWeight === (c.channel === "mouth" ? 1 : 0))
    && trackPixels >= 4 && finalPixels <= 2 && peakWeight <= 1 + 1e-9
    && active >= 2 && audio.mouthWeight > 0 && audio.changedPixels >= 4 && audio.returnPixels <= 2;
  return { passed, audio, playback, focus, outfit, model: rig.name, width: canvas.width, height: canvas.height, visible, checks, stills };
}
