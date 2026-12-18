import { clamp, type Pose } from "./pose";

export const durations = { wave: 3.25, bow: 1.8, shake: 1.65 };
export type Gesture = keyof typeof durations;

function ease(t: number) {
  const x = clamp(t, 0, 1);
  return x*x*x * (10 + x * (6*x - 15));
}

// Sample elapsed seconds directly. Pausing and frame drops never advance
// an independent oscillator, and the speech layer retains the mouth.
export function applyGesture(pose: Pose, kind: Gesture, t: number): void {
  if (t <= 0 || t >= durations[kind]) return;
  const pulse = (start: number, up: number, down: number, end: number) =>
    ease((t - start)/(up - start)) * ease((end - t)/(end - down));
  // Ease out idle glances (or a test turn) so their angles cannot
  // stack with a deliberate motion past the authored head limits.
  const mix = pulse(0, 0.32, durations[kind]-0.32, durations[kind]);
  pose.headYaw *= 1-mix;
  pose.headPitch *= 1-0.87*mix;
  pose.headRoll *= 1-mix;
  pose.bodyYaw *= 1-mix;
  pose.bodyRoll *= 1-mix;
  pose.eyeX *= 1-0.87*mix;
  pose.eyeY *= 1-0.87*mix;
  if (kind === "wave") {
    const lift = pulse(0.04, 0.98, 2.32, 3.23);
    const turn = pulse(0.2, 1.04, 2.19, 3.13);
    const arc = pulse(0.67, 1.04, 2, 2.58) * (1 - 0.21*ease((t - 1.48)/0.7));
    const phase = (t - 1.02)*8.35;
    if (lift > 0) pose.wave = {
      lift, swing: arc * Math.sin(phase), wrist: arc * Math.sin(phase - 0.64),
    };
    pose.headRoll += 7*turn - 1.15*arc*Math.sin(phase - 1.2);
    pose.headYaw -= 9*turn;
    pose.headPitch += 3*turn - 5*pulse(0.1, 0.48, 0.49, 0.88);
    pose.bodyRoll += 2.8*turn;
    pose.eyeX += 0.24*turn;
    pose.eyeOpen *= 1 - 0.11*turn;
  } else if (kind === "bow") {
    const bow = pulse(0, 0.65, 0.82, 1.61);
    pose.headPitch -= 19*bow - 2*pulse(1.15, 1.47, 1.48, 1.8);
    pose.bodyPitch -= 9*pulse(0.09, 0.75, 0.93, 1.77);
    pose.eyeOpen *= 1 - pulse(0.28, 0.49, 0.79, 1.13);
    pose.lidOffset *= pose.eyeOpen;
  } else {
    const swing = (delay: number) => pulse(delay, 0.3 + delay, 0.94, 1.65) *
      Math.sin((t - delay)*7.4) * (1 - 0.34*t);
    pose.headYaw += 24*swing(0);
    pose.bodyYaw += 5*swing(0.095);
    pose.headRoll += 3.8*swing(0.08);
    pose.eyeX -= 0.42*swing(0);
  }
}
