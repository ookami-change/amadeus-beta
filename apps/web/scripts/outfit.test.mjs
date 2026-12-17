import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

const vite = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { Breeze, OutfitRig } = await vite.ssrLoadModule("/src/live2d/outfit.ts");
await vite.close();

function close(a, b, tolerance = 1e-6) {
  assert.ok(Math.abs(a-b) < tolerance, `${a} differs from ${b}`);
}

test("wind has phase lag, no root drift and settles at different frame rates", () => {
  const paths = [];
  for (const fps of [24, 30, 60, 120]) {
    const air = new Breeze();
    const path = [];
    for (let i = 1; i <= fps*8; i++) {
      air.advance(1/fps, true);
      assert.equal(Math.abs(air.sample(0, 0)), 0);
      if (i % (fps/6) === 0) path.push(air.sample(1, 0));
    }
    assert.ok(Math.max(...path) > 0.4 && Math.min(...path) < -0.2);
    assert.ok(path.every(v => Math.abs(v) < 1));
    assert.notEqual(air.sample(1, 0), 4 * air.sample(0.5, 0));
    const before = air.sample(1, 0);
    air.advance(0, true);
    assert.equal(air.sample(1, 0), before);
    for (let i = 0; i < 3*fps; i++) air.advance(1/fps, false);
    close(air.sample(1, 0), 0, 0.0001);
    paths.push(path);
  }
  for (const path of paths) path.forEach((v, i) => close(v, paths[0][i]));
});

function setup(profile) {
  const raw = {
    FrontHair: [-0.08,0.44, 0.08,0.44, 0.03,0.32],
    BackHair: [0,0.45, 0,0.2, 0,-0.04],
    Topwear: [-0.1,0.3, 0.1,0.3, 0.08,0.2, -0.08,0.2, 0,-0.2],
    Headwear: [0.2,0.25, 0.2,0.15],
    Earwear: [-0.15,-0.05, -0.15,-0.16],
    HandwearL: [0.08,0.2, 0.04,0.01],
    HandwearR: [-0.08,0.2, -0.04,0.01],
    Objects: [-0.04,0.01, 0.04,0.01, 0.04,0.075, -0.04,0.075],
  };
  const names = Object.keys(raw);
  const core = Object.fromEntries(names.map(key => [key, new Float32Array(raw[key])]));
  const rig = new OutfitRig(profile, names.map(key => "ArtMesh" + key), Object.values(core));
  const draw = key => rig.vertices.get(names.indexOf(key));
  return { core, rig, draw };
}

test("tilt follows the roots more than the ends, with no feedback into Core", () => {
  const { core, rig, draw } = setup("book");
  for (let i = 0; i < 6; i += 2) core.BackHair[i] += 0.05;
  const original = core.BackHair.slice();
  rig.update(0);
  const v = draw("BackHair");
  assert.ok(v[0] > v[2] && v[2] > v[4] && v[4] > 0);
  const copy = v.slice();
  rig.update(0);
  assert.deepEqual(v, copy);
  assert.deepEqual(core.BackHair, original);
});

test("lace and flower inherit the crown's rotation, the collar does not", () => {
  const { core, rig, draw } = setup("portrait");
  const angle = 0.26;
  for (let i = 0; i < core.FrontHair.length; i += 2) {
    const x = core.FrontHair[i], y = core.FrontHair[i+1];
    core.FrontHair[i] = Math.cos(angle)*x - Math.sin(angle)*y + 0.01;
    core.FrontHair[i+1] = Math.sin(angle)*x + Math.cos(angle)*y;
  }
  rig.update(0);
  for (const name of ["Topwear", "Headwear"]) {
    close(draw(name)[0], Math.cos(angle)*core[name][0] - Math.sin(angle)*core[name][1] + 0.01);
  }
  close(draw("Topwear").at(-2), core.Topwear.at(-2));
});

test("both hands stay on the same book corners while shoulders follow the cape", () => {
  const { core, rig, draw } = setup("book");
  core.Topwear[4] += 0.012;
  core.Topwear[6] -= 0.008;
  core.HandwearL[2] += 0.1;
  core.HandwearR[2] -= 0.1;
  for (let i = 0; i < core.Objects.length; i += 2) {
    core.Objects[i] = 0.8 * core.Objects[i] + 0.03;
    core.Objects[i+1] += 0.01;
  }
  rig.update(0);
  close(draw("HandwearL")[0], core.Topwear[4]);
  close(draw("HandwearR")[0], core.Topwear[6]);
  close(draw("Objects")[2] - draw("Objects")[0], 0.08);
  for (const i of [0,1]) {
    close(draw("HandwearR")[2+i], draw("Objects")[i]);
    close(draw("HandwearL")[2+i], draw("Objects")[2+i]);
  }
});
