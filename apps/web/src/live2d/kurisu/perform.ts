import { CubismFramework } from "@framework/live2dcubismframework";
import type { Gaze } from "../../gaze";
import type { Pose } from "../../pose";
import type { GL, Live2DAvatar } from "../avatar";
import { kurisu } from "../profile";
import { Acting, voiceLevel } from "./acting";
import { finish } from "./face";
import { LivingIdle } from "./life";
import { ConversationPose, portraitDrape } from "./portrait";

export function performanceFor(
  rig: Live2DAvatar, gl: GL, gaze: Gaze, acting: Acting, metrics?: HTMLCanvasElement,
) {
  const idle = new LivingIdle(Math.random, true);
  const face = finish(rig, gl, kurisu.rig, metrics);
  const conversation = new ConversationPose();
  const drape = portraitDrape(rig);
  const model = rig.getModel();
  const ids = new Map<string, ReturnType<ReturnType<typeof CubismFramework.getIdManager>["getId"]>>();
  const id = (name: string) => {
    let found = ids.get(name);
    if (!found) ids.set(name, (found = CubismFramework.getIdManager().getId("Param" + name)));
    return found;
  };
  const read = (name: string) => model.getParameterValueById(id(name));
  const write = (name: string, value: number) => model.setParameterValueById(id(name), value);
  return (pose: Pose, delta: number, audioTime?: number) => {
    const speaking = audioTime !== undefined;
    acting.update(delta, speaking ? voiceLevel(pose) : 0);
    const reaction = acting.reaction;
    let stance;
    if (reaction) {
      // A preset clip owns her head and face; idle keeps only breath and blinks.
      idle.update(pose, delta, audioTime, true, true);
      stance = conversation.apply(pose, delta, "idle", audioTime);
    } else {
      // Use one blink and gaze controller. Give the conversation priority while
      // thinking, preparing to speak or reacting to an interruption.
      stance = conversation.direct(pose, delta, idle, gaze, audioTime);
      acting.pose(pose, delta);
    }
    rig.apply(pose, delta, () => {
      acting.before(read, write);
      face(reaction, undefined, speaking, idle, delta, "idle", stance);
      acting.after(read, write, speaking);
    });
    drape(delta);
    if (metrics) {
      metrics.dataset.reaction = reaction?.name ?? "";
      metrics.dataset.emotion = JSON.stringify(acting.emotion.deltas());
    }
  };
}
