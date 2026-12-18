import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { motion, reactions } from "./reactions.mjs";

// Use the web app's TS loader without listening on a port or watching files.
const vite = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { neutralPose, VOWELS } = await vite.ssrLoadModule("/src/pose.ts");
const { blinkAt, BLINK_DURATION, Idle } = await vite.ssrLoadModule("/src/idle.ts");
const { mouthShape, SpeechEnvelope, speechTrack } = await vite.ssrLoadModule("/src/facial.ts");
const { LipSync, elementSource } = await vite.ssrLoadModule("/src/lipsync.ts");
await vite.close();

const vowel = (v, w = 1) => ({ ...neutralPose().vowels, [v]: w });
const total = weights => VOWELS.reduce((sum, k) => sum + weights[k], 0);

test("conversational clips have consistent, neutral-to-neutral restricted Beziers", () => {
  const ids = { has: () => true };
  assert.equal(new Set(reactions.map(r => r.file)).size, 6);
  for (const { name } of reactions) {
    const { Meta, Curves } = motion(name, ids);
    assert.equal(Meta.CurveCount, Curves.length);
    assert.equal(Meta.Loop, false);
    let count = 0;
    for (const { Id, Segments: keys } of Curves) {
      assert.doesNotMatch(Id, /^Param(Eye[LR]Open|Breath|Mouth(OpenY|Form|PuckerWiden|Funnel))$/);
      assert.deepEqual(keys.slice(0, 2), [0, 0]);
      assert.deepEqual(keys.slice(-2), [Meta.Duration, 0]);
      for (let i = 2; i < keys.length; i += 7) {
        const [kind, left, v1, right, v2, t, value] = keys.slice(i, i + 7);
        assert.equal(kind, 1);
        assert.ok(keys[i - 2] < left && left < right && right < t);
        assert.ok(Math.abs((right - left) * 3 - (t - keys[i - 2])) < 1e-6);
        assert.equal(v1, keys[i - 1]);
        assert.equal(v2, value);
        assert.ok(Math.abs(value) <= (Id.includes("Angle") ? 30 : 1));
        count++;
      }
    }
    assert.equal(count, Meta.TotalSegmentCount);
    assert.equal(count * 3 + Meta.CurveCount, Meta.TotalPointCount);
  }
});

test("reactions can run without optional face parameters and preserve eye lead", () => {
  const ids = new Set(["ParamAngleX", "ParamAngleY", "ParamEyeBallX"]);
  for (const { name } of reactions) {
    const { Curves } = motion(name, ids);
    assert.ok(Curves.length && Curves.every(c => ids.has(c.Id)));
  }
  const { Curves } = motion("Deflect", ids);
  const minTime = id => {
    const keys = Curves.find(c => c.Id === id).Segments;
    const ends = keys.filter((_, i) => i % 7 === 1);
    return keys[ends.indexOf(Math.min(...ends)) * 7];
  };
  assert.ok(minTime("ParamEyeBallX") < minTime("ParamAngleX"));
  assert.throws(() => motion("Listen", new Set()), /No compatible parameters/);
});

test("each blink seals both eyes and finishes within one frame of the same duration", () => {
  for (const fps of [24, 30, 60, 120]) {
    for (let phase = 0; phase < 1; phase += 0.125) {
      let closedFrames = 0;
      for (let t = phase / fps; t < BLINK_DURATION + 1 / fps; t += 1 / fps) {
        const { eyeOpen, lidOffset } = blinkAt(t);
        for (const eye of [eyeOpen + lidOffset, eyeOpen - lidOffset]) {
          assert.ok(eye >= -1e-9 && eye <= 1 + 1e-9);
        }
        assert.ok(Math.abs(lidOffset) < 0.05);
        if (!eyeOpen) closedFrames++;
        if (t >= BLINK_DURATION) assert.equal(eyeOpen, 1);
      }
      assert.ok(closedFrames >= 1);
    }
  }
  assert.equal(blinkAt(0).eyeOpen, 1);
  assert.ok(blinkAt(0.07).eyeOpen < blinkAt(0.21).eyeOpen);
});

test("idle carries fractional frames over blink boundaries", t => {
  t.mock.method(Math, "random", () => 0.5);
  for (const fps of [24, 30, 60, 120]) {
    const idle = new Idle();
    for (let i = 1; i < fps * 3; i++) {
      const pose = neutralPose();
      idle.update(pose, 1 / fps);
      assert.ok(Math.abs(pose.eyeOpen - blinkAt(i / fps - 2.5).eyeOpen) < 1e-9);
    }
  }
});

test("a nearby scheduled blink can land on a phrase break without adding one on a seek", t => {
  t.mock.method(Math, "random", () => 0.5);
  function simulate(seek) {
    const idle = new Idle();
    let pose;
    for (let i = 0; i <= 206; i++) {
      pose = neutralPose();
      if (i >= 130 && i < 185) pose.vowels.aa = 0.55;
      idle.update(pose, 0.01, i / 100 + (seek && i >= 185 ? 1 : 0));
    }
    return pose.eyeOpen;
  }
  assert.equal(simulate(false), 0);
  assert.equal(simulate(true), 1);
});

test("five vowels separate jaw, width and protrusion without frowning or a residual smile", () => {
  const shape = (k, w) => mouthShape(vowel(k, w), true);
  assert.equal(shape("aa").open, 1);
  assert.ok(shape("ih").width > shape("ee").width);
  assert.ok(shape("ou").width < shape("oh").width);
  assert.ok(shape("ou").open < shape("oh").open);
  assert.ok(shape("ou").form > -0.2 && shape("ou").funnel > 0.4);
  assert.ok(Math.abs(shape("ih", 0.001).form) < 0.002);
  assert.equal(mouthShape(vowel("ou"), false).form, -0.8);
  assert.deepEqual(shape("ih", 0), { open: 0, width: 0, form: 0, funnel: 0 });
});

test("vowel transitions never overshoot, bridge short gaps and settle to exact neutral", () => {
  const out = neutralPose().vowels;
  const env = new SpeechEnvelope();
  for (let i = 0; i < 100; i++) {
    env.sample(i / 100, vowel(VOWELS[Math.floor(i / 10) % 5]), out);
    assert.ok(total(out) <= 1 + 1e-12);
    if (i >= 20) assert.ok(total(out) > 0.99);
  }
  const before = { ...out };
  env.sample(1, neutralPose().vowels, out);
  assert.deepEqual(out, before);
  for (let i = 101; i < 117; i++) env.sample(i / 100, neutralPose().vowels, out);
  assert.equal(total(out), 0);
});

test("the live timeline uses audio time and clears on pause, seek and end", () => {
  const audio = { currentTime: 0.5 };
  const lips = new LipSync({}, elementSource(audio));
  lips.mode = "timestamp";
  lips.setTimeline([{ t: 0, v: "aa", w: 1 }, { t: 0.4, v: "oh", w: 1 }]);
  const pose = neutralPose();
  lips.update(pose);
  assert.ok(pose.vowels.oh > 0);
  const first = { ...pose.vowels };
  lips.update(pose);
  assert.deepEqual(pose.vowels, first);
  audio.currentTime = 0.15;
  lips.update(pose);
  assert.ok(pose.vowels.aa > 0 && !pose.vowels.oh);
  for (const key of ["paused", "seeking", "ended"]) {
    audio[key] = true;
    lips.update(pose);
    assert.equal(total(pose.vowels), 0);
    audio[key] = false;
    lips.update(pose);
    assert.ok(total(pose.vowels) > 0);
  }
});

test("precomputed playback is reproducible after seeking and tapers even a clipped final syllable", () => {
  const pcm = Float32Array.from({ length: 12000 }, (_, i) =>
    0.18 * Math.sin(i * 2 * Math.PI * 500 / 24000) + 0.08 * Math.sin(i * 2 * Math.PI * 1500 / 24000));
  const track = speechTrack(pcm, 24000);
  const out = neutralPose().vowels;
  track(0.235, out);
  assert.ok(total(out) > 0.1);
  const expected = { ...out };
  track(0.4999, out);
  assert.ok(total(out) < 0.01);
  track(0.5, out);
  assert.equal(total(out), 0);
  track(0.235, out);
  assert.deepEqual(out, expected);
});
