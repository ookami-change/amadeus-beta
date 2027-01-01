// Run after the offline build. No live microphone, real browser profile or external network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const entry = new URL("../../../../assets/live2d/frieren/v1/dist/Frieren.html", import.meta.url);
const { scenes } = JSON.parse(await readFile(new URL("../../../../evals/tts/frieren/report.json", import.meta.url)));
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true, chromiumSandbox: true, args: ["--mute-audio", "--disable-background-networking"],
});
try {
  for (const [width, height] of [[1366, 768], [390, 844], [360, 640]]) {
    const page = await browser.newPage({ viewport: { width, height }, offline: true });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(entry.href);
    await page.locator("img").evaluate(image => image.decode());
    const audio = page.locator("audio");
    const buttons = page.locator(".scenes button");
    const caption = page.locator("figcaption");
    const toggle = page.locator(".toggle");
    assert.equal(await buttons.count(), scenes.length);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const portrait = await page.locator(".frieren-art").boundingBox();
    assert.ok(portrait.x >= 0 && portrait.y >= 0 && portrait.x + portrait.width <= width);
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
    assert.deepEqual(errors, []);
    console.log(width + "x" + height, "passed");
    await page.close();
  }
} finally {
  await browser.close();
}
