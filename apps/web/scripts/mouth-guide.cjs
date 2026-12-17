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
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let count = 0, r = 0, g = 0, b = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const dx = x0 + x + (i + 0.5)/4 - cx, dy = y0 + y + (j + 0.5)/4 - cy;
      const u = cos*(dx + dy*slope)/(span * 0.49);
      const v = cos*(dy - dx*slope)/span;
      const arc = 1 - u*u;
      if (arc <= 0) continue;
      const top = -0.05*arc, bottom = 0.32*arc;
      if (v < top || v > bottom) continue;
      const edge = Math.min(v - top, bottom - v);
      const color = edge < 0.022 ? [85, 45, 49]
        : v < top + 0.052*arc ? [254, 235, 221]
        : v > 0.145 + 0.13*u*u ? [227, 132, 135] : [133, 56, 69];
      r += color[0]; g += color[1]; b += color[2]; count++;
    }
    if (count) pixels.set([r/count, g/count, b/count, 255*count/16], (y*size + x)*4);
  }
  return { name: "mouth", left: layer.left + x0, top: layer.top + y0,
    imageData: { width: size, height: size, data: pixels } };
}

const psd = readPsd(readFileSync(process.argv[2]),
  { useImageData: true, skipCompositeImageData: true, skipThumbnail: true });
const parts = psd.children.filter(l => /mouth|lip|tooth|teeth|tongue|嘴|唇|口腔|舌/i.test(l.name));
if (psd.children.some(l => l.children) || parts.length !== 1 || parts[0].name !== "mouth" ||
    !parts[0].imageData || parts[0].hidden || parts[0].clipping)
  throw Error("Only flat PSDs with one visible 'mouth' layer are supported.");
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
writeFileSync(process.argv[3], writePsdBuffer(psd), { flag: "wx", mode: 0o600 });
