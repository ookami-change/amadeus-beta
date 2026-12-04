/**
 * Run the vowel estimator (src/vowel.ts) over WAV files and print what it hears.
 *
 *   node scripts/check-vowels.ts <file.wav>...
 *
 * A file named like `<anything>-<vowel>.wav` (vowel = aa ih ou ee oh) counts as
 * labelled and is scored. Frames are 21 ms, as the page's analyser sees them
 * (1024 samples at 48 kHz), every 10 ms. Mono 16-bit PCM only; VERBOSE=1 prints every frame.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { estimateVowel } from "../src/vowel.ts";

const VOWELS = ["aa", "ih", "ou", "ee", "oh"] as const;
type Vowel = (typeof VOWELS)[number];

function readWav(path: string): { rate: number; samples: Float32Array } {
  const buf = readFileSync(path);
  let offset = 12;
  let rate = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      if (buf.readUInt16LE(offset + 8) !== 1 || buf.readUInt16LE(offset + 10) !== 1 || buf.readUInt16LE(offset + 22) !== 16)
        throw new Error(`${path}: need mono 16-bit PCM`);
      rate = buf.readUInt32LE(offset + 12);
    } else if (id === "data") {
      const count = Math.floor(Math.min(size, buf.length - offset - 8) / 2);
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i += 1) samples[i] = buf.readInt16LE(offset + 8 + i * 2) / 32768;
      return { rate, samples };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(`${path}: no data chunk`);
}

let right = 0;
let scored = 0;
/** Linear resampling to 48 kHz, as the page's AudioContext plays a 16 kHz file. */
function to48k(rate: number, input: Float32Array): Float32Array {
  const out = new Float32Array(Math.floor((input.length * 48_000) / rate));
  for (let i = 0; i < out.length; i += 1) {
    const at = (i * rate) / 48_000;
    const left = Math.floor(at);
    const frac = at - left;
    out[i] = (input[left] ?? 0) * (1 - frac) + (input[left + 1] ?? input[left] ?? 0) * frac;
  }
  return out;
}

const verbose = process.env.VERBOSE === "1";
for (const path of process.argv.slice(2)) {
  const wav = readWav(path);
  const rate = 48_000;
  const samples = to48k(wav.rate, wav.samples);
  const size = Math.round(rate * (1024 / 48_000));
  const hop = Math.round(rate * 0.01);
  const counts: Record<Vowel, number> = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  let voiced = 0;
  let f1 = 0;
  let f2 = 0;
  for (let start = 0; start + size <= samples.length; start += hop) {
    const e = estimateVowel(samples.subarray(start, start + size), rate);
    if (verbose) console.log(`  ${(start / rate).toFixed(2)}s level ${e.level.toFixed(2)} voicing ${e.voicing.toFixed(2)} F1 ${Math.round(e.f1)} F2 ${Math.round(e.f2)} ${e.top ?? "-"}`);
    if (!e.top || e.level < 0.3) continue;
    counts[e.top] += 1;
    voiced += 1;
    f1 += e.f1;
    f2 += e.f2;
  }
  const label = VOWELS.find((v) => basename(path, ".wav").endsWith(`-${v}`));
  const share = (v: Vowel): string => (voiced ? `${v} ${Math.round((100 * counts[v]) / voiced)}%` : `${v} -`);
  let mark = "";
  if (label && voiced) {
    right += counts[label];
    scored += voiced;
    mark = ` -> ${Math.round((100 * counts[label]) / voiced)}% right`;
  }
  console.log(
    `${basename(path)}: ${voiced} voiced frames, mean F1 ${Math.round(f1 / Math.max(1, voiced))} F2 ${Math.round(f2 / Math.max(1, voiced))} | ${VOWELS.map(share).join(" ")}${mark}`,
  );
}
if (scored) console.log(`labelled frames right: ${Math.round((100 * right) / scored)}% of ${scored}`);
