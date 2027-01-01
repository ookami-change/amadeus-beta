// Run after the offline build. No live microphone, real browser profile or external network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const entry = new URL("../../../../assets/live2d/frieren/v2/dist/Frieren-Live2D.html", import.meta.url);
const { scenes } = JSON.parse(await readFile(new URL("../../../../evals/tts/frieren/report.json", import.meta.url)));
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true, chromiumSandbox: true, args: ["--mute-audio", "--disable-background-networking"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, offline: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(entry.href, { timeout: 120000 });
  const canvas = page.locator("canvas[data-model=frieren][data-mouth]");
  await canvas.waitFor({ timeout: 120000 });
  await page.evaluate(() => {
    const model = document.querySelector("canvas");
    window.intervals = [];
    window.peaks = {};
    let last;
    function tick(time) {
      if (last) window.intervals.push(time - last);
      last = time;
      const { action, mouth } = model.dataset;
      window.peaks[action] = Math.max(Number(mouth), window.peaks[action] ?? 0);
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  for (const [width, height] of [[1366, 768], [390, 844], [360, 640]]) {
    await page.setViewportSize({ width, height });
    await page.locator(".shots [data-view=portrait]").click();
    await page.locator(".scenes button").first().click();
    await page.locator(".toggle").click();
    await page.waitForFunction(() => document.querySelector("audio").paused);
    await page.locator("input").fill("0");
    const audio = page.locator("audio");
    const buttons = page.locator(".scenes button");
    const caption = page.locator("figcaption");
    const toggle = page.locator(".toggle");
    assert.equal(await buttons.count(), scenes.length);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const portrait = await page.locator(".frieren-art").boundingBox();
    assert.ok(portrait.x >= 0 && portrait.y >= 0 && portrait.x + portrait.width <= width, JSON.stringify(portrait));
    assert.equal(await caption.textContent(), scenes[0].lines[0].zh);
    if (process.argv[2]) await page.screenshot({ path: process.argv[2] + "/frieren-" + width + ".png" });
    for (const [index, scene] of scenes.entries()) {
      await buttons.nth(index).click();
      await page.waitForFunction(() => document.querySelector("audio").currentTime > 0.06);
      assert.equal(await caption.textContent(), scene.lines[0].zh);
      await toggle.click();
      const paused = await audio.evaluate(el => el.currentTime);
      assert.ok(await audio.evaluate(el => el.paused));
      await page.waitForTimeout(90);
      assert.equal(await audio.evaluate(el => el.currentTime), paused);
      const duration = scene.lines.reduce((sum, line) => sum + line.seconds, 0);
      assert.ok(Math.abs(await audio.evaluate(el => el.duration) - duration) < 0.001);
      for (const line of scene.lines.slice(1)) {
        await page.locator("input").fill(String(line.start + 0.02));
        assert.equal(await caption.textContent(), line.zh);
        assert.equal(await page.locator("figure p").textContent(), line.ja);
      }
      if (index === 1 && process.argv[2]) {
        await page.screenshot({ path: process.argv[2] + "/subtitle-" + width + ".png" });
      }
      await toggle.click();
      await page.waitForFunction(() => !document.querySelector("audio").paused);
    }
    await page.locator(".again").click();
    await page.waitForFunction(() => document.querySelector("audio").currentTime < 0.8);
    assert.equal(await caption.textContent(), scenes[2].lines[0].zh);
    await toggle.click();
    await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.mouth) === 0);
    for (const view of ["close", "full", "portrait"]) {
      await page.locator(".shots [data-view=" + view + "]").click();
      await page.waitForFunction(view => document.querySelector("canvas").dataset.view === view, view, { timeout: 120000 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (view === "full") {
        const art = await canvas.boundingBox();
        const sub = await page.locator("figure").boundingBox();
        assert.ok(art.height > 140 && art.y + art.height <= sub.y + 1, JSON.stringify({ art, sub }));
      }
      if (process.argv[2]) await page.screenshot({ path: process.argv[2] + "/" + view + "-" + width + ".png" });
      if (view === "full" && width === 1366) {
        await page.locator(".actions [data-action=dejected]").click();
        await page.waitForFunction(() => {
          const { action, phase, eyes } = document.querySelector("canvas").dataset;
          return action === "dejected" && Number(phase) > .95 && Number(eyes) === 0;
        });
        if (process.argv[2]) await page.screenshot({ path: process.argv[2] + "/dejected-full.png" });
        await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.eyes) > 1);
      }
    }
    assert.deepEqual(errors, []);
    console.log(width + "x" + height, "passed");
  }
  await page.locator(".actions [data-action=look]").click();
  await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.yaw) < -17);
  await page.locator(".actions [data-action=blink]").click();
  await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.eyes) < .04);
  await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.eyes) > .96);
  assert.equal(await page.locator(".actions button").count(), 8);
  await page.setViewportSize({ width: 1366, height: 768 });
  assert.equal(await page.locator(".actions [data-action=dejected]").textContent(), "消沉");
  for (const view of ["full", "portrait"]) {
    await page.locator(".shots [data-view=" + view + "]").click();
    await page.waitForFunction(id => document.querySelector("canvas").dataset.view === id, view);
    await page.locator(".actions [data-action=deny]").click();
    for (const side of [1, -1]) {
      await page.waitForFunction(sign => {
        const { action, yaw } = document.querySelector("canvas").dataset;
        return action === "deny" && sign * Number(yaw) > 15;
      }, side);
      if (process.argv[2]) await page.screenshot({ path: process.argv[2] + "/deny-" + view + "-" + side + ".png" });
    }
    await page.waitForFunction(() => document.querySelector("canvas").dataset.action === "idle");
  }
  await page.locator(".shots [data-view=close]").click();
  for (const name of ["curious", "proud", "dejected", "focus"]) {
    await page.locator(".actions [data-action=" + name + "]").click();
    await page.waitForFunction(id => {
      const { action, phase } = document.querySelector("canvas").dataset;
      return id === action && Number(phase) >= 1.32 && Number(phase) < 1.52;
    }, name);
    const eyes = Number(await canvas.getAttribute("data-eyes"));
    const yaw = Number(await canvas.getAttribute("data-yaw"));
    if (name === "curious") assert.ok(eyes > 1.4 && yaw > 6);
    else if (name === "focus") assert.ok(eyes > .9 && eyes < 1 && yaw < -10);
    else if (name === "proud") assert.ok(eyes > .5 && eyes < .75 && yaw < -4);
    else assert.equal(eyes, 0);
    if (process.argv[2]) await page.screenshot({ path: process.argv[2] + "/" + name + ".png" });
  }
  await page.locator(".shots [data-view=portrait]").click();
  await page.evaluate(() => { window.intervals = []; window.peaks = {}; });
  for (const [index, scene] of scenes.entries()) {
    await page.locator(".scenes button").nth(index).click();
    await page.waitForFunction(() => document.querySelector("audio").ended);
    await page.waitForFunction(() => Number(document.querySelector("canvas").dataset.mouth) === 0);
    assert.ok(await page.evaluate(id => window.peaks[id] > .14, scene.id), scene.id);
  }
  const stats = await page.evaluate(() => {
    const { width, height } = document.querySelector("canvas");
    const frames = window.intervals.length;
    const fps = 1000 * frames / window.intervals.reduce((a, b) => a + b, 0);
    const p95 = window.intervals.sort((a, b) => a - b)[Math.ceil(frames * .95) - 1];
    return { width, height, frames, fps, p95, peaks: window.peaks };
  });
  console.log(JSON.stringify({ chrome: browser.version(), ...stats }));
  assert.deepEqual(errors, []);
  await page.close();
  // On browsers without WebGL keep the original image and audio controls.
  const fallback = await browser.newPage({ offline: true });
  await fallback.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      return type.startsWith("webgl") ? null : get.call(this, type, ...args);
    };
  });
  await fallback.goto(entry.href, { timeout: 120000 });
  await fallback.locator(".frieren-art:is(img)").evaluate(img => img.decode());
  assert.equal(await fallback.locator(".shots").isVisible(), false);
  await fallback.locator(".toggle").click();
  await fallback.waitForFunction(() => document.querySelector("audio").currentTime > .06);
  await fallback.close();
  console.log("No-WebGL fallback passed");
} finally {
  await browser.close();
}
