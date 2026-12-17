const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawnSync } = require("node:child_process");
const { readPsd, writePsdBuffer, initializeCanvas } = require("ag-psd");

function raster(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
initializeCanvas(() => { throw Error("Unexpected canvas"); }, raster);

function fixture(t, book = false) {
  const dir = mkdtempSync(join(tmpdir(), "amadeus-guide-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "source.psd"), output = join(dir, "guide.psd");
  const mouth = raster(32, 6);
  for (let x = 2; x < 30; x++) mouth.data.set([40, 20, 20, 255], 4 * (64 + x));
  const children = [{ name: "mouth", left: 94, top: 80, imageData: mouth }];
  for (const side of ["l", "r"]) {
    const left = side === "l" ? 120 : 10;
    const lash = raster(90, 32), mask = raster(90, 32);
    for (let x = 1; x < 89; x++) {
      // An upper crease, the thicker lash, and a separate lower lash.
      for (const y of [2, 11, 12, 13, 14, 15, 28]) {
        lash.data.set([12, 12, 12, 255], (90*y+x)*4);
        mask.data.set([255, 255, 255, 255], (90*y+x)*4);
      }
    }
    children.push({ name: "eyelash-" + side, left, top: 10, imageData: lash,
      mask: { left, top: 10, imageData: mask, defaultColor: 0 } });
  }
  if (book) {
    for (const [name, left, top] of [["handwear-r",500,348], ["handwear-l",653,377]]) {
      const imageData = raster(132, 120);
      imageData.data.fill(255);
      children.push({ name, left, top, imageData,
        mask: { left, top, imageData, defaultColor: 0 } });
    }
    for (const name of ["topwear", "objects"]) children.push({ name, imageData: mouth });
  }
  const bytes = writePsdBuffer({ width: book ? 1280 : 220, height: book ? 1280 : 108, children });
  writeFileSync(source, bytes);
  return (...flags) => {
    const result = spawnSync(process.execPath, [join(__dirname, "mouth-guide.cjs"), source, output, ...flags]);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.deepEqual(readFileSync(source), bytes);
    return readPsd(readFileSync(output), { useImageData: true, skipCompositeImageData: true });
  };
}

test("a small raster guide doubles its grid, offsets and masks without touching its source", t => {
  const psd = fixture(t)("--double-resolution");
  assert.deepEqual([psd.width, psd.height], [440, 216]);
  const lash = psd.children[1];
  assert.deepEqual([lash.left, lash.mask.left, lash.mask.imageData.width], [240, 240, 180]);
  assert.ok(psd.children[0].imageData.width > 50);
});

test("lash cleanup retains the main stroke and lower lash even with a dark crease", t => {
  const psd = fixture(t)("--clean-lashes");
  for (const layer of psd.children.slice(1)) {
    const alpha = y => layer.mask.imageData.data[(y*90+45)*4];
    assert.equal(alpha(2), 0);
    assert.equal(alpha(12), 255);
    assert.equal(alpha(28), 255);
  }
});

test("the cape covers the proximal sleeve while both forearms remain visible", t => {
  const psd = fixture(t, true)("--cape");
  for (const [name, x] of [["handwear-r", 540], ["handwear-l", 756]]) {
    const layer = psd.children.find(l => l.name === name);
    const { data, width } = layer.mask.imageData;
    const alpha = y => data[4 * ((y-layer.top)*width + x-layer.left)];
    assert.equal(alpha(380), 0);
    assert.equal(alpha(416), 255);
  }
});
