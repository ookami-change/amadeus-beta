import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createServer } from "vite";

const repo = new URL("../../../../", import.meta.url);
const read = file => readFileSync(new URL(file, repo));

test("Frieren selects a still in calls, while R4 always runs on Hiyori", async () => {
  const vite = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { avatarProfile } = await vite.ssrLoadModule("/src/live2d/profile.ts");
    assert.deepEqual(avatarProfile("frieren", false), { id: "frieren", rig: "still" });
    assert.equal(avatarProfile("frieren", true).id, "hiyori");
    assert.equal(avatarProfile("kurisu", false).id, "kurisu-v4");
    assert.equal(avatarProfile(undefined, false).id, "hiyori");
  } finally {
    await vite.close();
  }
});

test("each bilingual cue matches the script and starts at a 32 kHz WAV sample boundary", () => {
  const { rate, scenes } = JSON.parse(read("evals/tts/frieren/report.json"));
  const rows = read("evals/tts/frieren/lines.tsv").toString().trim().split("\n").filter(row => !row.startsWith("#"));
  assert.equal(rate, 32000);
  assert.deepEqual(scenes.map(scene => scene.id), ["dawn", "bookmark", "quiet"]);
  assert.equal(rows.length, scenes.length);
  for (const [index, { id, user, lines }] of scenes.entries()) {
    assert.equal([id, user, ...lines.map(line => line.zh + "|" + line.ja)].join("\t"), rows[index]);
    const wav = read("assets/live2d/frieren/v1/" + id + ".wav");
    assert.equal(wav.toString("ascii", 8, 12), "WAVE");
    assert.equal(wav.readUInt16LE(20), 1);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt32LE(24), rate);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(wav.toString("ascii", 36, 40), "data");
    let samples = 0;
    for (const line of lines) {
      assert.equal(Math.round(line.start * rate), samples);
      assert.ok(line.seconds > 0 && line.peak > 0 && line.clipped === 0);
      samples += Math.round(line.seconds * rate);
    }
    assert.equal(wav.length - 44, samples * 2);
  }
});
