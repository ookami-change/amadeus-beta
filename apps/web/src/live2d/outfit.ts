import { clamp } from "../pose";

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
      this.sleeves = [sleeve(mesh("HandwearL"), this.dress), sleeve(mesh("HandwearR"), this.dress)];
    }
  }

  update(delta: number): void {
    const portrait = this.profile === "portrait";
    this.air.advance(delta, this.wind);
    this.dress.draw.set(this.dress.core);
    const crown = rigid(this.front[0], portrait ? 0.25 : 0.42);
    if (this.flower) {
      // In the portrait the lace headband is a disconnected island of
      // Topwear, above a large empty gap. The bow lives on Headwear.
      for (const mesh of [this.dress, this.flower]) {
        const { rest, draw } = mesh;
        for (let i = 0; i < rest.length; i += 2) {
          const x = rest[i], y = rest[i+1];
          if (mesh === this.dress && y < 0.1) continue;
          draw[i] = crown.c*x - crown.s*y + crown.dx;
          draw[i+1] = crown.s*x + crown.c*y + crown.dy;
        }
      }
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
