import { clamp } from "../pose";
import { fill, type sample } from "./reactions";

type Drawables = Pick<Live2DCubismCore.Drawables, "ids" | "vertexPositions" | "indices">;
type Pose = Pick<ReturnType<typeof sample>, "AngleX" | "AngleY" | "AngleZ" | "EarLift">;
const rad = Math.PI / 180;

// Bind a point in the drawing to a triangle, once, at rest. The two exports
// use different tessellations. A nearest vertex can be several units away
// from the little hook and makes the ruby orbit the ear as the head turns.
function pin(mesh: Float32Array, triangles: Uint16Array, x: number, y: number) {
  for (let i = 0; i < triangles.length; i += 3) {
    const a = 2 * triangles[i], b = 2 * triangles[i + 1], c = 2 * triangles[i + 2];
    const bx = mesh[b] - mesh[a], by = mesh[b + 1] - mesh[a + 1];
    const cx = mesh[c] - mesh[a], cy = mesh[c + 1] - mesh[a + 1];
    const dx = x - mesh[a], dy = y - mesh[a + 1];
    const det = bx * cy - by * cx;
    if (!det) continue;
    const u = (dx * cy - dy * cx) / det, v = (bx * dy - by * dx) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    return (m: Float32Array, axis: 0 | 1) =>
      (1 - u - v) * m[a + axis] + u * m[b + axis] + v * m[c + axis];
  }
  throw new Error("Frieren: ear attachment outside the mesh");
}

// Interpolate the input over the frame so a reversal at 30 Hz gives the
// same follow-through as at 120 Hz. Snap on load or a suspended tab.
function spring(stiffness: number, drag: number) {
  let previous: number | undefined, value = 0, velocity = 0;
  return (target: number, dt: number) => {
    if (previous === undefined || dt > .2) {
      value = target;
      velocity = 0;
    } else if (dt > 0) {
      const steps = Math.ceil(dt * 120), h = dt / steps;
      for (let k = 1; k <= steps; k++) {
        const goal = previous + (target - previous) * k / steps;
        velocity += (stiffness * (goal - value) - drag * velocity) * h;
        value += velocity * h;
      }
    }
    previous = target;
    return value;
  };
}

export function bindEars(raw: Drawables, output: Map<number, Float32Array>, width: number) {
  const mid = width === 400 ? 254 : 605;
  const sides = (["R", "L"] as const).flatMap(id => {
    const side = id === "R" ? -1 : 1;
    const n = raw.ids.indexOf("ArtMeshEars" + id + "2");
    const gem = raw.ids.indexOf("ArtMeshEars" + id);
    if (n < 0 || gem < 0) return [];
    const ear = raw.vertexPositions[n], drop = raw.vertexPositions[gem];
    const out = ear.slice(), ruby = drop.slice();
    output.set(n, out);
    output.set(gem, ruby);
    // The face is centred at x=694 in draw.cjs. The hinge at (625,200)
    // is shared by the gold ring on the ear and the top of the red drop.
    const root = pin(ear, raw.indices[n], side * 58 / width, (mid - 184) / width);
    const hookX = side * 69 / width, hookY = (mid - 200) / width;
    const hoop = pin(ear, raw.indices[n], hookX, hookY);
    const hinge = pin(drop, raw.indices[gem], hookX, hookY);
    const flex = new Float32Array(ear.length / 2);
    for (let i = 0; i < ear.length; i += 2) {
      const span = side * ear[i] * width;
      flex[i / 2] = fill(span, 56, 80) * (.45 + .55 * fill(span, 72, 133));
    }
    const tip = spring(395, 21), pendant = spring(143, 7.6);
    return [(f: Pose, dt: number) => {
      // Cubism already moves the roots and rolls the face. Project only
      // the outer part of each swept-back ear in head-local coordinates.
      const yaw = clamp(f.AngleX, -30, 30) * rad, roll = f.AngleZ * rad;
      const near = -side * Math.sin(yaw);
      const scale = Math.cos(yaw) + .38 * near;
      const lift = f.EarLift + .21 * f.AngleY + 18 * near;
      const trailing = tip(lift - side * f.AngleZ, dt) + side * f.AngleZ;
      const dx = root(ear, 0), dy = root(ear, 1);
      const cr = Math.cos(roll), sr = Math.sin(roll);
      for (let i = 0; i < ear.length; i += 2) {
        const w = flex[i / 2];
        const x = ear[i] - dx, y = ear[i + 1] - dy;
        const along = (cr * x - sr * y) * (1 + (scale - 1) * w);
        const up = sr * x + cr * y;
        const angle = side * rad * w * clamp(lift + w * (trailing - lift), -17, 17) - roll;
        const c = Math.cos(angle), s = Math.sin(angle);
        out[i] = dx + c * along - s * up;
        out[i + 1] = dy + s * along + c * up;
      }
      // Follow the actual moving hinge. A free pendant hangs vertically
      // at rest, even when the head stays tilted.
      const ax = hoop(out, 0), ay = hoop(out, 1);
      const hx = hinge(drop, 0), hy = hinge(drop, 1);
      const lag = (pendant(ax, dt) - ax) * width;
      const angle = roll + clamp(lag / 24, -.33, .33);
      const c = Math.cos(angle), s = Math.sin(angle);
      for (let i = 0; i < drop.length; i += 2) {
        const x = drop[i] - hx, y = drop[i + 1] - hy;
        ruby[i] = ax + c * x - s * y;
        ruby[i + 1] = ay + s * x + c * y;
      }
    }];
  });
  return (pose: Pose, dt: number) => {
    for (const move of sides) move(pose, dt);
  };
}
