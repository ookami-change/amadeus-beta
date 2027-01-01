// The film is sampled directly from the same .moc3 and performance as
// the viewer. Capture synchronously after WebGL draws each video frame.
import { CubismFramework } from "@framework/live2dcubismframework";
import { Live2DAvatar } from "../../src/live2d/avatar";
import { stage } from "../../src/frieren/stage";
import { clips, signatures, type Clip, type View } from "../../src/frieren/reactions";
import valley from "../../../../assets/live2d/frieren/v1/valley.png";
import dawn from "../../../../assets/live2d/frieren/v1/dawn.wav";
import bookmark from "../../../../assets/live2d/frieren/v1/bookmark.wav";
import quiet from "../../../../assets/live2d/frieren/v1/quiet.wav";
import { scenes } from "../../../../evals/tts/frieren/report.json";

export async function film() {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "width:960px;height:720px";
  document.body.replaceChildren(canvas);
  const bg = new Image();
  bg.src = valley;
  const player = await stage(canvas, async () => {
    if (!CubismFramework.startUp()) throw Error("Cubism startup");
    CubismFramework.initialize();
    return Live2DAvatar;
  });
  const sources = { dawn, bookmark, quiet };
  await Promise.all([
    bg.decode(), player.load(true),
    ...Object.entries(sources).map(([id, url]) => player.prepare(id, url)),
  ]);
  const frame = document.createElement("canvas");
  frame.width = 1280;
  frame.height = 720;
  const ctx = frame.getContext("2d", { alpha: false })!;
  const shade = ctx.createLinearGradient(0, 530, 0, 720);
  shade.addColorStop(0, "transparent");
  shade.addColorStop(.52, "#102e34bb");
  shade.addColorStop(1, "#102e34e8");
  const sky = ctx.createLinearGradient(0, 0, 660, 0);
  sky.addColorStop(0, "#fff9eadd");
  sky.addColorStop(.4, "#fffdf4ae");
  sky.addColorStop(1, "#fffdf400");
  const fade = (n: number) => Math.min(1, Math.max(0, n));
  let shot: View | undefined;
  return async (i: number) => {
    const t = i / 30;
    // The final four 90-frame shots are a separate, silent expression reel.
    const cut = Math.floor((i - 840) / 90);
    const face = signatures[cut];
    const n = face || t < 4 ? -1 : t < 10 ? 0 : t < 17.5 ? 1 : 2;
    const scene = scenes[n];
    const age = face ? (i - 840) % 90 / 30 : t - ([4, 10, 17.5][n] ?? 0);
    const at = age - 1;
    const speaking = scene && at >= 0 && at < scene.lines.reduce((end, l) => end + l.seconds, 0);
    const clip = face ?? (speaking ? scene.id as Clip : n < 0 ? "look" : age < 1 ? "listen" : undefined);
    const view = face ? "close" : n === -1 ? "full" : n === 1 || (n === 2 && at >= 4.12) ? "close" : "portrait";
    if (shot !== view) {
      await player.switchTo(view);
      shot = view;
    }
    player.draw(1 / 30, t, clip, speaking ? at : age, speaking ? scene.id : undefined, at);
    ctx.drawImage(bg, 0, 0, 1280, 720);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 660, 720);
    if (view === "full") {
      ctx.save();
      ctx.translate(872, 690);
      ctx.scale(1, .13);
      const shadow = ctx.createRadialGradient(0, 0, 4, 0, 0, 136);
      shadow.addColorStop(0, "#23363281");
      shadow.addColorStop(1, "#23363200");
      ctx.fillStyle = shadow;
      ctx.fillRect(-136, -136, 272, 272);
      ctx.restore();
    }
    // Leave room for the near ear as it opens out on a turn.
    ctx.drawImage(canvas, view === "full" ? 392 : face ? 286 : 330, 0);
    ctx.save();
    ctx.globalAlpha = face ? fade(age * 5) * fade((3 - age) * 5) : n < 0 ? fade((4 - t) * 3) : fade(age * 4);
    ctx.fillStyle = "#254d47";
    ctx.font = "18px Georgia,serif";
    ctx.fillText("A M A D E U S", 84, 134);
    ctx.fillStyle = "#986530";
    ctx.fillRect(84, 158, 80, 2);
    ctx.fillRect(172, 156, 5, 5);
    ctx.fillStyle = "#173e3d";
    ctx.font = '600 54px "Songti SC",serif';
    ctx.fillText(face ? clips[face].label : n < 0 ? "芙莉莲" : ["明早出发", "书签魔法", "安静一会儿"][n], 80, 240);
    ctx.font = '25px "Songti SC",serif';
    const prompt = face ? ["发现了一个宝箱。", "给你看个好东西。", "一千年都不许进了。", "面对自己的复制体。"][cut] : scene?.user.replace("自己翻到", "自己\n翻到") ?? "旅途片刻   ·   フリーレン";
    prompt.split("\n").forEach((text, j) => ctx.fillText(text, 83, 298 + j * 40, 273));
    ctx.restore();
    if (speaking) {
      const line = scene.lines.reduce((last, l) => l.start <= at ? l : last);
      ctx.save();
      ctx.fillStyle = shade;
      ctx.fillRect(0, 530, 1280, 190);
      ctx.textAlign = "center";
      ctx.shadowColor = "#10262a";
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = "#fffcf1";
      ctx.font = '600 33px "Songti SC",serif';
      ctx.fillText(line.zh, 640, 630);
      ctx.fillStyle = "#e2eeea";
      ctx.font = '21px "Hiragino Sans",sans-serif';
      ctx.fillText(line.ja, 640, 670);
      ctx.restore();
    }
    return { jpeg: frame.toDataURL("image/jpeg", .96).split(",")[1], ...canvas.dataset };
  };
}
