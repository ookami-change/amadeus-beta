// Run from apps/web. All HTTP requests are intercepted. No listening socket or user profile.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { build } from "vite";

const out = process.argv[2];
if (!out) throw Error("Specify an existing output directory outside the repository");
const file = process.argv[3] || "public/audio/sample.wav";
const info = await stat(file);
if (!info.isFile() || info.size > 4_000_000) throw Error("Expected a short WAV file");
const wav = await readFile(file);
if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE")
  throw Error("Expected RIFF WAV");
const wavHash = createHash("sha256").update(wav).digest("hex");
const version = (await readFile("vendor/live2d/VERSION", "utf8")).trim();
const result = await build({
  logLevel: "error", envFile: false,
  build: {
    write: false, copyPublicDir: false, minify: false,
    lib: { entry: resolve("scripts/pose-check.ts"), formats: ["es"] },
  },
});
const chunks = new Map([result].flat().flatMap(x => x.output).map(x => ["/" + x.fileName, x]));
const entry = [...chunks].find(([, chunk]) => chunk.isEntry)[0];
const origin = "http://127.0.0.1";
const browser = await chromium.launch({
  channel: "chrome", headless: true, chromiumSandbox: true,
  args: ["--mute-audio", "--disable-background-networking", "--disable-sync"],
});
try {
  const page = await browser.newPage({ serviceWorkers: "block", permissions: [] });
  const failures = [];
  page.on("pageerror", error => failures.push(String(error)));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body>" });
    if (path === "/input.wav") return route.fulfill({ contentType: "audio/wav", body: wav });
    if (chunks.has(path)) return route.fulfill({ contentType: "text/javascript", body: chunks.get(path).code });
    if (/^\/(live2d|models\/hiyori)\/[a-z0-9_./-]+$/i.test(path) && !path.includes("..")) {
      return route.fulfill({ path: resolve("public" + path) });
    }
    return route.abort();
  });
  await page.goto(origin);
  const { preview, ...report } = await page.evaluate(async name => {
    return Promise.race([
      import(name).then(mod => mod.measure()),
      new Promise((_, reject) => setTimeout(() => reject(Error("Pose check timeout")), 45000)),
    ]);
  }, entry);
  if (failures.length) throw Error(failures.join("\n"));
  const dir = await mkdtemp(join(resolve(out), "cubism-"));
  const copyright = "This content uses sample data owned and copyrighted by Live2D Inc.";
  const json = JSON.stringify({ copyright, wavHash, sdk: version, chrome: browser.version(), ...report }, null, 2);
  await writeFile(join(dir, "report.json"), json + "\n");
  await writeFile(join(dir, "neutral.png"), Buffer.from(preview.split(",")[1], "base64"));
  await writeFile(join(dir, "index.html"), '<!doctype html><meta charset="utf-8"><title>Live2D</title>' +
    '<body style="background:#ece9e2;text-align:center"><img src="neutral.png" alt="Neutral pose"><p>' +
    copyright + '</p><a href="report.json">Pixel checks</a>');
  console.log(dir, json);
} finally {
  await browser.close();
}
