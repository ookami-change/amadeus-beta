import { clamp, damp, VOWELS, type Pose } from "./pose";

/**
 * Procedural idle. There is no clip, and every cycle re-rolls its period,
 * so a minute of watching has no loop point to catch.
 *
 * Layers, all additive: breath, a slow body sway, weight shifts, head drift,
 * blinks, and every few seconds one small gesture (tilt, glance away, nod).
 * R4 (2026-12-05): the first version moved too little to see on a laptop.
 */
export class Idle {
  private breathPhase = 0;
  private breathPeriod = 3.6;
  private swayPhase = Math.random();
  private swayPeriod = 9;
  private blinkAge = -(1.5 + Math.random() * 2);
  private blinkSpeed = 1;
  private blinkLead = 1;
  private secondBlink = false;
  private phraseStart?: number;
  private lastVoiced?: number;
  private shiftIn = 4 + Math.random() * 4;
  private shiftFrom = 0;
  private shiftTo = 0;
  private shiftNow = 0;
  private shiftBlend = 1;
  private headYaw = 0;
  private headPitch = 0;
  private headRoll = 0;
  private headYawTarget = 0;
  private headPitchTarget = 0;
  private headRollTarget = 0;
  private headIn = 1.2;
  private gestureIn = 3 + Math.random() * 3;
  private gesture: Gesture | null = null;
  private lastGesture: GestureKind | null = null;

  update(pose: Pose, delta: number, audioTime?: number): void {
    this.breath(pose, delta);
    this.sway(pose, delta);
    this.shift(pose, delta);
    this.head(pose, delta);
    this.gestures(pose, delta);
    this.phraseBreak(pose, audioTime);
    this.blink(pose, delta);
  }

  private breath(pose: Pose, delta: number): void {
    this.breathPhase += delta / this.breathPeriod;
    if (this.breathPhase >= 1) {
      this.breathPhase -= 1;
      this.breathPeriod = 3.3 + Math.random() * 0.9;
    }
    const inhale = Math.sin(this.breathPhase * Math.PI * 2) * 0.5 + 0.5;
    pose.breath = inhale;
    pose.bodyPitch += 1.5 * inhale;
    pose.headPitch += 1.0 * inhale;
  }

  /** A slow side-to-side sway of the upper body, re-timed every cycle. */
  private sway(pose: Pose, delta: number): void {
    this.swayPhase += delta / this.swayPeriod;
    if (this.swayPhase >= 1) {
      this.swayPhase -= 1;
      this.swayPeriod = 7 + Math.random() * 5;
    }
    const wave = Math.sin(this.swayPhase * Math.PI * 2);
    pose.bodyYaw += 2.5 * wave;
    pose.bodyRoll += 1.2 * wave;
    pose.headRoll -= 0.6 * wave;
  }

  /** Weight shift: the body leans to one side and settles, every 5–12 s. */
  private shift(pose: Pose, delta: number): void {
    this.shiftIn -= delta;
    if (this.shiftIn <= 0) {
      this.shiftFrom = this.shiftNow;
      const side = this.shiftNow > 0 ? -1 : 1;
      this.shiftTo = side * (2 + Math.random() * 3.5);
      this.shiftBlend = 0;
      this.shiftIn = 5 + Math.random() * 7;
    }
    this.shiftBlend = Math.min(1, this.shiftBlend + delta / 1.6);
    const eased = smooth(this.shiftBlend);
    this.shiftNow = this.shiftFrom + (this.shiftTo - this.shiftFrom) * eased;
    pose.bodyRoll += this.shiftNow;
    pose.headRoll -= this.shiftNow * 0.35;
    pose.bodyYaw += this.shiftNow * 0.4;
  }

  /** Head drift so she is never still: a few degrees, re-aimed every 1–3 s. */
  private head(pose: Pose, delta: number): void {
    this.headIn -= delta;
    if (this.headIn <= 0) {
      this.headYawTarget = (Math.random() * 2 - 1) * 4;
      this.headPitchTarget = (Math.random() * 2 - 1) * 3;
      this.headRollTarget = (Math.random() * 2 - 1) * 2;
      this.headIn = 1 + Math.random() * 2;
    }
    this.headYaw = damp(this.headYaw, this.headYawTarget, 0.8, delta);
    this.headPitch = damp(this.headPitch, this.headPitchTarget, 0.8, delta);
    this.headRoll = damp(this.headRoll, this.headRollTarget, 0.9, delta);
    pose.headYaw += this.headYaw;
    pose.headPitch += this.headPitch;
    pose.headRoll += this.headRoll;
  }

  /** One gesture at a time, every 4–9 s, never the same kind twice running. */
  private gestures(pose: Pose, delta: number): void {
    if (this.gesture) {
      this.gesture.age += delta;
      const g = this.gesture;
      const amount = envelope(g.age, g.attack, g.hold, g.release);
      if (g.kind === "tilt") {
        pose.headRoll += g.side * 9 * amount;
        pose.headYaw += g.side * 2 * amount;
      } else if (g.kind === "glance") {
        pose.eyeX += g.side * 0.7 * amount;
        pose.eyeY += g.lift * 0.4 * amount;
        pose.headYaw += g.side * 7 * amount;
        pose.headPitch += g.lift * 3 * amount;
      } else {
        // A nod: the envelope is short, so the head dips and comes straight back up.
        pose.headPitch -= 6 * amount;
      }
      if (g.age >= g.attack + g.hold + g.release) {
        // Glancing back is a natural moment to blink.
        if (g.kind === "glance" && !this.secondBlink && this.blinkAge < -0.05)
          this.blinkAge = -0.05;
        this.gesture = null;
      }
      return;
    }
    this.gestureIn -= delta;
    if (this.gestureIn > 0) return;
    const kinds: GestureKind[] = (["tilt", "glance", "nod"] as const).filter((k) => k !== this.lastGesture);
    const kind = kinds[Math.floor(Math.random() * kinds.length)] ?? "tilt";
    this.lastGesture = kind;
    this.gestureIn = 4 + Math.random() * 5;
    const side = Math.random() < 0.5 ? -1 : 1;
    const lift = Math.random() < 0.6 ? -1 : 0.5;
    if (kind === "tilt") this.gesture = { kind, side, lift, age: 0, attack: 0.7, hold: 1.2 + Math.random() * 1.5, release: 0.9 };
    else if (kind === "glance") this.gesture = { kind, side, lift, age: 0, attack: 0.25, hold: 0.8 + Math.random() * 1.2, release: 0.5 };
    else this.gesture = { kind, side, lift, age: 0, attack: 0.35, hold: 0.1, release: 0.45 };
  }

  /** Nudge a blink that's already due onto a phrase break. Don't trigger
   * extra blinks on consonants, seeks, or each tiny gap between words. */
  private phraseBreak(pose: Pose, time?: number): void {
    if (time === undefined || (this.lastVoiced !== undefined &&
        (time < this.lastVoiced || time - this.lastVoiced > 0.25))) {
      this.phraseStart = this.lastVoiced = undefined;
    }
    if (time === undefined) return;
    if (VOWELS.some(k => pose.vowels[k] > 0.08)) {
      this.phraseStart ??= time;
      this.lastVoiced = time;
    } else if (this.lastVoiced !== undefined && time - this.lastVoiced >= 0.09) {
      if (this.phraseStart !== undefined && this.lastVoiced - this.phraseStart > 0.35 &&
          this.blinkAge > -0.72 && this.blinkAge < 0 && !this.secondBlink) this.blinkAge = 0;
      this.phraseStart = this.lastVoiced = undefined;
    }
  }

  private blink(pose: Pose, delta: number): void {
    // A single clock crosses attack, hold and release without losing
    // the fraction of a frame left over at each boundary.
    this.blinkAge += delta;
    if (this.blinkAge < 0) return;
    const age = this.blinkAge * this.blinkSpeed;
    const { eyeOpen, lidOffset } = blinkAt(age);
    pose.eyeOpen = Math.min(pose.eyeOpen, eyeOpen);
    pose.lidOffset = this.blinkLead * lidOffset;
    if (age < BLINK_DURATION) return;
    this.secondBlink = !this.secondBlink && Math.random() < 0.11;
    this.blinkAge -= BLINK_DURATION / this.blinkSpeed;
    this.blinkAge -= this.secondBlink ? 0.10 + Math.random() * 0.06 : 2.25 + Math.random() * 3.8;
    this.blinkLead = Math.random() < 0.5 ? 1 : -1;
    this.blinkSpeed = this.secondBlink ? 1.16 : 0.93 + Math.random() * 0.16;
  }
}

const CLOSE = 0.092, HOLD = 0.055, OPEN = 0.16, LAG = 0.006;
export const BLINK_DURATION = CLOSE + HOLD + OPEN + LAG;

/** Quick downstroke, a short seal and a slower, soft landing on reopening. */
export function blinkAt(seconds: number) {
  function lid(t: number) {
    if (t < CLOSE) return 1 - smooth(t / CLOSE);
    const up = clamp((t - CLOSE - HOLD) / OPEN, 0, 1);
    return smooth(up * (1.45 - 0.45 * up));
  }
  const a = lid(seconds), b = lid(seconds - LAG);
  return { eyeOpen: (a + b) / 2, lidOffset: (a - b) / 2 };
}

type GestureKind = "tilt" | "glance" | "nod";

interface Gesture {
  kind: GestureKind;
  /** -1 or 1: which way she tilts or looks. */
  side: number;
  /** Glance up (+) or down (-). */
  lift: number;
  age: number;
  attack: number;
  hold: number;
  release: number;
}

function smooth(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 0 → 1 over `attack`, 1 for `hold`, back to 0 over `release`, eased at both ends. */
function envelope(age: number, attack: number, hold: number, release: number): number {
  if (age < attack) return smooth(age / attack);
  if (age < attack + hold) return 1;
  return 1 - smooth((age - attack - hold) / release);
}
