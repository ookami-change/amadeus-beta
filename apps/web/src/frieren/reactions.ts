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
  dejected: { label: "委屈", seconds: 3 },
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
  angle?: number; gleam?: number; puff?: number; blush?: number; width?: number; part?: number;
};

export function controls(f: Face, blinkTime = -1) {
  const open = f.open ?? awake;
  const smile = f.smile ?? 0;
  return {
    AngleX: f.yaw ?? 0, AngleY: f.pitch ?? 0, AngleZ: f.roll ?? 0,
    BodyAngleX: f.body ?? 0, BodyAngleY: (f.pitch ?? 0) * .2, BodyAngleZ: f.tilt ?? 0, BodyLean: f.lean ?? 0,
    EyeBallX: f.x ?? 0, EyeBallY: f.y ?? 0,
    EyeLOpen: open * lid(blinkTime), EyeROpen: open * lid(blinkTime - .005),
    EyeLSmile: f.arc ?? 0, EyeRSmile: f.arc ?? 0, EyeBallForm: f.gleam ?? 0,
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
        pitch: -8 * nod - 10 * doze + 4 * peek, yaw: -9 * peek, x: .45 * beat(1.36, 1.61, 2.14, 2.5),
        y: -.24 * nod + .28 * peek, roll: 3 * doze + 8 * peek, open: awake - .42 * nod - .54 * doze,
        body: -3 * beat(2.03, 3, 3.78, 4.6), tilt: 2.2 * peek, brow: .28 * peek, smile: .16 * peek
      }, .84, .52);
    }
    case "bookmark": {
      const idea = beat(0, .41, 1.54, 2.38), closer = beat(.31, 1.07, 1.69, 2.52);
      const book = beat(2.22, 2.97, 3.38, 4.37), request = beat(3.65, 4.69, 5.05, 5.72);
      return pose({
        pitch: 5 * idea - 5 * closer - 8 * book + 4 * request, yaw: -12 * book + 5 * request,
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
        pitch: -7 * nod - 3 * stay - 9 * down + 2 * back, roll: -6 * stay + 4 * down - 3 * back,
        yaw: 4 * stay + 15 * down, body: 4 * beat(3.61, 4.85, 5.74, 7.8), tilt: -2 * stay,
        x: .49 * beat(3, 3.34, 5.32, 5.73), y: -.36 * beat(3.06, 3.47, 5.32, 5.88),
        lean: 3.5 * stay, open: awake - .06 * stay - .08 * down, brow: .14 * back, smile: .39 * stay + .26 * back
      }, t < 3 ? .48 : 5.66, .75);
    }
    case "listen": {
      const nod = beat(.46, .88, .97, 1.58), tip = beat(0, .64, 1.84, 2.7);
      return pose({ pitch: 2 * tip - 7 * nod, roll: 6 * tip, tilt: 1.2 * tip, lean: 2.8 * tip, y: .22 * nod, brow: .3 * tip }, .73, .97);
    }
    case "look": {
      const turn = beat(.24, 1.48, 2.71, 4.42), glance = beat(.04, .32, 2.44, 2.87);
      return pose({
        yaw: -21 * turn, body: -6 * beat(.48, 1.91, 3, 4.98), pitch: 5 * turn,
        roll: -6 * turn, tilt: -2 * turn, x: -.59 * glance + .28 * (turn - glance), y: .19 * glance,
        brow: .18 * turn, smile: .44 * beat(2.71, 3.69, 4.3, 5.1)
      }, t < 2 ? .22 : 3.55);
    }
    case "curious": {
      // The eyes find the chest first. She dips forward to inspect it.
      const see = beat(0, .26, 1.82, 2.36), study = beat(.19, .89, 1.68, 2.77);
      const more = beat(.72, 1.27, 1.68, 2.06), ask = beat(1.67, 2.26, 2.53, 2.95);
      return pose({
        x: -.15 * see, y: -.26 * see + .27 * study + .17 * ask,
        yaw: -6 * study, pitch: -8 * study + 4 * ask, roll: 5 * study - 2 * ask,
        body: -2 * study, lean: 7 * study + 2 * more, tilt: 1.1 * study,
        open: awake + .39 * see + .13 * more, gleam: .56 * see, brow: .47 * see,
        part: .18 * study, width: -.36 * see, smile: .53 * ask
      }, 1.91);
    }
    case "proud": {
      // むふー. A short upward bounce, then hold the satisfied little smile.
      const lift = beat(.12, .57, .58, .95), proud = beat(0, .64, 2.09, 3);
      const shut = beat(.32, .53, 1.74, 2.05), smile = beat(.09, .52, 2.25, 2.96);
      return pose({
        pitch: 8 * proud + 4 * lift, y: -.26 * proud, roll: -2 * proud, lean: -3.3 * proud,
        open: awake * (1 - shut), arc: .84 * shut, brow: .32 * proud, angle: -.36 * proud,
        smile: .84 * smile, puff: .87 * smile, blush: .23 * proud, width: .14 * smile
      });
    }
    case "dejected": {
      // しょぼしょぼ. Register the news before the outer corners fall.
      const pause = beat(0, .16, .29, .55), line = beat(.37, .56, 2.19, 2.44);
      const drop = beat(.42, .88, 2.23, 3), pout = beat(.29, .63, 2.23, 2.83);
      return pose({
        pitch: -6 * drop, lean: -2 * drop, y: .16 * drop,
        open: awake * (1 - line) + .12 * pause, brow: .2 * pause + .08 * pout,
        angle: .96 * pout, smile: -.16 * pout, puff: pout, width: -.14 * pout
      });
    }
    case "focus": {
      // The replica fight. Hold her gaze very still as she lowers her chin.
      const lock = beat(.08, .49, 1.87, 2.6), lower = beat(.21, .93, 1.94, 2.9);
      return pose({
        pitch: -8 * lower, yaw: 7 * lower, body: -3 * lower, lean: 2.2 * lower,
        x: -.23 * lock, y: .34 * lower, open: awake - .12 * lock,
        angle: -.83 * lock, brow: -.42 * lock, gleam: -.36 * lock, smile: -.34 * lock
      }, 2.07);
    }
    case "deny": {
      const shake = beat(0, .41, .46, 1.05) - beat(.54, 1.07, 1.14, 1.8) + .26 * beat(1.3, 1.73, 1.79, 2.4);
      return pose({
        yaw: 14 * shake, body: 2 * shake, pitch: -3 * beat(0, .58, 1.4, 2.4), x: -.31 * shake,
        brow: -.29 * beat(.1, .45, 1.56, 2.4)
      }, .09);
    }
    case "blink": return pose({}, .12, .18);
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
      open: awake + .023 * wave(4), brow: .051 * wave(6)
    }, since),
    Breath: .5 - .36 * Math.cos(t * Math.PI * .5)
  };
}
