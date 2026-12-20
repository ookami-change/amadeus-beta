import type { Live2DAvatar } from "../avatar";
import type { Attention, Gaze } from "../../gaze";
import { clamp, type Pose } from "../../pose";
import { fill, Follow, type LivingIdle } from "./life";

const pulse = (t: number, a: number, b: number, c: number) => fill(t, a, b) * (1 - fill(t, b, c));

// The mouth is owned by the audio layer. A phrase gets one small accent,
// independent of the number of frames or the rate of vowel changes.
export class ConversationPose {
  private previous: Attention = "idle";
  private age = 0;
  private lastClock = -1;
  private peak = -1;
  private lowSince = -1;
  private tilt = 1;
  private chin = new Follow();
  private ear = new Follow();
  private reach = new Follow();
  private brow = new Follow();
  private lids = new Follow();
  private smile = new Follow();

  // Share the same eye, blink and posture arbitration between chat and rehearsal.
  direct(pose: Pose, dt: number, idle: LivingIdle, gaze: Gaze, clock?: number) {
    const attentive = gaze.state === "listening" && (this.previous !== "listening" || this.age < 1.4);
    idle.update(pose, dt, clock, gaze.directing || attentive);
    const stance = this.apply(pose, dt, gaze.state, clock, gaze.preparing);
    gaze.update(pose, dt, true);
    return stance;
  }

  apply(pose: Pose, dt: number, state: Attention, clock?: number, directed = false) {
    if (state !== this.previous) {
      this.previous = state;
      this.age = 0;
      if (state === "listening") this.tilt *= -1;
    }
    this.age += dt;
    const t = this.age;
    const listening = state === "listening" && !directed;
    const takingIn = listening ? fill(t, .18, .67) * (1 - fill(t, 2.75, 4.6)) : 0;
    const nod = !listening ? 0 : this.tilt < 0 ? pulse(t, .67, .94, 1.37) : .64 * pulse(t, .94, 1.27, 1.62);
    const cut = state === "interrupted" ? pulse(t, 0, .14, .68) : 0;
    const think = state === "thinking" && !directed ? fill(t, .1, .68) : 0;
    let accent = 0;
    if (clock === undefined || clock < this.lastClock || clock - this.lastClock > .25) {
      this.peak = this.lowSince = -1;
    }
    if (clock !== undefined && clock !== this.lastClock && state !== "interrupted") {
      const level = Math.max(...Object.values(pose.vowels));
      if (level < .06 && this.lowSince < 0) this.lowSince = clock;
      if (level > .17) {
        if (this.peak < 0 || (this.lowSince >= 0 && clock - this.lowSince > .18 && clock - this.peak > 1.1))
          this.peak = clock;
        this.lowSince = -1;
      }
    }
    this.lastClock = clock ?? -1;
    if (clock !== undefined && this.peak >= 0 && state !== "interrupted") {
      const u = clock - this.peak;
      accent = pulse(u, 0, .15, .39) - .4 * pulse(u, .24, .44, .77);
    }
    pose.headPitch += this.chin.at(dt, 4.3 * cut - 5.7 * nod - 2.15 * accent + .56 * takingIn, 26);
    pose.headRoll += this.ear.at(dt, this.tilt * (3.7 * takingIn + 1.5 * nod) - 2.75 * think, 10);
    pose.bodyRoll += .31 * this.ear.x;
    pose.bodyPitch += .36 * this.chin.x;
    const lean = this.reach.at(dt, 2.8 * takingIn + 1.35 * nod - 3.2 * think - 4.6 * cut + 1.4 * accent, 12);
    const brow = this.brow.at(dt, .25 * takingIn + .46 * cut - .3 * think - .14 * accent, 17);
    const lids = this.lids.at(dt, .48 * cut - .16 * nod - .08 * think + .11 * takingIn, 23);
    const smile = this.smile.at(dt, .16 * takingIn - .42 * think - .27 * cut, 12);
    return { lean, brow, lids, smile };
  }
}

// Cubism couples the upper lashes to brow movement. Measure the dip in the
// eye's own frame, so a raised eyebrow or a tilted head keeps its direction.
// Anchors run left to right along the underside of the upper lash, above the
// iris. This rig has a different vertex order for each eye.
export function upperLid(lash: Float32Array, white: Float32Array, side: "L" | "R") {
  const [a, mid, b] = (side === "L" ? [125, 116, 107] : [87, 78, 69]).map(i => 2 * i);
  const cx = lash[mid], radius = (lash[b] - lash[a]) / 2;
  if (!(radius > 0)) throw Error("胸像上眼睑网格和标记点不匹配 " + side);
  const band = [lash, white].map(vertices => {
    const weight = new Float32Array(vertices.length / 2);
    for (let j = 0; j < weight.length; ++j) {
      const u = Math.abs(vertices[2 * j] - cx) / radius;
      // Match the slope of the central parabola, easing to a flat tail.
      const bend = u <= 1 ? u * u : 1.6 - Math.max(0, 1.6 - u) ** 2 / .6;
      const y = 261 - vertices[2 * j + 1] * 368;
      // Share the correction with the outer thirds instead of enlarging the
      // whole eye. Use the same field for the fold and the clipping mask.
      weight[j] = (.73 - bend) * (1 - fill(y, 227, 235));
    }
    return { vertices, weight };
  });
  return (open: number, smile: number) => {
    const strength = fill(open, .21, .68) * (1 - fill(smile, .08, .4));
    if (!strength) return;
    const dx = lash[b] - lash[a], dy = lash[b + 1] - lash[a + 1];
    const span = Math.hypot(dx, dy);
    if (span < 1e-6) return;
    const nx = -dy / span, ny = dx / span;
    const rise = (lash[mid] - lash[a]) * nx + (lash[mid + 1] - lash[a + 1]) * ny;
    // A shallow arch. Leave already curved lids, smiles and blinks intact.
    const amount = strength * clamp(.035 * span - rise, 0, 3.4 / 368);
    if (!amount) return;
    for (const { vertices, weight } of band) {
      for (let j = 0; j < weight.length; ++j) {
        vertices[2 * j] += nx * amount * weight[j];
        vertices[2 * j + 1] += ny * amount * weight[j];
      }
    }
  };
}

// The free wisp over the left lapel is only a few vertices wide. On a
// large turn its two edges can cross. Sample the motion of three sections
// and bend both edges together, preserving the taper painted in the PSD.
export function lapelWisp(vertices: Float32Array) {
  const rest = vertices.slice();
  const sections = [298, 323, 345].map(y => ({ y, points: [] as number[], dx: 0, dy: 0 }));
  const tip: { i: number; weight: number; a: number; b: number; c: number }[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    const y = 261 - rest[i + 1] * 368;
    for (const section of sections) {
      if (Math.abs(section.y - y) < 8) section.points.push(i);
    }
    if (y <= 292) continue;
    const t = clamp((y - 298) / 47, 0, 1);
    tip.push({ i, weight: fill(y, 292, 320), a: (1 - t) ** 2, b: 2 * (1 - t) * t, c: t * t });
  }
  if (sections.some(s => !s.points.length)) throw Error("胸像鬓发网格缺少发梢");
  return () => {
    for (const s of sections) {
      let dx = 0, dy = 0;
      for (const i of s.points) {
        dx += vertices[i] - rest[i];
        dy += vertices[i + 1] - rest[i + 1];
      }
      s.dx = dx / s.points.length;
      s.dy = dy / s.points.length;
    }
    const [root, bend, end] = sections;
    for (const { i, weight, a, b, c } of tip) {
      vertices[i] += weight * (rest[i] + a * root.dx + b * bend.dx + c * end.dx - vertices[i]);
      vertices[i + 1] += weight * (rest[i + 1] + a * root.dy + b * bend.dy + c * end.dy - vertices[i + 1]);
    }
  };
}

// The original portrait artboard uses 368 units per model unit. Cache the
// influence of the clavicle, tie and hair ends on the neutral mesh only.
// Keep Cubism's animated vertices intact for the next physics step.
export function portraitDrape(rig: Live2DAvatar) {
  const model = rig.getModel();
  const { drawables, parameters } = model.getModel();
  const parameter = (name: string) => {
    const i = parameters.ids.indexOf("Param" + name);
    if (i < 0) throw Error("胸像缺少参数 " + name);
    return () => parameters.values[i];
  };
  const yaw = parameter("BodyAngleX"), pitch = parameter("BodyAngleY");
  const tilt = parameter("BodyAngleZ"), lean = parameter("BodyLean"), breath = parameter("Breath");
  const layers = drawables.ids.map((id, index) => {
    const source = drawables.vertexPositions[index];
    const n = source.length / 2;
    const shift = new Float32Array(n), shoulder = new Float32Array(n), side = new Float32Array(n);
    const tie = new Float32Array(n), drape = new Float32Array(n);
    const coat = /^ArtMesh(Topwear2?|Layer|Handwear[RL]|Neck)$/.test(id);
    for (let j = 0; j < n; ++j) {
      const x = 290 + source[2 * j] * 368, y = 261 - source[2 * j + 1] * 368;
      shift[j] = 1 - .76 * fill(y, 315, 456);
      if (coat) {
        side[j] = clamp((x - 294) / 103, -1, 1);
        shoulder[j] = fill(y, 287, 337) * (1 - fill(y, 369, 435));
        if (id === "ArtMeshTopwear") tie[j] = fill(y, 334, 426) * (1 - fill(Math.abs(x - 295), 9, 34));
      }
      // The long strand rests on the front of the coat. Its roots travel
      // with the temple, only the lower part catches on the shoulder.
      if (id === "ArtMeshFrontHair") drape[j] = fill(y, 267, 398);
      if (id === "ArtMeshFrontHair3") drape[j] = .28 * fill(y, 259, 351);
      if (id === "ArtMeshBackHair") drape[j] = .33 * fill(y, 265, 421);
    }
    return { source, vertices: source.slice(), shift, shoulder, side, drape, tie };
  });
  // At a wide-open exclamation the exported rig flattens the aperture
  // as the brows come down. Expand along the rotated face's vertical axis.
  // Both lips follow the mouth. Both lash lines follow the sclera mask.
  const mesh = (name: string) => layers[drawables.ids.indexOf("ArtMesh" + name)].vertices;
  const wisp = lapelWisp(mesh("FrontHair3"));
  const lips = [mesh("Mouth"), mesh("Mouth_lip_0"), mesh("Mouth_lip_1")];
  const eyes = (["L", "R"] as const).map(side => ({
    parts: [mesh("Eyewhite" + side), mesh("Eyelash" + side)],
    open: parameter("Eye" + side + "Open"),
    lift: parameter("Eye" + side + "Bounce"),
    smile: parameter("Eye" + side + "Smile"),
    lid: upperLid(mesh("Eyelash" + side), mesh("Eyewhite" + side), side),
  }));
  const jaw = parameter("JawOpen"), mouth = parameter("MouthOpenY"), rollZ = parameter("AngleZ");
  function expand(parts: Float32Array[], amount: number) {
    if (amount <= 0) return;
    const radians = rollZ() * Math.PI / 180;
    const x = Math.sin(radians), y = Math.cos(radians);
    let min = Infinity, max = -Infinity;
    const mask = parts[0];
    for (let i = 0; i < mask.length; i += 2) {
      const projection = mask[i] * x + mask[i + 1] * y;
      min = Math.min(min, projection);
      max = Math.max(max, projection);
    }
    const center = .5 * (min + max);
    for (const part of parts) {
      for (let i = 0; i < part.length; i += 2) {
        const delta = (part[i] * x + part[i + 1] * y - center) * amount;
        part[i] += delta * x;
        part[i + 1] += delta * y;
      }
    }
  }
  const original = model.getDrawableVertices.bind(model);
  model.getDrawableVertices = i => layers[i]?.vertices ?? original(i);
  const weight = new Follow(), lift = new Follow(), roll = new Follow(), collar = new Follow(), strand = new Follow();
  return (dt: number) => {
    const dx = weight.at(dt, tilt() * 1.63 + yaw() * .48, 12);
    const up = lift.at(dt, pitch() * .63 + Math.max(0, -lean()) * .4 + 1.2 * (breath() - .14), 16);
    const angle = roll.at(dt, tilt() * 1.18 + yaw() * .32, 14);
    const knot = collar.at(dt, clamp(-.065 * weight.v - .69 * tilt(), -5.2, 5.2), 11);
    const drag = strand.at(dt, clamp(-.053 * weight.v - .55 * angle, -5.8, 5.8), 13);
    for (const { source, vertices, shift, side, shoulder, drape, tie } of layers) {
      for (let i = 0, j = 0; i < source.length; i += 2, ++j) {
        vertices[i] = source[i] + (dx * shift[j] + knot * tie[j] + drag * drape[j]) / 368;
        vertices[i + 1] = source[i + 1] + (shoulder[j] * (up + side[j] * angle)
          + drape[j] * (up + .7 * angle)) / 368;
      }
    }
    wisp();
    expand(lips, .245 * jaw() * fill(mouth(), .6, .98));
    for (const eye of eyes) {
      expand(eye.parts, .21 * eye.lift() * fill(eye.open(), 1.38, 1.86));
      eye.lid(eye.open(), eye.smile());
    }
  };
}
