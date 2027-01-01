// Portable file:// audition, built from the same assets and player as ?demo.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const file = path => fileURLToPath(new URL(path, import.meta.url));
const result = await build({
  configFile: false, envFile: false, logLevel: "error",
  build: {
    write: false, copyPublicDir: false,
    lib: { entry: file("./offline.ts"), name: "Frieren", formats: ["iife"] },
  },
});
const files = [result].flat().flatMap(bundle => bundle.output);
const script = files.find(item => item.isEntry).code;
const css = files.find(item => item.fileName.endsWith(".css")).source;
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>芙莉莲 · 旅途片刻</title><style>${css}</style>
<body><script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;
const dir = "../../../../assets/live2d/frieren/v1/dist/";
await mkdir(file(dir), { recursive: true });
const out = file(dir + "Frieren.html");
await writeFile(out, html);
console.log(out);
