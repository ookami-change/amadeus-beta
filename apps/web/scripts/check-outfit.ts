import type { Live2DAvatar } from "../src/live2d/avatar";
import { neutralPose, type Pose } from "../src/pose";

// Report distances on a 1280-unit artboard, regardless of preview zoom.
export function checkOutfit(rig: Live2DAvatar, canvas: HTMLCanvasElement,
  render: (pose: Pose) => Uint8Array, stills: Record<string, string>) {
  if (!rig.outfitProfile) return undefined;
  const portrait = rig.outfitProfile === "portrait";
  const model = rig.getModel();
  const ids = model.getModel().drawables.ids;
  function mesh(name: string) {
    return model.getDrawableVertices(ids.indexOf("ArtMesh" + name));
  }
  function point(name: string, x: number, y: number) {
    const v = mesh(name);
    let j = -1, min = Infinity;
    for (let i = 0; i < v.length; i += 2) {
      const d = (v[i]-x)**2 + (v[i+1]-y)**2;
      if (d < min) { j = i; min = d; }
    }
    if (j < 0) throw Error("Missing outfit landmark");
    return () => [v[j], v[j+1]];
  }
  type Point = ReturnType<typeof point>;
  function constraint(a: Point, b: Point) {
    function distance() {
      const [x,y] = a(), [u,v] = b();
      return Math.hypot(x-u, y-v) * 1280;
    }
    const rest = distance();
    return () => Math.abs(distance() - rest);
  }

  render(neutralPose());
  const hair = mesh("BackHair"), rest = hair.slice();
  const contacts = portrait ? [
    constraint(point("Topwear", -0.24, 0.29), point("Headwear", 0.20, 0.28)),
    constraint(point("Topwear", 0.18, 0.35), point("Headwear", 0.20, 0.28)),
  ] : ["L", "R"].map((side, i) => {
    const x = i ? -0.04 : 0.04;
    return constraint(point("Handwear" + side, x, -0.01), point("Objects", x, -0.01));
  });
  const shoulders = portrait ? [] : ["L", "R"].map((side, i) => {
    const sleeve = point("Handwear" + side, i ? -0.07 : 0.07, 0.21);
    const [x,y] = sleeve();
    return constraint(sleeve, point("Topwear", x, y));
  });
  const strip = document.createElement("canvas");
  strip.width = 1536; strip.height = 544;
  const ctx = strip.getContext("2d")!;
  let gripOrBand = 0, seam = 0, root = 0, tip = 0;
  for (const [index, side] of [-1, 0, 1].entries()) {
    render({ ...neutralPose(), headRoll: side*18, headYaw: side*12, bodyRoll: side*4, bodyYaw: side*6 });
    if (portrait) ctx.drawImage(canvas, index*512, 0, 512, 512);
    else ctx.drawImage(canvas, 256, 12, 512, 544, index*512, 0, 512, 544);
    for (const measure of contacts) gripOrBand = Math.max(gripOrBand, measure());
    for (const measure of shoulders) seam = Math.max(seam, measure());
    for (let i = 0; i < hair.length; i += 2) {
      const shift = 1280 * Math.hypot(hair[i]-rest[i], hair[i+1]-rest[i+1]);
      if (rest[i+1] >= 0.40) root = Math.max(root, shift);
      if (rest[i+1] < (portrait ? -0.36 : 0.02)) tip = Math.max(tip, shift);
    }
  }
  stills.tilt = strip.toDataURL("image/png");
  const passed = root > 1 && tip < root * 0.5 && gripOrBand < 0.05 && seam < 0.05;
  return { profile: rig.outfitProfile, root, tip, gripOrBand, seam: portrait ? null : seam, passed };
}
