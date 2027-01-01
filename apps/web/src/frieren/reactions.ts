// Timings in seconds. Each gesture starts and ends at rest, so a scene
// switch can envelop the previous pose without moving the speech clock.
import { clamp } from "../pose";

export function fill(t: number, start: number, end: number) {
  const u = clamp((t - start) / (end - start), 0, 1);
  return u * u * (3 - 2 * u);
}

function lid(t: number) {
  return 1 - fill(t, 0, .078) + fill(t, .134, .273);
}

const awake = 1.065;

export const clips = {
  dawn: { label: "赖床", seconds: 4.6 },
  bookmark: { label: "发现魔法", seconds: 5.72 },
  quiet: { label: "陪伴", seconds: 8.62 },
  listen: { label: "倾听", seconds: 2.7 },
  look: { label: "回眸", seconds: 5.1 },
  curious: { label: "好奇", seconds: 2.95 },
  proud: { label: "得意", seconds: 3 },
  dejected: { label: "消沉", seconds: 3 },
  focus: { label: "迎战", seconds: 2.9 },
  deny: { label: "摇头", seconds: 2.4 },
  blink: { label: "慢放眨眼", seconds: 1.9 },
} as const;
// Shared order for the viewer and the four cut-ins in the expression reel.
export const signatures = ["curious", "proud", "dejected", "focus"] as const;
export type Signature = typeof signatures[number];
export type Clip = keyof typeof clips;
export type View = "portrait" | "full" | "close";
type Face = {
  yaw?: number; pitch?: number; roll?: number; x?: number; y?: number; brow?: number;
  body?: number; tilt?: number; lean?: number; open?: number; smile?: number; arc?: number;
  ears?: number; angle?: number; squint?: number; gleam?: number; puff?: number; blush?: number; width?: number; part?: number;
};

export function controls(f: Face, blinkTime = -1) {
  const open = f.open ?? awake;
  const smile = f.smile ?? 0;
  return {
    // Additional lift in degrees, applied to the long ears after Cubism physics.
    EarLift: f.ears ?? 0,
    AngleX: f.yaw ?? 0, AngleY: f.pitch ?? 0, AngleZ: f.roll ?? 0,
    BodyAngleX: f.body ?? 0, BodyAngleY: (f.pitch ?? 0) * .2, BodyAngleZ: f.tilt ?? 0, BodyLean: f.lean ?? 0,
    EyeBallX: f.x ?? 0, EyeBallY: f.y ?? 0,
    EyeLOpen: open * lid(blinkTime), EyeROpen: open * lid(blinkTime - .005),
    EyeLSmile: f.arc ?? 0, EyeRSmile: f.arc ?? 0, EyeBallForm: f.gleam ?? 0,
    EyeLSquint: f.squint ?? 0, EyeRSquint: f.squint ?? 0,
    BrowLAngle: f.angle ?? 0, BrowRAngle: f.angle ?? 0,
    BrowLY: (f.brow ?? 0) + .04 * (f.x ?? 0), BrowRY: (f.brow ?? 0) * .86,
    MouthCornerL: .68 * smile - .09, MouthCornerR: .64 * smile - .09,
    MouthForm: -.13 + .63 * smile, MouthPuckerWiden: -.43 + (f.width ?? 0),
    MouthOpenY: f.part ?? 0, CheekPuff: f.puff ?? 0, Cheek: f.blush ?? 0,
  };
}

export function sample(name: Clip, t: number) {
  const beat = (a: number, b: number, c: number, d: number) => fill(t, a, b) * (1 - fill(t, c, d));
  const pose = (f: Face, blink = -2, rate = 1) => controls(f, (t - blink) * rate);
  switch (name) {
    case "dawn": {
      const nod = beat(0, .38, .51, 1.13), doze = beat(.55, 1.22, 1.55, 2.35);
      const peek = beat(1.72, 2.8, 3.59, 4.6);
      return pose({
        ears: -5 * nod - 10 * doze + 3.5 * peek, pitch: -8 * nod - 10 * doze + 4 * peek, yaw: -9 * peek, x: .45 * beat(1.36, 1.61, 2.14, 2.5),
        y: -.24 * nod + .28 * peek, roll: 3 * doze + 8 * peek, open: awake - .42 * nod - .54 * doze,
        body: -3 * beat(2.03, 3, 3.78, 4.6), tilt: 2.2 * peek, brow: .28 * peek, smile: .16 * peek
      }, .84, .52);
    }
    case "bookmark": {
      const idea = beat(0, .41, 1.54, 2.38), closer = beat(.31, 1.07, 1.69, 2.52);
      const book = beat(2.22, 2.97, 3.38, 4.37), request = beat(3.65, 4.69, 5.05, 5.72);
      return pose({
        ears: 7.2 * idea - 2.6 * book + 4 * request, pitch: 5 * idea - 5 * closer - 8 * book + 4 * request, yaw: -12 * book + 5 * request,
        roll: -5 * idea + 6.5 * request, tilt: -1.5 * closer, body: -4 * beat(2.47, 3.22, 3.75, 4.94),
        x: -.52 * beat(2.07, 2.3, 3.42, 3.76), y: -.37 * book + .29 * closer, lean: 6 * closer + 3.1 * request,
        open: awake + .38 * idea - .07 * book, gleam: .5 * idea + .24 * request,
        brow: .48 * idea + .26 * request, smile: .52 * request
      }, 2.04, 1.1);
    }
    case "quiet": {
      const nod = beat(.1, .63, .78, 1.56), stay = beat(.64, 1.94, 3, 4.28);
      const down = beat(3.11, 4.49, 5.46, 7.03), back = beat(5.84, 7.1, 7.64, 8.62);
      return pose({
        ears: -2.4 * nod - 3.2 * stay - 4.1 * down + 2.6 * back, pitch: -7 * nod - 3 * stay - 9 * down + 2 * back, roll: -6 * stay + 4 * down - 3 * back,
        yaw: 4 * stay + 15 * down, body: 4 * beat(3.61, 4.85, 5.74, 7.8), tilt: -2 * stay,
        x: .49 * beat(3, 3.34, 5.32, 5.73), y: -.36 * beat(3.06, 3.47, 5.32, 5.88),
        lean: 3.5 * stay, open: awake - .06 * stay - .08 * down, brow: .14 * back, smile: .39 * stay + .26 * back
      }, t < 3 ? .48 : 5.66, .75);
    }
    case "listen": {
      const nod = beat(.46, .88, .97, 1.58), tip = beat(0, .64, 1.84, 2.7);
      return pose({
        ears: 6 * tip - 4.3 * nod, pitch: 2 * tip - 7 * nod, roll: 6 * tip,
        tilt: 1.2 * tip, lean: 2.8 * tip, y: .22 * nod, brow: .3 * tip
      }, .73, .97);
    }
    case "look": {
      const turn = beat(.24, 1.48, 2.71, 4.42), glance = beat(.04, .32, 2.44, 2.87);
      return pose({
        ears: 5 * glance - 3 * turn, yaw: -21 * turn, body: -6 * beat(.48, 1.91, 3, 4.98), pitch: 5 * turn,
        roll: -6 * turn, tilt: -2 * turn, x: -.59 * glance + .28 * (turn - glance), y: .19 * glance,
        brow: .18 * turn, smile: .44 * beat(2.71, 3.69, 4.3, 5.1)
      }, t < 2 ? .22 : 3.55);
    }
    case "curious": {
      // Inspect the lock first. The glance back precedes the turn, as if
      // trying to persuade the person standing behind her about that 1%.
      const inspect = beat(0, .34, .76, 1.32), lean = beat(.12, .66, 1.6, 2.73);
      const aside = beat(.94, 1.35, 1.84, 2.68), glance = beat(.81, .97, 1.71, 2.08);
      const idea = beat(.9, 1.18, 1.54, 2.04), offer = beat(1.34, 1.73, 2.07, 2.77);
      return pose({
        ears: 3.6 * inspect + 8.4 * idea + 2.1 * offer, x: -.09 * inspect + .66 * glance - .39 * aside, y: -.58 * inspect + .26 * glance - .15 * aside,
        yaw: -5 * inspect + 18 * aside, pitch: -13 * lean + 16 * aside, roll: 3 * inspect - 9 * aside,
        body: -3.4 * lean + 5 * aside, lean: 7.6 * lean, tilt: -1.65 * aside,
        open: awake - .16 * inspect + .37 * idea, gleam: .36 * idea, brow: .24 * idea - .08 * inspect,
        part: .115 * idea, width: -.38 * idea, smile: .52 * offer
      }, 2.02);
    }
    case "proud": {
      // Let the chin lead the little "mufuu", then reveal the much wider,
      // slightly lopsided grin with a sliver of green under each lash.
      const lift = beat(.11, .43, .51, .98), boast = beat(.03, .49, 2.25, 2.95);
      const shut = beat(.47, .69, .93, 1.19), slant = beat(.79, 1.24, 2.25, 2.75);
      const grin = beat(.28, 1.08, 2.43, 3);
      return pose({
        ears: 5.6 * boast + 3.6 * lift - 2.4 * shut, pitch: 7.2 * boast + 4.3 * lift, yaw: -6 * slant, roll: 3.3 * slant,
        x: .21 * slant, y: -.06 * boast, lean: -2.1 * boast, tilt: .72 * slant,
        open: (awake - .408 * slant) * (1 - shut), arc: .82 * shut + .48 * slant,
        squint: .72 * slant, brow: .17 * boast, angle: -.06 * boast,
        smile: .91 * grin, width: 1.33 * grin, blush: .11 * grin
      });
    }
    case "dejected": {
      // The simplification is held like an animation drawing. Drop the
      // ears just after the eyes change, not on the same frame.
      const pause = beat(0, .15, .28, .46), line = beat(.365, .508, 2.21, 2.42);
      const sink = beat(.49, .97, 2.13, 3), pout = beat(.31, .48, 2.23, 2.51);
      return pose({
        ears: 1.6 * pause - 13.6 * sink, pitch: -2.4 * sink, lean: -2.8 * sink, roll: 1.05 * sink, y: .12 * sink,
        open: awake * (1 - line) + .09 * pause, brow: .18 * pause - .09 * pout,
        angle: .97 * pout, smile: .04 * pout, puff: pout, width: .4 * pout
      });
    }
    case "focus": {
      // The mage herself keeps an almost level brow and a quiet mouth.
      // Hold the target as the shoulders settle in the opposite direction.
      const find = beat(.06, .21, 1.99, 2.29), lock = beat(.09, .44, 1.95, 2.65);
      const set = beat(.25, .87, 1.89, 2.9), wait = beat(.78, 1.28, 1.97, 2.37);
      return pose({
        ears: 2.8 * find - 8.4 * lock, pitch: -6.6 * set, yaw: -12.6 * set, body: 3 * set, lean: 3.1 * set,
        roll: 4.5 * set, tilt: 1.3 * set, x: -.47 * find + .43 * set, y: .19 * set,
        open: awake - .118 * lock - .02 * wait, angle: -.18 * lock, brow: -.14 * lock,
        gleam: -.73 * lock, smile: -.16 * lock, width: -.28 * lock
      }, 2.14);
    }
    case "deny": {
      // The eyes lead. A smaller return and a trailing tilt let both
      // the ears and the earrings settle before the gesture ends.
      const shake = (s: number) => (fill(s, .04, .43) - fill(s, .48, 1.03))
        - .92 * (fill(s, .48, 1.03) - fill(s, 1.09, 1.62))
        + .3 * (fill(s, 1.09, 1.62) - fill(s, 1.65, 2.08));
      const no = beat(.06, .41, 1.42, 2.14), across = beat(.44, .72, .82, 1.08);
      return pose({
        yaw: 17.4 * shake(t), roll: 3.2 * shake(t - .09), pitch: -3.6 * no + 2.7 * across,
        body: 3.8 * shake(t - .135), x: -.34 * shake(t + .04), brow: -.29 * no,
        ears: -3.6 * no + 4.8 * across + 2 * beat(1.21, 1.45, 1.52, 1.9)
      }, .09);
    }
    case "blink": return pose({ ears: -1.8 * beat(.23, .74, .83, 1.63) }, .12, .18);
  }
}

export function idle(t: number) {
  const wave = (n: number) => Math.sin(n * t * Math.PI / 12);
  const s = t % 24;
  const away = fill(s, 4.06, 4.28) * (1 - fill(s, 6, 6.29)) - fill(s, 15, 15.26) * (1 - fill(s, 16.21, 16.5));
  const follow = fill(s, 4.23, 5.15) * (1 - fill(s, 6.16, 7.43)) - fill(s, 15.11, 15.85) * (1 - fill(s, 16.47, 17.3));
  const since = s - ([2.45, 6.05, 10.77, 15.25, 19.35, 22.59].filter(at => at <= s).pop() ?? -2);
  return {
    ...controls({
      yaw: 2.3 * wave(3) + 9 * follow, pitch: 1.52 * wave(4) - 3 * follow, roll: 2.8 * wave(2),
      body: 1.25 * wave(2) + 1.43 * follow, tilt: .78 * wave(3), x: .52 * away - .14 * follow, y: -.21 * away,
      ears: .87 * wave(6) + 1.38 * away, open: awake + .023 * wave(4), brow: .051 * wave(6)
    }, since),
    Breath: .5 - .36 * Math.cos(t * Math.PI * .5)
  };
}
