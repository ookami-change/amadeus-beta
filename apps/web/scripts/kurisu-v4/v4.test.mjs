import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createServer } from "vite";
import { reactionsFor } from "./expressions.mjs";
import { nativeMotions } from "./idle.mjs";
import { tunePhysics } from "./physics.mjs";

const assets = new URL("../../../../assets/live2d/kurisu/v4/", import.meta.url);
const read = file => readFileSync(new URL(file, assets));
const json = file => JSON.parse(read(file));
const sha = file => createHash("sha256").update(read(file)).digest("hex");
const template = readFileSync(new URL("./preview.html", import.meta.url), "utf8");
const buttons = [...template.matchAll(/data-file="([^"]+)"/g)].map(match => match[1]);

const vite = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const life = await vite.ssrLoadModule("/src/live2d/kurisu/life.ts");
const { BodyMotion, solve, upper, lower, speechBeat } = await vite.ssrLoadModule("/src/live2d/kurisu/body.ts");
const { avatarProfile } = await vite.ssrLoadModule("/src/live2d/profile.ts");
const { Gaze } = await vite.ssrLoadModule("/src/gaze.ts");
const { neutralPose } = await vite.ssrLoadModule("/src/pose.ts");
await vite.close();

const shoulderR = { x: 205, y: 378, z: 0 }, shoulderL = { x: 379, y: 378, z: 0 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const cue = { kind: "", right: 0, left: 0, breath: .25, yaw: 0, roll: 0, speech: 0 };
function step(body, c, rate = 60) {
  const s = body.step(1 / rate, c);
  return body.arms(1 / rate, c, s, shoulderR, shoulderL);
}

test("both arms preserve bone lengths even for coincident and unreachable targets", () => {
  for (const x of [-165, 0, 17, 120]) for (const y of [-50, 0, 125, 410]) for (const z of [0, 80, 200]) {
    for (const side of [-1, 1]) {
      const { elbow, wrist } = solve(shoulderR, side, { x, y, z }, .4);
      assert.ok(Math.abs(distance(shoulderR, elbow) - upper) < 1e-6);
      assert.ok(Math.abs(distance(wrist, elbow) - lower) < 1e-6);
    }
  }
});

test("gesture timing follows seconds at 30, 60 and 120 Hz", () => {
  const traces = [30, 60, 120].map(rate => {
    const body = new BodyMotion(() => .51), trace = [];
    step(body, cue, rate);
    for (let i = 1; i <= 2 * rate; ++i) {
      const t = i / rate, left = life.fill(t, .1, .9) * (1 - life.fill(t, 1.18, 1.94));
      const arm = step(body, { ...cue, kind: "Reflect", left }, rate)[1];
      if (i % (rate / 30) === 0) trace.push(arm.wrist);
    }
    return trace;
  });
  for (const trace of traces.slice(1)) {
    assert.ok(Math.max(...trace.map((p, i) => distance(p, traces[0][i]))) < 14);
  }
  assert.ok(traces[1][31].y < 380);
});

test("an idle hand adjustment can be interrupted without a wrist snap", () => {
  const body = new BodyMotion(() => .55);
  let before;
  for (let i = 0; i < 9 * 60; i++) before = step(body, cue);
  assert.ok(before[0].wrist.y < 680);
  const after = step(body, { ...cue, kind: "Correct" });
  for (let i = 0; i < 2; ++i) assert.ok(distance(before[i].wrist, after[i].wrist) < 1);
});

test("the supporting hand follows the elbow as the chin moves", () => {
  const body = new BodyMotion(() => .3);
  for (let i = 0; i < 180; i++) {
    const chin = { x: 290 + 7 * Math.sin(i / 36), y: 298 + 3 * Math.cos(i / 24), z: 0 };
    const [support, thinking] = step(body, { ...cue, chin, kind: "Reflect", right: .94, left: .985 });
    if (i < 45) continue;
    assert.ok(Math.abs(thinking.wrist.x - chin.x - 22) < 1);
    assert.ok(Math.abs(thinking.wrist.y - chin.y - 68) < 1);
    assert.ok(Math.abs(support.wrist.x - thinking.elbow.x + 47) < 1);
    assert.ok(Math.abs(support.wrist.y - thinking.elbow.y - 24) < 1);
  }
});

test("five minutes of variable idle, including frame hitches, keep the hip shift bounded and arms continuous", () => {
  let seed = 701;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const body = new BodyMotion(random);
  const seen = new Set();
  let prior, elapsed = 0;
  while (elapsed < 300) {
    const dt = random() < .03 ? .05 : (1 + random()) / 90;
    elapsed += dt;
    const input = { ...cue, breath: .25 + .12 * Math.sin(elapsed * 1.6), yaw: 4 * Math.cos(elapsed * .7) };
    const state = body.step(dt, input);
    seen.add(state.kind);
    assert.ok(Math.abs(state.hip) < 14);
    const arms = body.arms(dt, input, state, shoulderR, shoulderL);
    for (const [i, a] of arms.entries()) {
      assert.ok(Math.abs(distance(a.elbow, a.shoulder) - upper) < 1e-6);
      assert.ok(Math.abs(distance(a.wrist, a.elbow) - lower) < 1e-6);
      if (prior) assert.ok(distance(prior[i].wrist, a.wrist) / dt < 560);
    }
    prior = arms;
  }
  assert.deepEqual(seen, new Set(["", "Gather", "Adjust"]));
});

test("fixed pose suppresses idle adjustments and returns both wrists to rest", () => {
  const body = new BodyMotion(() => .55);
  const still = { ...cue, idle: false };
  const start = step(body, still);
  for (let i = 0; i < 150; i++) step(body, { ...cue, kind: "Tsundere", left: 1, right: 1 });
  for (let i = 0; i < 20 * 60; i++) {
    const arms = step(body, still);
    if (i > 180) arms.forEach((a, j) => assert.ok(distance(start[j].wrist, a.wrist) < .01));
  }
});

test("the spoken beat follows playback time, ignores silence and returns to rest", () => {
  const pcm = new Float32Array(24000 * 3);
  assert.equal(speechBeat(pcm, 24000)(1), 0);
  pcm.fill(.52, 24000, 26400);
  const at = speechBeat(pcm, 24000);
  assert.equal(at(0), 0);
  assert.ok(at(1.04) > .8);
  assert.equal(at(2.5), 0);
  assert.ok(at(1.04) > .8);
});

test("the conversation selects V4 for Kurisu and preserves the sample benchmark", () => {
  const profile = avatarProfile("kurisu", false);
  assert.equal(profile.dir, "models/kurisu-v4/");
  assert.equal(profile.rig, "portrait");
  assert.equal(json(profile.rig + "/model/" + profile.file).FileReferences.Textures.length, 2);
  const bench = avatarProfile("kurisu", true);
  assert.equal(bench.file, "Hiyori.model3.json");
  assert.deepEqual(bench.framing(16 / 9), { height: 2.9, x: 0, y: -0.48 });
  for (const name of ["xiaoman", "kelaode", undefined, "../test"]) {
    assert.equal(avatarProfile(name, false).file, "Hiyori.model3.json");
  }
});

test("the portrait keeps the hair in view and the cut edge of the coat offscreen", () => {
  const profile = avatarProfile("kurisu", false);
  for (const aspect of [16 / 9, 1, 390 / 844, 360 / 820]) {
    const { x, y, height } = profile.framing(aspect);
    assert.equal(x, 0);
    assert.ok(height * 0.41 < 2 * aspect * 0.9);
    assert.ok(y + height * 0.39 < 0.95);
    assert.ok(y - height * 0.49 < -1);
  }
});

test("Kurisu retains her own idle, looks up to think and returns for the speech cue", () => {
  const gaze = new Gaze();
  gaze.converse(true);
  const still = neutralPose();
  still.eyeX = .16;
  const before = structuredClone(still);
  for (let i = 0; i < 480; i++) gaze.update(still, 1 / 60, true);
  assert.deepEqual(still, before);
  gaze.setAttention("thinking");
  const sample = () => {
    const pose = neutralPose();
    gaze.update(pose, 1 / 60, true);
    return pose;
  };
  for (let i = 0; i < 30; i++) sample();
  assert.ok(sample().eyeY > .4);
  gaze.cue();
  for (let i = 0; i < 10; i++) sample();
  const cue = sample();
  assert.ok(Math.abs(cue.eyeY) < .05 && cue.breath > .8);
  gaze.converse(false);
  assert.equal(gaze.directing, false);
});

for (const name of ["portrait", "full"]) {
  const full = name === "full";
  const model = name + "/model/";
  const refs = json(model + "avatar.model3.json").FileReferences;
  const ids = new Set(json(model + refs.DisplayInfo).Parameters.map(p => p.Id));

  test(name + " binds the checked-in PSD and resolves every runtime asset", () => {
    const source = json(name + "/source.json");
    assert.equal(sha(name + "/kurisu.psd"), source.sourceSha256);
    assert.equal(source.bindingInputSha256, source.sourceSha256);
    assert.equal(sha(model + refs.Moc), source.moc3);
    assert.equal(sha(model + "avatar.cmo3"), source.cmo3);
    assert.equal(ids.size, 88);
    for (const texture of refs.Textures) assert.ok(read(model + texture).length);
    for (const { File } of refs.Expressions) {
      const expression = json(model + File);
      assert.equal(expression.Type, "Live2D Expression", File);
      for (const { Id } of expression.Parameters) assert.ok(ids.has(Id), Id);
    }
    for (const { File } of Object.values(refs.Motions).flat()) {
      assert.equal(json(model + File).Version, 3, File);
    }
  });

  test(name + " hair follows the head and torso independently of eyelids and breathing", () => {
    const physics = json(model + refs.Physics);
    assert.deepEqual(tunePhysics(json("work/" + name + "-stock.json"), full), physics);
    assert.equal(physics.Meta.PhysicsSettingCount, physics.PhysicsSettings.length);
    if (full) assert.ok(physics.PhysicsSettings.every(p => !p.Id.startsWith("PhysicsArm")));
    assert.equal(physics.Meta.Fps, 60);
    const hair = physics.PhysicsSettings.filter(group => group.Id.startsWith("PhysicsHair"));
    assert.equal(hair.length, 14);
    for (const group of hair) {
      assert.ok(group.Input.length > 0);
      for (const { Source } of group.Input) assert.match(Source.Id, /^Param(Body)?Angle[XYZ]$/);
    }
  });

  test(name + " reproduces all ten expressions, native idle and blink", () => {
    const reactions = reactionsFor(ids, full);
    const native = nativeMotions(life, full);
    assert.equal(Object.keys(reactions).length, 10);
    const files = Object.keys(reactions).map(key => refs.Motions[key][0].File);
    assert.deepEqual(files.sort(), [...buttons].sort());
    for (const [key, expected] of Object.entries({ ...native, ...reactions })) {
      const clip = json(model + refs.Motions[key][0].File);
      // JSON also normalizes negative zero in the sampled idle curves.
      assert.deepEqual(clip, JSON.parse(JSON.stringify(expected)), key);
      assert.equal(clip.Meta.Fps, 60);
      for (const { Id, Segments } of clip.Curves) {
        assert.ok(ids.has(Id), Id);
        assert.ok(Segments.every(Number.isFinite));
        assert.equal(Segments[1], Segments.at(-1), key + " " + Id);
      }
    }
  });
}
