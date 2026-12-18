import { clamp, type Pose, type Wave } from "../pose";

export type Outfit = "book" | "portrait";

interface Mesh {
  rest: Float32Array;
  core: Float32Array;
  draw: Float32Array;
}

function smooth(x: number) {
  x = clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
}

// Least-squares rigid fit. Don't inherit scale or shear from a bent mesh.
function rigid(mesh: Mesh, minY = -Infinity, maxX = Infinity) {
  const { rest, core } = mesh;
  let x = 0, y = 0, u = 0, v = 0, count = 0;
  for (let i = 0; i < rest.length; i += 2) {
    if (rest[i+1] < minY || rest[i] > maxX) continue;
    x += rest[i]; y += rest[i+1];
    u += core[i]; v += core[i+1];
    count++;
  }
  if (count < 2) throw Error("Missing outfit attachment points");
  x /= count; y /= count; u /= count; v /= count;
  let dot = 0, cross = 0;
  for (let i = 0; i < rest.length; i += 2) {
    if (rest[i+1] < minY || rest[i] > maxX) continue;
    const rx = rest[i] - x, ry = rest[i+1] - y;
    dot += rx * (core[i] - u) + ry * (core[i+1] - v);
    cross += rx * (core[i+1] - v) - ry * (core[i] - u);
  }
  const angle = Math.atan2(cross, dot);
  const c = Math.cos(angle), s = Math.sin(angle);
  return { c, s, dx: u - c*x + s*y, dy: v - s*x - c*y };
}

// Crown motion already contains roll and the average translation of the
// bangs. Project only the relief relative to that moving frame. The lace
// curves around the temples. The flower and tails sit on its tangent at
// the pin, so they turn edge-on together without bending the petals.
function headSurface(crown: ReturnType<typeof rigid>, pose?: Pose) {
  const yaw = clamp(pose?.headYaw ?? 0, -30, 30) * Math.PI / 180;
  const pitch = clamp(pose?.headPitch ?? 0, -30, 30) * Math.PI / 240;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const pin = 0.21;
  return (mesh: Mesh, i: number, tangent: boolean, weight = 1) => {
    const { rest, draw } = mesh;
    const x = rest[i], y = rest[i+1];
    const curve = tangent ? pin * (2*x - pin) : x*x;
    const depth = 0.09 - 1.55*curve + 0.26*(0.30 - y);
    const z = depth*cy - x*sy;
    const u = x*cy + depth*sy;
    const v = 0.23 + (y - 0.23)*cp + z*sp + 0.22*(z - depth);
    draw[i] += weight * (crown.c*u - crown.s*v + crown.dx - draw[i]);
    draw[i+1] += weight * (crown.s*u + crown.c*v + crown.dy - draw[i+1]);
  };
}

// A continuous, low-amplitude breeze. Three damped links carry it down
// the length of the hair with increasing phase lag. No frame-wise noise.
export class Breeze {
  private time = 0;
  private readonly x = [0, 0, 0, 0];
  private readonly velocity = [0, 0, 0, 0];

  advance(delta: number, enabled: boolean): void {
    const elapsed = clamp(delta, 0, 0.1);
    const steps = Math.ceil(elapsed * 120);
    if (!steps) return;
    const dt = elapsed / steps;
    for (let k = 0; k < steps; k++) {
      this.time += dt;
      const t = this.time;
      this.x[0] = enabled ? (0.7 + 0.3 * Math.sin(0.71*t)) *
        (0.67*Math.sin(1.85*t) + 0.24*Math.sin(3.27*t) + 0.09*Math.sin(4.8*t)) : 0;
      for (let j = 1; j <= 3; j++) {
        const frequency = 14 - j * 2;
        const a = frequency**2 * (this.x[j-1] - this.x[j]) - 1.6 * frequency * this.velocity[j];
        this.velocity[j] += a * dt;
        this.x[j] += this.velocity[j] * dt;
      }
    }
  }

  sample(depth: number, side: number): number {
    const d = clamp(depth, 0, 1);
    const i = Math.min(2, Math.floor(3*d));
    return d*d * (this.x[i] + (this.x[i+1] - this.x[i]) * (3*d - i)) * (1 + 0.16*side);
  }
}

/** Bind the upper sleeve to nearby cape vertices in the neutral pose.
 * From elbow to wrist the book gradually takes over as the second anchor. */
function sleeve(mesh: Mesh, cape: Mesh) {
  const { rest, draw } = mesh;
  const pins: number[] = [];
  for (let i = 0; i < rest.length; i += 2) {
    let best = Infinity, index = 0;
    for (let j = 0; j < cape.rest.length; j += 2) {
      const distance = (rest[i] - cape.rest[j])**2 + (rest[i+1] - cape.rest[j+1])**2;
      if (distance < best) { best = distance; index = j; }
    }
    pins.push(index);
  }
  return (book: ReturnType<typeof rigid>) => {
    for (let i = 0; i < rest.length; i += 2) {
      const x = rest[i], y = rest[i+1], pin = pins[i/2];
      const grip = smooth((0.16 - y) / 0.10);
      const shoulderX = x + cape.core[pin] - cape.rest[pin];
      const shoulderY = y + cape.core[pin+1] - cape.rest[pin+1];
      draw[i] = shoulderX + grip * (book.c*x - book.s*y + book.dx - shoulderX);
      draw[i+1] = shoulderY + grip * (book.s*x + book.c*y + book.dy - shoulderY);
    }
  };
}

// Local coordinates use the original 1280px artboard, Y down. In the
// close-up the elbow stays below the crop. In the book view, flex at the
// elbow after lifting the upper arm and release the painted grip inside
// the cuff as the open palm comes into view.
export interface Greeting {
  x: number;
  y: number;
  angle: number;
  wrist: number;
  open: number;
  scale: number;
}

function greet(wave: Wave, sleeve?: Mesh): Greeting {
  const { lift, swing, wrist } = wave;
  if (!sleeve) return {
    x: 105 + 92*lift + 24*swing, y: 1700 - 820*lift - 10*swing,
    angle: 0.16 - 0.17*lift + 0.08*swing, wrist: 0.28*wrist,
    scale: 3.6, open: 0.1 + 0.9*smooth(lift),
  };
  const { rest, draw } = sleeve;
  const shoulder = lift * 1.25 + 0.024*swing;
  const bend = lift * 3.26 + 0.14*swing;
  // Turn the hand edge-on for the change of artwork. Never cross-fade
  // a painted fist and an open palm: that would show two sets of fingers.
  const open = lift < 0.16 ? 0 : 0.01 + 0.99*smooth((lift - 0.16)/0.65);
  const roll = smooth((lift - 0.055)/0.105);
  const a = Math.cos(shoulder), b = Math.sin(shoulder);
  const ex = 551 + 5*a - 104*b;
  const ey = 386 + 5*b + 104*a;
  const c = Math.cos(bend), s = Math.sin(bend);
  const x = ex + 37*c - 115*s, y = ey + 37*s + 115*c;
  for (let i = 0; i < rest.length; i += 2) {
    const u = 640 + rest[i]*1280, v = 640 - rest[i+1]*1280;
    const puff = smooth((v - 394)/80) * smooth(lift/0.055);
    if (puff === 0) continue;
    const lower = smooth((v - 471)/36);
    const dx = u - 556, dy = v - 490;
    const upperX = ex + dx*a - dy*b, upperY = ey + dx*b + dy*a;
    const fingers = smooth((v - 599)/20);
    const tuck = open ? fingers : 0;
    const narrow = 0.46*roll*fingers*((u - 593) - 0.32*(v - 605));
    const fx = ex + (dx - narrow)*c - dy*s, fy = ey + (dx - narrow)*s + dy*c;
    let targetX = upperX + lower * (fx + tuck*(x - fx) - upperX);
    let targetY = upperY + lower * (fy + tuck*(y - fy) - upperY);
    // The inside of the elbow folds into the puff at high flexion.
    // Fit that contour between the cape edge and the forearm instead
    // of allowing the two rotating bones to cross over one another.
    const fold = smooth((555 - u)/24) * smooth((v - 397)/19) *
      smooth((520 - v)/14) * smooth(lift/0.3);
    if (fold) {
      const t = clamp((v - 400)/108, 0, 1);
      const endX = ex - 21*c - 18*s, endY = ey - 21*s + 18*c;
      const innerX = 518 + t*(endX - 518) - 39*lift*t*(1-t);
      const innerY = 400 + t*(endY - 400) - 68*lift*t*(1-t);
      targetX += fold*(innerX - targetX);
      targetY += fold*(innerY - targetY);
    }
    draw[i] += puff * ((targetX - 640)/1280 - draw[i]);
    draw[i+1] += puff * ((640 - targetY)/1280 - draw[i+1]);
  }
  return { x, y, angle: Math.atan2(37, -115) + bend, wrist: 0.32*wrist, open, scale: 1 };
}

/** Explicit opt-in for the two local PSD layouts. Coordinates are in the
 * exported model's centred, Y-up canvas. Never write to Core's WASM buffers. */
export class OutfitRig {
  readonly vertices = new Map<number, Float32Array>();
  private readonly air = new Breeze();
  private readonly front: Mesh[];
  private readonly back: Mesh;
  private readonly dress: Mesh;
  private readonly flower?: Mesh;
  private readonly tassel?: Mesh;
  private readonly book?: Mesh;
  private readonly sleeves: ReturnType<typeof sleeve>[] = [];
  private readonly right?: Mesh;
  greeting?: Greeting;
  wind = true;

  constructor(readonly profile: Outfit, ids: string[], positions: Float32Array[]) {
    const mesh = (name: string) => {
      const index = ids.indexOf("ArtMesh" + name);
      if (index < 0) throw Error("Missing outfit mesh " + name);
      const core = positions[index];
      const draw = core.slice();
      this.vertices.set(index, draw);
      return { rest: core.slice(), draw, core };
    };
    this.front = [mesh("FrontHair")];
    if (ids.includes("ArtMeshFrontHair_SeeThrough")) this.front.push(mesh("FrontHair_SeeThrough"));
    this.back = mesh("BackHair");
    this.dress = mesh("Topwear");
    if (profile === "portrait") {
      this.flower = mesh("Headwear");
      this.tassel = mesh("Earwear");
      if (!this.dress.rest.some((y, i) => i % 2 === 1 && y > 0.25))
        throw Error("Portrait is missing its headband");
    } else {
      this.book = mesh("Objects");
      this.right = mesh("HandwearR");
      this.sleeves = [sleeve(mesh("HandwearL"), this.dress), sleeve(this.right, this.dress)];
    }
  }

  update(delta: number, pose?: Pose): void {
    const portrait = this.profile === "portrait";
    this.air.advance(delta, this.wind);
    this.dress.draw.set(this.dress.core);
    const crown = rigid(this.front[0], portrait ? 0.25 : 0.42);
    const project = headSurface(crown, pose);
    if (this.flower) {
      // The dress and lace are two disconnected islands on one mesh.
      for (let i = 0; i < this.dress.rest.length; i += 2) {
        if (this.dress.rest[i+1] >= 0.1) project(this.dress, i, false);
      }
      for (let i = 0; i < this.flower.rest.length; i += 2) project(this.flower, i, true);
    }
    if (this.book) {
      const book = rigid(this.book);
      const { rest, draw } = this.book;
      for (let i = 0; i < rest.length; i += 2) {
        draw[i] = book.c*rest[i] - book.s*rest[i+1] + book.dx;
        draw[i+1] = book.s*rest[i] + book.c*rest[i+1] + book.dy;
      }
      for (const attach of this.sleeves) attach(book);
    }
    this.greeting = pose?.wave ? greet(pose.wave, this.right) : undefined;
    for (const { rest, draw, core } of this.front) {
      for (let i = 0; i < rest.length; i += 2) {
        const depth = portrait ? (0.25-rest[i+1])/0.36 : (0.42-rest[i+1])/0.10;
        draw[i] = core[i] + (portrait ? 0.007 : 0.0018) * this.air.sample(depth, rest[i]);
        draw[i+1] = core[i+1];
      }
    }
    // The portrait PSD has the left tassel in both Earwear and the
    // underlying hair texture. Give that small patch the same attachment.
    const pin = this.tassel && rigid(this.tassel, -Infinity, 0);
    if (this.tassel) this.tassel.draw.set(this.tassel.core);
    const { rest, core, draw } = this.back;
    for (let i = 0; i < rest.length; i += 2) {
      const x = rest[i], y = rest[i+1];
      // Taper the head-driven displacement below the skull. Keep the
      // cut-off edges of the portrait still to avoid showing the crop.
      const depth = portrait ? (0.10-y)/0.54 : (0.385-y)/0.39;
      const follow = 1 - 0.93 * smooth(depth);
      const edge = portrait ? smooth((y + 0.49)/0.13) * smooth((0.50-Math.abs(x))/0.12) : 1;
      const gust = this.air.sample(depth, clamp(x*4, -1, 1));
      // The crown under the lace must tilt with the fringe, including
      // when looking down. Blend out to the native cloth deformation.
      const root = portrait ? smooth((y - 0.03)/0.24) : 0;
      const dx = core[i] - x + root * (crown.c*x - crown.s*y + crown.dx - core[i]);
      const dy = core[i+1] - y + root * (crown.s*x + crown.c*y + crown.dy - core[i+1]);
      draw[i] = x + edge * (follow*dx + (portrait ? 0.023 : 0.009)*gust);
      draw[i+1] = y + edge * follow*dy;
      if (pin) {
        // The underpainting contains the outer half of the black bow
        // as well as the scalp immediately behind the white ruffles.
        const bow = smooth((x - 0.16)/0.08) * smooth((y + 0.26)/0.30) * smooth((0.23 - y)/0.09);
        const lace = smooth((y - 0.29)/0.10);
        if (bow > 0 || lace > 0) project(this.back, i, bow > lace, Math.max(bow, lace));
        const w = smooth((0.24 - Math.abs(x + 0.158))/0.17) * smooth((0.27 - Math.abs(y + 0.11))/0.145);
        draw[i] += w * (pin.c*x - pin.s*y + pin.dx - draw[i]);
        draw[i+1] += w * (pin.s*x + pin.c*y + pin.dy - draw[i+1]);
        // Long strands slide sideways over the shoulder. Lifting the
        // painted underlap above the cape exposes the original cut line.
        draw[i+1] = y + (draw[i+1] - y) * smooth((y + 0.29) / 0.14);
      }
    }
  }
}
