// Operate on the two Frieren exports only. Keep the original solver output
// so changes can be replayed without accidentally compounding gains.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = new URL("../../../../assets/live2d/frieren/v2/", import.meta.url);
export function physics(original) {
  const next = structuredClone(original);
  for (const g of next.PhysicsSettings) {
    if (g.Id.startsWith("PhysicsHair")) {
      const long = /^PhysicsHairFront[23]/.test(g.Id);
      const vertical = g.Id.endsWith("Y");
      const fringe = g.Id.includes("Front4");
      const weights = {
        ParamAngleX: 41, ParamAngleZ: 52, ParamBodyAngleX: 19,
        ParamBodyAngleZ: 26, ParamAngleY: 29, ParamBodyAngleY: 14
      };
      g.Input = g.Input.filter(i => i.Source.Id in weights);
      for (const i of g.Input) { i.Reflect = true; i.Weight = weights[i.Source.Id]; }
      for (const v of g.Vertices.slice(1)) {
        v.Mobility = vertical ? .67 : long ? .82 : .71;
        v.Delay = long ? .72 : .84;
        v.Acceleration = long ? 1.15 : 1.54;
      }
      g.Output.forEach((o, j) => {
        o.Scale = vertical ? .35 : long ? .9 + j * .17 : fringe ? .38 : .69;
      });
    } else if (g.Id.startsWith("PhysicsEye")) {
      for (const o of g.Output) o.Scale = g.Id.includes("Jelly") ? .065 : .14;
    } else if (g.Id.includes("Brow") || g.Id.includes("Arm")) {
      for (const o of g.Output) o.Scale *= .4;
    }
  }
  const sum = k => next.PhysicsSettings.reduce((n, g) => n + g[k].length, 0);
  Object.assign(next.Meta, { Fps: 60, TotalInputCount: sum("Input"), TotalOutputCount: sum("Output"), VertexCount: sum("Vertices") });
  return next;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const vite = await createServer({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  const { clips, sample, idle } = await vite.ssrLoadModule("/src/frieren/reactions.ts").finally(() => vite.close());
  for (const variant of ["portrait", "full"]) {
    const dir = new URL(variant + "/", root);
    const read = name => JSON.parse(readFileSync(new URL(name, dir)));
    const write = (name, data, pretty) => writeFileSync(new URL("model/" + name, dir), JSON.stringify(data, null, pretty) + "\n");
    const model = read("model/avatar.model3.json");
    const refs = model.FileReferences;
    const ids = new Set(read("model/avatar.cdi3.json").Parameters.map(p => p.Id));
    write(refs.Physics, physics(read("original.physics3.json")), 2);
    for (const [name, clip] of Object.entries({ Idle: { seconds: 24 }, ...clips })) {
      const loop = name === "Idle", frames = Math.round(clip.seconds * 60);
      const tracks = new Map();
      for (let i = 0; i <= frames; ++i) {
        const pose = loop ? idle(i / 60) : sample(name, clip.seconds * i / frames);
        for (const [key, v] of Object.entries(pose)) {
          if (!ids.has("Param" + key)) throw Error("Unknown control " + key);
          if (!tracks.has(key)) tracks.set(key, []);
          tracks.get(key).push(v);
        }
      }
      let count = 0;
      const Curves = [];
      for (const [key, values] of tracks) {
        if (values.every(v => v === values[0]) && !loop) continue;
        const segments = [0, values[0]];
        const fit = (a, b) => {
          let cut = -1, tolerance = key.includes("Angle") ? .012 : .001;
          for (let i = a + 1; i < b; ++i) {
            const err = Math.abs(values[i] - (values[a] + (values[b] - values[a]) * (i - a) / (b - a)));
            if (err > tolerance) { cut = i; tolerance = err; }
          }
          if (cut >= 0) { fit(a, cut); fit(cut, b); return; }
          segments.push(0, +(clip.seconds * b / frames).toFixed(6), +values[b].toFixed(6));
          count++;
        };
        fit(0, frames);
        Curves.push({ Target: "Parameter", Id: "Param" + key, Segments: segments });
      }
      const file = loop ? "avatar.idle.motion3.json" : "frieren-" + name + ".motion3.json";
      refs.Motions[name] = [{ File: file }];
      write(file, {
        Version: 3, Meta: {
          Duration: clip.seconds, Fps: 60, Loop: loop, AreBeziersRestricted: true,
          CurveCount: Curves.length, TotalSegmentCount: count, TotalPointCount: count + Curves.length,
          FadeInTime: .16, FadeOutTime: .24, UserDataCount: 0, TotalUserDataSize: 0
        }, Curves
      });
    }
    write("avatar.model3.json", model, 2);
  }
}
