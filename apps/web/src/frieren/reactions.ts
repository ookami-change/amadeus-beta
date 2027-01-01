// Timings in seconds. Each gesture starts and ends at rest, so a scene
// switch can envelop the previous pose without moving the speech clock.
import { blinkAt, fill } from "../live2d/kurisu/life";

export const clips = {
  dawn: { label: "赖床", seconds: 4.6 },
  bookmark: { label: "发现魔法", seconds: 5.72 },
  quiet: { label: "陪伴", seconds: 8.62 },
  listen: { label: "倾听", seconds: 2.7 },
  look: { label: "回眸", seconds: 5.1 },
  proud: { label: "得意", seconds: 3.2 },
  deny: { label: "摇头", seconds: 2.4 },
  blink: { label: "慢放眨眼", seconds: 1.9 },
} as const;
export type Clip = keyof typeof clips;
export type View = "portrait" | "full" | "close";
type Face = {
  yaw?: number; pitch?: number; roll?: number; x?: number; y?: number; brow?: number;
  body?: number; tilt?: number; lean?: number; open?: number; smile?: number; wink?: number;
};

function controls(f: Face, shut: number, lag: number) {
  const open = f.open ?? 1;
  return {
    AngleX: f.yaw ?? 0, AngleY: f.pitch ?? 0, AngleZ: f.roll ?? 0,
    BodyAngleX: f.body ?? 0, BodyAngleY: (f.pitch ?? 0) * .2, BodyAngleZ: f.tilt ?? 0, BodyLean: f.lean ?? 0,
    EyeBallX: f.x ?? 0, EyeBallY: f.y ?? 0,
    EyeLOpen: open * Math.max(0, shut + lag), EyeROpen: open * Math.max(0, shut - lag) * (1 - (f.wink ?? 0)),
    BrowLY: (f.brow ?? 0) + .04 * (f.x ?? 0), BrowRY: (f.brow ?? 0) * .86,
    MouthCornerL: f.smile ?? 0, MouthCornerR: (f.smile ?? 0) * .91,
  };
}

export function sample(name: Clip, t: number) {
  const beat = (a: number, b: number, c: number, d: number) => fill(t, a, b) * (1 - fill(t, c, d));
  const pose = (f: Face, blink = -1, rate = 1) => {
    const lid = blinkAt((t - blink) * rate);
    return controls(f, lid.eyeOpen, lid.lidOffset);
  };
  switch (name) {
    case "dawn": {
      const nod = beat(0, .38, .51, 1.13), doze = beat(.55, 1.22, 1.55, 2.35);
      const peek = beat(1.72, 2.8, 3.59, 4.6);
      return pose({
        pitch: -8 * nod - 10 * doze + 4 * peek, yaw: -9 * peek, x: .45 * beat(1.36, 1.61, 2.14, 2.5),
        y: -.24 * nod + .28 * peek, roll: 3 * doze + 8 * peek, open: 1 - .37 * nod - .4 * doze - .09 * peek,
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
        open: 1 + .17 * idea - .26 * book, brow: .48 * idea + .26 * request, smile: .52 * request
      }, 2.04, 1.1);
    }
    case "quiet": {
      const nod = beat(.1, .63, .78, 1.56), stay = beat(.64, 1.94, 3, 4.28);
      const down = beat(3.11, 4.49, 5.46, 7.03), back = beat(5.84, 7.1, 7.64, 8.62);
      return pose({
        pitch: -7 * nod - 3 * stay - 9 * down + 2 * back, roll: -6 * stay + 4 * down - 3 * back,
        yaw: 4 * stay + 15 * down, body: 4 * beat(3.61, 4.85, 5.74, 7.8), tilt: -2 * stay,
        x: .49 * beat(3, 3.34, 5.32, 5.73), y: -.36 * beat(3.06, 3.47, 5.32, 5.88),
        lean: 3.5 * stay, open: 1 - .17 * stay - .18 * down, brow: .14 * back, smile: .39 * stay + .26 * back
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
    case "proud": {
      const pleased = beat(0, .88, 2.17, 3.2);
      return pose({
        pitch: 9 * pleased, roll: -7 * pleased, y: -.27 * pleased, yaw: 5 * pleased,
        open: 1 - .23 * pleased, smile: .83 * pleased, brow: .34 * pleased, lean: -3 * pleased,
        wink: beat(1.16, 1.34, 1.59, 1.92)
      }, 2.34);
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
  const lid = blinkAt(s - ([2.45, 6.05, 10.77, 15.25, 19.35, 22.59].filter(at => at <= s).pop() ?? -2));
  return {
    ...controls({
      yaw: 2.3 * wave(3) + 9 * follow, pitch: 1.52 * wave(4) - 3 * follow, roll: 2.8 * wave(2),
      body: 1.25 * wave(2) + 1.43 * follow, tilt: .78 * wave(3), x: .52 * away - .14 * follow, y: -.21 * away,
      open: .92 + .03 * wave(4), brow: .051 * wave(6)
    }, lid.eyeOpen, lid.lidOffset),
    Breath: .5 - .36 * Math.cos(t * Math.PI * .5), MouthForm: -.087, MouthPuckerWiden: -.42
  };
}
