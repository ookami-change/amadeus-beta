// A self-contained private preview, never emitted into the website or public/.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";

export async function playerPage(browser, assets, wav, dir, focus) {
  const result = await build({
    logLevel: "error", envFile: false,
    build: {
      write: false, copyPublicDir: false,
      lib: { entry: resolve("scripts/rig-player.ts"), name: "RigPlayer", formats: ["iife"] },
    },
  });
  const entry = [result].flat().flatMap(x => x.output).find(x => x.isEntry);
  const files = { "/input.wav": wav.toString("base64") };
  for (const [url, path] of assets) files[url] = await readFile(path, "base64");
  for (const name of await readdir("public/live2d/shaders")) {
    if (/\.(frag|vert)$/.test(name))
      files["/live2d/shaders/" + name] = await readFile("public/live2d/shaders/" + name, "base64");
  }
  const core = await readFile("public/live2d/live2dcubismcore.min.js", "base64");
  const file = join(dir, "player.html");
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' data:; style-src 'unsafe-inline'; img-src blob: data:; media-src blob:">
    <title>Amadeus · 动作预览</title>
    <style>body{margin:0;background:#f1eee7;color:#392f2a;font:15px system-ui;text-align:center}
    canvas{display:block;max-width:100%;height:auto;width:min(100vw,73vh);margin:auto}
    footer{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;padding:6px}
    [hidden]{display:none}select{border:1px solid #bfae9f;border-radius:12px;padding:7px;background:#fffaf3;color:inherit;font:inherit}
    button{border:0;background:#45352d;color:white;padding:10px 18px;border-radius:18px}
    button{cursor:pointer}button:disabled{cursor:default;opacity:.45}button[aria-pressed=true]{opacity:1;background:#a34416}
    input{accent-color:#934227;vertical-align:middle}output{display:block;margin:.7rem}</style>
    <canvas width="960" height="960" data-focus='${JSON.stringify(focus ?? null)}'></canvas><output>正在加载本地模型…</output>
    <footer id="outfit" hidden>
    <select id="pose" aria-label="检查动作">
      <option value="idle">自然待机</option><option value="turn">左右转脸</option><option value="tilt">左右歪头</option>
      <option value="still">固定姿势看风动</option>
    </select><label><input id="wind" type="checkbox" checked>微风</label>
    <button id="wave">挥手</button><button id="bow">点头致意</button><button id="shake">摇头</button>
    <button id="torso">上半身</button></footer>
    <footer><button id="pause">暂停动作</button><button id="blink">慢放眨眼</button>
    <button id="focus">面部特写</button><label>放大 <input type="range" min="1.95" max="14" step=".01" value="1.95"></label>
    <label><input type="checkbox" id="slow">语音半速</label>
    <audio controls muted></audio></footer><small>Amadeus · 本机试绑 · 仅供内部预览</small>
    <script>const files=${JSON.stringify(files)};
      window.fetch = async path => {
        if(!Object.hasOwn(files,path)) throw Error("Missing offline resource");
        return new Response(Uint8Array.from(atob(files[path]),c=>c.charCodeAt(0)));
      };</script>
    <script src="data:text/javascript;base64,${core}"></script>
    <script src="data:text/javascript;base64,${Buffer.from(entry.code).toString("base64")}"></script></html>`;
  await writeFile(file, html, { mode: 0o600 });
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message.slice(0, 300)));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text().slice(0, 200)); });
  await page.route(/^https?:/, route => route.abort());
  try {
    await page.goto(pathToFileURL(file).href);
    await page.waitForSelector("canvas[data-mouth]", { timeout: 12000 });
    if (await page.isVisible("#outfit")) {
      await page.selectOption("#pose", "turn");
      await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.yaw) > 20);
      await page.selectOption("#pose", "tilt");
      await page.waitForFunction(() => Math.abs(Number(document.querySelector("canvas").dataset.roll)) > 8);
      await page.selectOption("#pose", "still");
      await page.uncheck("#wind");
      await page.waitForFunction(() => document.querySelector("canvas").dataset.roll === "0");
      await page.click("#wave");
      await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.lift) > 0.97);
      await page.click("#pause");
      await page.evaluate(async () => {
        const canvas = document.querySelector("canvas");
        const roll = canvas.dataset.roll;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (canvas.dataset.roll !== roll) throw Error("Wave changed during pause");
      });
      await page.click("#pause");
      await page.waitForFunction(() => document.querySelector("canvas").dataset.gesture === "");
      await page.click("#bow");
      await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.eyes) < 0.04);
      await page.waitForFunction(() => document.querySelector("canvas").dataset.gesture === "");
      await page.click("#shake");
      await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.yaw) < -12);
      await page.waitForFunction(() => document.querySelector("canvas").dataset.gesture === "");
      await page.check("#wind");
      await page.selectOption("#pose", "idle");
    }
    if (focus) {
      await page.click("#focus");
      await page.waitForFunction(() => document.querySelector("canvas").dataset.focused === "true");
      await page.click("#blink");
      await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.eyes) < 0.04);
      await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.eyes) > 0.98);
    }
    await page.evaluate(async () => {
      const audio = document.querySelector("audio");
      if (!audio.paused || !audio.muted) throw Error("Unexpected audio state");
      await audio.play();
    });
    await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.mouth) > 0.04,
      null, { timeout: 8000 });
    await page.waitForFunction(() => document.querySelector("audio").ended &&
      Number(document.querySelector("canvas").dataset.mouth) < 0.01, null, { timeout: 36000 });
    if (errors.length) throw Error("Offline preview error");
  } catch (e) {
    throw Error(errors.slice(0, 3).join("\n") || e.message.slice(0, 300));
  } finally {
    await page.close();
  }
}
