// Oversample the thin traces on 1× displays, but cap the long edge even on retina.
export function displaySize(w: number, h: number, ratio: number) {
  const k = Math.min(1920 / Math.max(w, h), Math.max(1.5, ratio));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

// The portrait stays transparent. Paint the terminal on a separate backing
// store at resize time, never in the audio or Cubism frame callbacks.
export function amadeusDisplay(stage: HTMLCanvasElement) {
  const panel = stage.parentElement!;
  const field = document.createElement("canvas");
  field.setAttribute("aria-hidden", "true");
  field.className = "amadeus-display";
  panel.style.isolation = "isolate";
  panel.style.background = "#080c15";
  Object.assign(field.style, {
    position: "absolute", inset: "0", width: "100%", height: "100%",
    pointerEvents: "none", zIndex: "-1",
  });
  stage.after(field);
  const ctx = field.getContext("2d", { alpha: false });
  if (!ctx) return field.remove();
  field.width = 0; // The browser default of 300×150 might already match the first layout.
  const paint = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const { width, height } = displaySize(w, h, devicePixelRatio);
    if (width === field.width && height === field.height) return;
    field.width = width;
    field.height = height;
    drawField(ctx, width, height);
  };
  paint();
  new ResizeObserver(paint).observe(stage);
}

function drawField(ctx: CanvasRenderingContext2D, width: number, height: number) {
  // Use display-height units so the digits keep their proportions on phones.
  let seed = 247271;
  const next = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  // Bound the number of glyphs when resizing a window to a very thin strip.
  const unit = Math.max(height, width / 3);
  const w = width / unit * 1000;
  ctx.scale(unit / 1000, unit / 1000);
  ctx.fillStyle = "#04070d";
  ctx.fillRect(0, 0, w, 1000);
  function glow(x: number, y: number, r: number, color: string) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, r);
    light.addColorStop(0, color);
    light.addColorStop(1, color.slice(0, 7) + "00");
    ctx.fillStyle = light;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  glow(w * .44, 350, Math.max(800, .6 * w), "#1f3f57ab");
  glow(w * .28, -100, 881, "#435077b0");
  glow(w * .75, 702, 527, "#062a3f59");
  glow(w * .06, 805, 470, "#0b384244");

  // Short, interrupted runs of binary, at two depths, with dark intervals.
  ctx.fillStyle = "#89e6ee";
  for (const size of [7, 11]) {
    ctx.font = size + "px ui-monospace, monospace";
    const cell = size * .72;
    for (let y = next() * 36; y < 1020; y += size * 1.56) {
      let x = -next() * 216;
      while (x < w) {
        x += next() * 200;
        const count = 7 + Math.floor(next() * 36);
        const density = (.018 + next() ** 3 * .115) * (size === 7 ? .62 : 1);
        for (let i = 0; i < count; i++, x += cell) {
          ctx.globalAlpha = density * (.12 + next() * .88) * Math.sin(Math.PI * i / count);
          ctx.fillText(next() < .5 ? "0" : "1", x, y);
        }
      }
    }
  }
  // Fine traces stop and restart at the brighter junctions.
  for (let i = 0; i < w * .076; i++) {
    const x = next() * w, y = next() * 1000;
    const vertical = next() < .38;
    ctx.globalAlpha = .04 + next() * .10;
    ctx.fillStyle = "#6bcbd9";
    const length = 36 + next() * 351;
    ctx.fillRect(x, y, vertical ? .8 : length, vertical ? length : .8);
    ctx.fillRect(x, y, vertical ? 1.4 : 1 + next() * 25, vertical ? next() * 31 : 1.4);
    ctx.fillRect(x - 1, y - 1, 2.5, 2.5);
  }
  ctx.globalAlpha = 1;
  // Keep the brightest signals away from her eyes, even on a narrow screen.
  function signal(x: number, y: number, r: number) {
    glow(x, y, 12 * r, "#247ff51b");
    glow(x, y, 4 * r, "#2baaff6a");
    glow(x, y, 1.95 * r, "#5fdcffac");
    glow(x, y, r, "#cefcffff");
  }
  for (let i = 0; i < w * .066; i++) {
    const x = next() * w, y = next() * 1000;
    signal(x, y, .55 + next() ** 3 * 1.7);
  }
  for (const [u, y, r] of [[.12,297,3.6],[.175,374,2.7],[.069,675,3.7],
    [.226,185,1.7],[.83,233,2.5],[.924,485,3.3],[.797,614,2.2],[.947,748,2.7]]) {
    signal(u * w, y, r);
    signal(u * w + 7, y + 13, r * .41);
  }
  ctx.fillStyle = "#03071524";
  for (let y = 0; y < 1000; y += 3.6) ctx.fillRect(0, y, w, .65);
}
