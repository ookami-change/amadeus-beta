// The player worklet in Node: a fake worklet scope, the real processor.
// Runs with `node --test`; Node strips the types from the .ts module.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Vite resolves "./worklet-scope" without the extension; Node needs to be told.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./worklet-scope") return next("./worklet-scope.ts", context);
    return next(specifier, context);
  },
});

const RATE = 32000; // output at the source rate keeps the arithmetic plain
const BLOCK = 128;
const g = globalThis;
g.sampleRate = RATE;
g.currentTime = 0;
let Processor;
g.AudioWorkletProcessor = class {
  constructor() {
    this.port = { onmessage: null, sent: [], postMessage(m) { this.sent.push(m); } };
  }
};
g.registerProcessor = (_name, ctor) => {
  Processor = ctor;
};
await import("../src/audio/player.worklet.ts");

/** Plays `ms` of output, a block at a time, sending the commands due on the way. */
function run(player, commands, ms) {
  const due = [...commands].sort((a, b) => a.at - b.at);
  const out = [[new Float32Array(BLOCK)]];
  for (let at = 0; at * 1000 < ms * RATE; at += BLOCK) {
    g.currentTime = at / RATE;
    while (due.length && due[0].at * RATE <= at * 1000) player.port.onmessage({ data: due.shift().cmd });
    player.process([], out);
  }
  return player.port.sent.filter((m) => m.kind !== "level");
}

const push = (at, ms) => ({ at, cmd: { kind: "push", utterance: 1, pcm: new Float32Array((ms * RATE) / 1000).fill(0.1) } });
const end = (at) => ({ at, cmd: { kind: "end", utterance: 1 } });

test("audio arriving after the buffer ran dry is a stall, where and how long", () => {
  const sent = run(new Processor(), [push(0, 300), push(700, 500), end(1300)], 1500);
  const stalls = sent.filter((m) => m.kind === "stall");
  assert.equal(stalls.length, 1);
  assert.ok(Math.abs(stalls[0].playedMs - 300) < 1, `at ${stalls[0].playedMs}`);
  assert.ok(Math.abs(stalls[0].stallMs - 400) < 10, `for ${stalls[0].stallMs}`);
  assert.deepEqual(sent.map((m) => m.kind), ["started", "stall", "finished"]);
});

test("audio ahead of playback, the wait before the first sample, and a late end are not stalls", () => {
  const sent = run(new Processor(), [push(200, 300), push(300, 500), end(1400)], 1600);
  assert.deepEqual(sent.map((m) => m.kind), ["started", "finished"]);
});

const cue = (at, text) => ({ at, cmd: { kind: "caption", utterance: 1, text } });
const control = (at, kind) => ({ at, cmd: { kind, utterance: 1 } });

test("early Chinese subtitles wait for Japanese PCM and pause on the sample clock", () => {
  const queued = [cue(0, "等一下。"), push(40, 300), cue(40, "给我看看数据。"), push(40, 400)];
  const paused = run(new Processor(), [...queued, control(140, "pause")], 650);
  assert.deepEqual(paused.filter(e => e.kind === "caption").map(e => e.text), ["等一下。"]);
  const events = run(new Processor(), [...queued, control(140, "pause"), control(500, "resume"), end(550)], 1200);
  assert.deepEqual(events.map(e => e.kind), ["started", "caption", "caption", "finished"]);
  assert.deepEqual(events.filter(e => e.kind === "caption").map(e => e.playedMs), [0, 300]);
  assert.equal(events[2].text, "给我看看数据。");
});

test("a stall or interruption cannot expose the next translation", () => {
  const events = run(new Processor(), [cue(0, "嗯。"), push(0, 100), cue(16, "还没说。"),
    control(420, "stop"), push(500, 300), end(550)], 1200);
  assert.deepEqual(events.map(e => e.kind), ["started", "caption", "stopped"]);
});
