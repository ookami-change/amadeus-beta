import type { Live2DAvatar } from "../live2d/avatar";
import type { Gaze } from "../gaze";
import { clamp, neutralPose, type Pose } from "../pose";
import { ConversationPose } from "../live2d/kurisu/portrait";
import { LivingIdle, fill } from "../live2d/kurisu/life";
import { idle, sample, type Clip } from "./reactions";

// Keep the opaque ears visible on the far side of the face. PSD2Live fades
// human ears on yaw, which exposes the tails behind Frieren's long tips.
// Only the renderer sees these corrections. Cubism still owns the mesh.
function accessories(rig: Live2DAvatar, full: boolean) {
  const model = rig.getModel(), raw = model.getModel().drawables;
  const opacity = model.getDrawableOpacity.bind(model);
  const ears = raw.ids.map(id => id.startsWith("ArtMeshEars"));
  model.getDrawableOpacity = n => ears[n] ? 1 : opacity(n);
  const width = full ? 1140 : 400, mid = full ? 605 : 254;
  const original = model.getDrawableVertices.bind(model);
  const output = new Map<number, Float32Array>();
  const pendants = raw.ids.flatMap((_, n) => {
    if (!ears[n]) return [];
    const mesh = raw.vertexPositions[n];
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < mesh.length; i += 2) {
      min = Math.min(min, mesh[i]); max = Math.max(max, mesh[i]);
    }
    if ((max - min) * width > 50) return [];
    const vertices = mesh.slice();
    output.set(n, vertices);
    // Fixed pivot at the gold link, in PSD space. Infer the current link
    // from the nearest triangle vertices, never from the screen rectangle.
    const x = (max + min) / 2;
    const near = Array.from({ length: mesh.length / 2 }, (_, j) => 2 * j).sort((a, b) => {
      const distance = (i: number) => Math.hypot(mesh[i] - x, mesh[i + 1] - (mid - 197) / width);
      return distance(a) - distance(b);
    }).slice(0, 3);
    return [{ mesh, vertices, near, side: x > 0 ? 1 : -1 }];
  });
  model.getDrawableVertices = n => output.get(n) ?? original(n);
  let swing = 0, speed = 0, previous = 0;
  return (dt: number, pose: Pose) => {
    const drive = pose.headYaw + .4 * pose.headRoll;
    speed -= clamp(drive - previous, -5, 5) * .017;
    previous = drive;
    for (let left = Math.min(.1, dt); left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      speed += (-106 * swing - 7 * speed) * h;
      swing = clamp(swing + speed * h, -.23, .23);
    }
    for (const { mesh, vertices, near, side } of pendants) {
      const ax = near.reduce((v, i) => v + mesh[i], 0) / near.length;
      const ay = near.reduce((v, i) => v + mesh[i + 1], 0) / near.length;
      const a = swing * (1 + .065 * side) + pose.headRoll * Math.PI / 180;
      const c = Math.cos(a), s = Math.sin(a);
      for (let i = 0; i < mesh.length; i += 2) {
        const x = mesh[i] - ax, y = mesh[i + 1] - ay;
        vertices[i] = ax + x * c - y * s;
        vertices[i + 1] = ay + y * c + x * s;
      }
    }
  };
}

type Gesture = ReturnType<typeof sample>;

export function performer(rig: Live2DAvatar, full = false) {
  rig.apply(neutralPose(), 0);
  const jewels = accessories(rig, full);
  const model = rig.getModel();
  const indices = new Map(model.getModel().parameters.ids.map((id, n) => [id, n]));
  function write(name: string, v: number, add = false) {
    const n = indices.get("Param" + name);
    if (n !== undefined) model.setParameterValueByIndex(n, v + (add ? model.getParameterValueByIndex(n) : 0));
  }

  return (p: Pose, dt: number, f: Gesture) => {
    p.headYaw = f.AngleX; p.headPitch = f.AngleY; p.headRoll = f.AngleZ;
    p.bodyYaw = f.BodyAngleX; p.bodyPitch = f.BodyAngleY; p.bodyRoll = f.BodyAngleZ;
    p.eyeX = f.EyeBallX; p.eyeY = f.EyeBallY;
    p.eyeOpen = (f.EyeLOpen + f.EyeROpen) / 2;
    p.lidOffset = (f.EyeLOpen - f.EyeROpen) / 2;
    rig.apply(p, dt, () => {
      const rest = 1 - fill(rig.mouthWeight(), 0, .34);
      write("BodyLean", f.BodyLean);
      write("MouthForm", -.13 * rest + .27 * f.MouthCornerL, true);
      write("MouthPuckerWiden", -.43 * rest, true);
      for (const side of ["L", "R"] as const) {
        write("Brow" + side + "Y", f[`Brow${side}Y`]);
        write("MouthCorner" + side, f[`MouthCorner${side}`] * .66 - .09 * rest);
        write("Eye" + side + "Open", f[`Eye${side}Open`]);
        write("EyeBall" + side + "X", p.eyeX * .38);
        write("EyeBall" + side + "Y", p.eyeY * .28);
      }
    });
    jewels(dt, p);
  };
}

export function performanceFor(rig: Live2DAvatar, gaze: Gaze) {
  const living = new LivingIdle(Math.random, true);
  const dialogue = new ConversationPose();
  const show = performer(rig);
  return (pose: Pose, dt: number, clock?: number) => {
    const stance = dialogue.direct(pose, dt, living, gaze, clock);
    const brow = .8 * stance.brow + .5 * living.attention;
    const eyes = clamp(.91 + stance.lids, .68, 1.13);
    const smile = stance.smile + .06 * living.ease;
    show(pose, dt, {
      AngleX: .76 * pose.headYaw, AngleY: .86 * pose.headPitch, AngleZ: .88 * pose.headRoll,
      BodyAngleX: pose.bodyYaw, BodyAngleY: pose.bodyPitch, BodyAngleZ: pose.bodyRoll,
      BodyLean: stance.lean, EyeBallX: pose.eyeX, EyeBallY: pose.eyeY,
      EyeLOpen: (pose.eyeOpen + pose.lidOffset) * eyes, EyeROpen: (pose.eyeOpen - pose.lidOffset) * eyes,
      BrowLY: brow, BrowRY: brow * .86, MouthCornerL: smile, MouthCornerR: smile * .9,
    });
  };
}

export function rehearsal(elapsed: number, clip?: Clip, time = 0) {
  const rest = idle(elapsed);
  if (!clip) return rest;
  const f = sample(clip, time);
  // Breathing continues under an authored action. Idle saccades return
  // only once it releases the eyes. No timer drives the spoken beats.
  return { ...rest, ...f, AngleY: f.AngleY + .7 * (rest.Breath - .5) };
}
