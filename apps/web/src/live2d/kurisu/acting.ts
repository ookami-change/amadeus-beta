/**
 * Her face for each reply, on the live page and the offline preview alike: a preset
 * reaction clip when the cue says one fits at least as well as the threshold, otherwise
 * the continuous feelings (emotion.ts). Under a clip the feelings wait, weaker, and
 * they are what her face settles into when it ends; after she stops talking they fade.
 */
import { CubismMotion } from "@framework/motion/cubismmotion";
import { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import type { Pose } from "../../pose";
import { decide, PRESETS, presetFile, type Choice, type Cue, type Preset } from "./cue";
import { Emotion, type Feelings } from "./emotion";
import type { Reaction } from "./face";

type Read = (name: string) => number;
type Write = (name: string, value: number) => void;

/** How much of the feelings shows under a clip, and after she stops talking. */
const UNDER_CLIP = 0.55;
const AFTERGLOW = 0.4;
const AFTERGLOW_S = 6;

const scaled = (feelings: Feelings, by: number): Feelings =>
  Object.fromEntries(Object.entries(feelings).map(([name, level]) => [name, level * by]));

export class Acting {
  readonly emotion: Emotion;
  reaction: Reaction | undefined;
  /** The last decision, for the debug readout. */
  last: (Choice & { confidence: number }) | undefined;
  private readonly clips = new Map<Preset, CubismMotion>();
  private feelings: Feelings = {};
  private fadeIn = -1;

  constructor(public threshold: number, random: () => number = Math.random) {
    this.emotion = new Emotion(random);
  }

  /** Fetches the clips from the model's folder. A clip that fails is simply never played. */
  async load(base: string): Promise<void> {
    await Promise.all(PRESETS.map(async (preset) => {
      try {
        const response = await fetch(base + presetFile(preset));
        if (!response.ok) return;
        const buffer = await response.arrayBuffer();
        const motion = CubismMotion.create(buffer, buffer.byteLength, undefined, undefined, true);
        if (!motion || !(motion.getDuration() > 0)) return;
        motion.setEffectIds([], []);
        this.clips.set(preset, motion);
      } catch {
        // offline or missing: feelings only
      }
    }));
  }

  has(preset: Preset): boolean {
    return this.clips.has(preset);
  }

  /** A new reply's cue: decide, then play the clip or show the feelings. */
  cue(cue: Cue): Choice {
    let choice = decide(cue, this.threshold);
    if (choice.kind === "preset" && !this.clips.has(choice.preset)) {
      choice = { kind: "feelings", feelings: choice.feelings };
    }
    this.last = { ...choice, confidence: cue.confidence };
    this.feelings = choice.feelings;
    this.fadeIn = -1;
    if (choice.kind === "preset") {
      this.play(choice.preset);
      this.emotion.setAll(scaled(choice.feelings, UNDER_CLIP));
    } else {
      this.stop();
      this.emotion.setAll(choice.feelings);
    }
    return choice;
  }

  /** Plays one clip now (the preview's buttons, or a cue). */
  play(preset: Preset): Reaction | undefined {
    const motion = this.clips.get(preset);
    if (!motion) return undefined;
    this.reaction?.entry.release();
    const entry = new CubismMotionQueueEntry();
    entry.setIsStarted(true);
    entry.setStartTime(0);
    entry.setFadeInStartTime(0);
    entry.setEndTime(motion.getDuration());
    const file = presetFile(preset);
    this.reaction = { file, name: preset, time: 0, motion, entry };
    return this.reaction;
  }

  stop(): void {
    this.reaction?.entry.release();
    this.reaction = undefined;
  }

  /** She stopped talking: the feelings linger a little, then go. */
  quiet(): void {
    this.emotion.setAll(scaled(this.feelings, AFTERGLOW));
    this.fadeIn = AFTERGLOW_S;
  }

  /** Clear everything at once (leaving the conversation). */
  calm(): void {
    this.stop();
    this.feelings = {};
    this.fadeIn = -1;
    this.emotion.setAll({});
  }

  /** Once a frame, before the pose is applied. `voice` is her speech level, 0..1. */
  update(dt: number, voice: number): void {
    const reaction = this.reaction;
    if (reaction) {
      reaction.time += dt;
      if (reaction.time >= reaction.motion.getDuration()) {
        this.stop();
        // The clip is over: the reply's feelings take its place in full.
        if (this.fadeIn < 0) this.emotion.setAll(this.feelings);
      }
    }
    if (this.fadeIn >= 0) {
      this.fadeIn -= dt;
      if (this.fadeIn < 0) {
        this.feelings = {};
        this.emotion.setAll({});
      }
    }
    this.emotion.update(dt, voice);
  }

  /** Head, body and gaze from the feelings; a clip moves those itself. */
  pose(pose: Pose, dt: number): void {
    if (!this.reaction) this.emotion.pose(pose, dt);
  }

  /** Inside rig.apply, before the face layer: the face paint reads the cheek. */
  before(read: Read, write: Write): void {
    write("Cheek", Math.max(read("Cheek"), this.emotion.blush()));
  }

  /** Inside rig.apply, after the face layer. */
  after(read: Read, write: Write, speaking: boolean): void {
    if (!this.reaction) this.emotion.apply(read, write, speaking);
  }
}

/** Her speech level from the mouth shapes the lip sync already wrote, 0..1. */
export function voiceLevel(pose: Pose): number {
  let sum = 0;
  for (const value of Object.values(pose.vowels)) sum += value;
  return Math.min(1, sum * 1.4);
}
