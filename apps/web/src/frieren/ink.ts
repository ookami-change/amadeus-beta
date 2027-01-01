import type { Live2DAvatar } from "../live2d/avatar";
import { fill } from "./reactions";

// The native vowel meshes must stay at the same height as the ink lip.
export const poutLift = 6.4;

// The reaction switches drawing style. The short ink hatches share a
// texture, with a separate UV region for the tiny double curve of the lip.
// Local coordinates run from -16 to +16 on each tile, with y down.
function brushStrokes() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const c = canvas.getContext("2d")!;
  c.setTransform(8, 0, 0, 8, 128, 128);
  c.fillStyle = "#19151a";
  c.fill(new Path2D(`
    M-11.9 -1.7 Q-4 -4 10.7 -4.1 L9.7 -3 L12 -3.1
    L10.9 -1.7 L12.1 -1.7 L11 0 L11.4 2.4
    Q1.6 2 -10.9 5.2 L-9.8 4 L-12.5 4.4 L-10.4 2.8
    L-12.4 3 L-11.9 1.7 L-12.6 1 L-10.9 .2 L-12.7 .3 Z`));
  c.strokeStyle = "#221c22";
  c.lineWidth = .62;
  c.stroke(new Path2D("M-12 -2.6 Q-4 -4.5 9 -4.7 M-9.4 5.3 Q-4 3.8 3.7 3.2 M8.2 2.8 l2.6 .1"));
  c.translate(32, 0);
  c.lineCap = "round";
  c.strokeStyle = "#583c37";
  c.lineWidth = .61;
  c.stroke(new Path2D("M-10 -1.3 Q-6 3.4 -.3 -.76 Q-.04 -1.1 .3 -.78 Q6 3.6 10.1 -1.15"));
  return canvas;
}

// Supply extra, unmasked meshes in the existing drawing order. Draw the
// ink *after* the lash and lip are drawn, and never during the iris mask
// pass. All three anchors come from the deformed model, in model space.
export function attachInk(rig: Live2DAvatar, width: number) {
  const model = rig.getModel(), raw = model.getModel().drawables;
  const anchors = ["EyelashR", "EyelashL", "Mouth_lip_0"].map(id => raw.ids.indexOf("ArtMesh" + id));
  if (anchors.includes(-1)) return;
  const renderer = rig.getRenderer();
  const gl = renderer.gl;
  const texture = gl.createTexture();
  if (!texture) return;
  const slot = renderer.getBindedTextures().size;
  const previous = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const premultiplied = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, brushStrokes());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, previous);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplied);
  renderer.bindTexture(slot, texture);
  const release = rig.release.bind(rig);
  rig.release = () => {
    renderer.getBindedTextures().delete(slot);
    gl.deleteTexture(texture);
    release();
  };

  const vertices = new Float32Array(8);
  const uv = [
    Float32Array.of(0,1, .5,1, 0,0, .5,0),
    Float32Array.of(.5,1, 0,1, .5,0, 0,0),
    Float32Array.of(.5,1, 1,1, .5,0, 1,0)
  ];
  const indices = Uint16Array.of(0,2,1, 1,2,3);
  const quad: typeof model = Object.create(model);
  const alpha = [0, 0, 0];
  let tile = 0, c = 1, s = 0;
  quad.getDrawableVertices = () => vertices;
  quad.getDrawableVertexUvs = () => uv[tile];
  quad.getDrawableVertexIndices = () => indices;
  quad.getDrawableVertexIndexCount = () => indices.length;
  quad.getDrawableTextureIndex = () => slot;
  quad.getDrawableOpacity = () => alpha[tile];

  const draw = renderer.drawMeshWebGL.bind(renderer);
  renderer.drawMeshWebGL = (obj, index) => {
    const mask = renderer.isGeneratingMask();
    draw(obj, index);
    if (mask || !alpha[0]) return;
    tile = anchors.indexOf(index);
    if (tile === -1 || !alpha[tile]) return;
    const mesh = raw.vertexPositions[index];
    let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity;
    for (let i = 0; i < mesh.length; i += 2) {
      left = Math.min(left, mesh[i]); right = Math.max(right, mesh[i]);
      top = Math.max(top, mesh[i + 1]); bottom = Math.min(bottom, mesh[i + 1]);
    }
    // In the simplified drawing the eyes sit higher and closer together.
    const eye = tile !== 2;
    const cx = (left + right) / 2, cy = (bottom + top) / 2;
    const size = 16 / width;
    const sx = eye ? (right - left) / 40 * 16 : size;
    const inward = (tile === 0 ? 4.3 : -4.3) / width;
    for (let i = 0; i < 4; ++i) {
      const x = (i % 2 ? sx : -sx) + (eye ? inward : 0);
      const y = (i < 2 ? size : -size) + (eye ? 2 : poutLift) / width;
      vertices[2 * i] = cx + c * x + s * y;
      vertices[2 * i + 1] = cy + c * y - s * x;
    }
    draw(quad, index);
  };
  return (line: number, lip: number, roll: number) => {
    alpha[0] = alpha[1] = line;
    alpha[2] = lip;
    const a = roll * Math.PI / 180;
    c = Math.cos(a);
    s = Math.sin(a);
  };
}

export function inkAmount(angle: number, open: number) {
  return fill(angle, .55, .91) * (1 - fill(open, .01, .21));
}
