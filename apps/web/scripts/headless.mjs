import { playerPage } from "./player-page.mjs";
import { reactions } from "./reactions.mjs";
// Run from apps/web. All HTTP requests are intercepted. No listening socket or user profile.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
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
// Only expose the declared assets from a trusted local export. Never serve a directory.
const model = process.env.AMADEUS_MODEL;
const assets = new Map();
if (model) {
  const root = dirname(await realpath(model));
  assets.set("/rig/rig.model3.json", await realpath(model));
  const refs = JSON.parse(await readFile(model, "utf8")).FileReferences;
  const clips = reactions.every(r => refs.Motions?.["React" + r.name]?.[0]?.File === r.file) ? reactions : [];
  for (const name of [refs.Moc, ...refs.Textures, refs.Physics, refs.Pose, ...clips.map(r => r.file)].filter(Boolean)) {
    if ((!/^[\w./-]+\.(moc3|png|physics3\.json|pose3\.json)$/i.test(name) &&
      !clips.some(r => r.file === name)) || name.includes(".."))
      throw Error("Unexpected asset name");
    const path = await realpath(resolve(root, name));
    if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw Error("Invalid rig path");
    assets.set("/rig/" + name, path);
  }
}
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
    if (assets.has(path)) return route.fulfill({ path: assets.get(path) });
    if (chunks.has(path)) return route.fulfill({ contentType: "text/javascript", body: chunks.get(path).code });
    if (/^\/(live2d|models\/hiyori)\/[a-z0-9_./-]+$/i.test(path) && !path.includes("..")) {
      return route.fulfill({ path: resolve("public" + path) });
    }
    return route.abort();
  });
  await page.goto(origin);
  const { stills, ...report } = await page.evaluate(async ({ name, custom }) => {
    return Promise.race([
      import(name).then(mod => mod.measure(custom)),
      new Promise((_, reject) => setTimeout(() => reject(Error("Pose check timeout")), 45000)),
    ]);
  }, { name: entry, custom: !!model });
  if (failures.length) throw Error(failures.join("\n"));
  const dir = await mkdtemp(join(resolve(out), "cubism-"));
  if (model) await playerPage(browser, assets, wav, dir, report.focus);
  const copyright = model ? "Amadeus · 本地绑定测试" : "This content uses sample data owned and copyrighted by Live2D Inc.";
  const json = JSON.stringify({ copyright, wavHash, sdk: version, chrome: browser.version(), ...report }, null, 2);
  await writeFile(join(dir, "report.json"), json + "\n");
  const fit = report.outfit;
  await writeFile(join(dir, "report.md"), [
    "# Cubism 姿势与播放检查", "", copyright, "",
    "| 通道 | 变化像素 | 复位偏差像素 |", "|---|---:|---:|",
    ...report.checks.map(c => `| ${c.channel} | ${c.changedPixels} | ${c.returnPixels} |`),
    `| 独立语音帧 | ${report.audio.changedPixels} | ${report.audio.returnPixels} |`,
    `| 播放轨迹 | ${report.playback.trackPixels} | ${report.playback.finalPixels} |`, "",
    "播放轨迹对比元音总权重峰值帧与结束帧。像素变化只能验证通道响应，表情需人工复看。", "",
    ...(fit ? [
      "左右歪头 18° 并转身。侧转时按相同转角比较发带与花饰，挥手时检查托书手。单位为 1280 画布像素。", "",
      "| 后发根部位移 | 后发末端位移 | " + (fit.profile === "portrait" ? "发带与花饰" : "手指与书角") + "间距变化 | 袖口与披肩间距变化 |",
      "|---:|---:|---:|---:|",
      `| ${fit.root.toFixed(2)} | ${fit.tip.toFixed(2)} | ${fit.gripOrBand.toFixed(4)} | ${fit.seam?.toFixed(4) ?? "—"} |`,
      "", ...(fit.bowWidth ? [
        "| 花饰横向跨度 | 左转 26° | 正面 | 右转 26° |", "|---|---:|---:|---:|",
        "| 画布像素 | " + fit.bowWidth.map(n => n.toFixed(1)).join(" | ") + " |", "",
      ] : []),
      "| 挥手时手掌区域变化像素 | 放下后复位偏差像素 |", "|---:|---:|",
      `| ${fit.palmPixels} | ${fit.returnPixels} |`, "",
      "测量取指定区域的网格顶点。间距稳定不能替代对贴图边界和穿模的目视检查。", "",
    ] : []),
  ].join("\n"));
  const labels = { turn: "左右转脸 · 发带透视与花饰转向", wave: "挥手 · 抬手、向内、向外", tilt: "左右歪头 · 头发、饰物与衣袖接触检查", face: "上排为眨眼过程（0、46、115、190、250 ms） · 下排为 A、I、U、E、O", neutral: "中立", mouth: "张嘴", blink: "闭眼", gaze: "视线", yaw: "转头", speech: "语音口型" };
  let cards = "";
  for (const [key, image] of Object.entries(stills)) {
    if (!Object.hasOwn(labels, key)) throw Error("Unexpected frame");
    await writeFile(join(dir, key + ".png"), Buffer.from(image.split(",")[1], "base64"));
    cards += `<figure class="${key}"><a href="${key}.png"><img src="${key}.png" alt="${labels[key]}"></a>
      <figcaption>${labels[key]}</figcaption></figure>`;
  }
  await writeFile(join(dir, "index.html"), `<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Amadeus · 绑定检查</title>
    <style>body{background:#eeeae4;color:#342f2b;max-width:1300px;margin:4vh auto;padding:16px;font:16px system-ui}
    main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:20px}
    figure{margin:0;padding:12px;background:#fff;border-radius:12px;text-align:center}
    .face,.tilt,.turn,.wave{grid-column:1/-1;order:-1}.turn{order:-3}.wave{order:-2}img{width:100%}figcaption{padding:10px}a{color:#80513c}</style>
    <h1>${copyright}</h1><p>${report.passed ? "像素检查通过" : "有项目未通过，请复核"} · 点击画面查看原图
    ${model ? '<a href="player.html">播放本地模型</a>' : ""} · <a href="report.md">测量表</a> · <a href="report.json">检查记录</a></p><main>${cards}</main></html>`);
  console.log(dir, json);
  if (!report.passed) throw Error("Pose or speech check failed. See " + dir);
} finally {
  await browser.close();
}
