import type { Live2DAvatar } from "../live2d/avatar";
import { poutLift } from "./ink";
import { fill, type sample } from "./reactions";

// Deform the post-physics mesh in face-local units. The mouth interior
// and both lip contours must follow the same curve, including on release.
type Face = ReturnType<typeof sample>;
function bounds(mesh: Float32Array) {
  let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity;
  for (let i = 0; i < mesh.length; i += 2) {
    left = Math.min(left, mesh[i]); right = Math.max(right, mesh[i]);
    top = Math.max(top, mesh[i + 1]); bottom = Math.min(bottom, mesh[i + 1]);
  }
  return { x: (right + left) / 2, y: (top + bottom) / 2, r: Math.max(.0001, (right - left) / 2) };
}

export function expression(rig: Live2DAvatar, output: Map<number, Float32Array>, width: number) {
  const raw = rig.getModel().getModel().drawables;
  const parts = raw.ids.flatMap((id, n) => {
    const mouth = /^ArtMeshMouth(?:_lip_[01])?$/.test(id);
    const brow = /^ArtMeshEyebrow[LR](_SeeThrough)?$/.test(id);
    const face = id === "ArtMeshFace", ear = /^ArtMeshEars[LR]2$/.test(id);
    const lash = id.startsWith("ArtMeshEyelash");
    const eye = lash || /^ArtMesh(?:Eyewhite|Irides)[LR]$/.test(id);
    if (!mouth && !brow && !face && !ear && !eye) return [];
    const mesh = raw.vertexPositions[n];
    const side = /L(2|_SeeThrough)?$/.test(id) ? 1 : -1;
    const white = eye ? raw.vertexPositions[raw.ids.indexOf(side === 1 ? "ArtMeshEyewhiteL" : "ArtMeshEyewhiteR")] : null;
    // Both the silver brow and the thin crease are drawn on the same part.
    // Cache the crease weights in the neutral mesh before any motion.
    const crease = brow ? new Float32Array(mesh.length / 2) : null;
    if (crease) {
      const { y } = bounds(mesh);
      for (let i = 1; i < mesh.length; i += 2) crease[(i - 1) / 2] = fill((y - mesh[i]) * width, -.55, 2.33);
    }
    return [{ n, mesh, mouth, crease, face, ear, lash, white, side, out: mesh.slice() }];
  });
  const lips = raw.vertexPositions[raw.ids.indexOf("ArtMeshMouth_lip_0")];
  const colors = rig.getModel().getOverrideMultiplyAndScreenColor?.();
  const irises = raw.ids.flatMap((id, n) => id.startsWith("ArtMeshIrides") ? [n] : []);
  return (f: Face, silent: number) => {
    // Use the double curl only on a held, silent mouth. A vowel takes
    // priority on the first frame of speech.
    const curl = f.CheekPuff * silent;
    const round = fill(f.MouthOpenY, 0, .12) * silent;
    const smug = fill(f.MouthPuckerWiden, -.35, .88) * fill(f.MouthForm, .03, .41) * silent;
    const sad = fill(f.BrowLAngle, .17, .93);
    const focus = fill(-f.EyeBallForm, .04, .72);
    const catchlight = fill(f.EyeBallForm, .1, .48);
    if (colors) for (const n of irises) {
      colors.setDrawableMultiplyColorEnabled(n, focus > 0);
      colors.setDrawableScreenColorEnabled(n, focus + catchlight > 0);
      if (focus) colors.setDrawableMultiplyColorByRGBA(n, 1 - .17 * focus, 1 - .07 * focus, 1);
      if (focus + catchlight) colors.setDrawableScreenColorByRGBA(n, .03 * catchlight, .075 * catchlight + .05 * focus, .109 * focus);
    }
    const line = sad * (1 - fill(f.EyeLOpen, 0, .21));
    const squint = fill(f.EyeLSquint, 0, .72) * fill(f.EyeLOpen, .04, .42);
    const mouthWeight = f.CheekPuff + round + smug;
    const lip = mouthWeight && lips ? bounds(lips) : undefined;
    const droop = sad * fill(-f.AngleY, .12, 2.3);
    const roll = f.AngleZ * Math.PI / 180;
    for (const { n, mouth, crease, face, ear, mesh, out, side, lash, white } of parts) {
      const weight = mouth ? mouthWeight : crease || face ? sad : ear ? droop : squint + (lash ? line : 0);
      if (!weight) { output.delete(n); continue; }
      const { x, y, r } = mouth && lip ? lip : bounds(squint && white ? white : mesh);
      for (let i = 0; i < mesh.length; i += 2) {
        const dx = mesh[i] - x, dy = mesh[i + 1] - y;
        const q = dx / r;
        if (mouth) {
          const trough = Math.sin(Math.min(1, Math.abs(q)) * Math.PI);
          out[i] = mesh[i] + (.14 * curl - .38 * round + .92 * smug) * dx;
          out[i + 1] = mesh[i + 1] + f.CheekPuff * poutLift / width
            + curl * (.42 * dy + (.75 - 1.93 * trough) / width)
            + .3 * round * dy + smug * (.33 * dy + (3.87 - 1.63 * q * q + 2.48 * q ** 4 + .15 * q) / width);
        } else if (face) {
          const down = -dy * width;
          const cheek = fill(down, 10, 39) * (1 - fill(down, 56, 74));
          // Smooth the pointed chin on both sides of the rolled centreline.
          const jaw = fill(down, 32, 53), offset = dx * width + roll * down;
          const roundChin = 2.85 - .55 * (Math.hypot(offset, 3.6) - 3.6) + .01045 * offset * offset;
          out[i] = mesh[i] + sad * dx * .047 * cheek;
          out[i + 1] = mesh[i + 1] + sad * jaw * roundChin / width;
        } else if (ear) {
          // Weight is zero at the earring and root so the hook stays fixed.
          out[i] = mesh[i];
          out[i + 1] = mesh[i + 1] - droop * 15 * fill(q * side, -.5, 1) / width;
        } else if (crease) {
          // Treat the brow and its copy behind the fringe alike.
          const fold = crease[i / 2];
          const baseline = y - (9.4 + 2.15 * q * side + .8 * q * q) / width;
          out[i] = mesh[i] - .19 * sad * fold * dx;
          out[i + 1] = mesh[i + 1] - sad * ((1 - fold) * (2 * q * side + 1.6) / width
            + fold * .58 * (mesh[i + 1] - baseline));
        } else if (squint && white) {
          // Bend the white, clipped iris and liner about one common axis.
          const arch = Math.min(1.56, q * q);
          out[i] = mesh[i];
          out[i + 1] = mesh[i + 1] + squint * (1.41 - 3.64 * arch) / width;
        } else {
          // Cancel the slope of the rig's closed lash. Let just its outer
          // third fall, leaving the inner portion almost horizontal.
          const outward = q * side;
          const tip = fill(outward, .28, 1);
          out[i] = mesh[i] - .27 * line * dx;
          out[i + 1] = mesh[i + 1] + line * (-.61 * dy + (1.3 - 1.64 * outward - 4.8 * tip) / width);
        }
      }
      output.set(n, out);
    }
  };
}
