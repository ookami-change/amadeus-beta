// Run from apps/web. The full and portrait exports share face curves only.
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "vite";
import { reactionsFor } from "./expressions.mjs";
import { nativeMotions } from "./idle.mjs";
import { tunePhysics } from "./physics.mjs";

const base = new URL("../../../../assets/live2d/kurisu/v4/", import.meta.url);
const read = file => JSON.parse(readFileSync(new URL(file, base)));
const write = (file, data, indent) =>
  writeFileSync(new URL("full/model/" + file, base), JSON.stringify(data, null, indent) + "\n");
const refs = read("full/model/avatar.model3.json").FileReferences;
const ids = new Set(read("full/model/" + refs.DisplayInfo).Parameters.map(p => p.Id));
const vite = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
try {
  const life = await vite.ssrLoadModule("/src/live2d/kurisu/life.ts");
  const { Idle } = nativeMotions(life, true);
  for (const [key, data] of Object.entries({ Idle, ...reactionsFor(ids, true) })) {
    write(refs.Motions[key][0].File, data);
  }
  write(refs.Physics, tunePhysics(read("work/full-stock.json"), true), 2);
} finally {
  await vite.close();
}
