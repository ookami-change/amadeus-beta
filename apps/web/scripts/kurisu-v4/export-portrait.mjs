// Run from apps/web. Only the portrait files listed here are written.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "vite";
import { nativeMotions } from "./idle.mjs";
import { portraitMotions } from "./portrait.mjs";
import { tunePhysics } from "./physics.mjs";

const base = new URL("../../../../assets/live2d/kurisu/v4/", import.meta.url);
const file = name => new URL("portrait/model/" + name, base);
const read = path => JSON.parse(readFileSync(path, "utf8"));
const write = (name, value, space) => writeFileSync(file(name), JSON.stringify(value, null, space) + "\n");
const model = read(file("avatar.model3.json"));
const refs = model.FileReferences;
const ids = new Set(read(file(refs.DisplayInfo)).Parameters.map(p => p.Id));

const vite = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const life = await vite.ssrLoadModule("/src/live2d/kurisu/life.ts").finally(() => vite.close());
const clips = { ...nativeMotions(life, true), ...portraitMotions(ids) };
for (const [name, clip] of Object.entries(clips)) {
  const group = refs.Motions[name] ??= [{ File: "reaction-" + name.slice(5) + ".motion3.json" }];
  write(group[0].File, clip);
}
write(refs.Physics, tunePhysics(read(new URL("work/portrait-stock.json", base)), true), 2);
write("avatar.model3.json", model, 2);
