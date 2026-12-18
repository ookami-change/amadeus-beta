/**
 * What the animation layers write each frame. It names motions, not a
 * particular rig, so the layers do not care which renderer draws her.
 * Every frame starts from `neutralPose()`; each layer adds its part.
 */

export const VOWELS = ["aa", "ih", "ou", "ee", "oh"] as const;
export type Vowel = (typeof VOWELS)[number];

export interface Wave {
  lift: number;
  swing: number;
  wrist: number;
}

export interface Pose {
  /** One-shot greeting, absent while holding the resting pose. */
  wave?: Wave;
  /** Head turn in degrees: yaw (+ = her left on screen), pitch (+ = up), roll. */
  headYaw: number;
  headPitch: number;
  headRoll: number;
  /** Upper-body turn in degrees, same axes as the head. */
  bodyYaw: number;
  bodyPitch: number;
  bodyRoll: number;
  /** Eyeball direction, -1..1 on each axis. */
  eyeX: number;
  eyeY: number;
  /** Eyelids, 1 = open, 0 = closed. */
  eyeOpen: number;
  /** Signed half-difference in lid openness during a blink. */
  lidOffset: number;
  /** Breath cycle, 0 = exhaled, 1 = inhaled. */
  breath: number;
  /** Mouth shape weights, 0..1. */
  vowels: Record<Vowel, number>;
}

export function neutralPose(): Pose {
  return {
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    bodyYaw: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    eyeX: 0,
    eyeY: 0,
    eyeOpen: 1,
    lidOffset: 0,
    breath: 0,
    vowels: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 },
  };
}

export function damp(current: number, target: number, tau: number, delta: number): number {
  const gain = 1 - Math.exp(-delta / Math.max(0.001, tau));
  return current + (target - current) * gain;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
