import { clamp, neutralPose, VOWELS, type Pose } from "./pose";
import { estimateVowel, type VowelEstimate } from "./vowel";

type Weights = Pose["vowels"];

// The guide rig has independent lip width and protrusion. A negative
// MouthForm there lowers the corners into a frown, even on a neutral "u".
const shapes = {
  //      jaw   basic form   guide form   width   funnel
  aa: [1,       0.2,         0.09,       -0.14,   0.12],
  ih: [0.29,    1,           0.48,        0.55,   0],
  ou: [0.41,   -0.8,        -0.11,       -0.94,   0.56],
  ee: [0.53,    0.6,         0.32,        0.30,   0.07],
  oh: [0.79,   -0.4,        -0.06,       -0.75,   0.51],
} as const;

export function mouthShape(weights: Weights, guide: boolean) {
  let open = 0, form = 0, width = 0, funnel = 0, sum = 0;
  for (const k of VOWELS) {
    const w = clamp(weights[k], 0, 1);
    const shape = shapes[k];
    sum += w;
    open += w * shape[0];
    form += w * shape[guide ? 2 : 1];
    width += w * shape[3];
    funnel += w * shape[4];
  }
  // Corners lead articulation a little, but relax completely in silence.
  const scale = 1 / Math.max(1, sum);
  const articulation = scale * (1 + 0.65 * (1 - Math.min(sum, 1)));
  return { open: open * scale, form: form * articulation, width: width * articulation,
    funnel: funnel * articulation };
}

export function weightedVowels(estimate: VowelEstimate): Weights {
  const result = neutralPose().vowels;
  if (estimate.top) {
    for (const k of VOWELS) result[k] = estimate.weights[k] * estimate.level;
  }
  return result;
}

/** One gain for the whole vowel vector keeps a crossfade inside the
 * unit simplex. A short dropout is common at a consonant boundary. */
export class SpeechEnvelope {
  private readonly weights = neutralPose().vowels;
  private last: number | undefined;
  private quiet = 0;

  reset(): void {
    this.last = undefined;
    this.quiet = 0;
    for (const k of VOWELS) this.weights[k] = 0;
  }

  sample(time: number, target: Weights, out: Weights): void {
    if (this.last !== undefined && (time < this.last || time - this.last > 0.15)) this.reset();
    const dt = this.last === undefined ? 1 / 60 : time - this.last;
    this.last = time;
    let amount = 0, previous = 0;
    for (const k of VOWELS) {
      amount += Math.max(0, target[k]);
      previous += this.weights[k];
    }
    const voiced = amount > 0.015;
    this.quiet = voiced ? 0 : this.quiet + dt;
    const elapsed = voiced ? dt : clamp(this.quiet - 0.016, 0, dt);
    const tau = voiced ? (amount > previous ? 0.042 : 0.049) : 0.032;
    const gain = 1 - Math.exp(-elapsed / tau);
    for (const k of VOWELS) {
      const next = voiced ? Math.max(0, target[k]) / Math.max(1, amount) : 0;
      this.weights[k] += (next - this.weights[k]) * gain;
      if (this.quiet >= 0.15) this.weights[k] = 0;
      out[k] = this.weights[k];
    }
  }
}

/** Local, already decoded clips only. Bake at 10 ms intervals, independent
 * of rendering cadence. No lookahead or precomputation on the live path. */
export function speechTrack(pcm: Float32Array, rate: number) {
  const envelope = new SpeechEnvelope();
  const keys: Weights[] = [];
  const duration = pcm.length / rate;
  const frame = new Float32Array(1024);
  for (let i = 0; i / 100 < duration; i++) {
    // Analyse around the playhead, with a small lead for lip preparation.
    const start = Math.round((i / 100 + 0.018) * rate) - frame.length / 2;
    frame.fill(0);
    frame.set(pcm.subarray(Math.max(start, 0), Math.max(start + frame.length, 0)), Math.max(-start, 0));
    const out = neutralPose().vowels;
    envelope.sample(i / 100, weightedVowels(estimateVowel(frame, rate)), out);
    keys.push(out);
  }
  return (time: number, out: Weights) => {
    const pos = time * 100, index = Math.floor(pos);
    const a = keys[index], b = keys[index + 1];
    const blend = pos - index;
    const tail = clamp((duration - time) / 0.045, 0, 1);
    for (const k of VOWELS) out[k] = a ? (a[k] + ((b ?? a)[k] - a[k]) * blend) * tail : 0;
  };
}
