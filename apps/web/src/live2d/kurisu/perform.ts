import type { Gaze } from "../../gaze";
import type { Pose } from "../../pose";
import type { GL, Live2DAvatar } from "../avatar";
import { kurisu } from "../profile";
import { finish } from "./face";
import { LivingIdle } from "./life";
import { ConversationPose, portraitDrape } from "./portrait";

export function performanceFor(rig: Live2DAvatar, gl: GL, gaze: Gaze, metrics?: HTMLCanvasElement) {
  const idle = new LivingIdle(Math.random, true);
  const face = finish(rig, gl, kurisu.rig, metrics);
  const conversation = new ConversationPose();
  const drape = portraitDrape(rig);
  return (pose: Pose, delta: number, audioTime?: number) => {
    // Use one blink and gaze controller. Give the conversation priority while
    // thinking, preparing to speak or reacting to an interruption.
    const stance = conversation.direct(pose, delta, idle, gaze, audioTime);
    rig.apply(pose, delta, () => face(undefined, undefined, audioTime !== undefined, idle, delta, "idle", stance));
    drape(delta);
  };
}
