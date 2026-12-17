// Optional *rigging proxy*, never an edit to the source. For flat See-through PSDs
// with a single closed dark lip line. Fit a tapered aperture in the line's local axes.
// PSD2Live will build the lip ribbons and interpolate the open/form parameters.
const { readPsd, writePsdBuffer, initializeCanvas } = require("ag-psd");
const { readFileSync, writeFileSync } = require("node:fs");

initializeCanvas(() => { throw Error("Expected raster layers"); },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));

function aperture(layer) {
  const { width, data } = layer.imageData;
  const mask = layer.mask?.disabled ? null : layer.mask?.imageData;
  if (mask && (mask.width !== width || mask.height !== layer.imageData.height ||
      layer.mask.left !== layer.left || layer.mask.top !== layer.top))
    throw Error("Mouth layer and mask must be aligned");
  let left = width, right = 0, n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((mask && mask.data[i] < 64) || data[i + 3] <= 95 || data[i] >= 150) continue;
    const x = i / 4 % width, y = Math.floor(i / 4 / width);
    left = Math.min(x, left);
    right = Math.max(x, right);
    n++;
    sx += x; sy += y; sxx += x*x; sxy += x*y; syy += y*y;
  }
  const span = right - left + 1;
  const slope = (n*sxy - sx*sy) / (n*sxx - sx*sx);
  const residual = Math.sqrt(Math.max(0, (syy - sy*sy/n - slope*(sxy - sx*sy/n)) / n));
  if (n < 8 || span < 16 || span > 800 || !Number.isFinite(slope) || Math.abs(slope) > 0.5 ||
      residual > span * 0.085 || n > span * span * 0.14)
    throw Error("Not a single closed mouth line. Use the original PSD instead.");
  const size = span + 6;
  const pixels = new Uint8ClampedArray(size * size * 4);
  const cx = (left + right) / 2;
  const cy = sy/n + slope*(cx - sx/n);
  const x0 = Math.round(cx - size/2), y0 = Math.round(cy - size/2);
  const cos = 1 / Math.hypot(1, slope);
  const samples = 6;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let count = 0, r = 0, g = 0, b = 0;
    for (let j = 0; j < samples; j++) for (let i = 0; i < samples; i++) {
      const dx = x0 + x + (i + 0.5)/samples - cx, dy = y0 + y + (j + 0.5)/samples - cy;
      const u = cos*(dx + dy*slope)/(span * 0.49);
      const v = cos*(dy - dx*slope)/span;
      const arc = 1 - u*u;
      if (arc <= 0) continue;
      // Keep some height near each corner so the fitted lips don't pinch
      // into a triangle. A shallow dip breaks up the straight upper edge.
      const top = -0.094*arc + 0.016*Math.exp(-19*u*u);
      const bottom = 0.306*arc**0.84;
      if (v < top || v > bottom) continue;
      const depth = (v - top) / (bottom - top);
      const light = arc * depth;
      const tongue = v - (0.114 + 0.165*(u - 0.045)**2);
      const shine = Math.exp(-32*tongue) * arc;
      const color = v - top < 0.022 || bottom - v < 0.017 ? [86, 45, 53]
        : v - top < 0.022 + 0.049*(1 - 1.55*u*u) ? [255, 231 + 13*arc, 223 + 12*arc]
        : tongue > 0 ? [199 + 34*arc + 12*shine, 88 + 38*arc + 31*shine, 105 + 32*arc + 22*shine]
        : [102 + 103*light, 37 + 50*light, 57 + 48*light];
      r += color[0]; g += color[1]; b += color[2]; count++;
    }
    if (count) pixels.set([r/count, g/count, b/count, 255*count/(samples*samples)], (y*size + x)*4);
  }
  return { name: "mouth", left: layer.left + x0, top: layer.top + y0,
    imageData: { width: size, height: size, data: pixels } };
}

// Double the coordinate grid before fitting small facial features. The
// binder emits lip ribbons and mesh spacing in pixels. Only resample flat
// raster guides, with premultiplied filtering around transparent edges.
function doubleRaster(image) {
  const { width, height, data } = image;
  const out = new Uint8ClampedArray(data.length * 4);
  for (let y = 0; y < height * 2; y++) for (let x = 0; x < width * 2; x++) {
    const x0 = x >> 1, y0 = y >> 1;
    const x1 = Math.min(width-1, Math.max(0, x0 + (x % 2 ? 1 : -1)));
    const y1 = Math.min(height-1, Math.max(0, y0 + (y % 2 ? 1 : -1)));
    const a = (y0*width+x0)*4, b = (y0*width+x1)*4;
    const c = (y1*width+x0)*4, d = (y1*width+x1)*4;
    const i = (y*width*2+x)*4;
    const wa = 9*data[a+3], wb = 3*data[b+3], wc = 3*data[c+3], wd = data[d+3];
    const alpha = wa + wb + wc + wd;
    if (!alpha) continue;
    out[i+3] = alpha / 16;
    for (let k = 0; k < 3; k++)
      out[i+k] = (wa*data[a+k] + wb*data[b+k] + wc*data[c+k] + wd*data[d+k]) / alpha;
  }
  return { width: width * 2, height: height * 2, data: out };
}

function doubleGuide(psd) {
  const layers = psd.children.flatMap(l => l.mask ? [l, l.mask] : [l]);
  if (Math.max(psd.width, psd.height) > 1600 || layers.some(l => !l.imageData) ||
      layers.reduce((sum,l) => sum + l.imageData.data.length, 0) > 80_000_000)
    throw Error("Only small, cropped raster guides support double resolution.");
  psd.width *= 2;
  psd.height *= 2;
  for (const l of layers) {
    l.imageData = doubleRaster(l.imageData);
    for (const k of ["left","right","top","bottom"]) l[k] *= 2;
  }
}

const psd = readPsd(readFileSync(process.argv[2]),
  { useImageData: true, skipCompositeImageData: true, skipThumbnail: true });
const parts = psd.children.filter(l => /mouth|lip|tooth|teeth|tongue|嘴|唇|口腔|舌/i.test(l.name));
if (psd.children.some(l => l.children) || parts.length !== 1 || parts[0].name !== "mouth" ||
    !parts[0].imageData || parts[0].hidden || parts[0].clipping)
  throw Error("Only flat PSDs with one visible 'mouth' layer are supported.");
// The cape and bodice share one raster. Draw order alone cannot put the
// sleeve behind the hem but in front of the waist. Trace the lower piping
// in this outfit's 1280px artboard, before any supersampling.
function fitCape(psd) {
  const seams = [
    ["handwear-r", 500, 348, [[500,401],[522,396],[540,390],[558,382],[576,372],[592,360]]],
    ["handwear-l", 653, 377, [[682,354],[704,369],[720,379],[738,389],[756,395],[784,402]]],
  ];
  if (psd.width !== 1280 || psd.height !== 1280 ||
      !["objects", "topwear"].every(name => psd.children.some(l => l.name === name)))
    throw Error("Expected the 1280px book and cape guide");
  for (const [name, left, top, knots] of seams) {
    const layer = psd.children.find(l => l.name === name);
    const mask = layer?.mask;
    if (!mask?.imageData || mask.disabled || layer.left !== left || layer.top !== top ||
        mask.left !== left || mask.top !== top || mask.imageData.width !== layer.imageData.width ||
        mask.imageData.height !== layer.imageData.height) throw Error("Unexpected sleeve layout");
    const { width, height, data } = mask.imageData;
    for (let x = 0; x < width; x++) {
      const px = x + left + 0.5;
      const k = knots.findIndex(([u]) => u >= px);
      if (k < 1) continue;
      const [x0,y0] = knots[k-1], [x1,y1] = knots[k];
      const edge = y0 + (px - x0) * (y1 - y0) / (x1 - x0);
      for (let y = 0; y < height && y + top <= edge; y++) {
        const i = (y * width + x) * 4;
        data[i] = data[i+1] = data[i+2] = data[i] * Math.max(0, y + top + 1 - edge);
      }
    }
  }
}
if (process.argv.includes("--cape")) fitCape(psd);
if (process.argv.includes("--double-resolution")) doubleGuide(psd);
psd.children[psd.children.indexOf(parts[0])] = aperture(parts[0]);
// The head-only See-through preset stores both eyes in the same layer.
// Separate the two islands across the low-opacity gap to avoid ambiguous eyelid ownership.
function paired(layer) {
  if (!["eyewhite", "irides", "eyelash", "eyebrow"].includes(layer.name)) return [layer];
  const { width, height, data } = layer.imageData;
  const mask = layer.mask?.imageData;
  if (!mask || layer.mask.disabled || mask.width !== width || mask.height !== height ||
      layer.mask.left !== layer.left || layer.mask.top !== layer.top)
    throw Error("Paired eyes require aligned masks");
  const columns = new Set();
  for (let i = 0; i < data.length; i += 4)
    if (data[i+3] > 64 && mask.data[i] > 64) columns.add((i/4) % width);
  const xs = [...columns].sort((a, b) => a-b);
  const gap = xs.slice(1).map((x, i) => x - xs[i]);
  const mid = gap.indexOf(Math.max(...gap));
  if (mid < 0 || gap[mid] < 0.1 * (xs.at(-1) - xs[0])) throw Error("No clear gap between eyes");
  const split = (xs[mid] + xs[mid+1]) / 2;
  return ["r", "l"].map((side, index) => {
    const half = mask.data.slice();
    for (let i = 0; i < half.length; i += 4)
      if (((i/4) % width < split) !== (index === 0)) half[i] = half[i+1] = half[i+2] = 0;
    return { ...layer, id: undefined, name: layer.name + "-" + side,
      mask: { ...layer.mask, imageData: { ...mask, data: half } } };
  });
}
if (process.argv.includes("--split-eyes")) psd.children = psd.children.flatMap(paired);

// Some raster exports put a grey lid fold and opaque skin on the moving
// lash. Keep the ink and its antialiasing, leaving the lower lash alone.
function trimFold(layer) {
  const { width, height, data } = layer.imageData;
  const mask = layer.mask?.imageData;
  if (!mask || layer.mask.disabled || mask.width !== width || mask.height !== height ||
      layer.mask.left !== layer.left || layer.mask.top !== layer.top)
    throw Error("Lash cleanup requires aligned masks");
  const edge = new Int32Array(width).fill(height);
  const length = new Int32Array(width);
  const run = new Int32Array(width);
  let first = width, last = 0, top = height, bottom = 0;
  for (let i = 0; i < data.length; i += 4) {
    const x = i/4 % width, y = Math.floor(i/4 / width);
    if (data[i+3] < 128 || mask.data[i] < 128 || data[i] > 54) {
      run[x] = 0;
      continue;
    }
    first = Math.min(first, x); last = Math.max(last, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    // The crease may itself be black. Follow the thickest continuous
    // stroke, rather than the first dark pixel in the column.
    if (++run[x] > length[x]) {
      length[x] = run[x];
      edge[x] = y - run[x] + 1;
    }
  }
  const span = last - first + 1;
  if (span < 70 || bottom - top < 15) return false;
  const feather = Math.max(2, span * 0.023);
  for (let x = 0; x < width; x++) {
    let start = Math.min(edge[x-1] ?? height, edge[x], edge[x+1] ?? height);
    if (start > top + (bottom - top)*0.7) start = Math.floor(top + (bottom - top)*0.38);
    for (let y = 0; y < start; y++) {
      const i = (y*width + x)*4;
      const alpha = Math.max(0, 1 - (start - y) / feather);
      mask.data[i] = mask.data[i+1] = mask.data[i+2] = mask.data[i] * alpha;
    }
  }
  return true;
}
if (process.argv.includes("--clean-lashes")) {
  const lashes = psd.children.filter(l => /^eyelash-[lr]$/.test(l.name));
  if (lashes.length !== 2 || !lashes.every(trimFold))
    throw Error("Expected two high-resolution dark lash layers. Omit --clean-lashes.");
}
writeFileSync(process.argv[3], writePsdBuffer(psd), { flag: "wx", mode: 0o600 });
