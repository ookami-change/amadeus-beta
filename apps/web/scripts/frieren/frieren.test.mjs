import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readPsd } from "ag-psd";
import { physics } from "./tune.mjs";
import { createServer } from "vite";

const repo = new URL("../../../../", import.meta.url);
const read = file => readFileSync(new URL(file, repo));

test("Frieren selects a portrait rig in calls, while R4 always runs on Hiyori", async () => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { avatarProfile } = await vite.ssrLoadModule("/src/live2d/profile.ts");
    const rig = avatarProfile("frieren", false);
    assert.equal(rig.id, "frieren");
    assert.equal(rig.rig, "portrait");
    assert.equal(rig.dir, "models/frieren-v2/");
    for (const aspect of [.46, .5625, .76, 1, 1.78]) {
      const view = rig.framing(aspect);
      assert.ok(view.height * .33 < aspect);
      assert.ok(view.y + view.height * .444 < 1);
      assert.ok(view.y - view.height * .5 <= -1);
    }
    assert.equal(avatarProfile("frieren", true).id, "hiyori");
    assert.equal(avatarProfile("kurisu", false).id, "kurisu-v4");
    assert.equal(avatarProfile(undefined, false).id, "hiyori");
  } finally {
    await vite.close();
  }
});

test("each bilingual cue matches the script and starts at a 32 kHz WAV sample boundary", () => {
  const { rate, scenes } = JSON.parse(read("evals/tts/frieren/report.json"));
  const rows = read("evals/tts/frieren/lines.tsv").toString().trim().split("\n").filter(row => !row.startsWith("#"));
  assert.equal(rate, 32000);
  assert.deepEqual(scenes.map(scene => scene.id), ["dawn", "bookmark", "quiet"]);
  assert.equal(rows.length, scenes.length);
  for (const [index, { id, user, lines }] of scenes.entries()) {
    assert.equal([id, user, ...lines.map(line => line.zh + "|" + line.ja)].join("\t"), rows[index]);
    const wav = read("assets/live2d/frieren/v1/" + id + ".wav");
    assert.equal(wav.toString("ascii", 8, 12), "WAVE");
    assert.equal(wav.readUInt16LE(20), 1);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt32LE(24), rate);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(wav.toString("ascii", 36, 40), "data");
    let samples = 0;
    for (const line of lines) {
      assert.equal(Math.round(line.start * rate), samples);
      assert.ok(line.seconds > 0 && line.peak > 0 && line.clipped === 0);
      samples += Math.round(line.seconds * rate);
    }
    assert.equal(wav.length - 44, samples * 2);
  }
});

const sha = b => createHash("sha256").update(b).digest("hex");
for (const [name, size, count] of [["portrait", 2048, 27], ["full", 3584, 29]]) {
  const asset = f => read("assets/live2d/frieren/v2/" + name + "/" + f);
  const json = f => JSON.parse(asset(f));
  const model = f => json("model/" + f);
  const { FileReferences: refs, Groups } = model("avatar.model3.json");

  test(name + " uses the matching source, two narrow eyes, separate irises and two atlas pages", () => {
    const src = json("source.json");
    const source = asset("frieren.psd");
    assert.equal(sha(source), src.sourceSha256);
    assert.equal(src.bindingInputSha256, src.sourceSha256);
    assert.equal(sha(asset("model/" + refs.Moc)), src.moc3);
    assert.equal(sha(asset("model/avatar.cmo3")), src.cmo3);
    const psd = readPsd(source, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
    assert.equal(psd.width, size);
    assert.equal(psd.height, size);
    assert.equal(psd.children.length, count);
    const unit = size / (name === "full" ? 1140 : 400);
    // PSD2Live assigns the same preset to the five independently moving
    // pieces. Their stacking order determines whether the clasps are visible.
    const at = key => psd.children.findIndex(l => l.name === key);
    const hair = psd.children.filter(l => l.name === "front hair");
    assert.equal(hair.length, 5);
    assert.ok(at("shirt") > at("back hair") && at("lapels") > at("shirt"));
    assert.deepEqual(psd.children.slice(0, at("shirt")).filter(l => l.name === "front hair"), hair.slice(0, 2));
    assert.deepEqual(psd.children.slice(-3), hair.slice(2));
    const [tailR, tailL, bangs, lockR, lockL] = hair;
    assert.ok(tailR.right < size / 2 && tailL.left > size / 2);
    for (const [lock, tail] of [[lockR, tailR], [lockL, tailL]]) {
      assert.ok(lock.bottom > psd.children[at("lapels")].bottom + 60 * unit);
      assert.ok(lock.bottom < tail.bottom && lock.top < bangs.bottom);
      assert.ok(lock.right - lock.left < tail.right - tail.left);
    }
    for (const side of ["-l", "-r"]) {
      const layer = key => psd.children.find(l => l.name === key + side);
      const eye = layer("eyewhite"), iris = layer("irides");
      assert.ok(layer("eyelash") && layer("eyebrow") && eye && iris);
      assert.ok((eye.bottom - eye.top) / unit < 12.6 && (eye.right - eye.left) / unit > 28);
      assert.ok((iris.right - iris.left) / unit < 16.3);
      assert.equal(psd.children.filter(l => l.name === "ears" + side).length, 2);
    }
    assert.equal(refs.Textures.length, 2);
    assert.equal(src.summary.atlasPages, refs.Textures.length);
    for (const file of refs.Textures) {
      const png = asset("model/" + file);
      assert.equal(png.readUInt32BE(16), 2048);
      assert.equal(png.readUInt32BE(20), 2048);
    }
    assert.deepEqual(Groups.find(g => g.Name === "LipSync").Ids, ["ParamMouthOpenY"]);
    assert.deepEqual(Groups.find(g => g.Name === "EyeBlink").Ids, ["ParamEyeLOpen", "ParamEyeROpen"]);
    assert.deepEqual(model(refs.Physics), physics(json("original.physics3.json")));
    for (const group of model(refs.Physics).PhysicsSettings.filter(g => g.Id.startsWith("PhysicsHair"))) {
      assert.ok(group.Input.length > 0 && group.Input.every(i => /^Param(Body)?Angle[XYZ]$/.test(i.Source.Id)));
    }
  });

  test(name + " motion files have valid channels, key times, counts and a continuous idle loop", () => {
    const ids = new Set(model(refs.DisplayInfo).Parameters.map(p => p.Id));
    for (const exp of refs.Expressions) {
      const parameters = model(exp.File).Parameters;
      assert.ok(parameters.length);
      if (exp.File.startsWith("frieren-")) {
        assert.ok(parameters.every(p => ids.has(p.Id) && Number.isFinite(p.Value) && p.Id !== "ParamMouthOpenY"));
      }
    }
    for (const key of ["Magic", "Mufu", "Shoboshobo", "Focus"]) {
      assert.equal(refs.Expressions.filter(e => e.Name === key).length, 1);
    }
    assert.equal(refs.Motions.ReactDeflect[0].File, "frieren-proud.motion3.json");
    assert.equal(refs.Motions.ReactQuestion[0].File, "frieren-curious.motion3.json");
    for (const clips of Object.values(refs.Motions)) for (const ref of clips) assert.ok(model(ref.File).Curves.length);
    for (const id of ["Idle", "dawn", "bookmark", "quiet", "listen", "look", "proud", "curious", "dejected", "focus", "deny", "blink"]) {
      const { Meta, Curves } = model(refs.Motions[id][0].File);
      assert.equal(Meta.CurveCount, Curves.length);
      if (id === "Idle") assert.ok(!Curves.some(c => c.Id === "ParamMouthOpenY"));
      let segments = 0;
      for (const { Target, Id, Segments: s } of Curves) {
        assert.equal(Target, "Parameter");
        assert.ok(ids.has(Id) && s.every(Number.isFinite));
        assert.equal(s[0], 0);
        for (let j = 2; j < s.length; j += 3) {
          assert.equal(s[j], 0);
          assert.ok(s[j + 1] > s[j - 2]);
          ++segments;
        }
        assert.equal(s.at(-2), Meta.Duration);
        if (Meta.Loop) assert.ok(Math.abs(s[1] - s.at(-1)) < .00001);
      }
      assert.equal(Meta.Loop, id === "Idle");
      assert.equal(segments, Meta.TotalSegmentCount);
      assert.equal(segments + Curves.length, Meta.TotalPointCount);
    }
  });
}

test("blinks close at 30/60/120 Hz and dialogue and motion end together", async () => {
  const vite = await createServer({
    configFile: false, envFile: false,
    server: { middlewareMode: true, ws: false, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }
  });
  try {
    const { idle, sample, clips } = await vite.ssrLoadModule("/src/frieren/reactions.ts");
    const scenes = JSON.parse(read("evals/tts/frieren/report.json")).scenes;
    for (const scene of scenes) {
      const duration = scene.lines.reduce((s, line) => s + line.seconds, 0);
      assert.ok(Math.abs(clips[scene.id].seconds - duration) < .00001);
    }
    for (const fps of [30, 60, 120]) {
      for (const id of [...Object.keys(clips), "idle"]) {
        const values = [];
        const duration = id === "idle" ? 24 : clips[id].seconds;
        for (let i = 0; i < duration * fps; i++) {
          const f = id === "idle" ? idle(i / fps) : sample(id, i / fps);
          assert.ok(Object.values(f).every(Number.isFinite));
          assert.ok(f.EyeLOpen >= 0 && f.EyeROpen >= 0);
          values.push(Math.max(f.EyeLOpen, f.EyeROpen));
        }
        assert.ok(Math.min(...values) < .015 && Math.max(...values) > .88, id + " at " + fps);
      }
    }
    const proud = sample("proud", 1.43), sad = sample("dejected", 1.43);
    const curious = sample("curious", 1.43), focus = sample("focus", 1.43);
    for (const side of ["L", "R"]) {
      assert.ok(idle(0)["Eye" + side + "Open"] > 1);
      assert.equal(sample("proud", .81)["Eye" + side + "Open"], 0);
      assert.ok(proud["Eye" + side + "Open"] > .52 && proud["Eye" + side + "Open"] < .71);
      assert.equal(sad["Eye" + side + "Open"], 0);
      assert.ok(sample("proud", .81)["Eye" + side + "Smile"] > .7 && proud["MouthCorner" + side] > .45);
      assert.ok(proud["Eye" + side + "Squint"] > .65 && proud["Eye" + side + "Smile"] > .4);
      assert.ok(sad["Eye" + side + "Smile"] === 0 && sad["Brow" + side + "Angle"] > .9);
      assert.ok(curious["Eye" + side + "Open"] > 1.4 && Math.abs(focus["Brow" + side + "Angle"]) < .24);
      assert.ok(focus["Eye" + side + "Open"] > .92 && focus["Eye" + side + "Open"] < 1);
    }
    assert.ok(sad.CheekPuff > .9 && sad.AngleY < 0 && proud.AngleY > 6);
    assert.ok(proud.MouthPuckerWiden > .85 && proud.CheekPuff === 0);
    assert.ok(sample("curious", .53).EyeBallY < -.5 && sample("curious", .97).EyeBallX > .5);
    assert.ok(sample("curious", .97).AngleX < 0 && curious.AngleX > 16 && curious.AngleZ < -8);
    assert.ok(focus.EyeBallForm < -.7 && focus.AngleX < -11 && focus.BodyAngleX > 2);
    const neutral = sample("blink", 0);
    for (const [name, clip] of Object.entries(clips)) {
      for (const time of [0, clip.seconds]) {
        const frame = sample(name, time);
        for (const [channel, v] of Object.entries(neutral)) assert.ok(frame[channel] === v, name + " " + channel);
      }
    }
    assert.ok(curious.BodyLean > 6 && curious.MouthOpenY > .1 && focus.MouthOpenY === 0);
    assert.equal(sample("blink", .7).CheekPuff, 0);
    assert.ok(sample("look", .28).EyeBallX < -.45 && Math.abs(sample("look", .28).AngleX) < 1);
  } finally { await vite.close(); }
});

test("Frieren responds to final lines, yields on interruption and keeps the speech clock", async () => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  try {
    const { cueFor, Dialogue } = await vite.ssrLoadModule("/src/frieren/dialogue.ts");
    const { neutralPose } = await vite.ssrLoadModule("/src/pose.ts");
    const { Gaze } = await vite.ssrLoadModule("/src/gaze.ts");
    assert.equal(cueFor("不许再开宝箱了"), "dejected");
    assert.equal(cueFor("你真厉害"), "proud");
    assert.equal(cueFor("前面有宝箱"), "curious");
    assert.equal(cueFor("看，是复制体！"), "focus");
    assert.equal(cueFor("她今天好厉害"), undefined);
    const gaze = new Gaze(), player = new Dialogue();
    gaze.converse(true);
    gaze.setAttention("listening");
    player.heard("不愧是芙莉莲！");
    const frame = at => player.update(neutralPose(), 1 / 60, gaze, at);
    for (let i = 0; i < 54; i++) frame(i / 60);
    for (let i = 0; i < 120; i++) assert.equal(frame(.9).EyeLOpen, 0);
    gaze.setAttention("interrupted");
    for (let i = 0; i < 15; i++) frame(.9);
    const back = frame(.9);
    assert.ok(back.EyeLOpen > 1 && back.CheekPuff === 0);
    player.heard("发现了新魔法！");
    gaze.setAttention("thinking");
    for (let i = 0; i < 80; i++) frame();
    assert.ok(frame().EyeLOpen > 1.4);
    for (let i = 0; i < 120; i++) frame();
    assert.equal(frame().MouthOpenY, 0);
  } finally { await vite.close(); }
});

test("only the simplified face gets ink, with one clean hold across frame rates", async () => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  try {
    const { inkAmount } = await vite.ssrLoadModule("/src/frieren/ink.ts");
    const { sample, clips } = await vite.ssrLoadModule("/src/frieren/reactions.ts");
    for (const hz of [30, 60, 120]) {
      for (const [name, { seconds }] of Object.entries(clips)) {
        let held = 0, transitions = 0, visible = false;
        for (let i = 0; i <= hz * seconds; i++) {
          const f = sample(name, i / hz);
          const ink = inkAmount(f.BrowLAngle, (f.EyeLOpen + f.EyeROpen) / 2);
          if (ink === 1) {
            held++;
            assert.equal(f.CheekPuff, 1);
          }
          if ((ink > 0) !== visible) transitions++;
          visible = ink > 0;
        }
        assert.equal(transitions, name === "dejected" ? 2 : 0, name);
        if (name === "dejected") assert.ok(held / hz > 1.65 && held / hz < 1.8);
      }
    }
  } finally { await vite.close(); }
});

test("stylized lashes seal, lip meshes yield to speech, and neutral restores the original mesh", async () => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  try {
    const { performer } = await vite.ssrLoadModule("/src/frieren/perform.ts");
    const { sample, idle } = await vite.ssrLoadModule("/src/frieren/reactions.ts");
    const { neutralPose } = await vite.ssrLoadModule("/src/pose.ts");
    const ids = ["EyelashR", "EyewhiteR", "IridesR", "Mouth_lip_0", "Mouth", "Mouth_lip_1"]
      .map(id => "ArtMesh" + id);
    for (const full of [false, true]) {
      const vertexPositions = ids.map(() => Float32Array.of(-.02, 0, -.01, .001, 0, .001, .01, .001, .02, 0));
      const original = vertexPositions.map(m => m.slice());
      const model = {
        getModel: () => ({ drawables: { ids, vertexPositions }, parameters: { ids: [] } }),
        getDrawableVertices: n => vertexPositions[n],
        getDrawableOpacity: () => 1
      };
      let speech = 0;
      const rig = {
        getModel: () => model, mouthWeight: () => speech,
        apply: (_pose, _dt, before) => before?.()
      };
      const show = performer(rig, full);
      const render = f => show(neutralPose(), 1 / 60, f);
      for (const name of ["dejected", "proud", "curious"]) {
        speech = 0;
        render(sample(name, 1.35));
        for (const n of [3, 4, 5]) {
          assert.notEqual(model.getDrawableVertices(n), vertexPositions[n]);
          assert.deepEqual(model.getDrawableVertices(n), model.getDrawableVertices(3));
        }
        speech = .5;
        render(sample(name, 1.35));
        for (const n of [3, 4, 5]) {
          const mesh = model.getDrawableVertices(n);
          if (name !== "dejected") assert.equal(mesh, vertexPositions[n]);
          else {
            // During the switch to speech the curled lip releases, but
            // the entire vowel must stay at the height of the ink mouth.
            for (let i = 0; i < mesh.length; i += 2) {
              assert.equal(mesh[i], original[n][i]);
              const dy = (mesh[i + 1] - original[n][i + 1]) * (full ? 1140 : 400);
              assert.ok(Math.abs(dy - 6.4) < 1e-5);
            }
          }
        }
      }
      for (const t of [.533, 1.35, 2.24]) {
        render(sample("dejected", t));
        assert.equal(model.getDrawableOpacity(1), 0);
        assert.equal(model.getDrawableOpacity(2), 0);
        assert.notEqual(model.getDrawableVertices(0), vertexPositions[0]);
      }
      render(idle(0));
      assert.deepEqual(vertexPositions, original);
      for (const n of ids.keys()) {
        assert.equal(model.getDrawableVertices(n), vertexPositions[n]);
        assert.equal(model.getDrawableOpacity(n), 1);
      }
    }
  } finally { await vite.close(); }
});

test("Frieren's ears turn, follow through, and carry the gold hooks on both rigs", async () => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  try {
    const { bindEars } = await vite.ssrLoadModule("/src/frieren/ears.ts");
    const { sample, clips } = await vite.ssrLoadModule("/src/frieren/reactions.ts");
    for (const [name, { seconds }] of Object.entries(clips)) {
      const lift = Array.from({ length: 61 }, (_, i) => sample(name, seconds * i / 60).EarLift);
      assert.ok(Math.max(...lift) - Math.min(...lift) > 1.5, name);
    }
    assert.ok(sample("dejected", 1).EarLift < -10 && sample("curious", 1.3).EarLift > 6);
    assert.ok(sample("proud", .44).EarLift > 8 && sample("proud", 1).EarLift > 3);
    assert.ok(sample("proud", 1.35).EarLift > 5 && sample("focus", 1).EarLift < -5);

    for (const width of [400, 1140]) {
      const mid = width === 400 ? 254 : 605;
      const track = hz => {
        // A sparse test mesh. Include the attachment in both pieces and
        // keep a vertex at the ear root which should never slide.
        const ids = [], vertexPositions = [], indices = [];
        for (const [name, sign] of [["R", -1], ["L", 1]]) {
          const build = points => Float32Array.from(points.flatMap(([x, y]) =>
            [sign * x / width, (mid - y) / width]));
          ids.push("ArtMeshEars" + name + "2", "ArtMeshEars" + name);
          vertexPositions.push(build([[58, 184], [69, 200], [133, 169], [51, 162], [55, 209], [88, 205]]),
            build([[69, 200], [66, 220], [72, 220], [69, 198]]));
          indices.push(Uint16Array.of(0, 1, 2, 0, 3, 2, 0, 1, 4, 0, 3, 4, 1, 4, 5, 1, 5, 2),
            Uint16Array.of(0, 1, 2, 0, 2, 3, 0, 3, 1));
        }
        const raw = vertexPositions.map(m => m.slice()), out = new Map();
        const apply = bindEars({ ids, vertexPositions, indices }, out, width);
        const path = [];
        for (let frame = 0; frame <= 4 * hz; frame++) {
          const pose = sample("deny", frame / hz);
          apply(pose, 1 / hz);
          const tips = [];
          for (const n of [0, 2]) {
            const ear = out.get(n), gem = out.get(n + 1);
            assert.deepEqual(ear.slice(0, 2), raw[n].slice(0, 2));
            assert.deepEqual(ear.slice(2, 4), gem.slice(0, 2));
            tips.push((ear[5] - raw[n][5]) * width);
          }
          path.push(tips);
        }
        assert.deepEqual(vertexPositions, raw);
        assert.ok(path[Math.round(.5 * hz)][0] - path[Math.round(.5 * hz)][1] > 10);
        assert.ok(path[Math.round(1.1 * hz)][1] - path[Math.round(1.1 * hz)][0] > 10);
        assert.ok(path.at(-1).every(value => Math.abs(value) < .001));
        return path;
      };
      const reference = track(120);
      for (const hz of [30, 60]) {
        track(hz).forEach((tips, i) => tips.forEach((tip, j) => {
          assert.ok(Math.abs(tip - reference[i * 120 / hz][j]) < .25);
        }));
      }
    }
  } finally { await vite.close(); }
});
