// Local-only viewer. Never copy the Core, Framework or shaders into Git.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { build } from "vite";

const file = path => fileURLToPath(new URL(path, import.meta.url));
const root = file("../../");
const sdk = join(root, "public/live2d");
const dir = file("../../../../assets/live2d/frieren/v2/");
const filming = process.argv.includes("--film");
const result = await build({
  root, envFile: false, logLevel: "error",
  build: {
    write: false, copyPublicDir: false,
    lib: { entry: file(filming ? "./film.ts" : "./offline.ts"), name: "Frieren", formats: ["iife"] }
  },
});
const outputs = [result].flat().flatMap(bundle => bundle.output);
const script = outputs.find(item => item.isEntry).code;
const css = outputs.find(item => item.fileName.endsWith(".css"))?.source ?? "";
const local = {};
for (const [model, folder] of [["portrait", "frieren-v2"], ["full", "frieren-full"]]) {
  const src = join(dir, model, "model");
  const manifest = "avatar.model3.json";
  const refs = JSON.parse(await readFile(join(src, manifest))).FileReferences;
  for (const name of [manifest, refs.Moc, ...refs.Textures, refs.Physics]) {
    if (!/^(avatar\.2048\/texture_\d+\.png|avatar\.(moc3|model3\.json|physics3\.json))$/.test(name))
      throw Error("Unexpected asset " + name);
    local["models/" + folder + "/" + name] = await readFile(join(src, name), "base64");
  }
}
for (const name of await readdir(join(sdk, "shaders"))) {
  if (/^\w+\.(frag|vert)$/.test(name))
    local["live2d/shaders/" + name] = await readFile(join(sdk, "shaders", name), "base64");
}
const core = await readFile(join(sdk, "live2dcubismcore.min.js"), "base64");
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' data:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src data:">
<title>芙莉莲 · 旅途片刻</title><style>${css}</style>
<body><script>
const files=${JSON.stringify(local)};
const originalFetch=window.fetch;
window.fetch = async path => {
  if (typeof path==="string" && path.startsWith("data:")) return originalFetch(path);
  const data=files[String(path).replace(/^\\//,"")];
  if(!data) throw Error("Missing offline resource "+path);
  if(Uint8Array.fromBase64) return new Response(Uint8Array.fromBase64(data));
  const raw=atob(data), bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  return new Response(bytes);
};
</script><script src="data:text/javascript;base64,${core}"></script>
<script src="data:text/javascript;base64,${Buffer.from(script).toString("base64")}"></script></body></html>`;
await mkdir(join(dir, "dist"), { recursive: true });
const out = join(dir, "dist", filming ? "film.html" : "Frieren-Live2D.html");
await writeFile(out, html, { mode: 0o600 });
console.log(out);
