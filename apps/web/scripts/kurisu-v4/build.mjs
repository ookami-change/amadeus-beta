// Assemble the offline viewer from the checked-in models and the locally installed SDK.
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const web = fileURLToPath(new URL("../../", import.meta.url));
const assets = join(web, "../../assets/live2d/kurisu/v4");
const sdk = join(web, "public/live2d");
const scripts = join(web, "scripts/kurisu-v4");

async function model(name) {
  const dir = join(assets, name, "model");
  const manifest = await readFile(join(dir, "avatar.model3.json"));
  const refs = JSON.parse(manifest).FileReferences;
  const motions = Object.values(refs.Motions).flat().map(motion => motion.File);
  const files = { "/rig/rig.model3.json": manifest.toString("base64") };
  for (const file of [refs.Moc, ...refs.Textures, refs.Physics, ...motions]) {
    if (!/^(avatar\.2048\/texture_\d+\.png|avatar\.moc3|avatar\.physics3\.json|[\w.-]+\.motion3\.json)$/.test(file)) {
      throw Error("Unexpected model reference " + file);
    }
    files["/rig/" + file] = await readFile(join(dir, file), "base64");
  }
  const report = JSON.parse(await readFile(join(assets, name, "preview/report.json"), "utf8"));
  const { height, x, y } = report.focus;
  if (![height, x, y].every(Number.isFinite)) throw Error("Invalid focus for " + name);
  return { files, focus: JSON.stringify({ height, x, y }) };
}

const result = await build({
  root: web, envFile: false, logLevel: "error",
  build: {
    write: false, copyPublicDir: false,
    lib: { entry: join(scripts, "player.ts"), name: "KurisuPlayer", formats: ["iife"] },
  },
});
const entry = [result].flat().flatMap(bundle => bundle.output).find(item => item.isEntry);
const portrait = await model("portrait");
const full = await model("full");
portrait.files["/input.wav"] = await readFile(join(assets, "C1.wav"), "base64");
for (const file of await readdir(join(sdk, "shaders"))) {
  if (/^\w+\.(frag|vert)$/.test(file)) {
    portrait.files["/live2d/shaders/" + file] = await readFile(join(sdk, "shaders", file), "base64");
  }
}
// The full-body view overlays its own resources on the shared set.
for (const key of Object.keys(full.files)) {
  if (full.files[key] === portrait.files[key]) delete full.files[key];
}
const values = {
  initialRig: process.argv.includes("--full") ? "full" : "portrait",
  poster: await readFile(join(assets, "full/preview/standing.webp"), "base64"),
  portrait: JSON.stringify(portrait.files), full: JSON.stringify(full.files),
  portraitFocus: portrait.focus, fullFocus: full.focus,
  core: await readFile(join(sdk, "live2dcubismcore.min.js"), "base64"),
  player: Buffer.from(entry.code).toString("base64"),
};
const template = await readFile(join(scripts, "preview.html"), "utf8");
const html = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!Object.hasOwn(values, key)) throw Error("Missing template value " + key);
  return values[key];
});
// The HTML embeds the SDK. Keep generated files outside the working tree.
const path = join(await mkdtemp(join(tmpdir(), "kurisu-v4-")), values.initialRig === "full" ? "Kurisu-Full.html" : "Kurisu.html");
await writeFile(path, html, { flag: "wx", mode: 0o600 });
console.log(path);
