import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { initializeCanvas, readPsd } from "ag-psd";
import { createServer } from "vite";
import { reactionsFor } from "./expressions.mjs";
import { portraitMotions } from "./portrait.mjs";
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
const { displaySize } = await vite.ssrLoadModule("/src/live2d/kurisu/display.ts");
const life = await vite.ssrLoadModule("/src/live2d/kurisu/life.ts");
const { avatarProfile } = await vite.ssrLoadModule("/src/live2d/profile.ts");
const { Gaze } = await vite.ssrLoadModule("/src/gaze.ts");
const { neutralPose } = await vite.ssrLoadModule("/src/pose.ts");
const { ConversationPose, upperLid, lapelWisp } = await vite.ssrLoadModule("/src/live2d/kurisu/portrait.ts");
await vite.close();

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

test("the Amadeus background preserves the canvas aspect and limits its backing store", () => {
  assert.deepEqual(displaySize(800, 800, 1), { width: 1200, height: 1200 });
  for (const [w, h, dpr] of [[390, 844, 3], [360, 820, 2], [3840, 2160, 2], [1280, 1, 1]]) {
    const { width, height } = displaySize(w, h, dpr);
    assert.ok(Math.max(width, height) <= 1920);
    assert.ok(Math.min(width, height) >= 1);
    assert.ok(Math.abs(height * w - width * h) <= Math.max(w, h) * .5);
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

test("portrait hair stays continuous at the ear and clears the white lapel", () => {
  initializeCanvas(() => { throw Error("Unexpected canvas"); }, (width, height) => ({
    width, height, data: new Uint8ClampedArray(width * height * 4),
  }));
  const psd = readPsd(read("portrait/kurisu.psd"), { useImageData: true, skipCompositeImageData: true });
  const back = psd.children.find(l => l.name === "back hair");
  const front = psd.children.find(l => l.name === "front hair");
  // Coordinates refer to draw.cjs's portrait viewBox. A detached ink stroke
  // creates another opaque run, even if the main silhouette looks unchanged.
  const px = x => Math.ceil((x - 106) * psd.width / 368);
  const py = y => Math.ceil((y - 77) * psd.height / 368);
  function check(layer, x0, x1, y0, y1, expected) {
    const { left, top, imageData: { width, data } } = layer;
    for (let y = py(y0); y < py(y1); y++) {
      let count = 0, inside = false;
      for (let x = Math.max(left, px(x0)); x < Math.min(left + width, px(x1)); x++) {
        const opaque = data[4 * ((y - top) * width + x - left) + 3] >= 128;
        if (opaque && !inside) count++;
        inside = opaque;
      }
      assert.equal(count, expected, layer.name + " at row " + y);
    }
  }
  check(back, 330, 397, 242, 310, 1);
  check(front, 305, 370, 350, 388, 1);
  check(front, 215, 244, 316, 340, 0);
  check(front, 244, 268, 316, 340, 1);
});

test("the lapel wisp follows the turn without swapping its two edges", () => {
  const points = new Float32Array([277, 298, 323, 345].flatMap((y, i) => {
    const radius = (4 - i) / 368;
    const h = (261 - y) / 368;
    return [-radius, h, radius, h];
  }));
  const rest = points.slice();
  const apply = lapelWisp(points);
  apply();
  assert.deepEqual(points, rest);
  for (const direction of [-1, 1]) {
    points.set(rest);
    for (let i = 0; i < points.length; i += 2) points[i] += direction * .036;
    // A strong turn pinches the two sides past each other at the tip.
    [points[12], points[14]] = [points[14], points[12]];
    const rootX = points[0];
    apply();
    assert.equal(points[0], rootX);
    assert.ok(Math.abs((points[14] - points[12]) - (rest[14] - rest[12])) < 1e-6);
    assert.ok(Math.abs((points[14] + points[12]) / 2 - direction * .036) < 1e-6);
  }
});

test("upper lids follow the eye's tilt, keep the mask aligned and leave smiles and blinks alone", () => {
  for (const side of ["L", "R"]) {
    const [a, mid, b] = side === "L" ? [250, 232, 214] : [174, 156, 138];
    const make = (dip, angle, open = 1, smile = 0) => {
      const lash = new Float32Array(side === "L" ? 402 : 400);
      const white = new Float32Array([0, 36 / 368, 0, 24 / 368]);
      for (const [i, x] of [[a, -9.5], [mid, 0], [b, 9.5]]) lash.set([x / 368, 36 / 368], i);
      const adjust = upperLid(lash, white, side);
      const c = Math.cos(angle), s = Math.sin(angle);
      const point = (x, y) => [(x * c - y * s) / 368, (36 + x * s + y * c) / 368];
      lash.set(point(-9.5, 0), a);
      lash.set(point(0, -dip), mid);
      lash.set(point(9.5, 0), b);
      white.set(point(0, -dip));
      const before = [lash.slice(), white.slice()];
      adjust(open, smile);
      const rise = (i, j) => ((lash[i + 1] - lash[j + 1]) * c - (lash[i] - lash[j]) * s) * 368;
      return { lash, white, before, arch: rise(mid, a), tiltChange: rise(a, b) };
    };
    for (const angle of [-.32, 0, .32]) {
      const p = make(1.7, angle);
      assert.ok(p.arch > .4 && p.arch < .9);
      assert.ok(Math.abs(p.tiltChange) < .001);
      assert.deepEqual(p.lash.slice(mid, mid + 2), p.white.slice(0, 2));
      assert.deepEqual(p.white.slice(2), p.before[1].slice(2));
    }
    for (const p of [make(1.7, 0, 0), make(1.7, 0, 1, 1), make(-1.2, .24)]) {
      assert.deepEqual([p.lash, p.white], p.before);
    }
    assert.ok(make(1.7, 0, .45).arch < 0);
  }
});

test("a speech cue respects closed eyes, an interruption cancels the intake", () => {
  const gaze = new Gaze();
  gaze.converse(true);
  gaze.cue();
  const pose = neutralPose();
  pose.eyeOpen = 0;
  gaze.update(pose, .04, true);
  assert.equal(pose.eyeOpen, 0);
  assert.equal(gaze.preparing, true);
  gaze.setAttention("interrupted");
  assert.equal(gaze.preparing, false);
  assert.equal(gaze.state, "interrupted");
});

test("listening, reflection and interruption stay stable at 30, 60 and 120 Hz", () => {
  for (const hz of [30, 60, 120]) {
    const acting = new ConversationPose();
    const gaze = new Gaze();
    const idle = new life.LivingIdle(() => .5, true);
    gaze.converse(true);
    const take = (state, duration) => {
      gaze.setAttention(state);
      let frame;
      for (let i = 0; i < Math.round(duration * hz); i++) {
        const pose = neutralPose();
        frame = { ...acting.direct(pose, 1 / hz, idle, gaze), ...pose };
      }
      return frame;
    };
    const listen = take("listening", 1);
    assert.ok(listen.headPitch < -4 && listen.headRoll < -4 && listen.lean > 3);
    const think = take("thinking", 1);
    assert.ok(think.headPitch > 4 && think.eyeY > .4 && think.lean < -2.9 && think.smile < 0);
    gaze.cue();
    const speak = take("speaking", .3);
    assert.ok(Math.abs(speak.eyeX) < .01 && speak.breath > .8);
    const cut = take("interrupted", .23);
    assert.ok(cut.headPitch > 3 && cut.lids > .32 && cut.lean < -2.5);
    const listenAgain = take("listening", 1.3);
    assert.ok(listenAgain.headRoll > 3 && listenAgain.headPitch < -2);
    assert.ok(Math.abs(take("idle", 1).lean) < .01);
  }
});

test("speech accents follow playback time and leave vowel weights to lip sync", () => {
  const acting = new ConversationPose();
  const step = (clock, amplitude) => {
    const pose = neutralPose();
    pose.vowels.aa = amplitude;
    const vowels = { ...pose.vowels };
    acting.apply(pose, 1 / 60, "speaking", clock);
    assert.deepEqual(pose.vowels, vowels);
    return pose.headPitch;
  };
  for (let i = 0; i <= 12; i++) step(i / 60, .8);
  assert.ok(step(.2, .8) < -1);
  for (let i = 0; i < 48; i++) step(.2, .8);
  assert.ok(step(.2, .8) < -1);
  for (let i = 0; i < 48; i++) step(0, 0);
  assert.ok(Math.abs(step(0, 0)) < .001);
});

test("portrait beats keep the glance ahead of the head and maintain actual closed holds", () => {
  const at = (name, channel, time) => {
    const { Curves } = json("portrait/model/reaction-" + name + ".motion3.json");
    const s = Curves.find(c => c.Id === "Param" + channel).Segments;
    for (let i = 0; i < s.length - 2; i += 7) {
      if (time > s[i + 7]) continue;
      const u = (time - s[i]) / (s[i + 7] - s[i]), v = 1 - u;
      return v**3 * s[i + 1] + 3 * v*v*u * s[i + 4] + 3 * v*u*u * s[i + 6] + u**3 * s[i + 8];
    }
    assert.fail(channel + " ends before " + time);
  };
  assert.ok(at("Return", "EyeBallX", 3.2) > .6 && at("Return", "AngleX", 3.2) < -20);
  assert.ok(at("Tsundere", "EyeBallX", 1.4) < -.7 && at("Tsundere", "AngleX", 1.4) > 19);
  assert.ok(at("Angry", "MouthOpenY", .67) > .9 && at("Angry", "MouthOpenY", 1.9) === 0);
  for (const eye of ["EyeLOpen", "EyeROpen"]) {
    assert.ok(at("Startle", eye, .31) > 1.8);
    assert.equal(at("Laugh", eye, 1.45), 0);
    assert.equal(at("Sigh", eye, 1.7), 0);
  }
});

for (const name of ["portrait", "full"]) {
  const portrait = name === "portrait";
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
    assert.deepEqual(tunePhysics(json("work/" + name + "-stock.json"), portrait), physics);
    assert.equal(physics.Meta.Fps, 60);
    const hair = physics.PhysicsSettings.filter(group => group.Id.startsWith("PhysicsHair"));
    assert.equal(hair.length, 14);
    for (const group of hair) {
      assert.ok(group.Input.length > 0);
      for (const { Source } of group.Input) assert.match(Source.Id, /^Param(Body)?Angle[XYZ]$/);
    }
  });

  test(name + " reproduces its native gestures, expressions, idle and blink", () => {
    const native = nativeMotions(life, portrait);
    const reactions = portrait ? portraitMotions(ids) : reactionsFor(ids);
    assert.equal(Object.keys(reactions).length, portrait ? 18 : 10);
    assert.equal(Object.keys(reactions).filter(k => k.startsWith("React")).length, portrait ? 16 : 10);
    const files = Object.keys(reactions).map(key => refs.Motions[key][0].File);
    const original = buttons.filter(f => !/(Startle|Dry|Deny|Proud|Sigh|Laugh)|^avatar\./.test(f));
    assert.deepEqual(files.sort(), portrait ? [...buttons].sort() : original.sort());
    for (const [key, expected] of Object.entries({ ...native, ...reactions })) {
      const clip = json(model + refs.Motions[key][0].File);
      // JSON also normalizes negative zero in the sampled idle curves.
      assert.deepEqual(clip, JSON.parse(JSON.stringify(expected)), key);
      assert.equal(clip.Meta.Fps, 60);
      if (portrait && key in reactions) {
        const channels = new Set(clip.Curves.map(c => c.Id));
        assert.equal(channels.size, clip.Meta.CurveCount);
        for (const required of ["EyeLOpen", "EyeROpen", "EyeBallX", "BrowLY", "BrowRY", "MouthForm", "MouthOpenY", "AngleZ", "BodyLean"]) {
          assert.ok(channels.has("Param" + required), key + " " + required);
        }
        const n = clip.Curves.reduce((count, c) => count + (c.Segments.length - 2) / 7, 0);
        assert.equal(clip.Meta.TotalSegmentCount, n);
        assert.equal(clip.Meta.TotalPointCount, channels.size + 3 * n);
      }
      for (const { Id, Segments } of clip.Curves) {
        assert.ok(ids.has(Id), Id);
        assert.ok(Segments.every(Number.isFinite));
        assert.equal(Segments[1], Segments.at(-1), key + " " + Id);
      }
    }
  });
}
