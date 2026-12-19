import { fill, Follow } from "./life";
import type { Wave } from "../../pose";

export interface Point { x: number; y: number; z: number }
export type Side = -1 | 1; // Screen left is her right hand.
export type Arm = {
  side: Side; shoulder: Point; elbow: Point; wrist: Point;
  angle: number; curl: number; point: number; spread: number; turn: number;
  fold: number;
};
export type Cue = {
  kind: string; left: number; right: number; wave?: Wave;
  roll: number; yaw: number; breath: number; speech: number;
  chin?: Point; idle?: boolean;
};
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const rad = Math.PI / 180;
export const upper = 181, lower = 172;

// In shoulder space x points outwards, y down, z towards the viewer. Solve
// both bones on the intersection of two spheres. A downward/backward pole
// chooses the elbow on that circle even as the hand crosses the centreline.
export function solve(shoulder: Point, side: Side, target: Point, pole: number) {
  const distance = Math.hypot(target.x, target.y, target.z);
  const d = clamp(distance, upper - lower + 1, upper + lower - .6);
  const x = distance ? target.x / distance : 0;
  const y = distance ? target.y / distance : 1;
  const z = distance ? target.z / distance : 0;
  const along = (d * d + upper * upper - lower * lower) / (2 * d);
  const radius = Math.sqrt(Math.max(0, upper * upper - along * along));
  const dot = pole * x + y - .36 * z;
  let px = pole - dot * x, py = 1 - dot * y, pz = -.36 - dot * z;
  if (Math.hypot(px, py, pz) < 1e-6) {
    px = 1 - x * x;
    py = -x * y;
    pz = -x * z;
  }
  const scale = radius / Math.hypot(px, py, pz);
  const offset = (dx: number, dy: number, dz: number) => ({
    x: shoulder.x + side * dx, y: shoulder.y + dy, z: shoulder.z + dz,
  });
  return {
    elbow: offset(along * x + px * scale, along * y + py * scale, along * z + pz * scale),
    wrist: offset(d * x, d * y, d * z),
  };
}

// Wrist in shoulder space, elbow pole, hand rotation, finger curl, index
// extension, finger separation, palm exposure. Positive angles turn inwards.
type Grip = readonly [number, number, number, number, number, number, number, number, number];
const lapel: Grip = [-53, 76, 115, .38, 155, .54, .24, .03, .49];
const tuck: Grip = [-17, 216, 79, .44, 44, .54, 0, 0, .45];
const grips: Record<string, [Grip?, Grip?]> = {
  Return: [[52, 330, 55, .19, 12, .46, 0, .05, .43], [32, 340, 57, .18, 8, .28, 0, .15, .48]],
  Listen: [undefined, [15, 301, 86, .24, 23, .45, 0, .04, .37]],
  Question: [undefined, [102, 115, 194, -.08, -119, .25, .16, .39, .71]],
  Correct: [[95, 10, 130, -.04, -168, .93, 1, .04, .94], [22, 311, 78, .21, 16, .54, 0, .08, .42]],
  Reflect: [[-128, 165, 124, .58, 89, .44, 0, .01, .56], [-61, -15, 109, .54, 154, .84, .98, .05, .55]],
  Deflect: [[29, 318, 60, .19, 11, .63, 0, 0, .37], lapel],
  Stay: [[19, 277, 134, .16, -28, .16, .21, .17, .78], [24, 322, 42, .16, 13, .38, 0, .03, .44]],
  Angry: [[4, 210, 64, 1.28, 30, .42, .12, .14, .55], [12, 224, 60, 1.23, 37, .46, .1, .15, .52]],
  Tsundere: [[-130, 135, 143, 2.64, 102, .42, .03, .05, .58], [-134, 100, 167, 2.23, 100, .57, .12, .13, .55]],
  Cute: [lapel, [27, 316, 69, .21, 21, .47, 0, .1, .39]],
  Adjust: [tuck, [-126, 220, 134, .56, 67, .5, .19, .02, .68]],
  Gather: [[-56, 264, 102, .4, 54, .44, .03, .01, .52], [-73, 266, 128, .45, 67, .43, .07, .03, .61]],
  Explain: [[94, 155, 188, -.09, -105, .35, .32, .21, .75]],
};
const pulse = (t: number, a: number, b: number, c: number, d: number) => fill(t, a, b) * (1 - fill(t, c, d));

// Place a single, restrained beat on the strongest sustained syllable in
// the short preview line. Leave time for preparation and recovery. Sampling
// the audio clock also works at half speed and after seeking.
export function speechBeat(samples: Float32Array, rate: number) {
  const duration = samples.length / rate, span = Math.round(rate * .09);
  let energy = 0, best = 0, centre = 0;
  for (let i = 0; i < samples.length; i++) {
    energy += samples[i] ** 2;
    if (i >= span) energy -= samples[i - span] ** 2;
    const time = (i - span / 2) / rate;
    if (time > .55 && time < duration - .63 && energy > best) {
      best = energy;
      centre = time;
    }
  }
  return (time: number) => best < span * 1e-5 ? 0 :
    .89 * pulse(time, centre - .55, centre - .08, centre + .02, centre + .63);
}

class Limb {
  private readonly filters = Array.from({ length: 9 }, () => new Follow());
  private readonly lag = new Follow();
  private readonly elbowFold = new Follow();
  private readonly bend = new Follow();
  private initialized = false;
  private lastX = 0;
  private sway = 0;
  private previousKind = "";
  private prevEffort = 0;
  private blend = 1;
  private from: number[] = [];
  constructor(private readonly side: Side) {}

  step(dt: number, shoulder: Point, cue: Cue, kind: string, amount: number, rest: number, support?: Point): Arm {
    const side = this.side;
    const speed = dt > 0 && this.initialized ? (shoulder.x - this.lastX) / dt : 0;
    this.lastX = shoulder.x;
    this.sway = this.lag.at(dt, clamp(-speed * .13, -14, 14), 11);
    const swing = side * (this.sway - cue.yaw * .9 + rest * 2.6);
    const gather = Math.max(0, -amount);
    const loose: Grip = [
      (side < 0 ? 34 : 39) + swing + 4 * cue.breath + 15 * gather,
      (side < 0 ? 344 : 337) - 1.9 * rest - .12 * Math.abs(swing),
      36 + 7 * rest + side * cue.yaw, .19 + .04 * rest,
      (side < 0 ? 15 : 3) - .52 * swing + 4 * rest, .41 + rest * .08 - side * .065 + gather,
      .06 + cue.breath * .05, .055 + .04 * rest, .29 + .065 * rest,
    ];
    let goal = grips[kind]?.[side < 0 ? 0 : 1];
    if (side === -1 && cue.wave) {
      goal = [116 + 29 * cue.wave.swing, -12 + 8 * cue.wave.swing, 134, .56,
        -173 + 19 * cue.wave.wrist, .045, .09, .85, 1];
    }
    const w = goal ? clamp(amount, 0, 1) : 0;
    // A button or a spoken phrase can interrupt a self-initiated movement
    // anywhere on its arc. Carry its current position and velocity through.
    if (kind !== this.previousKind) {
      if (this.prevEffort > .05 || this.blend < 1) {
        this.from = this.filters.map(f => f.x);
        this.blend = 0;
      }
      this.previousKind = kind;
    }
    this.prevEffort = w;
    this.blend = Math.min(1, this.blend + dt / .43);
    const reach = goal ?? loose;
    const contact = kind === "Reflect" ? (side === 1 ? cue.chin : support) : undefined;
    // The hand travels forwards before it rises. This keeps a folded arm
    // clear of the torso and prevents a front-facing forearm from flipping.
    const arc = 4 * w * (1 - w) * clamp((345 - reach[1]) / 180, 0, 1);
    const values = this.filters.map((f, i) => {
      const weight = i === 4 ? .65 * w + .35 * fill(w, 0, 1) : i > 4 ? fill(w, .02, .91) : w;
      let v = loose[i] + (reach[i] - loose[i]) * weight;
      if (i === 2) v += 101 * arc;
      if (i === 0) v += (reach[0] > 0 ? 52 : reach[0] < -40 ? -26 : 6) * arc;
      // Settle the index against the moving chin, then cup the opposite
      // elbow. Use the actual joint positions so that breathing cannot
      // separate the two contacts during the hold.
      if (contact && i < 2) {
        const target = i === 0 ? side * (contact.x + (side === 1 ? 22 : -47) - shoulder.x) :
          contact.y + (side === 1 ? 68 : 24) - shoulder.y;
        v += (target - v) * fill(w, .73, .94);
      }
      if (i === 1 && kind === "Explain") v -= cue.speech * 18;
      if (this.blend < 1) v = this.from[i] + (v - this.from[i]) * fill(this.blend, 0, 1);
      if (!this.initialized) f.x = v;
      return f.at(dt, v, i < 4 ? 32 : i === 4 ? 24 : 18);
    });
    this.initialized = true;
    const [x, y, z, pole, angle, curl, point, spread, turn] = values;
    const { elbow, wrist } = solve(shoulder, side, { x, y, z }, pole);
    const fold = this.elbowFold.at(dt, clamp((345 - y) / 260, 0, 1), 16);
    const trailing = this.bend.at(dt, clamp(-this.filters[0].v * .033, -9, 9), 19);
    return { shoulder, elbow, wrist, side, angle: (angle + trailing) * rad, curl, point, spread, turn, fold };
  }
}

// The idle schedule uses elapsed time, with a fresh target and a variable
// hold at each change. Speech and deliberate actions take precedence.
export class BodyMotion {
  private right = new Limb(-1);
  private left = new Limb(1);
  private balance = new Follow();
  private hem = new Follow();
  private tie = new Follow();
  private weight = 0;
  private next = 3.7;
  private elapsed = 0;
  private adjustAt = 6.5;
  private adjust = "";
  private start = -10;
  private length = 0;
  private nextHand = new Follow();
  private hand = 0;
  private holdUntil = 0;
  private lastVelocity = new Follow();
  constructor(private readonly random: () => number = Math.random) {}

  step(dt: number, cue: Cue) {
    const t = this.elapsed += dt;
    if (t >= this.next) {
      this.weight = (this.weight > 0 ? -1 : 1) * (6 + this.random() * 9);
      this.next = t + 4.7 + this.random() * 7.8;
    }
    if (t >= this.holdUntil) {
      this.hand = this.random() * 2 - 1;
      this.holdUntil = t + 1.4 + this.random() * 3.3;
    }
    const idle = cue.idle !== false;
    const quiet = idle && !cue.kind && !cue.wave && !cue.speech;
    if (!quiet) {
      this.start = -10;
      this.adjustAt = Math.max(this.adjustAt, t + 4 + this.length);
    }
    if (quiet && t >= this.adjustAt) {
      this.adjust = this.adjust === "Gather" ? "Adjust" : "Gather";
      this.start = t;
      this.length = 3.7 + this.random() * 3.3;
      this.adjustAt = t + 13 + this.random() * 13;
    }
    const u = t - this.start;
    const small = quiet && u < this.length ? pulse(u, 0, 1.12, this.length - 1.37, this.length) : 0;
    const change = cue.kind === "Tsundere" ? -13 : cue.kind === "Angry" ? 10 : cue.kind === "Reflect" ? -7 : 0;
    const hip = this.balance.at(dt, (idle ? this.weight * .85 : 0) + change * Math.max(cue.right, cue.left) + cue.roll, 3.85);
    const waist = this.lastVelocity.at(dt, 1.8 * cue.roll + .63 * cue.yaw + hip, 10);
    const drape = this.hem.at(dt, hip - .12 * this.balance.v + .4 * cue.yaw, 7);
    const knot = this.tie.at(dt, clamp(-.061 * this.lastVelocity.v - cue.roll * .7, -5, 5), 11);
    const rest = this.nextHand.at(dt, idle ? this.hand : 0, 5.1);
    const auto = small ? this.adjust : cue.speech > 0 ? "Explain" : "";
    const kind = cue.kind || auto;
    const free = !cue.kind && !cue.wave;
    const right = cue.wave?.lift ?? (free ? small || cue.speech : cue.right);
    const left = free ? small : cue.left;
    return { hip, waist, drape, knot, kind, left, right, rest };
  }

  arms(dt: number, cue: Cue, state: ReturnType<BodyMotion["step"]>, right: Point, left: Point): [Arm, Arm] {
    const l = this.left.step(dt, left, cue, state.kind, state.left, -state.rest);
    const r = this.right.step(dt, right, cue, state.kind, state.right, state.rest, l.elbow);
    return [r, l];
  }
}
