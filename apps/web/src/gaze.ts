import { clamp, damp, type Pose } from "./pose";

export type Attention = "idle" | "listening" | "thinking" | "speaking" | "interrupted";

/**
 * Eyes take the target immediately, within a small cone. The head follows
 * later and never as far, and the body only a little, so nothing snaps.
 *
 * Two sources of target: the pointer (the demo), or the conversation (M1-5).
 * In conversation the user is straight ahead. She looks at them while
 * listening and speaking, with a short glance aside every few seconds, since a
 * fixed stare is not natural (B2); she looks away and up while thinking (B6).
 */
export class Gaze {
  private x = 0;
  private y = 0;
  private eyeX = 0;
  private eyeY = 0;
  private headX = 0;
  private headY = 0;
  private saccadeX = 0;
  private saccadeY = 0;
  private saccadeIn = 0.4;
  private originX = 0.5;
  private originY = 0.5;
  private talking = false;
  private attention: Attention = "idle";
  private glanceIn = 3 + Math.random() * 3;
  private glanceLeft = 0;
  private glanceX = 0;
  private glanceY = 0;
  private thinkSide = 1;
  /** Seconds left of the "about to speak" cue: eyes back on the user, a breath in, chin up. */
  private cueLeft = 0;

  /**
   * Where her eyes are on screen, as fractions of the viewport (0,0 = top left).
   * A pointer there is straight ahead; with knee-up framing that is near the top.
   */
  setOrigin(x: number, y: number): void {
    this.originX = x;
    this.originY = y;
  }

  /** Pointer in page pixels. Half the width sideways, or 40% of the height up or down, is full deflection. */
  pointer(clientX: number, clientY: number): void {
    if (this.talking) return;
    this.x = clamp((clientX - this.originX * window.innerWidth) / (0.5 * window.innerWidth), -1, 1);
    this.y = clamp(-(clientY - this.originY * window.innerHeight) / (0.4 * window.innerHeight), -1, 1);
  }

  /** Conversation mode: the pointer no longer steers her. */
  converse(on: boolean): void {
    this.talking = on;
    if (on) this.setAttention("idle");
    else this.cueLeft = 0;
  }

  get state(): Attention {
    return this.talking ? this.attention : "idle";
  }

  get preparing(): boolean {
    return this.talking && this.cueLeft > 0;
  }

  /** Rigs with their own eye motion only need the director's explicit cues. */
  get directing(): boolean {
    return this.talking && (this.cueLeft > 0 || this.attention === "thinking" || this.attention === "interrupted");
  }

  setAttention(attention: Attention): void {
    if (attention === "thinking" && this.attention !== "thinking") this.thinkSide = Math.random() < 0.5 ? -1 : 1;
    if (attention === "interrupted" || attention === "listening") this.glanceLeft = 0;
    if (attention === "interrupted") this.cueLeft = 0;
    this.attention = attention;
  }

  /** T2: the user has finished; she is about to answer. */
  cue(): void {
    this.cueLeft = 0.45;
    this.glanceLeft = 0;
  }

  update(pose: Pose, delta: number, cuesOnly = false): void {
    if (cuesOnly && !this.directing) {
      this.x = this.y = 0;
    } else if (this.talking) {
      this.converseTarget(delta);
    }
    if (!cuesOnly) this.saccadeIn -= delta;
    if (!cuesOnly && this.saccadeIn <= 0) {
      this.saccadeX = (Math.random() * 2 - 1) * 0.12;
      this.saccadeY = (Math.random() * 2 - 1) * 0.08;
      this.saccadeIn = 0.45 + Math.random() * 0.9;
    }
    const quick = this.cueLeft > 0 ? 0.03 : 0.05;
    this.eyeX = damp(this.eyeX, this.x + this.saccadeX, quick, delta);
    this.eyeY = damp(this.eyeY, this.y + this.saccadeY, quick, delta);
    this.headX = damp(this.headX, this.x, 0.18, delta);
    this.headY = damp(this.headY, this.y, 0.2, delta);
    pose.eyeX += clamp(this.eyeX, -1, 1);
    pose.eyeY += clamp(this.eyeY, -1, 1);
    pose.headYaw += this.headX * 22;
    pose.headPitch += this.headY * 14;
    pose.bodyYaw += this.headX * 4;
    pose.bodyPitch += this.headY * 2;
    if (this.cueLeft > 0) {
      // A small intake of breath with the chin lifting, fading out over the cue.
      const k = Math.sin((1 - this.cueLeft / 0.45) * Math.PI);
      pose.breath = Math.max(pose.breath, k);
      pose.headPitch += 3 * k;
      if (!cuesOnly) pose.eyeOpen = Math.max(pose.eyeOpen, 1);
      this.cueLeft -= delta;
    }
  }

  private converseTarget(delta: number): void {
    if (this.attention === "thinking" && this.cueLeft <= 0) {
      this.x = 0.55 * this.thinkSide;
      this.y = 0.45;
      return;
    }
    if (this.cueLeft > 0 || this.attention === "interrupted") {
      this.x = 0;
      this.y = 0;
      return;
    }
    if (this.glanceLeft > 0) {
      this.glanceLeft -= delta;
      this.x = this.glanceX;
      this.y = this.glanceY;
      return;
    }
    this.x = 0;
    this.y = 0;
    this.glanceIn -= delta;
    if (this.glanceIn <= 0) {
      // Idle glances wander further; while listening or speaking they are brief and small.
      const engaged = this.attention === "listening" || this.attention === "speaking";
      this.glanceX = (Math.random() < 0.5 ? -1 : 1) * (engaged ? 0.25 + Math.random() * 0.2 : 0.4 + Math.random() * 0.4);
      this.glanceY = (Math.random() * 2 - 1) * (engaged ? 0.15 : 0.3) - 0.1;
      this.glanceLeft = engaged ? 0.5 + Math.random() * 0.6 : 1 + Math.random() * 1.5;
      this.glanceIn = engaged ? 4 + Math.random() * 4 : 3 + Math.random() * 4;
    }
  }
}
