/**
 * A Live2D model driven only by our own layers. Framework motions, eye blink,
 * breath and look effects are not used: idle, gaze and mouth come from the
 * Pose each frame. Physics (hair, skirt) and pose3 part fades still run.
 *
 * Requires the Cubism Core script to be loaded first (see core.ts).
 */
import { CubismDefaultParameterId as P } from "@framework/cubismdefaultparameterid";
import { CubismModelSettingJson } from "@framework/cubismmodelsettingjson";
import { CubismFramework } from "@framework/live2dcubismframework";
import { CubismMatrix44 } from "@framework/math/cubismmatrix44";
import { CubismUserModel } from "@framework/model/cubismusermodel";
import type { CubismIdHandle } from "@framework/id/cubismid";
import { GreetingLayer } from "./greeting";
import { OutfitRig } from "./outfit";
import { clamp, neutralPose, type Pose } from "../pose";
import { mouthShape } from "../facial";

/** The renderer takes either; WebGL 1 is the fallback when a browser has no WebGL 2. */
export type GL = WebGLRenderingContext | WebGL2RenderingContext;

/** Bytes received so far and the expected total, across all of a model's files. */
export type Progress = (loaded: number, total: number) => void;

export interface Framing {
  /** Model height in view units; the viewport is 2 units tall. */
  height: number;
  /** Where the model's centre sits, in view units (+y = up). */
  x: number;
  y: number;
}

export class Live2DAvatar extends CubismUserModel {
  readonly name: string;
  private ids!: Record<
    | "angleX"
    | "angleY"
    | "angleZ"
    | "bodyX"
    | "bodyY"
    | "bodyZ"
    | "eyeBallX"
    | "eyeBallY"
    | "eyeLOpen"
    | "eyeROpen"
    | "breath"
    | "mouthOpen"
    | "mouthForm",
    CubismIdHandle
  >;
  private mouthOpen = 0;
  private outfit?: OutfitRig;
  private greeting?: GreetingLayer;
  private textureCount = 0;

  setWind(enabled: boolean): void {
    if (this.outfit) this.outfit.wind = enabled;
  }

  get outfitProfile() {
    return this.outfit?.profile;
  }
  private guide?: { width: number; funnel: number; smileL: number; smileR: number };

  private constructor(
    name: string,
    private readonly shaderDir: string,
  ) {
    super();
    this.name = name;
  }

  /**
   * Load `dir/file` (a .model3.json) and its moc, textures, physics and pose.
   * The files download in parallel; on a slow link that download is the whole wait.
   */
  static async load(gl: GL, dir: string, file: string, shaderDir: string, onProgress?: Progress): Promise<Live2DAvatar> {
    const downloads = new Downloads(onProgress);
    const settingBytes = await downloads.bytes(dir + file);
    const { AmadeusOutfit } = JSON.parse(new TextDecoder().decode(settingBytes));
    const setting = new CubismModelSettingJson(settingBytes, settingBytes.byteLength);
    const avatar = new Live2DAvatar(file.replace(/\.model3\.json$/, ""), shaderDir);

    const optional = (name: string): Promise<ArrayBuffer | null> =>
      name ? downloads.bytes(dir + name) : Promise.resolve(null);
    const textureNames = Array.from({ length: setting.getTextureCount() }, (_, index) =>
      setting.getTextureFileName(index),
    );
    const [moc, physics, pose, ...textures] = await Promise.all([
      downloads.bytes(dir + setting.getModelFileName()),
      optional(setting.getPhysicsFileName()),
      optional(setting.getPoseFileName()),
      ...textureNames.map(optional),
    ]);

    avatar.loadModel(moc as ArrayBuffer, true);
    if (!avatar.getModel()) throw new Error(`Live2D 模型没有加载：${file}`);
    if (physics) avatar.loadPhysics(physics, physics.byteLength);
    if (pose) avatar.loadPose(pose, pose.byteLength);
    avatar.bindIds();
    if (AmadeusOutfit === "portrait" || AmadeusOutfit === "book") {
      avatar.apply(neutralPose(), 0);
      const model = avatar.getModel();
      const { ids, vertexPositions } = model.getModel().drawables;
      const outfit = new OutfitRig(AmadeusOutfit, ids, vertexPositions);
      avatar.outfit = outfit;
      // Supply corrected positions only at the renderer boundary. Core
      // still computes the original pose and physics afresh every frame.
      const original = model.getDrawableVertices.bind(model);
      model.getDrawableVertices = index => outfit.vertices.get(index) ?? original(index);
    }

    avatar.createRenderer(gl.drawingBufferWidth, gl.drawingBufferHeight);
    const renderer = avatar.getRenderer();
    renderer.startUp(gl);
    renderer.setIsPremultipliedAlpha(true);
    renderer.loadShaders(avatar.shaderDir);
    for (const [index, bytes] of textures.entries()) {
      if (bytes) renderer.bindTexture(index, await loadTexture(gl, bytes, textureNames[index]));
    }
    avatar.textureCount = textures.length;
    return avatar;
  }

  /** Write one frame's pose, then run physics and part fades. */
  apply(pose: Pose, delta: number, beforePhysics?: () => void): void {
    const model = this.getModel();
    model.loadParameters();
    const ids = this.ids;
    model.setParameterValueById(ids.angleX, pose.headYaw);
    model.setParameterValueById(ids.angleY, pose.headPitch);
    model.setParameterValueById(ids.angleZ, pose.headRoll);
    model.setParameterValueById(ids.bodyX, pose.bodyYaw);
    model.setParameterValueById(ids.bodyY, pose.bodyPitch);
    model.setParameterValueById(ids.bodyZ, pose.bodyRoll);
    model.setParameterValueById(ids.eyeBallX, clamp(pose.eyeX, -1, 1));
    model.setParameterValueById(ids.eyeBallY, clamp(pose.eyeY, -1, 1));
    const follow = 1 - 0.11 * clamp(-pose.eyeY, 0, 1);
    const left = clamp(pose.eyeOpen + pose.lidOffset, 0, 1) * follow;
    const right = clamp(pose.eyeOpen - pose.lidOffset, 0, 1) * follow;
    model.setParameterValueById(ids.eyeLOpen, left);
    model.setParameterValueById(ids.eyeROpen, right);
    model.setParameterValueById(ids.breath, clamp(pose.breath, 0, 1));
    const mouth = mouthShape(pose.vowels, !!this.guide);
    if (this.guide) {
      const { width, funnel, smileL, smileR } = this.guide;
      model.setParameterValueByIndex(width, mouth.width);
      if (funnel >= 0) model.setParameterValueByIndex(funnel, mouth.funnel);
      // Lift the lower lid in transit. Return to the rig's own sealed
      // keyform at zero so the smile blend cannot expose the iris.
      if (smileL >= 0) model.setParameterValueByIndex(smileL, 0.7 * left * (1 - left));
      if (smileR >= 0) model.setParameterValueByIndex(smileR, 0.7 * right * (1 - right));
    }
    this.mouthOpen = mouth.open;
    model.setParameterValueById(ids.mouthOpen, mouth.open);
    model.setParameterValueById(ids.mouthForm, mouth.form);
    beforePhysics?.();
    this._physics?.evaluate(model, delta);
    this._pose?.updateParameters(model, delta);
    model.update();
    this.outfit?.update(delta, pose);
  }

  /** The mouth-open value last written to the model (0–1). */
  mouthWeight(): number {
    return this.mouthOpen;
  }

  draw(gl: GL, framing: Framing): void {
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const matrix = this.getModelMatrix();
    matrix.setHeight(framing.height);
    // Model space is centred on the canvas origin, so this places her centre.
    matrix.setPosition(framing.x, framing.y);

    const projection = new CubismMatrix44();
    projection.scale(height / width, 1);
    projection.multiplyByMatrix(matrix);

    const renderer = this.getRenderer();
    renderer.setMvpMatrix(projection);
    renderer.setRenderState(gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer, [0, 0, width, height]);
    renderer.drawModel(this.shaderDir);
    const hand = this.outfit?.greeting;
    if (hand?.open) {
      this.greeting ??= new GreetingLayer(gl, this, this.textureCount);
      this.greeting.draw(hand);
    }
  }

  override release(): void {
    this.greeting?.release();
    this.greeting = undefined;
    super.release();
  }

  resize(width: number, height: number): void {
    this.setRenderTargetSize(width, height);
  }

  private bindIds(): void {
    const id = (name: string): CubismIdHandle => CubismFramework.getIdManager().getId(name);
    const params = this.getModel().getModel().parameters.ids;
    const width = params.indexOf("ParamMouthPuckerWiden");
    if (width >= 0) {
      this.guide = { width, funnel: params.indexOf("ParamMouthFunnel"),
        smileL: params.indexOf("ParamEyeLSmile"), smileR: params.indexOf("ParamEyeRSmile") };
    }
    this.ids = {
      angleX: id(P.ParamAngleX),
      angleY: id(P.ParamAngleY),
      angleZ: id(P.ParamAngleZ),
      bodyX: id(P.ParamBodyAngleX),
      bodyY: id(P.ParamBodyAngleY),
      bodyZ: id(P.ParamBodyAngleZ),
      eyeBallX: id(P.ParamEyeBallX),
      eyeBallY: id(P.ParamEyeBallY),
      eyeLOpen: id(P.ParamEyeLOpen),
      eyeROpen: id(P.ParamEyeROpen),
      breath: id(P.ParamBreath),
      mouthOpen: id(P.ParamMouthOpenY),
      mouthForm: id(P.ParamMouthForm),
    };
  }
}

/** Fetches files while adding up bytes received for one progress readout. */
class Downloads {
  private loaded = 0;
  private total = 0;

  constructor(private readonly report?: Progress) {}

  async bytes(url: string): Promise<ArrayBuffer> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`读不到 ${url}（${response.status}）。先运行 pnpm download:live2d`);
    const size = Number(response.headers.get("Content-Length") ?? 0);
    this.total += size;
    this.emit();
    if (!response.body) {
      const buffer = await response.arrayBuffer();
      this.add(buffer.byteLength);
      return buffer;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      this.add(value.byteLength);
    }
    // A compressed response's Content-Length is smaller than what it decodes to.
    if (received > size) this.total += received - size;
    const out = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out.buffer;
  }

  private add(count: number): void {
    this.loaded += count;
    this.emit();
  }

  private emit(): void {
    this.report?.(this.loaded, Math.max(this.total, this.loaded));
  }
}

async function loadTexture(gl: GL, bytes: ArrayBuffer, name: string): Promise<WebGLTexture> {
  const url = URL.createObjectURL(new Blob([bytes], { type: name.endsWith(".webp") ? "image/webp" : "image/png" }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  const texture = gl.createTexture();
  if (!texture) throw new Error("WebGL 不能创建纹理");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // The renderer expects premultiplied alpha (as the official sample uses).
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  // Mipmaps need power-of-two sizes under WebGL 1; Cubism textures are.
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}
