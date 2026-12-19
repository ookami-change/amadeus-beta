import type { Gaze } from "../../gaze";
import type { Pose } from "../../pose";
import type { GL, Live2DAvatar } from "../avatar";
import { kurisu } from "../profile";
import { finish } from "./face";
import { LivingIdle } from "./life";

export function performanceFor(rig: Live2DAvatar, gl: GL, gaze: Gaze, metrics?: HTMLCanvasElement) {
  const idle = new LivingIdle();
  const face = finish(rig, gl, kurisu.rig, metrics);
  return (pose: Pose, delta: number, audioTime?: number) => {
    // Use one blink and gaze controller. Give the conversation priority while
    // thinking, preparing to speak or reacting to an interruption.
    idle.update(pose, delta, audioTime, gaze.directing);
    gaze.update(pose, delta, true);
    rig.apply(pose, delta, () => face(undefined, undefined, audioTime !== undefined, idle, delta, "idle"));
  };
}
