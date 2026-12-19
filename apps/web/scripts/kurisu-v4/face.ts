import { CubismFramework } from "@framework/live2dcubismframework";
import type { CubismMotion } from "@framework/motion/cubismmotion";
import type { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import type { Live2DAvatar } from "../../src/live2d/avatar";
import { neutralPose } from "../../src/pose";
import { Follow, fill, focusDetails, type LivingIdle, type blinkAt } from "./life";
export type Reaction = {
  file: string;
  time: number;
  motion: CubismMotion;
  entry: CubismMotionQueueEntry;
};
// Calibrated to the artwork in this export. Face paint shares the original face mesh.
// Use its rest coordinates as UVs; it turns and bends with the skin, under the bangs.
export function finish(rig: Live2DAvatar, gl: WebGL2RenderingContext) {
  const frameworkId = (name: string) => CubismFramework.getIdManager().getId(name);
  const model = rig.getModel(), renderer = rig.getRenderer();
  const drawables = model.getModel().drawables;
  const full = location.hash === "#full" || document.body.dataset.rig === "full";
  const faceIndex = drawables.ids.indexOf("ArtMeshFace");
  const cheek = frameworkId('ParamCheek'), mouth = frameworkId('ParamMouthForm');
  const width = frameworkId('ParamMouthPuckerWiden');
  const left = frameworkId('ParamMouthCornerL'), right = frameworkId('ParamMouthCornerR');
  const screen = document.querySelector("canvas")!;
  const art = document.createElement("canvas");
  art.width = 512;
  art.height = 256;
  const ctx = art.getContext("2d")!;
  for (const cx of [119, 393]) {
    ctx.save();
    ctx.translate(cx, 126);
    ctx.scale(1, .63);
    const blush = ctx.createRadialGradient(0, 0, 0, 0, 0, 107);
    blush.addColorStop(0, "rgba(236,98,103,.67)");
    blush.addColorStop(.51, "rgba(246,111,115,.42)");
    blush.addColorStop(1, "rgba(249,128,124,0)");
    ctx.fillStyle = blush;
    ctx.fillRect(-111, -111, 222, 222);
    ctx.strokeStyle = "rgba(202,68,68,.28)";
    ctx.lineCap = "round";
    ctx.lineWidth = 1.7;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 12 - 6, 5);
      ctx.lineTo(i * 12 + 3, -13);
      ctx.stroke();
    }
    ctx.restore();
  }
  const slot = Math.max(...drawables.textureIndices) + 1;
  function bindTexture(source: HTMLCanvasElement, index: number) {
    const texture = gl.createTexture();
    if (!texture)
      throw Error('无法分配表情纹理');
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    renderer.bindTexture(index, texture);
  }
  bindTexture(art, slot);
  rig.apply(neutralPose(), 0);
  const uv = Float32Array.from(model.getDrawableVertices(faceIndex));
  for (let i = 0; i < uv.length; i += 2) {
    const x = uv[i] * (full ? 1344 : 368);
    const y = (full ? 757 : 261) - uv[i + 1] * (full ? 1344 : 368);
    uv[i] = .5 + x / 114;
    uv[i + 1] = .5 - (y - 247.5) / 57;
  }
  const layer: typeof model = Object.create(model);
  layer.getDrawableTextureIndex = () => slot;
  layer.getDrawableVertexUvs = () => uv;
  let warm = 0;
  layer.getDrawableOpacity = () => warm * .78;
  // A small, camera-side catchlight. The iris shares the sclera's clipping
  // context, including the upper lid. Only UVs move relative to the iris.
  const glass = document.createElement("canvas");
  glass.width = glass.height = 256;
  const gc = glass.getContext("2d")!;
  const gleam = gc.createRadialGradient(116, 121, 3, 116, 121, 50);
  gleam.addColorStop(0, "rgba(202,212,255,.46)");
  gleam.addColorStop(1, "rgba(193,219,255,0)");
  gc.fillStyle = gleam;
  gc.fillRect(0, 0, 256, 256);
  gc.fillStyle = "rgba(252,250,255,.87)";
  gc.beginPath();
  gc.ellipse(115, 117, 9, 7, .2, 0, Math.PI * 2);
  gc.fill();
  gc.fillStyle = "rgba(237,246,255,.46)";
  gc.beginPath();
  gc.ellipse(134, 110, 3.5, 3.3, 0, 0, Math.PI * 2);
  gc.fill();
  bindTexture(glass, slot + 1);
  const eyeLight = new Map<number, {
    base: Float32Array;
    coords: Float32Array;
    glow: typeof model;
    opacity: number;
  }>();
  for (const side of ["L", "R"]) {
    const idx = drawables.ids.indexOf("ArtMeshIrides" + side);
    if (idx < 0)
      continue;
    const base = Float32Array.from(model.getDrawableVertices(idx)), coords = new Float32Array(base.length);
    for (let a = 0; a < 2; a++) {
      const values = base.filter((_, i) => i % 2 === a);
      const m = Math.min(...values), r = Math.max(...values) - m;
      for (let i = a; i < base.length; i += 2)
        base[i] = (base[i] - m) / r;
    }
    const glow: typeof model = Object.create(model), item = { base, coords, glow, opacity: 0 };
    glow.getDrawableTextureIndex = () => slot + 1;
    glow.getDrawableVertexUvs = () => coords;
    glow.getDrawableOpacity = () => item.opacity * model.getDrawableOpacity(idx);
    eyeLight.set(idx, item);
  }
  const native = renderer.drawMeshWebGL.bind(renderer);
  renderer.drawMeshWebGL = (obj, i) => {
    const masking = renderer.isGeneratingMask();
    const reflection = masking ? undefined : eyeLight.get(i);
    const clip = reflection && renderer.getClippingContextBufferForDrawable();
    native(obj, i);
    if (i === faceIndex && warm > .003 && !masking)
      native(layer, i);
    if (clip && reflection && reflection.opacity > .001) {
      renderer.setClippingContextBufferForDrawable(clip);
      native(reflection.glow, i);
    }
  };
  const lightYaw = frameworkId("ParamAngleX"), lightRoll = frameworkId("ParamAngleZ");
  function reflect(x: number, y: number, openL: number, openR: number) {
    const turn = model.getParameterValueById(lightYaw) / 30, roll = model.getParameterValueById(lightRoll) / 30;
    let side = 0;
    for (const data of eyeLight.values()) {
      data.opacity = fill(side++ ? openR : openL, .33, .92) * (.65 - .16 * Math.abs(turn));
      const dx = .095 + x * .092 + turn * .09 - roll * .033;
      const dy = -.105 + y * .083 - roll * .028;
      for (let i = 0; i < data.base.length; i += 2) {
        data.coords[i] = data.base[i] + dx;
        data.coords[i + 1] = data.base[i + 1] + dy;
      }
    }
  }
  const tone: Record<string, number> = {
    Listen: .04, Question: -.19, Correct: -.31, Reflect: -.165, Deflect: -.335, Stay: -.04,
    Angry: -.38, Tsundere: -.31, Cute: .28, Return: .12,
  };
  const base = .045, baseWidth = -.40;
  const param = (name: string) => frameworkId('Param' + name);
  const aperture = param('MouthOpenY'), lidL = param('EyeLOpen'), lidR = param('EyeROpen');
  const lipIds = [aperture, mouth, width, left, right, param('MouthX'), param('MouthFunnel')];
  const spoken = new Float32Array(lipIds.length);
  const handles = new Map<string, ReturnType<typeof param>>();
  const named = (k: string) => {
    if (!handles.has(k)) handles.set(k, param(k));
    return handles.get(k)!;
  };
  const angles = ["AngleX", "AngleY", "AngleZ", "BodyAngleX", "BodyAngleY", "BodyAngleZ"].map(k => ({ id: named(k), f: new Follow() }));
  const ocular = ["EyeBallX", "EyeBallY"].map(k => named(k));
  return (
    reaction: Reaction | undefined, manual: ReturnType<typeof blinkAt> | undefined,
    voice: boolean, idle: LivingIdle, dt: number, mode: string, action?: string,
  ) => {
    // Sample articulation before the motion layer, so audio owns the mouth while playing.
    if (reaction && voice) {
      for (let i = 0; i < lipIds.length; i++)
        spoken[i] = model.getParameterValueById(lipIds[i]);
    }
    if (reaction)
      reaction.motion.updateParameters(model, reaction.entry, reaction.time);
    const key = reaction?.file.slice(9, -13) ?? '';
    const acted = key === 'Return' || key === 'Angry' || key === 'Tsundere' || key === 'Cute';
    warm = model.getParameterValueById(cheek);
    const read = (id: typeof cheek) => model.getParameterValueById(id);
    const write = (id: typeof cheek, x: number) => model.setParameterValueById(id, x);
    if (acted && manual) {
      write(lidL, Math.min(manual.eyeOpen + manual.lidOffset, read(lidL)));
      write(lidR, Math.min(manual.eyeOpen - manual.lidOffset, read(lidR)));
    }
    const rest = Math.max(0, 1 - rig.mouthWeight() * 3.9);
    if (acted && voice) {
      for (let i = 0; i < lipIds.length; i++)
        write(lipIds[i], spoken[i]);
    }
    if (!acted || voice) {
      let mood = base;
      if (reaction) {
        const soften = Math.max(read(left), read(right));
        const d = Math.max(0, Math.min(reaction.time / .26, (reaction.motion.getDuration() - reaction.time) / .35, 1));
        mood += ((tone[key] ?? 0) - base + soften * .38) * d * d * (3 - 2 * d);
      }
      write(mouth, read(mouth) + rest * mood);
      write(width, read(width) + baseWidth * rest);
    }
    const kind = key || action || (mode === 'idle' ? 'idle' : mode);
    // A short compliant transition lets a reaction interrupt the free idle at any angle.
    for (let i = 0; i < angles.length; i++) {
      const { id, f } = angles[i], goal = read(id);
      if (!reaction && !action && mode !== 'idle') {
        f.x = goal;
        f.v = 0;
      }
      else
        write(id, f.at(dt, goal, i < 3 ? 48 : 32));
    }
    if (reaction || mode === 'idle' || action) {
      const ex = read(ocular[0]), ey = read(ocular[1]);
      const shape = focusDetails(ex, ey, read(lidL), read(lidR), idle.attention || 0, kind, idle.lift || 0, idle.ease || 0);
      for (const k of Object.keys(shape)) {
        const id = named(k);
        if (k.startsWith('Mouth') && voice)
          continue;
        if (k.startsWith('Brow') || k.startsWith('Mouth') || k.endsWith("Form")) {
          write(id, read(id) + shape[k] * (idle.activity ?? 1));
        }
        else
          write(id, shape[k]);
      }
    }
    reflect(read(ocular[0]), read(ocular[1]), read(lidL), read(lidR));
    screen.dataset.blush = String(warm);
    screen.dataset.open = String(read(aperture));
    screen.dataset.eyeL = String(read(lidL));
    screen.dataset.eyeR = String(read(lidR));
  };
}
