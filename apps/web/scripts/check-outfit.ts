import { applyGesture, durations } from "../src/gestures";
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
    return () => distance() - rest;
  }

  const neutral = render(neutralPose());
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
  const sides = [-1, 0, 1];
  for (const [index, side] of sides.entries()) {
    // Compare roll at the same yaw. A constant *screen-space* distance
    // across a turning headband would mean there was no foreshortening.
    if (portrait) render({ ...neutralPose(), headYaw: side*12 });
    const baseline = contacts.map(measure => portrait ? measure() : 0);
    render({ ...neutralPose(), headRoll: side*18, headYaw: side*12, bodyRoll: side*4, bodyYaw: side*6 });
    if (portrait) ctx.drawImage(canvas, index*512, 0, 512, 512);
    else ctx.drawImage(canvas, 256, 12, 512, 544, index*512, 0, 512, 544);
    contacts.forEach((measure, i) => { gripOrBand = Math.max(gripOrBand, Math.abs(measure() - baseline[i])); });
    for (const measure of shoulders) seam = Math.max(seam, Math.abs(measure()));
    for (let i = 0; i < hair.length; i += 2) {
      const shift = 1280 * Math.hypot(hair[i]-rest[i], hair[i+1]-rest[i+1]);
      if (rest[i+1] >= 0.40) root = Math.max(root, shift);
      if (rest[i+1] < (portrait ? -0.36 : 0.02)) tip = Math.max(tip, shift);
    }
  }
  stills.tilt = strip.toDataURL("image/png");
  function still(index: number) {
    if (portrait) ctx.drawImage(canvas, index*512, 0, 512, 512);
    else ctx.drawImage(canvas, 182, 0, 660, 700, index*512, 0, 512, 544);
  }
  ctx.clearRect(0, 0, strip.width, strip.height);
  const bowWidth: number[] = [];
  if (portrait) {
    render(neutralPose());
    const left = point("Headwear", 0.125, 0.20);
    const right = point("Headwear", 0.275, 0.20);
    for (const [i, side] of sides.entries()) {
      render({ ...neutralPose(), headYaw: side*26 });
      bowWidth.push((right()[0] - left()[0])*1280);
      still(i);
    }
    stills.turn = strip.toDataURL("image/png");
    // Preserve the original constant-distance check under pure roll.
    for (const side of [-1, 1]) {
      render({ ...neutralPose(), headRoll: side*18 });
      for (const measure of contacts) gripOrBand = Math.max(gripOrBand, Math.abs(measure()));
    }
  }
  ctx.clearRect(0, 0, strip.width, strip.height);
  let palmPixels = 0;
  for (const [i, t] of [0.58, 1.27, 1.64].entries()) {
    const pose = neutralPose();
    applyGesture(pose, "wave", t);
    const base = render({ ...pose, wave: undefined });
    const frame = render(pose);
    still(i);
    if (!portrait) {
      gripOrBand = Math.max(gripOrBand, Math.abs(contacts[0]()));
      for (const measure of shoulders) seam = Math.max(seam, Math.abs(measure()));
    }
    if (i === 2) {
      // Sample above the cuff in the raised hand region (readPixels
      // counts rows from the bottom). Exclude head motion and the elbow.
      for (let y = portrait ? 380 : 765; y < (portrait ? 620 : 880); y++) {
        for (let x = portrait ? 0 : 270; x < (portrait ? 260 : 380); x++) {
          const j = 4*(y*canvas.width + x);
          if (frame[j+3] > 190 && Math.abs(frame[j] - base[j]) > 12) palmPixels++;
        }
      }
    }
  }
  stills.wave = strip.toDataURL("image/png");
  const end = neutralPose();
  applyGesture(end, "wave", durations.wave);
  const reset = render(end);
  let returnPixels = 0;
  for (let i = 0; i < reset.length; i += 4) {
    for (let j = i; j < i+4; j++) {
      if (Math.abs(reset[j] - neutral[j]) > 8) { returnPixels++; break; }
    }
  }
  const turn = !portrait || (bowWidth[0] > 1.08*bowWidth[1] && bowWidth[2] < 0.85*bowWidth[1]);
  const passed = root > 1 && tip < root*0.5 && gripOrBand < 0.05 && seam < 0.05 &&
    turn && palmPixels > 100 && returnPixels <= 2;
  return { profile: rig.outfitProfile, root, tip, gripOrBand, seam: portrait ? null : seam,
    bowWidth: portrait ? bowWidth : null, palmPixels, returnPixels, passed };
}
