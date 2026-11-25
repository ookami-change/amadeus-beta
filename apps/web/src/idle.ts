import { clamp, damp, type Pose } from "./pose";

/**
 * Procedural idle. There is no clip, and every cycle re-rolls its period,
 * so a minute of watching has no loop point to catch.
 */
export class Idle {
  private breathPhase = 0;
  private breathPeriod = 3.6;
  private blinkIn = 1.5 + Math.random() * 2;
  private blinkLeft = 0;
  private blinkPhase: "wait" | "close" | "hold" | "open" = "wait";
  private wantDouble = false;
  private shiftIn = 8 + Math.random() * 6;
  private shiftFrom = 0;
  private shiftTo = 0;
  private shiftNow = 0;
  private shiftBlend = 1;
  private headYaw = 0;
  private headPitch = 0;
  private headYawTarget = 0;
  private headPitchTarget = 0;
  private headIn = 1.2;
  private eyelid = 1;

  update(pose: Pose, delta: number): void {
    this.breath(pose, delta);
    this.shift(pose, delta);
    this.head(pose, delta);
    this.blink(delta);
    pose.eyeOpen = Math.min(pose.eyeOpen, this.eyelid);
  }

  private breath(pose: Pose, delta: number): void {
    this.breathPhase += delta / this.breathPeriod;
    if (this.breathPhase >= 1) {
      this.breathPhase -= 1;
      this.breathPeriod = 3.3 + Math.random() * 0.9;
    }
    const inhale = Math.sin(this.breathPhase * Math.PI * 2) * 0.5 + 0.5;
    pose.breath = inhale;
    pose.bodyPitch += 0.6 * inhale;
    pose.headPitch += 0.4 * inhale;
  }

  /** Weight shift: the body leans to one side and settles, every 8–20 s. */
  private shift(pose: Pose, delta: number): void {
    this.shiftIn -= delta;
    if (this.shiftIn <= 0) {
      this.shiftFrom = this.shiftNow;
      this.shiftTo = (Math.random() * 2 - 1) * 3;
      this.shiftBlend = 0;
      this.shiftIn = 8 + Math.random() * 12;
    }
    this.shiftBlend = Math.min(1, this.shiftBlend + delta / 1.8);
    const eased = this.shiftBlend * this.shiftBlend * (3 - 2 * this.shiftBlend);
    this.shiftNow = this.shiftFrom + (this.shiftTo - this.shiftFrom) * eased;
    pose.bodyRoll += this.shiftNow;
    pose.headRoll -= this.shiftNow * 0.45;
    pose.bodyYaw += this.shiftNow * 0.3;
  }

  /** Small head drift so she is never perfectly still. */
  private head(pose: Pose, delta: number): void {
    this.headIn -= delta;
    if (this.headIn <= 0) {
      this.headYawTarget = (Math.random() * 2 - 1) * 1.5;
      this.headPitchTarget = (Math.random() * 2 - 1) * 1;
      this.headIn = 0.8 + Math.random() * 1.6;
    }
    this.headYaw = damp(this.headYaw, this.headYawTarget, 0.7, delta);
    this.headPitch = damp(this.headPitch, this.headPitchTarget, 0.7, delta);
    pose.headYaw += this.headYaw;
    pose.headPitch += this.headPitch;
  }

  private blink(delta: number): void {
    if (this.blinkPhase === "wait") {
      this.blinkIn -= delta;
      if (this.blinkIn <= 0) {
        this.blinkPhase = "close";
        this.blinkLeft = 0.06;
      }
      this.eyelid = 1;
      return;
    }
    this.blinkLeft -= delta;
    if (this.blinkPhase === "close") {
      this.eyelid = clamp(Math.max(0, this.blinkLeft) / 0.06, 0, 1);
      if (this.blinkLeft <= 0) {
        this.blinkPhase = "hold";
        this.blinkLeft = 0.035;
      }
      return;
    }
    if (this.blinkPhase === "hold") {
      this.eyelid = 0;
      if (this.blinkLeft <= 0) {
        this.blinkPhase = "open";
        this.blinkLeft = 0.08;
      }
      return;
    }
    this.eyelid = clamp(1 - Math.max(0, this.blinkLeft) / 0.08, 0, 1);
    if (this.blinkLeft <= 0) {
      this.blinkPhase = "wait";
      if (this.wantDouble) {
        this.wantDouble = false;
        this.blinkIn = 0.12;
      } else {
        this.wantDouble = Math.random() < 0.12;
        this.blinkIn = 2 + Math.random() * 4;
      }
    }
  }
}
