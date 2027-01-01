import type { Live2DAvatar } from "../live2d/avatar";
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
    if (!mouth && !brow && !/^ArtMeshEyelash[LR]$/.test(id)) return [];
    const mesh = raw.vertexPositions[n];
    return [{ n, mesh, mouth, brow, side: /L(_SeeThrough)?$/.test(id) ? 1 : -1, out: mesh.slice() }];
  });
  const lips = raw.vertexPositions[raw.ids.indexOf("ArtMeshMouth_lip_0")];
  return (f: Face) => {
    // Use the double curl only on a held, silent mouth. A vowel takes
    // priority on the first frame of speech.
    const silent = 1 - fill(rig.mouthWeight(), 0, .08);
    const curl = f.CheekPuff * silent;
    const round = fill(f.MouthOpenY, 0, .18) * silent;
    const sad = fill(f.BrowLAngle, .12, .95);
    const line = sad * (1 - fill(f.EyeLOpen, 0, .21));
    const lip = (curl || round) && lips ? bounds(lips) : undefined;
    for (const { n, mouth, brow, mesh, out, side } of parts) {
      const weight = mouth ? curl + round : brow ? sad : line;
      if (!weight) { output.delete(n); continue; }
      const { x, y, r } = mouth && lip ? lip : bounds(mesh);
      for (let i = 0; i < mesh.length; i += 2) {
        const dx = mesh[i] - x, dy = mesh[i + 1] - y;
        const q = dx / r;
        if (mouth) {
          const trough = Math.sin(Math.min(1, Math.abs(q)) * Math.PI);
          out[i] = mesh[i] + (.14 * curl - .43 * round) * dx;
          out[i + 1] = mesh[i + 1] + curl * (.42 * dy + (1.34 - 2.2 * trough) / width) + .39 * round * dy;
        } else if (brow) {
          // Treat the brow and its copy behind the fringe alike.
          out[i] = mesh[i];
          out[i + 1] = mesh[i + 1] - sad * (3.9 * q * side + .52) / width;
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
