// Run after 'node scripts/frieren/build.mjs --film'. Only the MP4
// belongs in the model directory. Keep the embedded SDK in ignored dist/.
import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../../../../assets/live2d/frieren/", import.meta.url);
const path = name => fileURLToPath(new URL(name, root));
const file = path("v2/dist/frames/");
await mkdir(file, { recursive: true });
const browser = await chromium.launch({
  channel: "chrome", headless: true, chromiumSandbox: true,
  args: ["--mute-audio", "--disable-background-networking", "--disable-sync"],
});
const log = [];
try {
  const page = await browser.newPage({ offline: true, serviceWorkers: "block", permissions: [] });
  page.on("pageerror", error => console.error(error.message.slice(0, 140)));
  await page.goto(new URL("v2/dist/film.html", root).href, { timeout: 120000 });
  await page.evaluate(async () => {
    window.capture = await window.Frieren.film();
    await window.capture(0);
    await new Promise(resolve => setTimeout(resolve, 600));
  });
  for (let i = 0; i < 1200; i += 6) {
    const batch = await page.evaluate(async start => {
      const frames = [];
      for (let j = 0; j < 6; ++j) frames.push(await window.capture(start + j));
      return frames;
    }, i);
    for (const { jpeg, ...pose } of batch) {
      const id = String(log.length).padStart(4, "0");
      await writeFile(file + id + ".jpg", Buffer.from(jpeg, "base64"));
      log.push(pose);
    }
    if (i % 60 === 0) console.log("Frame", i, log[i].view, log[i].mouth);
  }
} finally {
  await browser.close();
}
await writeFile(path("v2/dist/frames.json"), JSON.stringify(log));
for (const name of ["dawn", "bookmark", "quiet"]) {
  const spoken = log.filter(f => f.action === name);
  if (!spoken.some(f => Number(f.mouth) > .14)) throw Error("No lip movement on " + name);
}
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-i", file + "%04d.jpg",
  "-i", path("v1/dawn.wav"), "-i", path("v1/bookmark.wav"), "-i", path("v1/quiet.wav"),
  "-filter_complex", "[1:a]adelay=5000[a];[2:a]adelay=11000[b];[3:a]adelay=18500[c];[a][b][c]amix=inputs=3:normalize=0,apad=whole_dur=28[voice]",
  "-map", "0:v", "-map", "[voice]", "-t", "28", "-c:v", "libx264", "-threads", "4", "-crf", "16",
  "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", path("v2/Frieren.mp4")]);
for (const [index, id] of ["curious", "proud", "dejected", "focus"].entries()) {
  const face = log.slice(840 + index * 90, 930 + index * 90);
  if (face.length !== 90 || face.some(f => f.action !== id || f.view !== "close")) throw Error("Invalid shot " + id);
}
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "30",
  "-start_number", "840", "-i", file + "%04d.jpg", "-frames:v", "360", "-an",
  "-c:v", "libx264", "-threads", "4", "-crf", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
  path("v2/Frieren-expressions.mp4")]);
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path("v2/Frieren-expressions.mp4"),
  "-vf", "select='eq(mod(n,90),42)',scale=640:-2,tile=2x2", "-frames:v", "1", path("v2/work/expressions.png")]);
console.log(path("v2/Frieren.mp4"), path("v2/Frieren-expressions.mp4"));
