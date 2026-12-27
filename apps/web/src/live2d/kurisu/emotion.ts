/**
 * Continuous feelings for Kurisu (owner, 2026-12-20): Live2D was chosen so her face and
 * body are never the same twice, so no canned expression or motion clip is played here.
 *
 * A feeling is an intensity, 0..1, and several mix. Each one is a direction in the rig's
 * parameters (face) and in the Pose (head, body, gaze). What makes it alive:
 * - each part of the face arrives on its own clock: brows first, the mouth a moment later,
 *   the blush slowly, and the blush stays a while after the rest has gone;
 * - every time a feeling starts, it draws its own left-right imbalance, size and side
 *   to turn to, so the same feeling at the same intensity looks different each time;
 * - while held it drifts slowly, and shy or cross keep stealing glances back;
 * - while she talks, stressed syllables raise her brows and nod her head, phrase ends
 *   settle with a small nod, more of both when the feeling runs high.
 *
 * The exp3 files the model ships with were the starting directions for the faces.
 */
import type { Pose } from "../../pose";

export const FEELINGS = ["joy", "shy", "cross", "sad", "surprise", "think", "smug", "sleepy"] as const;
export type Feeling = (typeof FEELINGS)[number];
export type Feelings = Partial<Record<Feeling, number>>;

export const FEELING_NAMES: Record<Feeling, string> = {
  joy: "开心",
  shy: "害羞",
  cross: "恼火",
  sad: "难过",
  surprise: "惊讶",
  think: "思考",
  smug: "得意",
  sleepy: "困倦",
};

/**
 * How far a feeling at 100% goes (owner, 12-27: at full it looked middling). The face
 * directions below were the shipped exp3 values; these scale them toward what the rig
 * can do, and the soft clip keeps a mix of several from overshooting.
 */
export const STRENGTH = { face: 1.75, blush: 1.2, posture: 1.6, gaze: 1.5 };

/** Timing groups: each arrives and leaves on its own clock. */
type Part = "brow" | "eye" | "mouth" | "cheek" | "head";
const PARTS: readonly Part[] = ["brow", "eye", "mouth", "cheek", "head"];

/** Seconds to arrive, seconds to fade, and how late a part may start after the feeling. */
const TIMING: Record<Part, { rise: number; fall: number; lag: [number, number] }> = {
  brow: { rise: 0.12, fall: 0.55, lag: [0, 0.1] },
  eye: { rise: 0.18, fall: 0.7, lag: [0.02, 0.16] },
  mouth: { rise: 0.24, fall: 0.6, lag: [0.06, 0.26] },
  cheek: { rise: 0.9, fall: 3.6, lag: [0.15, 0.6] },
  head: { rise: 0.38, fall: 0.95, lag: [0.04, 0.3] },
};

/** Clock multiplier per feeling: surprise is quick, sadness and sleep are slow. */
const PACE: Record<Feeling, number> = {
  joy: 1, shy: 1.1, cross: 0.8, sad: 1.7, surprise: 0.35, think: 1.3, smug: 1, sleepy: 2.2,
};

/** How much she moves when she talks with this feeling. */
const AROUSAL: Record<Feeling, number> = {
  joy: 0.75, shy: 0.4, cross: 0.85, sad: 0.12, surprise: 1, think: 0.3, smug: 0.6, sleepy: 0.04,
};

/**
 * Face directions: rig parameter deltas. Names ending in L or R are one side and take
 * that side's imbalance. EyeOpen is a closure (0..1) applied to both lids.
 */
const FACE: Record<Feeling, Record<string, [Part, number]>> = {
  joy: {
    MouthForm: ["mouth", 0.75], MouthCornerL: ["mouth", 0.35], MouthCornerR: ["mouth", 0.35],
    EyeLSmile: ["eye", 0.8], EyeRSmile: ["eye", 0.8], EyeOpen: ["eye", 0.2],
    BrowLY: ["brow", 0.25], BrowRY: ["brow", 0.25], BrowLAngle: ["brow", 0.15], BrowRAngle: ["brow", 0.15],
    Cheek: ["cheek", 0.18],
  },
  shy: {
    Cheek: ["cheek", 1], MouthForm: ["mouth", 0.3], MouthCornerL: ["mouth", 0.12], MouthCornerR: ["mouth", 0.05],
    EyeLSquint: ["eye", 0.3], EyeRSquint: ["eye", 0.3], EyeOpen: ["eye", 0.12],
    BrowLAngle: ["brow", 0.45], BrowRAngle: ["brow", 0.45], BrowLY: ["brow", 0.1], BrowRY: ["brow", 0.1],
  },
  cross: {
    MouthForm: ["mouth", -0.45], MouthCornerL: ["mouth", -0.25], MouthCornerR: ["mouth", -0.05],
    BrowLY: ["brow", -0.7], BrowRY: ["brow", -0.6], BrowLAngle: ["brow", -0.75], BrowRAngle: ["brow", -0.7],
    EyeLForm: ["eye", 0.5], EyeRForm: ["eye", 0.5], EyeLSquint: ["eye", 0.12], EyeRSquint: ["eye", 0.12],
    EyeOpen: ["eye", 0.08], Cheek: ["cheek", 0.22],
  },
  sad: {
    MouthForm: ["mouth", -0.7], MouthCornerL: ["mouth", -0.2], MouthCornerR: ["mouth", -0.2],
    BrowLY: ["brow", -0.4], BrowRY: ["brow", -0.4], BrowLAngle: ["brow", 0.85], BrowRAngle: ["brow", 0.85],
    BrowLForm: ["brow", 0.35], BrowRForm: ["brow", 0.35], EyeLForm: ["eye", -0.7], EyeRForm: ["eye", -0.7],
    EyeOpen: ["eye", 0.15], Gloom: ["cheek", 0.35],
  },
  surprise: {
    BrowLY: ["brow", 0.8], BrowRY: ["brow", 0.75], BrowLAngle: ["brow", 0.3], BrowRAngle: ["brow", 0.3],
    EyeLSquint: ["eye", -0.2], EyeRSquint: ["eye", -0.2], MouthOpenY: ["mouth", 0.45], O: ["mouth", 0.4],
  },
  think: {
    BrowLY: ["brow", 0.32], BrowRY: ["brow", -0.18], BrowLAngle: ["brow", -0.15], BrowRAngle: ["brow", 0.2],
    EyeLSquint: ["eye", 0.22], EyeRSquint: ["eye", 0.12], MouthForm: ["mouth", -0.15], MouthX: ["mouth", 0.35],
  },
  smug: {
    MouthForm: ["mouth", 0.45], MouthCornerL: ["mouth", 0.5], MouthCornerR: ["mouth", 0.1],
    EyeLSquint: ["eye", 0.28], EyeRSquint: ["eye", 0.2], EyeOpen: ["eye", 0.14],
    BrowLY: ["brow", 0.18], BrowRY: ["brow", 0.05], BrowLAngle: ["brow", 0.15], BrowRAngle: ["brow", -0.05],
  },
  sleepy: {
    EyeOpen: ["eye", 0.55], BrowLY: ["brow", -0.25], BrowRY: ["brow", -0.25],
    BrowLAngle: ["brow", 0.25], BrowRAngle: ["brow", 0.25], EyeLSquint: ["eye", 0.15], EyeRSquint: ["eye", 0.15],
  },
};

/** Posture and gaze: degrees for angles, -1..1 for eyes. `away` takes the episode's side. */
interface Lean {
  pitch: number;
  away: number;
  roll: number;
  bodyPitch: number;
  bodyAway: number;
  eyeY: number;
  eyeAway: number;
  /** Looks back at the viewer now and then (shy, cross). */
  peeks: boolean;
}
const LEAN: Record<Feeling, Lean> = {
  joy: { pitch: 3, away: 3, roll: 5, bodyPitch: 0.8, bodyAway: 1.5, eyeY: 0.05, eyeAway: 0, peeks: false },
  shy: { pitch: -8, away: 10, roll: 4, bodyPitch: -1, bodyAway: 2.5, eyeY: -0.45, eyeAway: 0.4, peeks: true },
  cross: { pitch: 5, away: 14, roll: -3, bodyPitch: 0.5, bodyAway: 3, eyeY: 0.05, eyeAway: -0.35, peeks: true },
  sad: { pitch: -10, away: 4, roll: 3, bodyPitch: -1.5, bodyAway: 1, eyeY: -0.4, eyeAway: 0.15, peeks: false },
  surprise: { pitch: 6, away: 0, roll: 0, bodyPitch: -2, bodyAway: 0, eyeY: 0.05, eyeAway: 0, peeks: false },
  think: { pitch: 2, away: 6, roll: 6, bodyPitch: 0, bodyAway: 1, eyeY: 0.45, eyeAway: 0.5, peeks: false },
  smug: { pitch: 6, away: 5, roll: 4, bodyPitch: 0.6, bodyAway: 1.5, eyeY: -0.05, eyeAway: -0.1, peeks: false },
  sleepy: { pitch: -9, away: 2, roll: 6, bodyPitch: -1, bodyAway: 0.5, eyeY: -0.25, eyeAway: 0, peeks: false },
};

/** What a feeling drew when it started: how this time differs from the last. */
interface Episode {
  side: number;
  size: number;
  /** Per parameter side imbalance, around 1. */
  left: number;
  right: number;
  lean: number;
  drift: [number, number, number, number];
}

interface Track {
  target: number;
  /** Per part: value now, value it heads for, and when it may start heading there. */
  now: Record<Part, number>;
  goal: Record<Part, number>;
  due: Record<Part, number>;
  next: Record<Part, number>;
  episode: Episode;
}

/** A critically damped follower; keeps its velocity when the target moves. */
class Spring {
  x = 0;
  v = 0;
  step(dt: number, goal: number, w: number): number {
    const d = this.x - goal;
    const e = Math.exp(-w * dt);
    const a = this.v + w * d;
    this.x = goal + (d + a * dt) * e;
    this.v = (this.v - w * a * dt) * e;
    return this.x;
  }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const parts = <T>(make: () => T) => Object.fromEntries(PARTS.map((p) => [p, make()])) as Record<Part, T>;

export class Emotion {
  private readonly tracks = new Map<Feeling, Track>();
  private time = 0;
  private readonly head = { pitch: new Spring(), yaw: new Spring(), roll: new Spring(), bodyPitch: new Spring(), bodyYaw: new Spring(), eyeX: new Spring(), eyeY: new Spring() };
  /** Speech accents: a nod and a brow lift that ring down. */
  private readonly nod = { x: 0, v: 0 };
  private readonly lift = { x: 0, v: 0 };
  private slowVoice = 0;
  private lastAccent = -1;
  private voicedFor = 0;
  private quietFor = 0;
  private peekAt = 0;
  private peekUntil = -1;
  private face: Record<string, number> = {};

  constructor(private readonly random: () => number = Math.random) {
    for (const feeling of FEELINGS) {
      this.tracks.set(feeling, {
        target: 0,
        now: parts(() => 0),
        goal: parts(() => 0),
        due: parts(() => 0),
        next: parts(() => 0),
        episode: this.draw(),
      });
    }
  }

  private between(a: number, b: number): number {
    return a + (b - a) * this.random();
  }

  private draw(): Episode {
    return {
      side: this.random() < 0.5 ? -1 : 1,
      size: this.between(0.82, 1.16),
      left: this.between(0.72, 1.18),
      right: this.between(0.72, 1.18),
      lean: this.between(0.65, 1.2),
      drift: [this.between(0.08, 0.23), this.between(0.17, 0.41), this.between(0, 6.3), this.between(0, 6.3)],
    };
  }

  /** Sets how strongly she feels each thing (missing ones keep their value). */
  set(feelings: Feelings): void {
    for (const [feeling, value] of Object.entries(feelings) as [Feeling, number][]) {
      const track = this.tracks.get(feeling);
      if (!track) continue;
      const target = clamp(value, 0, 1);
      if (Math.abs(target - track.target) < 1e-4) continue;
      // A feeling coming up from nothing is a new episode: its own imbalance and side.
      if (track.target < 0.02 && target >= 0.02) track.episode = this.draw();
      track.target = target;
      for (const part of PARTS) {
        const [early, late] = TIMING[part].lag;
        track.due[part] = this.time + this.between(early, late) * PACE[feeling];
        track.next[part] = target;
      }
    }
  }

  /** Every feeling at once; anything not named goes to 0. */
  setAll(feelings: Feelings): void {
    this.set(Object.fromEntries(FEELINGS.map((f) => [f, feelings[f] ?? 0])) as Feelings);
  }

  /** The same feelings again from a neutral face, with a fresh draw. */
  replay(): void {
    const held = this.targets();
    for (const track of this.tracks.values()) {
      track.target = 0;
      for (const part of PARTS) {
        track.now[part] = 0;
        track.goal[part] = 0;
        track.next[part] = 0;
      }
    }
    this.set(held);
  }

  targets(): Feelings {
    return Object.fromEntries([...this.tracks].map(([f, t]) => [f, t.target])) as Feelings;
  }

  /** How strongly each part shows each feeling right now (for a readout). */
  shown(): Record<Feeling, number> {
    return Object.fromEntries([...this.tracks].map(([f, t]) => [f, Math.max(t.now.brow, t.now.mouth, t.now.eye)])) as Record<Feeling, number>;
  }

  /** `voice`: her speech level now, 0..1 (0 when silent). */
  update(dt: number, voice = 0): void {
    this.time += dt;
    const t = this.time;
    let arousal = 0.5;
    let weight = 0.5;
    for (const [feeling, track] of this.tracks) {
      for (const part of PARTS) {
        if (t >= track.due[part]) track.goal[part] = track.next[part];
        const goal = track.goal[part];
        const tau = (goal > track.now[part] ? TIMING[part].rise : TIMING[part].fall) * PACE[feeling];
        track.now[part] += (goal - track.now[part]) * (1 - Math.exp(-dt / tau));
      }
      arousal += AROUSAL[feeling] * track.now.head;
      weight += track.now.head;
    }
    arousal /= weight;
    this.accents(dt, voice, arousal);
    this.compose();
  }

  private sway(track: Track): number {
    const [a, b, p, q] = track.episode.drift;
    return 1 + 0.07 * Math.sin(2 * Math.PI * a * this.time + p) + 0.05 * Math.sin(2 * Math.PI * b * this.time + q);
  }

  private accents(dt: number, voice: number, arousal: number): void {
    const t = this.time;
    this.slowVoice += (voice - this.slowVoice) * (1 - Math.exp(-dt / 0.35));
    const energy = 0.35 + 1.1 * arousal;
    // A syllable that rises well above the running level is a stress: brows up, head dips.
    if (voice > 0.18 && voice > this.slowVoice * 1.45 && t - this.lastAccent > 0.32) {
      this.lastAccent = t;
      const kick = energy * this.between(0.6, 1.2);
      this.lift.v += 3.2 * kick;
      if (this.random() < 0.7) this.nod.v -= 26 * kick;
    }
    if (voice > 0.05) {
      this.voicedFor += dt;
      this.quietFor = 0;
    } else {
      this.quietFor += dt;
      // The end of a phrase settles with a small nod.
      if (this.quietFor > 0.28 && this.quietFor - dt <= 0.28 && this.voicedFor > 0.8) {
        this.nod.v -= 18 * energy * this.between(0.6, 1.1);
      }
      if (this.quietFor > 0.28) this.voicedFor = 0;
    }
    for (const [ring, k] of [[this.nod, 60], [this.lift, 70]] as const) {
      ring.v += (-k * ring.x - 2 * Math.sqrt(k) * 0.55 * ring.v) * dt;
      ring.x += ring.v * dt;
    }
  }

  private compose(): void {
    const face: Record<string, number> = {};
    const add = (name: string, value: number) => {
      face[name] = (face[name] ?? 0) + value;
    };
    for (const [feeling, track] of this.tracks) {
      const ep = track.episode;
      const live = this.sway(track) * ep.size;
      for (const [name, [part, amount]] of Object.entries(FACE[feeling])) {
        const level = track.now[part] * live * (name === "Cheek" ? STRENGTH.blush : STRENGTH.face);
        if (level < 1e-4) continue;
        const own = sideOf(name);
        const side = own === "L" ? ep.left : own === "R" ? ep.right : 1;
        // Smirk-like asymmetries swap sides with the episode, so they are not always on the left.
        const swapped = ep.side < 0 ? mirror(name) : name;
        add(swapped, amount * level * side * (name === "MouthX" ? ep.side : 1));
      }
    }
    // Several feelings at once must not push a parameter past what the face can do.
    for (const name of Object.keys(face)) face[name] = softClip(face[name]!);
    face.BrowLY = (face.BrowLY ?? 0) + 0.22 * this.lift.x;
    face.BrowRY = (face.BrowRY ?? 0) + 0.2 * this.lift.x;
    this.face = face;
  }

  /** Adds her head, body and gaze to a pose the idle layer has already written. */
  pose(pose: Pose, dt: number): void {
    let pitch = 0, yaw = 0, roll = 0, bodyPitch = 0, bodyYaw = 0, eyeX = 0, eyeY = 0, peeky = 0;
    for (const [feeling, track] of this.tracks) {
      const lean = LEAN[feeling];
      const ep = track.episode;
      let level = track.now.head * ep.lean * this.sway(track);
      level *= STRENGTH.posture;
      pitch += lean.pitch * level;
      yaw += lean.away * ep.side * level;
      roll += lean.roll * ep.side * level;
      bodyPitch += lean.bodyPitch * level;
      bodyYaw += lean.bodyAway * ep.side * level;
      eyeY += lean.eyeY * track.now.eye * STRENGTH.gaze;
      eyeX += lean.eyeAway * ep.side * track.now.eye * STRENGTH.gaze;
      if (lean.peeks) peeky = Math.max(peeky, track.now.head);
    }
    // Shy or cross: every few seconds a quick look back at the viewer.
    const t = this.time;
    if (peeky > 0.25) {
      if (t > this.peekAt && t > this.peekUntil) {
        this.peekUntil = t + this.between(0.45, 0.9);
        this.peekAt = this.peekUntil + this.between(1.4, 3.8);
      }
    } else {
      this.peekAt = t + this.between(0.6, 1.5);
    }
    if (t < this.peekUntil) {
      eyeX *= 0.15;
      eyeY *= 0.35;
      yaw *= 0.75;
    }
    const h = this.head;
    pose.headPitch += h.pitch.step(dt, pitch, 7) + this.nod.x;
    pose.headYaw += h.yaw.step(dt, yaw, 6);
    pose.headRoll += h.roll.step(dt, roll, 5.5);
    pose.bodyPitch += h.bodyPitch.step(dt, bodyPitch, 4);
    pose.bodyYaw += h.bodyYaw.step(dt, bodyYaw, 3.5);
    pose.eyeX += h.eyeX.step(dt, clamp(eyeX, -0.9, 0.9), 14);
    pose.eyeY += h.eyeY.step(dt, clamp(eyeY, -0.9, 0.9), 14);
  }

  /**
   * Writes the face on top of what the other layers wrote this frame. Call after them.
   * `speaking`: lip sync owns the mouth opening, so mouth shapes are held back a little.
   */
  apply(read: (name: string) => number, write: (name: string, value: number) => void, speaking: boolean): void {
    for (const [name, delta] of Object.entries(this.face)) {
      if (name === "Cheek") continue; // see blush()
      if (name === "EyeOpen") {
        const keep = 1 - clamp(delta, 0, 0.9);
        write("EyeLOpen", read("EyeLOpen") * keep);
        write("EyeROpen", read("EyeROpen") * keep);
        continue;
      }
      if (speaking && (name === "MouthOpenY" || name === "O")) continue;
      const scale = speaking && name.startsWith("Mouth") ? 0.65 : 1;
      write(name, read(name) + delta * scale);
    }
  }

  /** The blush, written before the face layer reads it for its paint. */
  blush(): number {
    return clamp(this.face.Cheek ?? 0, 0, 1);
  }

  /** Current face deltas, for tests and the readout. */
  deltas(): Record<string, number> {
    return { ...this.face };
  }
}

/** Linear up to 0.8, then eases into 1: strong feelings read strong, mixes do not break. */
function softClip(x: number): number {
  const a = Math.abs(x);
  return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
}

function sideOf(name: string): "L" | "R" | null {
  if (/^(Brow|Eye)L/.test(name) || name === "MouthCornerL") return "L";
  if (/^(Brow|Eye)R/.test(name) || name === "MouthCornerR") return "R";
  return null;
}

function mirror(name: string): string {
  const side = sideOf(name);
  if (side === null) return name;
  const other = side === "L" ? "R" : "L";
  return name === `MouthCorner${side}` ? `MouthCorner${other}` : name.replace(/^(Brow|Eye)[LR]/, `$1${other}`);
}
