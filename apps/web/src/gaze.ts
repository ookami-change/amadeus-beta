import { clamp, damp, type Pose } from "./pose";

/**
 * Eyes take the pointer immediately, within a small cone. The head follows
 * later and never as far, and the body only a little, so nothing snaps.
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

  /** Pointer in page pixels. Screen centre is straight ahead. */
  pointer(clientX: number, clientY: number): void {
    this.x = clamp((clientX / window.innerWidth) * 2 - 1, -1, 1);
    this.y = clamp(-((clientY / window.innerHeight) * 2 - 1), -1, 1);
  }

  update(pose: Pose, delta: number): void {
    this.saccadeIn -= delta;
    if (this.saccadeIn <= 0) {
      this.saccadeX = (Math.random() * 2 - 1) * 0.12;
      this.saccadeY = (Math.random() * 2 - 1) * 0.08;
      this.saccadeIn = 0.45 + Math.random() * 0.9;
    }
    this.eyeX = damp(this.eyeX, this.x + this.saccadeX, 0.05, delta);
    this.eyeY = damp(this.eyeY, this.y + this.saccadeY, 0.05, delta);
    this.headX = damp(this.headX, this.x, 0.18, delta);
    this.headY = damp(this.headY, this.y, 0.2, delta);
    pose.eyeX += clamp(this.eyeX, -1, 1);
    pose.eyeY += clamp(this.eyeY, -1, 1);
    pose.headYaw += this.headX * 22;
    pose.headPitch += this.headY * 14;
    pose.bodyYaw += this.headX * 4;
    pose.bodyPitch += this.headY * 2;
  }
}
