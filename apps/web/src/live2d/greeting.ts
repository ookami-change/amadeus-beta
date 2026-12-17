import { CubismRendererProfile_WebGL } from "@framework/rendering/cubismrenderer_webgl";
import type { CubismModel } from "@framework/model/cubismmodel";
import type { GL, Live2DAvatar } from "./avatar";
import type { Greeting } from "./outfit";

type Brush = CanvasRenderingContext2D;

function paint(ctx: Brush, d: string, color: string | CanvasGradient, line = "", width = 1) {
  const path = new Path2D(d);
  if (color) { ctx.fillStyle = color; ctx.fill(path); }
  if (line) { ctx.strokeStyle = line; ctx.lineWidth = width; ctx.stroke(path); }
}

// The portrait stops at the shoulders. Continue its cream sleeve below
// the cuff, with the same double piping and gathered trim as the book art.
function sleeve(ctx: Brush) {
  const ink = "#503628";
  const cloth = ctx.createLinearGradient(-24, 0, 24, 0);
  cloth.addColorStop(0, "#b99573");
  cloth.addColorStop(0.27, "#eed8b2");
  cloth.addColorStop(0.75, "#fff4db");
  cloth.addColorStop(1, "#e3c8a0");
  paint(ctx, "M-20 8 Q-27 86 -22 149 H24 Q29 95 20 8Z", cloth, ink);
  paint(ctx, "M-13 13 Q-21 92 -13 143 M-4 14 Q-10 92 -4 143", "", "#85634d", 0.8);
  for (let i = 0; i < 12; i++) {
    ctx.save();
    ctx.translate(-9 - 3*Math.sin(i/4), 18 + i*11);
    paint(ctx, "M0 9 Q-10 3 -5 1 Q-1 1 0 6 Q2 0 5 1 Q10 3 0 9Z", "#faeace", "#7c5b46", 0.7);
    paint(ctx, "M0 7 L-2 5 L0 3 L2 5Z", "#bb8c58");
    ctx.restore();
  }
}

function palm(ctx: Brush, hand: Greeting) {
  const { open, wrist } = hand;
  ctx.save();
  ctx.rotate(wrist);
  ctx.scale(0.56 + 0.44*Math.sqrt(open), 0.9 + 0.1*open);
  // One silhouette avoids dark lines across the knuckles. Each fingertip
  // has its own length, splay and a small lag relative to the wrist.
  const skin = ctx.createLinearGradient(-21, 0, 21, -6);
  skin.addColorStop(0, "#eeab96");
  skin.addColorStop(0.19, "#ffddd1");
  skin.addColorStop(0.73, "#ffebe3");
  skin.addColorStop(1, "#ffcfbc");
  let d = "M-14 9 C-11 -9 -21 -13 -19 -33";
  const reach = [27, 35, 40, 35];
  const fan = [-11, -5, 0.6, 8.5];
  for (let i = 0; i < 4; i++) {
    const x = -14.5 + 9.25*i, y = [-33,-38,-40,-38][i];
    const length = reach[i] * (0.56 + 0.44*open);
    const dx = fan[i]*open - wrist*(7-i);
    const tx = x + dx, ty = y - length;
    const r = i === 0 ? 3.05 : 3.6;
    d += ` Q${x-4.6} ${y-3} ${x-4.6+dx*0.53} ${y-length*0.48}
      Q${tx-r-1.8} ${ty+7} ${tx-r} ${ty+3.5} C${tx-r-0.6} ${ty-1.5} ${tx+r-1} ${ty-2.4} ${tx+r} ${ty+3.5}
      Q${x+4.5+dx*0.6} ${y-length*0.48} ${x+4.6} ${y}`;
    if (i < 3) d += ` Q${x+4.8} ${y+1} ${x+4.65} ${[-38,-40,-38][i]}`;
  }
  d += ` Q18 -15 ${19+4*open} -25 C${20+7*open} -33 ${25+9*open} -36 ${27+9*open} -33
    C${29+9*open} -30 ${26+7*open} -28 ${25+5*open} -21 C25 -6 13 -5 14 9Z`;
  paint(ctx, d, skin, "#582f27", 1);
  ctx.save();
  ctx.clip(new Path2D(d));
  paint(ctx, "M-23 -50 Q-18 -36 -16 -34 L-15 -45 L-13 -31 Z M-11 -45 L-7 -36 L-5 -45 L-5 -35 L-8 -32Z M-2 -47 L2 -37 L6 -45 L4 -35 L0 -34Z M8 -46 Q12 -35 15 -36 L10 -34 Z", "#f7978066");
  paint(ctx, "M-21 -38 Q-18 -13 -9 -12 Q-1 -9 5 -13 Q13 -22 22 -21 L20 -6 L14 5 H-20Z", "#f2907b55");
  paint(ctx, "M5 -10 Q6 -18 14 -21 M-13 -28 Q-4 -32 8 -29 M-9 -24 Q-5 -25 -3 -24", "", "#cf816d", 0.7);
  paint(ctx, "M-14 -45 l3 -0.7 M-6 -51 l3 -0.4 M3 -53 h3 M13 -48 l3 0.7", "", "#de9681", 0.65);
  paint(ctx, "M-11 -19 Q-16 -25 -13 -27 M8 -37 l5 0.2 M23 -22 L27 -28", "", "#fff7ef", 1.4);
  ctx.restore();
  ctx.restore();

  const ink = "#5e4031";
  paint(ctx, "M-20 15 Q-20 7 -27 0 Q-26 -7 -18 -6 Q-10 -12 -4 -7 Q1 -11 8 -6 Q16 -8 18 -3 Q24 -6 27 0 Q20 8 20 15Z", "#f6e8cf", ink);
  paint(ctx, "M-23 1 L-18 9 L-17 -5 L-14 6 L-8 12 L-5 -7 L-3 6 L4 11 L9 -5 L10 7 L18 11 L24 1 L20 15 H-20Z", "#c7a783");
  paint(ctx, "M-18 -5 Q-17 2 -14 5 M-5 -7 L-6 3 M9 -5 Q9 3 5 6 M18 -3 L16 4", "", ink, 0.8);
  paint(ctx, "M-21 11 Q0 15 21 11 L21 16 Q0 21 -21 16Z", "#ecd2ac", ink);
  paint(ctx, "M-19 13 Q0 17 19 13", "", "#fff5dc");
}

// One extra unmasked quad, rendered with the same projection, premultiplied
// alpha and shaders as the outfit. No second visible canvas or RAF loop.
export class GreetingLayer {
  private readonly state = new CubismRendererProfile_WebGL();
  private readonly brush: Brush;
  private readonly vertices = new Float32Array(8);
  private readonly texture: WebGLTexture;
  private readonly quad: CubismModel;
  private readonly style: number;
  private readonly renderer;

  constructor(private readonly gl: GL, avatar: Live2DAvatar, slot: number) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    this.brush = canvas.getContext("2d")!;
    this.texture = gl.createTexture()!;
    this.state.setGl(gl);
    this.renderer = avatar.getRenderer();
    this.renderer.bindTexture(slot, this.texture);
    const model = avatar.getModel();
    this.style = model.getModel().drawables.ids.indexOf("ArtMeshTopwear");
    // Inherit only the outfit's blend and colour settings. No changes
    // to draw order, masks, UVs or other buffers owned by Cubism Core.
    const uv = new Float32Array([0,1, 1,1, 0,0, 1,0]);
    const indices = new Uint16Array([0,2,1, 1,2,3]);
    this.quad = Object.create(model);
    this.quad.getDrawableVertices = () => this.vertices;
    this.quad.getDrawableVertexUvs = () => uv;
    this.quad.getDrawableVertexIndices = () => indices;
    this.quad.getDrawableVertexIndexCount = () => indices.length;
    this.quad.getDrawableTextureIndex = () => slot;
    this.quad.getDrawableOpacity = () => 1;
  }

  draw(hand: Greeting): void {
    const { gl, brush, renderer } = this;
    brush.setTransform(2, 0, 0, 2, 256, 220);
    brush.clearRect(-128, -110, 256, 256);
    brush.lineJoin = brush.lineCap = "round";
    if (hand.scale > 1) sleeve(brush);
    palm(brush, hand);
    const c = Math.cos(hand.angle)*hand.scale, s = Math.sin(hand.angle)*hand.scale;
    for (let i = 0; i < 4; i++) {
      const x = i % 2 ? 128 : -128, y = i < 2 ? -110 : 146;
      this.vertices[2*i] = (hand.x + c*x - s*y - 640)/1280;
      this.vertices[2*i+1] = (640 - hand.y - s*x - c*y)/1280;
    }
    const culling = renderer.isCulling();
    this.state.save();
    try {
      renderer.preDraw();
      renderer.setIsCulling(false);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, brush.canvas);
      renderer.drawMeshWebGL(this.quad, this.style);
    } finally {
      renderer.setIsCulling(culling);
      this.state.restore();
    }
  }

  release(): void {
    this.gl.deleteTexture(this.texture);
  }
}
