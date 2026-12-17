/**
 * Microphone → 16 kHz s16le frames of 20 ms (protocol `mic`), plus each frame's loudness.
 *
 * The context runs at the device rate (usually 48 kHz). Each output sample is the
 * mean of the input over its own 1/16000 s window, a box filter that keeps the
 * worst aliasing out of the recogniser without a real resampler.
 */
import { scope, type Processor } from "./worklet-scope";

const OUT_RATE = 16000;
const FRAME = 320; // 20 ms at 16 kHz

const g = scope();

class MicProcessor extends g.AudioWorkletProcessor implements Processor {
  private readonly step = g.sampleRate / OUT_RATE;
  private acc = 0;
  private count = 0;
  private due = this.step;
  private consumed = 0;
  private frame = new Int16Array(FRAME);
  private filled = 0;
  private energy = 0;

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i += 1) {
      this.acc += channel[i] ?? 0;
      this.count += 1;
      this.consumed += 1;
      if (this.consumed >= this.due) {
        this.due += this.step;
        this.emit(this.acc / this.count);
        this.acc = 0;
        this.count = 0;
      }
    }
    // Keep the counters small; only the fractional part of `due` matters.
    if (this.consumed > 1e6) {
      this.due -= this.consumed;
      this.consumed = 0;
    }
    return true;
  }

  private emit(sample: number): void {
    const clamped = Math.max(-1, Math.min(1, sample));
    this.frame[this.filled] = Math.round(clamped * 32767);
    this.energy += clamped * clamped;
    this.filled += 1;
    if (this.filled === FRAME) {
      const rms = Math.sqrt(this.energy / FRAME);
      this.port.postMessage({ pcm: this.frame, rms, time: g.currentTime }, [this.frame.buffer]);
      this.frame = new Int16Array(FRAME);
      this.filled = 0;
      this.energy = 0;
    }
  }
}

g.registerProcessor("amadeus-mic", MicProcessor);
