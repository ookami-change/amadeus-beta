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
const life = await vite.ssrLoadModule("/scripts/kurisu-v4/life.ts");
await vite.close();
const native = nativeMotions(life);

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
