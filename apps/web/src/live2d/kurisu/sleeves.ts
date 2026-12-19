import type { Arm, Point } from "./body";
import type { GL, Live2DAvatar } from "../avatar";
import { fill } from "./life";

// A 256-unit sheet at 4x. The hand, each digit, both sleeves and the cuff
// keep separate UVs. Only joint coordinates change after this one upload.
function atlas() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d")!;
  c.scale(4, 4);
  c.lineJoin = c.lineCap = "round";
  const ink = "#1b2023", cloth = "#edf3ef", shade = "#a8b7b3";
  const skin = "#eed9c9", skinInk = "#3e2926";
  function paint(path: string, color: string, stroke = "", width = 1.18) {
    const d = new Path2D(path);
    if (color) { c.fillStyle = color; c.fill(d); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(d); }
  }

  c.save();
  c.translate(39, 32);
  paint("M-29 -11 Q-12 -28 9 -22 C25 -19 26 -1 26 25 Q29 85 24 122 L27 168 Q29 195 11 201 Q-9 206 -25 191 L-26 142 L-28 58Z", cloth, ink);
  paint("M-29 -8 L-12 25 Q-16 91 -7 131 L-1 153 L3 131 Q6 159 16 169 L9 200 L-24 191 L-26 80Z", shade);
  paint("M17 3 Q26 43 21 80 L14 31 L5 8Z", "#fcfffc");
  paint("M19 5 Q15 21 -5 41 M-11 31 L-6 65 M20 132 L24 164 M-11 124 L-3 151", "", "#55615f", .92);
  c.restore();

  c.save();
  c.translate(120, 34);
  // Cloth bunches at the inside of the elbow and fans slightly at the cuff.
  paint("M-22 6 Q-28 29 -17 67 L-15 158 L-20 164 Q-3 174 24 168 L26 102 Q31 65 27 36 Q31 8 25 0Z", "#1e2c3319");
  paint("M-23 146 L-20 175 Q0 180 20 173 L21 149Z", "#b9b7b9", ink);
  paint("M-5 174 Q7 174 18 169 L18 171 Q9 176 -5 176Z", "#eee8e2");
  const sleeve = "M-25 1 Q-28 19 -24 27 L-25 36 Q-19 99 -24 158 Q-26 168 4 168 Q26 166 24 157 L23 122 Q27 54 25 34 L27 23 Q24 8 25 -1";
  paint(sleeve + " Q24 -24 0 -25 Q-25 -26 -25 1Z", cloth);
  paint("M-25 1 Q-23 -18 -4 -24 L-14 4 L-5 36 L-14 23 Q-14 99 -8 148 L-4 163 L-23 163 L-22 70 L-25 36 L-24 27Z", shade);
  paint("M-25 18 L-12 9 L-2 22 L-8 7 L-14 2Z M21 19 L25 28 L19 47Z", "#c2ceca");
  paint("M15 13 L22 86 L18 148 L15 95 L10 33Z", "#fbfffd");
  paint("M-20 152 L-7 159 L6 165 L-19 162Z", "#98a8a4");
  paint(sleeve, "", ink);
  paint("M-25 1 Q-25 -26 0 -25 Q24 -24 25 -1", "", ink, 1.1);
  paint("M-24 10 L-8 34 L-12 10 L-3 21 M-13 0 Q4 4 15 -9 M20 155 Q15 159 0 164", "", "#4c5957", .88);
  // This irregular seam lies under the elbow crease in the relaxed pose.
  paint("M-25 0 Q-23 -18 -4 -24 Q-13 -22 -15 -6 L-9 5Z", shade);
  c.restore();

  c.save();
  c.translate(207, 26);
  paint("M-12 -14 Q-11 2 -15 13 C-18 20 -18 31 -16 37 Q-1 40 16 34 Q20 24 13 6 L12 -14Z", skin, skinInk, 1.08);
  paint("M-12 -10 L11 -10 L12 6 Q3 2 -14 12Z M-14 16 Q-9 28 4 31 L-12 37 Q-18 31 -14 16", "#ccac9a");
  paint("M5 7 Q15 17 14 27 L9 21 L5 10Z", "#f7e6d8");
  paint("M-8 25 Q-1 27 2 28 M11 33 L14 32", "", "#bf9886", .7);
  c.restore();
  // Digit starts are open so their seams vanish smoothly into the palm.
  for (const palm of [false, true]) {
    c.save();
    c.translate(185, palm ? 147 : 86);
    paint("M-4.6 -2 L-4.5 14 L-4.1 24 Q-3.8 36 -2.4 37 Q.3 39.1 2.9 37 Q4.2 36 4.3 21 L4.55 13 L4.5 -2", skin, skinInk, 1.02);
    paint("M-4 13 L-2 21 Q-1 34 0 37 L-2.1 36 L-3.5 25Z", "#dbb9a6");
    if (!palm) paint("M-2.5 31 Q-.5 29 2.35 30.8 L2.25 35 Q-.4 36.7 -2.1 35Z", "#f9e5dc", "#c69d90", .55);
    paint(palm ? "M-3 15 Q0 14 3 15 M-2 25 Q0 24 2 25" : "M-3 15 L.4 16 M-3 24 L-.7 24.5", "", "#b68879", .66);
    c.restore();
    c.save();
    c.translate(222, palm ? 147 : 90);
    if (palm) c.scale(-1, 1);
    paint("M0 -2 Q-6 3 -6.4 11 L-5.2 19 L-4.5 29 C-4 36 4.6 36 5 29 L5.3 19 Q7 12 7 9", skin, skinInk, 1.02);
    paint("M-5.6 9 L-4.6 17 L-3.6 28 L-1.5 32 L-1.9 19Z", "#d2ae9b");
    paint("M-3 26 Q0 24 2 26 M-3 18 L1 18.8", "", "#be8d7e", .76);
    c.restore();
  }
  return canvas;
}

type Mapping = (x: number, y: number) => [number, number];

// Build variable-length strips once. Shared strip edges keep the cloth
// continuous when the forearm points towards the camera.
function mesh(model: ReturnType<Live2DAvatar["getModel"]>, slot: number) {
  const uvs: number[] = [], indices: number[] = [];
  let vertices: Float32Array;
  function strip(u: number, v: number, radius: number, rows: number[], side: number) {
    const start = uvs.length;
    for (let i = 0; i < rows.length; ++i) {
      const a = uvs.length / 2;
      const texY = 1 - (v + rows[i]) / 256;
      uvs.push((u - radius) / 256, texY, (u + radius) / 256, texY);
      if (i > 0) {
        if (side === 1) indices.push(a - 2, a, a - 1, a - 1, a, a + 1);
        else indices.push(a - 2, a - 1, a, a - 1, a + 1, a);
      }
    }
    let lastOffset = 0;
    return (map: Mapping, offset = 0, cap = 1) => {
      let i = start;
      for (const row of rows) {
        for (let sign = -1; sign <= 1; sign += 2) {
          const [x, y] = map(sign * radius, row);
          if (offset !== lastOffset || row < 0) {
            uv[i + 1] = 1 - (v + (row < 0 ? row * cap : row) + offset) / 256;
          }
          vertices[i++] = (x - 290) / 1344;
          vertices[i++] = (757 - y) / 1344;
        }
      }
      lastOffset = offset;
    };
  }
  let uv: Float32Array;
  function bake() {
    uv = new Float32Array(uvs);
    const faces = new Uint16Array(indices);
    vertices = new Float32Array(uv.length);
    const layer: typeof model = Object.create(model);
    layer.getDrawableVertices = () => vertices;
    layer.getDrawableVertexUvs = () => uv;
    layer.getDrawableVertexIndices = () => faces;
    layer.getDrawableVertexIndexCount = () => faces.length;
    layer.getDrawableTextureIndex = () => slot;
    layer.getDrawableOpacity = () => 1;
    return layer;
  }
  return { strip, bake };
}

type Strip = ReturnType<typeof mesh>["strip"];
function local(a: Point, side: number, angle: number): Mapping {
  const c = Math.cos(angle), s = Math.sin(angle);
  return (x, y) => [a.x + side * (c * x - s * y), a.y + s * x + c * y];
}

function armature(side: number, back: Strip, front: Strip) {
  const upper = back(39, 32, 33, [-28, 0, 48, 116, 165, 208], side);
  const palm = front(207, 26, 23, [-20, 4, 21, 44], side);
  const digits = [0, 1, 2, 3].map(() => front(185, 86, 7, [-5, 14, 25, 41], side));
  const thumb = front(222, 90, 10, [-4, 4, 12, 20, 28, 36], side);
  const lower = front(120, 34, 36, [-30, -16, 0, 29, 78, 122, 148, 182], side);
  return (arm: Arm) => {
    const { shoulder: s, elbow: e, wrist: w, fold, turn, curl, spread, point } = arm;
    const axis = (a: Point, b: Point) => Math.atan2(side * (a.x - b.x), b.y - a.y);
    const up = local(s, side, axis(s, e)), fore = local(e, side, axis(e, w));
    const h = Math.hypot(s.x - e.x, s.y - e.y);
    const length = Math.hypot(w.x - e.x, w.y - e.y);
    upper((x, y) => up(x * (1 + .055 * fold), y < 0 ? y : y * h / 181));
    // Crop the elbow cap in texture space as the sleeve straightens.
    // Squashing the full cap into a pixel samples neighbouring mip tiles.
    const cap = .035 + .965 * fill(fold, 0, .74);
    lower((x, y) => {
      const along = y < 0 ? y * cap : y > 148 ?
        length + (y - 172) * Math.min(1, length / 82) :
        y * (length - 24 * Math.min(1, length / 82)) / 148;
      const width = 1 + .094 * fold * Math.max(0, 1 - Math.abs(y) / 69);
      return fore(x * width, along);
    }, 0, cap);
    const hand = local(w, side, arm.angle);
    const twist = 1 - 2 * fill(turn, .78, .98);
    const scale = (.62 + .44 * turn) * (.66 + .34 * twist * twist), depth = 1 + w.z * .00025;
    palm((x, y) => hand(x * scale, y * depth));
    for (let i = 0; i < digits.length; ++i) {
      const f = Math.min(1, curl * (.86 + .085 * i) * (i ? 1 : 1 - point));
      const angle = .08 + f * 1.27;
      const fan = (1.5 - i) * (.025 + .27 * spread) + f * .13 - (i ? 0 : point * .11);
      const length = [.91, 1, .925, .74][i];
      // At a tightly curled knuckle the last phalanx recedes behind the
      // second. Shorten its projection without inverting the triangle strip.
      const reach = (d: number, k: number) => d * Math.max(.28, Math.cos(angle * k));
      digits[i]((x, y) => {
        const flex = reach(Math.min(14, y), .57 + .42 * fill(f, .6, 1)) + reach(Math.min(11, Math.max(0, y - 14)), 1.12)
          + reach(Math.max(0, y - 25), 1.48);
        const sideBend = Math.sin(fan) * y + Math.sin(angle) * 3.5 * (y / 38) ** 2;
        return hand(((-12.6 + 8.4 * i - sideBend) * twist + x * (i === 3 ? .87 : 1)) * scale,
          ([36, 37, 36, 33][i] + length * Math.cos(fan) * flex) * depth);
      }, twist < 0 ? 61 : 0);
    }
    // Keep the base inside the palm through pronation. Only the free
    // segments fan out or fold across the fingers as the hand closes.
    thumb((x, y) => {
      const t = Math.max(0, y) / 34;
      const centre = -11.8 - 3 * Math.sin(Math.PI * t) + (curl * 19 - spread * 23 - 2) * t * t;
      return hand((centre * twist + x) * scale, (8 + y * (1 - .21 * spread - .15 * curl)) * depth);
    }, twist < 0 ? 57 : 0);
  };
}

export function sleeves(rig: Live2DAvatar, gl: GL) {
  const model = rig.getModel(), renderer = rig.getRenderer();
  const d = model.getModel().drawables;
  const index = (s: string) => d.ids.indexOf("ArtMesh" + s);
  const back = index("HandwearR"), other = index("HandwearL"), front = index("Layer");
  const slot = Math.max(...d.textureIndices) + 3; // The two previous slots hold blush and eye glints.
  const texture = gl.createTexture();
  if (!texture) throw Error("无法分配手臂纹理");
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  renderer.bindTexture(slot, texture);
  const behind = mesh(model, slot), above = mesh(model, slot);
  const right = armature(-1, behind.strip, above.strip);
  const left = armature(1, behind.strip, above.strip);
  const upper = behind.bake(), lower = above.bake();
  const native = renderer.drawMeshWebGL.bind(renderer);
  renderer.drawMeshWebGL = (obj, i) => {
    if (renderer.isGeneratingMask()) return native(obj, i);
    if (i === back) return native(upper, i);
    if (i === other) return;
    native(obj, i);
    if (i === front) native(lower, i);
  };
  return ([r, l]: [Arm, Arm]) => { right(r); left(l); };
}
