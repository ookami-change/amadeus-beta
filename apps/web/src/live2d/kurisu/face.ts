import { CubismFramework } from "@framework/live2dcubismframework";
import type { CubismMotion } from "@framework/motion/cubismmotion";
import type { CubismMotionQueueEntry } from "@framework/motion/cubismmotionqueueentry";
import type { GL, Live2DAvatar } from "../avatar";
import type { ConversationPose } from "./portrait";
import { neutralPose } from "../../pose";
import { Follow, fill, focusDetails, type LivingIdle, type blinkAt } from "./life";
export type Reaction = {
  file: string;
  name: string;
  time: number;
  motion: CubismMotion;
  entry: CubismMotionQueueEntry;
};
// Calibrated to the artwork in this export. Face paint shares the original face mesh.
// Use its rest coordinates as UVs; it turns and bends with the skin, under the bangs.
export function finish(rig: Live2DAvatar, gl: GL, variant: "full" | "portrait", metrics?: HTMLCanvasElement) {
  const full = variant === "full";
  const frameworkId = (name: string) => CubismFramework.getIdManager().getId(name);
  const model = rig.getModel(), renderer = rig.getRenderer();
  const drawables = model.getModel().drawables;
  const faceIndex = drawables.ids.indexOf("ArtMeshFace");
  const cheek = frameworkId('ParamCheek'), mouth = frameworkId('ParamMouthForm');
  const width = frameworkId('ParamMouthPuckerWiden');
  const left = frameworkId('ParamMouthCornerL'), right = frameworkId('ParamMouthCornerR');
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
  layer.getDrawableOpacity = () => warm * .61;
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
  const param = (name: string) => frameworkId("Param" + name);
  const aperture = param("MouthOpenY"), lidL = param("EyeLOpen"), lidR = param("EyeROpen");
  const lipIds = [aperture, mouth, width, left, right, param("MouthX"), param("MouthFunnel"), param("JawOpen")];
  const spoken = new Float32Array(lipIds.length);
  const params = model.getModel().parameters;
  const last = new Float32Array(params.values.length);
  const from = new Float32Array(last.length);
  let previous: Reaction | undefined, crossfade = false;
  const handles = new Map<string, ReturnType<typeof param>>();
  const named = (k: string) => {
    if (!handles.has(k)) handles.set(k, param(k));
    return handles.get(k)!;
  };
  const angles = ["AngleX", "AngleY", "AngleZ", "BodyAngleX", "BodyAngleY", "BodyAngleZ", "BodyLean"].map(k => ({ id: named(k), f: new Follow() }));
  const ocular = ["EyeBallX", "EyeBallY"].map(k => named(k));
  return (
    reaction: Reaction | undefined, manual: ReturnType<typeof blinkAt> | undefined,
    voice: boolean, idle: LivingIdle, dt: number, mode: string, stance?: ReturnType<ConversationPose["apply"]>,
  ) => {
    const read = (id: typeof cheek) => model.getParameterValueById(id);
    const write = (id: typeof cheek, x: number) => model.setParameterValueById(id, x);
    const rest = Math.max(0, 1 - rig.mouthWeight() * 3.9);
    write(mouth, read(mouth) + rest * .045);
    write(width, read(width) - .4 * rest);
    if (stance) {
      write(named("BodyLean"), stance.lean);
      write(named("BrowLY"), stance.brow);
      write(named("BrowRY"), stance.brow * .68);
      // Multiply the aperture to let a blink finish even during an interruption.
      write(lidL, read(lidL) * (1 + stance.lids));
      write(lidR, read(lidR) * (1 + stance.lids));
      if (!voice) write(mouth, read(mouth) + rest * stance.smile);
    }
    if (voice && reaction) {
      for (let i = 0; i < lipIds.length; i++) spoken[i] = read(lipIds[i]);
    }
    // A second choice during a take inherits the visible expression. Blend
    // before filtering and before hair physics so neither gets applied twice.
    if (previous !== reaction) {
      crossfade = !!previous && !!reaction;
      if (crossfade) from.set(last);
      previous = reaction;
    }
    if (reaction) {
      reaction.motion.updateParameters(model, reaction.entry, reaction.time);
      if (crossfade) {
        const t = fill(reaction.time, 0, .195);
        for (let i = 0; i < from.length; i++) params.values[i] = from[i] + (params.values[i] - from[i]) * t;
        if (t === 1) crossfade = false;
      }
      last.set(params.values);
      if (voice) {
        for (let i = 0; i < lipIds.length; i++) write(lipIds[i], spoken[i]);
      }
    }
    warm = read(cheek);
    if (manual) {
      write(lidL, Math.min(manual.eyeOpen + manual.lidOffset, read(lidL)));
      write(lidR, Math.min(manual.eyeOpen - manual.lidOffset, read(lidR)));
    }
    const kind = reaction?.name ?? mode;
    // A short compliant transition lets a reaction interrupt the free idle at any angle.
    for (let i = 0; i < angles.length; i++) {
      const { id, f } = angles[i], goal = read(id);
      if (!reaction && mode !== 'idle') {
        f.x = goal;
        f.v = 0;
      }
      else
        write(id, f.at(dt, goal, i < 3 ? 48 : 32));
    }
    if (reaction || mode === 'idle') {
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
    if (metrics) {
      metrics.dataset.blush = String(warm);
      metrics.dataset.lean = String(read(named("BodyLean")));
      metrics.dataset.gaze = String(read(ocular[0]));
      metrics.dataset.tilt = String(read(lightRoll));
      metrics.dataset.shoulder = String(read(named("BodyAngleX")));
      metrics.dataset.open = String(read(aperture));
      metrics.dataset.eyeL = String(read(lidL));
      metrics.dataset.eyeR = String(read(lidR));
    }
  };
}
