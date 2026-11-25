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
import { VOWELS, clamp, type Pose, type Vowel } from "../pose";

/** How open, and how wide (+) or round (-), each vowel makes the mouth. */
const MOUTH: Record<Vowel, { open: number; form: number }> = {
  aa: { open: 1.0, form: 0.2 },
  ih: { open: 0.35, form: 1.0 },
  ou: { open: 0.45, form: -0.8 },
  ee: { open: 0.55, form: 0.6 },
  oh: { open: 0.8, form: -0.4 },
};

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

  private constructor(
    name: string,
    private readonly shaderDir: string,
  ) {
    super();
    this.name = name;
  }

  /** Load `dir/file` (a .model3.json) and its moc, textures, physics and pose. */
  static async load(
    gl: WebGL2RenderingContext,
    dir: string,
    file: string,
    shaderDir: string,
  ): Promise<Live2DAvatar> {
    const settingBytes = await fetchBytes(dir + file);
    const setting = new CubismModelSettingJson(settingBytes, settingBytes.byteLength);
    const avatar = new Live2DAvatar(file.replace(/\.model3\.json$/, ""), shaderDir);

    avatar.loadModel(await fetchBytes(dir + setting.getModelFileName()), true);
    if (!avatar.getModel()) throw new Error(`Live2D 模型没有加载：${file}`);
    if (setting.getPhysicsFileName()) {
      const bytes = await fetchBytes(dir + setting.getPhysicsFileName());
      avatar.loadPhysics(bytes, bytes.byteLength);
    }
    if (setting.getPoseFileName()) {
      const bytes = await fetchBytes(dir + setting.getPoseFileName());
      avatar.loadPose(bytes, bytes.byteLength);
    }
    avatar.bindIds();

    avatar.createRenderer(gl.drawingBufferWidth, gl.drawingBufferHeight);
    const renderer = avatar.getRenderer();
    renderer.startUp(gl);
    renderer.setIsPremultipliedAlpha(true);
    renderer.loadShaders(avatar.shaderDir);
    for (let index = 0; index < setting.getTextureCount(); index += 1) {
      const name = setting.getTextureFileName(index);
      if (!name) continue;
      renderer.bindTexture(index, await loadTexture(gl, dir + name));
    }
    return avatar;
  }

  /** Write one frame's pose, then run physics and part fades. */
  apply(pose: Pose, delta: number): void {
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
    model.setParameterValueById(ids.eyeLOpen, clamp(pose.eyeOpen, 0, 1));
    model.setParameterValueById(ids.eyeROpen, clamp(pose.eyeOpen, 0, 1));
    model.setParameterValueById(ids.breath, clamp(pose.breath, 0, 1));
    const mouth = mouthShape(pose.vowels);
    this.mouthOpen = mouth.open;
    model.setParameterValueById(ids.mouthOpen, mouth.open);
    model.setParameterValueById(ids.mouthForm, mouth.form);
    this._physics?.evaluate(model, delta);
    this._pose?.updateParameters(model, delta);
    model.update();
  }

  /** The mouth-open value last written to the model (0–1). */
  mouthWeight(): number {
    return this.mouthOpen;
  }

  draw(gl: WebGL2RenderingContext, framing: Framing): void {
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
  }

  resize(width: number, height: number): void {
    this.setRenderTargetSize(width, height);
  }

  private bindIds(): void {
    const id = (name: string): CubismIdHandle => CubismFramework.getIdManager().getId(name);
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

function mouthShape(vowels: Record<Vowel, number>): { open: number; form: number } {
  let open = 0;
  let form = 0;
  let total = 0;
  for (const vowel of VOWELS) {
    const weight = vowels[vowel];
    if (weight <= 0) continue;
    open += weight * MOUTH[vowel].open;
    form += weight * MOUTH[vowel].form;
    total += weight;
  }
  return { open: clamp(open, 0, 1), form: total > 0 ? clamp(form / total, -1, 1) : 0 };
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`读不到 ${url}（${response.status}）。先运行 pnpm download:live2d`);
  return response.arrayBuffer();
}

async function loadTexture(gl: WebGL2RenderingContext, url: string): Promise<WebGLTexture> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const texture = gl.createTexture();
  if (!texture) throw new Error("WebGL 不能创建纹理");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // The renderer expects premultiplied alpha (as the official sample uses).
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}
