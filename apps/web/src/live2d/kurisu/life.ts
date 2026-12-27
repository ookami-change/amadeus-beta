import type { Pose } from "../../pose";
// Continuous idle. All events use elapsed seconds. Targets are chosen only at
// the end of a fixation or a weight shift. No per-frame random jitter.
const limit = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix4 = (a: number, b: number, t: number) => a + (b - a) * t;
function ease4(x: number) { const t = limit(x); return t * t * t * (10 - 15 * t + 6 * t * t); }
export const fill = (x: number, a: number, b: number) => ease4((x - a) / (b - a));
function lidProfile(age: number, c = .082, h = .034, o = .174, lag = .006, depth = 1) {
  const one = (t: number) => {
    if (t <= 0 || t >= c + h + o)
      return 1;
    if (t < c) {
      const u = t / c;
      return 1 - depth * ease4(u * (1.12 - .12 * u));
    }
    if (t < c + h)
      return 1 - depth;
    const u = (t - h - c) / o, v = 1 - (1 - u) * (1 - u);
    return 1 - depth * (1 - v * v * (3 - 2 * v));
  };
  const a = one(age - Math.max(0, lag)), b = one(age + Math.min(0, lag));
  return { eyeOpen: (a + b) * .5, lidOffset: (a - b) * .5 };
}
export const BLINK_DURATION = .300;
export const blinkAt = (t: number) => lidProfile(t);
export class Follow {
  x = 0;
  v = 0;
  // Exact critically damped integration. Stored velocity survives a change of target.
  at(t: number, goal: number, w: number) {
    const d = this.x - goal, e = Math.exp(-w * t), a = this.v + w * d;
    this.x = goal + (d + a * t) * e;
    this.v = (this.v - w * a * t) * e;
    return this.x;
  }
}
interface Blink {
  s: number;
  c: number;
  h: number;
  o: number;
  lag: number;
  depth: number;
}
export class LivingIdle {
  attention = 0;
  ease = 0;
  activity = 1;
  lift = 0;
  private time = 0;
  private breath = 0;
  private period = 3.81;
  private intake = .405;
  private depth = 1;
  private occupied = false;
  private weight = new Follow();
  private hip = 0;
  private nextShift = 4.7;
  private gaze = [0, 0];
  private old = [0, 0];
  private start = -1;
  private length = .08;
  private headTime = 0;
  private desire = [0, 0, 0];
  private lead = [0, 0, 0];
  private head = [new Follow(), new Follow(), new Follow()];
  private eyesAt = .46;
  private first = true;
  private firstLook = true;
  private nextLook: number;
  private away = false;
  private side: number;
  private brow = new Follow();
  private attend = new Follow();
  private relax = new Follow();
  private light = new Follow();
  private blinkAt: number;
  private blink: Blink | null = null;
  private lastClosed = -2;
  private double = false;
  private phrase = 0;
  private lastVoice = -2;
  private lastClock = -2;
  constructor(private readonly rand: () => number = Math.random, private readonly portrait = false) {
    this.nextLook = (portrait ? 2.12 : 1.25) + rand() * .35;
    this.side = rand() < .5 ? -1 : 1;
    this.blinkAt = 2.6 + rand() * .5;
  }
  private between(a: number, b: number) { return a + this.rand() * (b - a); }
  private glance(x: number, y: number, delay = .104) {
    const travel = Math.hypot(x - this.gaze[0], y - this.gaze[1]);
    this.old = this.gaze;
    this.gaze = [x, y];
    this.start = this.time;
    this.length = this.between(.056, .08) + travel * .065;
    this.headTime = this.time + delay;
  }
  private schedule() {
    const t = this.time, r = (a: number, b: number) => this.between(a, b);
    if (t >= this.nextLook) {
      if (!this.away) {
        this.away = true;
        const down = !this.firstLook && this.rand() < .36;
        const side = this.side;
        const sx = side * (down ? r(.24, .47) : r(.63, .86));
        const sy = down ? r(-.64, -.43) : this.firstLook ? -.19 : r(-.29, .39);
        this.glance(sx, sy, r(.105, .166));
        this.lead = [sx * r(12, 18), sy * r(7.7, 12), side * r(-4.7, 3.9)];
        this.nextLook = t + r(1.03, 1.82);
        this.eyesAt = t + r(.52, .84);
        this.blinkAt = this.firstLook || this.rand() < .68 ? this.nextLook - r(.04, .13) : Math.max(this.nextLook + .24, this.blinkAt);
        if (t - this.lastClosed < 1.3)
          this.blinkAt = this.nextLook + .68;
        this.firstLook = false;
      }
      else {
        this.away = false;
        this.glance(r(-.05, .05), r(-.02, .095), r(.102, .164));
        this.lead = [r(-1.5, 1.4), r(-1.8, .28), r(-3.4, 3.2)];
        this.nextLook = t + r(4.9, 9.5);
        this.eyesAt = t + r(.52, 1.2);
        this.side *= this.rand() < .77 ? -1 : 1;
      }
    }
    else if (t >= this.eyesAt) {
      if (this.away) {
        this.glance(this.gaze[0] + r(-.1, .07), this.gaze[1] + r(-.08, .095));
        this.eyesAt = this.nextLook + .1;
      }
      else {
        // Near fixations occupy a small triangle. Occasional downward looks and
        // a shift of posture break the rhythm without adding a running oscillator.
        const low = !this.first && this.rand() < .16;
        const sx = this.first ? -.13 * this.side : (this.rand() < .5 ? -1 : 1) * r(.045, .178);
        const sy = low ? r(-.34, -.18) : r(-.055, .12);
        this.glance(sx, sy);
        this.first = false;
        if (this.rand() < .68) {
          this.lead = [sx * 11 + r(-.72, .72), sy * 6 + r(-.84, .74), r(-2.9, 2.9)];
        }
        this.eyesAt = t + r(.7, 1.88);
        if (low)
          this.eyesAt = t + r(.44, .79);
      }
    }
    if (t >= this.headTime)
      this.desire = this.lead;
  }
  private lids(delta: number, clock: number | undefined, voice: boolean, suppress: boolean) {
    const t = this.time;
    if (clock !== undefined && Number.isFinite(clock)) {
      if (clock < this.lastClock || clock - this.lastClock > .26) {
        this.phrase = 0;
        this.lastVoice = -2;
      }
      if (voice) {
        this.phrase += delta;
        this.lastVoice = clock;
      }
      else if (clock - this.lastVoice > .105) {
        if (this.phrase > .32 && this.blinkAt - t < .65 && t - this.lastClosed > 1.35)
          this.blinkAt = t;
        this.phrase = 0;
      }
      this.lastClock = clock;
    }
    else {
      this.lastClock = -2;
      this.phrase = 0;
    }
    if (suppress) {
      this.blinkAt = Math.max(this.blinkAt, t + .83);
      this.double = false;
    }
    if (!this.blink && t >= this.blinkAt) {
      const r = (a: number, b: number) => this.between(a, b), d = this.double;
      this.blink = { s: t, c: r(.074, .097), h: d ? .016 : r(.025, .052), o: d ? .141 : r(.147, .213), lag: (this.rand() < .5 ? 1 : -1) * r(.003, .009), depth: d ? r(.74, .96) : 1 };
      this.lastClosed = t;
    }
    if (!this.blink)
      return { eyeOpen: 1, lidOffset: 0 };
    const { s, c, h, o, lag, depth } = this.blink;
    if (t - s > c + h + o + Math.abs(lag)) {
      this.blink = null;
      this.double = !this.double && !suppress && this.rand() < .105;
      this.blinkAt = t + (this.double ? this.between(.067, .13) : this.between(2.21, 5.28));
    }
    return lidProfile(t - s, c, h, o, lag, depth);
  }
  update(p: Pose, dt: number, clock?: number, busy = false, ownsLids = false) {
    const t = this.time += dt;
    this.breath += dt / this.period;
    if (this.breath >= 1) {
      this.breath -= 1;
      this.period = this.between(3.18, 4.76);
      if (this.portrait) {
        // Vary the breath at end expiration, when speed and displacement are zero.
        this.intake = this.between(.335, .46);
        this.depth = this.between(.62, .99);
      }
    }
    const b = this.breath;
    const lift = this.depth * (b < this.intake ? fill(b, 0, this.intake) : 1 - fill(b, this.intake, 1));
    p.breath = .14 + lift * .8;
    if (t >= this.nextShift) {
      this.hip = this.hip > 0 ? this.between(-2.5, -.83) : this.between(.84, 2.65);
      this.nextShift = t + this.between(5, 10.7);
    }
    const sway = this.weight.at(dt, this.hip, 2.95);
    const voice = Object.values(p.vowels).some(v => v > .08);
    const talking = this.light.at(dt, voice ? 1 : 0, 10);
    const strength = 1 - this.relax.at(dt, busy ? 1 : 0, busy ? 15 : 6.3);
    if (busy) {
      this.nextLook = Math.max(t + 1.22, this.nextLook);
      this.eyesAt = Math.max(t + .2, this.eyesAt);
      // Do not resume a stale fixation after a cue or directed action.
      if (this.away || (this.portrait && !this.occupied)) {
        this.lead = [0, 0, 0];
        this.desire = this.lead;
        this.glance(0, 0);
        this.away = false;
        this.nextLook = t + 3.5;
      }
    }
    else
      this.schedule();
    this.occupied = busy;
    const a = fill(t, this.start, this.start + this.length);
    const x = mix4(this.old[0], this.gaze[0], a), y = mix4(this.old[1], this.gaze[1], a);
    const [yaw, pitch, roll] = this.head.map((v, i) => v.at(dt, this.desire[i], (this.away ? 10.4 : 7.8) - i * 1.13));
    const shoulder = this.attend.at(dt, yaw * .23, 6);
    const returnBeat = (!this.away ? 1 : 0) * Math.max(0, 1 - Math.abs(t - this.lastClosed - .34) / .37);
    p.bodyYaw = (sway * .46 + shoulder) * strength + .18 * lift;
    p.bodyPitch = (lift - .3) * 1.48 + talking * .37;
    p.bodyRoll = (sway + roll * .17) * strength + .19 * lift;
    p.headYaw = (yaw + .16 * sway) * strength;
    p.headPitch = (pitch - .62 * ease4(returnBeat)) * strength + .76 * lift - .23 - talking * .4;
    p.headRoll = (roll - .41 * sway) * strength - .19 * lift;
    // Compensate the direction already covered by the moving head. Both eyes
    // keep a common point of regard after the quick ballistic shift.
    p.eyeX = limit((x - yaw * .0245) * strength, -.97, .97);
    p.eyeY = limit((y - pitch * .0185) * strength - .014 * lift, -.8, .87);
    Object.assign(p, this.lids(dt, clock, voice, ownsLids));
    this.attention = this.brow.at(dt, (this.away ? .065 : .004) + .16 * y + .039 * talking, 10) * strength;
    this.ease = limit(.46 * lift + .5 * ease4(returnBeat) + .09 * talking);
    this.activity = strength;
    this.lift = lift;
  }
}
// Per-eye residuals make the pupil travel a little farther than the upper lid.
// The lid and sclera share Cubism's original mask through the entire blink.
export function focusDetails(x: number, y: number, l: number, r: number, attentive: number, kind: string, breath: number, shine: number) {
  const soft = kind === 'idle' ? 1 : kind === 'Return' ? .7 : .22;
  const lookDown = limit(-y), lookUp = limit(y);
  const push = soft * (.022 + breath * .028) + lookDown * .076;
  const blink = 1 - limit((l + r) * .55);
  const inner = soft * (.026 + .014 * shine) * Math.min(1, l + r);
  const oL = l * (1 - push + lookUp * .046 + soft * .011 * x);
  const oR = r * (1 - push + lookUp * .041 - soft * .015 * x);
  const eyes: Record<string, number> = {
    EyeBallX: limit(x, -1, 1), EyeBallY: limit(y, -1, 1),
    EyeBallLX: x * .48 - inner, EyeBallRX: x * .48 + inner,
    EyeBallLY: y * .19 + .085 * blink, EyeBallRY: y * .19 + .077 * blink,
    EyeLOpen: oL, EyeROpen: oR
  };
  const smile = kind === 'Cute' ? .127 : kind === 'Return' ? .076 : kind === 'idle' ? .026 + .062 * shine : 0;
  const rim = (v: number) => limit(v) * (.073 * lookDown + smile + .19 * (1 - limit(v)));
  eyes.EyeLSquint = rim(oL);
  eyes.EyeRSquint = rim(oR) * .94;
  if (kind === 'idle') {
    eyes.BrowLY = attentive + .034 * breath - .035 * x;
    eyes.BrowRY = attentive * .78 + .023 * breath + .044 * x;
    eyes.BrowLAngle = .045 * shine + .054 * x;
    eyes.BrowRAngle = .038 * shine - .036 * x;
    eyes.MouthCornerL = .026 + .095 * shine;
    eyes.MouthCornerR = .021 + .061 * shine;
    eyes.EyeLForm = -.048 * shine + .047 * lookDown;
    eyes.EyeRForm = -.053 * shine + .048 * lookDown;
  }
  return eyes;
}
