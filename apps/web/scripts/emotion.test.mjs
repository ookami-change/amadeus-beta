// The continuous feelings layer (12-20): no canned clips, never the same twice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { Emotion } = await vite.ssrLoadModule("/src/live2d/kurisu/emotion.ts");
const { neutralPose } = await vite.ssrLoadModule("/src/pose.ts");
await vite.close();

function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}
function run(emotion, seconds, voice = () => 0) {
  let pose = neutralPose();
  for (let t = 0; t < seconds; t += 1 / 60) {
    emotion.update(1 / 60, voice(t));
    pose = neutralPose();
    emotion.pose(pose, 1 / 60);
  }
  return pose;
}

test("no feeling, no change", () => {
  const emotion = new Emotion(seeded(1));
  const pose = run(emotion, 2);
  assert.ok(Object.values(emotion.deltas()).every((v) => Math.abs(v) < 1e-3));
  assert.ok(Math.abs(pose.headPitch) < 1e-3 && Math.abs(pose.headYaw) < 1e-3);
});

test("shy blushes, looks down and away", () => {
  const emotion = new Emotion(seeded(2));
  emotion.set({ shy: 0.8 });
  const pose = run(emotion, 3);
  assert.ok(emotion.blush() > 0.5, `blush ${emotion.blush()}`);
  assert.ok(pose.headPitch < -2, `pitch ${pose.headPitch}`);
  assert.ok(Math.abs(pose.headYaw) > 2, `yaw ${pose.headYaw}`);
});

test("the same feeling twice is not the same face", () => {
  const emotion = new Emotion(seeded(3));
  emotion.set({ smug: 0.7, joy: 0.3 });
  run(emotion, 2.5);
  const first = emotion.deltas();
  const faces = [first];
  for (let i = 0; i < 4; i++) {
    emotion.replay();
    run(emotion, 2.5);
    faces.push(emotion.deltas());
  }
  const keys = ["MouthCornerL", "MouthCornerR", "BrowLY", "BrowRY"];
  const distinct = new Set(faces.map((f) => keys.map((k) => (f[k] ?? 0).toFixed(2)).join()));
  assert.ok(distinct.size >= 4, [...distinct].join(" / "));
  for (const face of faces) assert.ok(face.MouthForm > 0.2, "still a smile each time");
});

test("parts arrive and leave on their own clocks: the blush lingers", () => {
  const emotion = new Emotion(seeded(4));
  emotion.set({ shy: 1, cross: 0.5 });
  run(emotion, 3);
  emotion.setAll({});
  run(emotion, 1.2);
  const face = emotion.deltas();
  assert.ok(Math.abs(face.BrowLAngle ?? 0) < 0.12, `brows ${face.BrowLAngle}`);
  assert.ok(emotion.blush() > 0.35, `blush ${emotion.blush()}`);
});

test("speech accents move her more when she is worked up", () => {
  // Same seed with and without speech: the difference is what the speech adds.
  const swing = (feelings, talking) => {
    const emotion = new Emotion(seeded(5));
    emotion.set(feelings);
    const rest = run(emotion, 8).headPitch;
    let low = rest, high = rest;
    for (let t = 0; t < 4; t += 1 / 60) {
      const syllable = (t % 0.45) < 0.12 ? 0.9 : 0.25;
      emotion.update(1 / 60, talking ? syllable : 0);
      const pose = neutralPose();
      emotion.pose(pose, 1 / 60);
      low = Math.min(low, pose.headPitch);
      high = Math.max(high, pose.headPitch);
    }
    return high - low;
  };
  const added = (feelings) => swing(feelings, true) - swing(feelings, false);
  const calm = added({ sleepy: 0.8 }), excited = added({ cross: 0.8 });
  assert.ok(excited > calm * 1.5, `cross ${excited.toFixed(2)} vs sleepy ${calm.toFixed(2)}`);
});

// Preset first, feelings as the fallback (12-27).
const cueModule = await (async () => {
  const again = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    return await again.ssrLoadModule("/src/live2d/kurisu/cue.ts");
  } finally {
    await again.close();
  }
})();

test("a preset plays only when it fits at least as well as the threshold", () => {
  const { decide } = cueModule;
  const cue = { preset: "Deflect", confidence: 0.8, feelings: [{ name: "shy", level: 0.6 }] };
  assert.deepEqual(decide(cue, 0.75), { kind: "preset", preset: "Deflect", feelings: { shy: 0.6 } });
  assert.deepEqual(decide(cue, 0.85), { kind: "feelings", feelings: { shy: 0.6 } });
  assert.equal(decide({ ...cue, preset: "Dance" }, 0.1).kind, "feelings"); // not one she has
  assert.equal(decide({ preset: null, confidence: 0, feelings: [] }, 0.3).kind, "feelings");
});

test("the threshold comes from ?match, else what was kept, else the default", () => {
  const { storedThreshold, DEFAULT_THRESHOLD } = cueModule;
  assert.equal(storedThreshold("?match=0.6"), 0.6);
  assert.equal(storedThreshold("?match=7"), typeof localStorage === "undefined" ? DEFAULT_THRESHOLD : storedThreshold(""));
});

test("at 100% a feeling moves the face well past the old exp3 amplitudes", () => {
  const emotion = new Emotion(seeded(5));
  emotion.set({ cross: 1 });
  run(emotion, 4);
  const brow = Math.abs(emotion.deltas().BrowLY ?? 0);
  assert.ok(brow > 0.75, `brow ${brow}`);
});
