import type { GL, Live2DAvatar } from "../avatar";
import type { Pose } from "../../pose";
import { BodyMotion, type Cue } from "./body";
import { fill } from "./life";
import { sleeves } from "./sleeves";

const scale = 1344, cx = 290, cy = 757;
const offset = (x: number, y: number) => Math.hypot(x, y);

// All garment anchors are measured on the 1344-unit artboard of the full
// white-coat PSD. Keep the Core buffers unchanged, including the clip masks.
export function fullBody(rig: Live2DAvatar, gl: GL) {
  const model = rig.getModel();
  const core = model.getModel();
  const { ids, vertexPositions } = core.drawables;
  const parameters = core.parameters;
  const param = (name: string) => {
    const i = parameters.ids.indexOf("Param" + name);
    if (i < 0) throw Error("全身模型缺少参数 " + name);
    return () => parameters.values[i];
  };
  const right = param("ArmRSwing"), left = param("ArmLSwing");
  const roll = param("BodyAngleZ"), yaw = param("BodyAngleX");
  const layers = ids.map((name, i) => {
    const source = vertexPositions[i];
    const rest = Float32Array.from(source, (v, j) => j % 2 ? cy - scale * v : cx + scale * v);
    return { name, source, rest, draw: source.slice() };
  });
  const layer = (name: string) => {
    const mesh = layers.find(m => m.name === "ArtMesh" + name);
    if (!mesh) throw Error("全身模型缺少图层 " + name);
    return mesh;
  };
  const legs = layer("Bottomwear"), coat = layer("Topwear2");
  const shoes = layer("Footwear"), tie = layer("Topwear");
  const hair = layer("BackHair");
  const motion = new BodyMotion();
  const paint = sleeves(rig, gl);
  const original = model.getDrawableVertices.bind(model);
  model.getDrawableVertices = i => layers[i]?.draw ?? original(i);

  // Sample the actual moving coat, not an estimate from the head angle.
  function joint(mesh: typeof coat, x: number, y: number, side: number) {
    const { rest, draw } = mesh;
    let j = 0;
    for (let i = 2; i < rest.length; i += 2) {
      if (offset(rest[i] - x, rest[i + 1] - y) < offset(rest[j] - x, rest[j + 1] - y)) j = i;
    }
    return () => ({
      x: cx + draw[j] * scale + x - rest[j],
      y: cy - draw[j + 1] * scale + y - rest[j + 1],
      z: -side * yaw() * 1.55,
    });
  }
  const shoulderR = joint(coat, 205, 378, -1), shoulderL = joint(coat, 379, 378, 1);
  const chin = joint(layer("Face"), 290, 298, 0);
  return (dt: number, pose: Pose, kind: string, speech: number, idle: boolean) => {
    const cue: Cue = {
      kind, left: left(), right: right(), roll: roll(), yaw: yaw(),
      wave: pose.wave, breath: pose.breath, speech, idle,
    };
    const state = motion.step(dt, cue);
    const { hip, waist, drape, knot } = state;
    const load = Math.min(1, Math.abs(hip) / 18);
    const dip = 1.4 * load * load;
    for (const mesh of layers) {
      const { rest, draw, source } = mesh;
      if (mesh === shoes) continue;
      for (let i = 0; i < rest.length; i += 2) {
        const x = rest[i], y = rest[i + 1];
        if (mesh === legs) {
          const knee = 1 - fill(y, 1055, 1272);
          const free = Math.max(0, (x < 300 ? hip : -hip) / 19);
          draw[i] = (x - cx + knee * (hip * .76 + (x < 300 ? 6 : -6) * free)) / scale;
          draw[i + 1] = (cy - y - knee * (dip + free * 3)) / scale;
          continue;
        }
        let dx = hip * .64, dy = dip;
        if (mesh === coat) {
          const belt = fill(y, 415, 703), tail = fill(y, 663, 1080);
          dx += belt * (.36 * hip - .26 * waist) + tail * (drape - hip);
          dy += (.012 * hip - .009 * waist) * (x - 296) * belt * .15;
        }
        if (mesh === tie) dx += knot * fill(y, 337, 441) * (1 - fill(Math.abs(x - 295), 7, 33));
        if (mesh === hair) dx += (drape - hip) * .4 * fill(y, 271, 555);
        draw[i] = source[i] + dx / scale;
        draw[i + 1] = source[i + 1] - dy / scale;
      }
    }
    cue.chin = chin();
    const arms = motion.arms(dt, cue, state, shoulderR(), shoulderL());
    paint(arms);
    return { arms, state };
  };
}
