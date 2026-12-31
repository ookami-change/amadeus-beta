/**
 * Her voice: 32 kHz PCM per utterance, played in order on the audio clock.
 *
 * Follows the M1-3 protocol (and `Player` in evals/latency/replay_agent.py):
 * `pause` holds the utterance where it is and keeps queueing, `resume` carries on
 * from the same sample, `stop` drops it. Positions are reported in milliseconds of
 * her audio actually rendered, which is what history is cut to.
 *
 * In:  {kind: "push", utterance, pcm: Float32Array} | {kind: "end" | "pause" | "resume" | "stop", utterance}
 *      {kind: "caption", utterance, text} tags the next PCM sample.
 * Out: {kind: "started" | "stopped" | "finished", utterance, playedMs, time}
 *      {kind: "stall", utterance, playedMs, stallMs, time} when a started utterance ran
 *        out of audio and then got more: the gap the listener heard, time being when
 *        sound came back (the stutters of 12-19; nothing here buffers ahead)
 *      {kind: "level", rms} about every 20 ms while playing
 */
import { scope, type Processor } from "./worklet-scope";

const SOURCE_RATE = 32000;

const g = scope();

interface Utterance {
  id: number;
  chunks: Float32Array[];
  captions: { at: number; text: string }[];
  /** Source index of chunks[0][0]. */
  base: number;
  total: number;
  /** Fractional source position of the next output sample. */
  pos: number;
  ended: boolean;
  paused: boolean;
  started: boolean;
  /** Context time it ran out of audio mid-utterance; null while it has some. */
  starvedAt: number | null;
  /** total then: carrying on only because `end` came (no new audio) is not a stall. */
  starvedTotal: number;
}

type Command =
  | { kind: "caption"; utterance: number; text: string }
  | { kind: "push"; utterance: number; pcm: Float32Array }
  | { kind: "end" | "pause" | "resume" | "stop"; utterance: number };

class PlayerProcessor extends g.AudioWorkletProcessor implements Processor {
  private readonly step = SOURCE_RATE / g.sampleRate;
  private readonly queue: Utterance[] = [];
  private readonly dropped = new Set<number>();
  private levelSum = 0;
  private levelCount = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<Command>) => this.command(event.data);
  }

  private find(id: number): Utterance | undefined {
    return this.queue.find((one) => one.id === id);
  }

  private command(cmd: Command): void {
    if (this.dropped.has(cmd.utterance)) return;
    let utt = this.find(cmd.utterance);
    if (!utt) {
      if (cmd.kind === "stop") {
        this.dropped.add(cmd.utterance);
        return;
      }
      utt = { id: cmd.utterance, chunks: [], captions: [], base: 0, total: 0, pos: 0, ended: false, paused: false, started: false, starvedAt: null, starvedTotal: 0 };
      this.queue.push(utt);
    }
    switch (cmd.kind) {
      case "caption":
        // WebSocket order is preserved. The next source sample belongs to this line.
        utt.captions.push({ at: utt.total, text: cmd.text });
        break;
      case "push":
        utt.chunks.push(cmd.pcm);
        utt.total += cmd.pcm.length;
        break;
      case "end":
        utt.ended = true;
        break;
      case "pause":
        utt.paused = true;
        break;
      case "resume":
        utt.paused = false;
        break;
      case "stop":
        this.dropped.add(utt.id);
        this.queue.splice(this.queue.indexOf(utt), 1);
        this.post("stopped", utt);
        break;
    }
  }

  private post(kind: "started" | "stopped" | "finished", utt: Utterance): void {
    const playedMs = Math.min(utt.pos, utt.total) / (SOURCE_RATE / 1000);
    this.port.postMessage({ kind, utterance: utt.id, playedMs, time: g.currentTime });
  }

  private sample(utt: Utterance, index: number): number {
    let offset = index - utt.base;
    for (const chunk of utt.chunks) {
      if (offset < chunk.length) return chunk[offset] ?? 0;
      offset -= chunk.length;
    }
    return 0;
  }

  /** Drop chunks wholly behind the read position. */
  private trim(utt: Utterance): void {
    while (utt.chunks.length > 1) {
      const first = utt.chunks[0];
      if (!first || utt.base + first.length > Math.floor(utt.pos)) break;
      utt.base += first.length;
      utt.chunks.shift();
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]?.[0];
    if (!out) return true;
    out.fill(0);
    let i = 0;
    while (i < out.length) {
      const utt = this.queue[0];
      if (!utt || utt.paused) break;
      // Linear interpolation needs the sample after pos, except at the very end.
      const need = Math.floor(utt.pos) + 1;
      if (need >= utt.total && !utt.ended) {
        // Underrun: wait for more audio. Mid-utterance this is a gap she can be heard making.
        if (utt.started && utt.starvedAt === null) {
          utt.starvedAt = g.currentTime + i / g.sampleRate;
          utt.starvedTotal = utt.total;
        }
        break;
      }
      if (utt.pos >= utt.total) {
        if (utt.ended) {
          this.queue.shift();
          this.post("finished", utt); // an empty utterance still ends
          continue;
        }
        break;
      }
      if (!utt.started) {
        utt.started = true;
        this.post("started", utt);
      }
      if (utt.starvedAt !== null && utt.total > utt.starvedTotal) {
        const back = g.currentTime + i / g.sampleRate;
        const playedMs = utt.pos / (SOURCE_RATE / 1000);
        const stallMs = (back - utt.starvedAt) * 1000;
        this.port.postMessage({ kind: "stall", utterance: utt.id, playedMs, stallMs, time: back });
      }
      utt.starvedAt = null;
      while (utt.captions[0] && utt.captions[0].at <= utt.pos) {
        const cue = utt.captions.shift();
        if (cue) this.port.postMessage({ kind: "caption", utterance: utt.id, text: cue.text, playedMs: utt.pos / (SOURCE_RATE / 1000) });
      }
      const at = Math.floor(utt.pos);
      const frac = utt.pos - at;
      const a = this.sample(utt, at);
      const b = at + 1 < utt.total ? this.sample(utt, at + 1) : a;
      const value = a + (b - a) * frac;
      out[i] = value;
      this.levelSum += value * value;
      this.levelCount += 1;
      utt.pos += this.step;
      i += 1;
      if ((i & 127) === 0) this.trim(utt);
    }
    for (let c = 1; c < (outputs[0]?.length ?? 0); c += 1) outputs[0]?.[c]?.set(out);
    if (this.levelCount >= g.sampleRate / 50) {
      this.port.postMessage({ kind: "level", rms: Math.sqrt(this.levelSum / this.levelCount) });
      this.levelSum = 0;
      this.levelCount = 0;
    }
    return true;
  }
}

g.registerProcessor("amadeus-player", PlayerProcessor);
