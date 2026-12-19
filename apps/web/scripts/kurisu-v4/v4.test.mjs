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
const { avatarProfile } = await vite.ssrLoadModule("/src/live2d/profile.ts");
const { Gaze } = await vite.ssrLoadModule("/src/gaze.ts");
const { neutralPose } = await vite.ssrLoadModule("/src/pose.ts");
await vite.close();
const native = nativeMotions(life);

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
    assert.deepEqual(tunePhysics(json("work/" + name + "-stock.json")), physics);
    assert.equal(physics.Meta.Fps, 60);
    const hair = physics.PhysicsSettings.filter(group => group.Id.startsWith("PhysicsHair"));
    assert.equal(hair.length, 14);
    for (const group of hair) {
      assert.ok(group.Input.length > 0);
      for (const { Source } of group.Input) assert.match(Source.Id, /^Param(Body)?Angle[XYZ]$/);
    }
  });

  test(name + " reproduces all ten expressions, native idle and blink", () => {
    const reactions = reactionsFor(ids);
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
