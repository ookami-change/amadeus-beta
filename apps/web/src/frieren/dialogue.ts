import { clamp, damp, type Pose } from "../pose";
import type { Gaze } from "../gaze";
import { clips, controls, fill, sample, type Signature } from "./reactions";

// Only final, user-side lines can request one of these short reactions.
// Keep a gesture and its age, never a copy of the transcript.
export function cueFor(line: string): Signature | undefined {
  if (/(?:不许|别再?|不准|禁止|不能)(?:你|再)?(?:开.{0,3}宝箱|买|进去|入内)|退掉|退货|出禁|返品/.test(line)) return "dejected";
  if (/迎战|准备战斗|魔族来了|复制体|複製体/.test(line)) return "focus";
  if (/(?:你|芙莉莲|さすが|フリーレン).{0,5}(?:真厉害|真棒|太厉害|做得好|好厉害|真了不起|すごい|偉い)|不愧是(?:你|芙莉莲)|さすがフリーレン/.test(line)) return "proud";
  if (/宝箱|魔[导道]书|魔導書|(?:新|有趣|奇怪|没见过)的?魔法|教你.{0,6}魔法|魔法を教え/.test(line)) return "curious";
}

// Head and eyes follow the shared pointer / conversation target. Frieren
// holds eye contact, with just a small head tilt as she listens.
export class Dialogue {
  private t = 0;
  private blink = -2.45;
  private listen = 0;
  private think = 0;
  private cue?: Signature;
  private age = 0;
  private previousClock?: number;
  private cancel = 0;
  private speaking = 0;

  heard(text: string) {
    const cue = cueFor(text);
    if (cue) {
      this.cue = cue;
      this.age = this.cancel = 0;
    } else this.release();
  }

  release() {
    if (this.cue && !this.cancel) this.cancel = .16;
  }

  update(p: Pose, dt: number, gaze: Gaze, clock?: number) {
    const elapsed = clock === undefined || this.previousClock === undefined
      ? dt : clamp(clock - this.previousClock, 0, .12);
    this.previousClock = clock;
    this.t += elapsed;
    const state = gaze.state;
    if (state === "interrupted") this.release();
    const listening = state === "listening", thinking = state === "thinking" && !gaze.preparing;
    this.listen = damp(this.listen, +listening, .28, dt);
    this.think = damp(this.think, +thinking, .25, dt);
    this.blink += elapsed;
    if (this.blink > .28) this.blink = -2.8 - Math.random() * 3;
    const breathe = Math.sin(this.t * 1.48);
    p.breath = .48 + .34 * breathe;
    gaze.update(p, dt);
    this.speaking = damp(this.speaking, state === "speaking" ? 1 : 0, .14, elapsed);
    const beat = this.speaking * Math.sin(3.1 * this.t) * Math.cos(1.69 * this.t);
    const f = controls({
      yaw: .82 * p.headYaw + 1.4 * Math.sin(this.t * .82), pitch: .81 * p.headPitch + 1.1 * breathe + 2 * beat,
      roll: 1.8 * Math.sin(this.t * .62) + 3 * this.listen - 2 * this.think,
      body: p.bodyYaw, tilt: .68 * Math.sin(this.t * .62), lean: 2.7 * this.listen + .5 * breathe,
      x: .82 * p.eyeX, y: .84 * p.eyeY, open: 1.065 + .072 * this.listen + .018 * breathe,
      ears: 3.5 * this.listen - 2.4 * this.think + .8 * breathe + 1.6 * beat,
      brow: .14 * this.listen + .09 * this.think + .04 * beat, smile: .09 * this.listen,
    }, this.blink);
    if (!this.cue) return f;
    this.age += elapsed;
    const duration = clips[this.cue].seconds;
    const weight = fill(this.age, 0, .23) * (1 - fill(this.age, duration - .42, duration))
      * (this.cancel ? fill(this.cancel, 0, .16) : 1);
    const accent = sample(this.cue, this.age);
    for (const key of Object.keys(f) as Array<keyof typeof f>) f[key] += (accent[key] - f[key]) * weight;
    if (this.cancel > 0) {
      this.cancel = Math.max(0, this.cancel - dt);
      if (!this.cancel) this.cue = undefined;
    }
    if (this.age >= duration) this.cue = undefined;
    return f;
  }
}
