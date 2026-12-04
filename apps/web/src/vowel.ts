/**
 * Five-vowel estimate from one short frame of audio, via formants.
 *
 * Linear prediction (LPC) gives the vocal tract's spectral envelope; its first
 * two peaks are the formants F1 (how open the jaw is) and F2 (front/spread vs
 * back/rounded). Distance to a prototype per vowel, on a log scale, turns into
 * soft weights, so the mouth blends between shapes instead of snapping.
 *
 * Pure function, no Web Audio: apps/web/scripts/check-vowels.ts runs it on
 * labelled clips under Node. Replaced the three-band rule after R4
 * (2026-12-05), which read almost every frame as "ou".
 */
import type { Vowel } from "./pose";

/**
 * (F1, F2) in Hz per vowel, measured on TTS clips of a female voice (Mandarin
 * Xiaoxiao and Japanese Nanami, held vowels) with scripts/check-vowels.ts.
 * "ou" has two: Japanese う is unrounded (F2 near 1.7 kHz), Mandarin u is rounded.
 */
export const PROTOTYPES: Record<Vowel, ReadonlyArray<readonly [number, number]>> = {
  aa: [[900, 1550]],
  ih: [[320, 2950]],
  ou: [
    [370, 1680],
    [340, 820],
  ],
  ee: [[500, 2550]],
  oh: [[450, 1020]],
};

const ANALYSIS_RATE = 11_000;
const MAX_HZ = 3_800;
/** How sharply weights favour the nearest prototype; lower is sharper. */
const SOFTNESS = 0.35;

export interface VowelEstimate {
  /** Loudness gate, 0..1, already reduced for unvoiced sounds (s, sh, breath). */
  level: number;
  /** 0..1: how much this frame looks like voiced speech. */
  voicing: number;
  f1: number;
  f2: number;
  /** Sum to 1 when there is a vowel; all 0 otherwise. */
  weights: Record<Vowel, number>;
  /** The heaviest weight's vowel, or null in silence. */
  top: Vowel | null;
}

export function estimateVowel(frame: Float32Array, sampleRate: number): VowelEstimate {
  const weights: Record<Vowel, number> = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  let energy = 0;
  for (const sample of frame) energy += sample * sample;
  const rms = Math.sqrt(energy / frame.length);
  const loud = clamp((rms - 0.008) * 22, 0, 1);
  if (loud <= 0) return { level: 0, voicing: 0, f1: 0, f2: 0, weights, top: null };

  // Average blocks down to about 11 kHz: formants of interest sit below 4 kHz.
  const factor = Math.max(1, Math.round(sampleRate / ANALYSIS_RATE));
  const rate = sampleRate / factor;
  const length = Math.floor(frame.length / factor);
  const x = new Float64Array(length);
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (let j = 0; j < factor; j += 1) sum += frame[i * factor + j] ?? 0;
    x[i] = sum / factor;
  }

  // Voiced speech is dominated by low frequencies, so neighbouring samples
  // correlate strongly; fricatives and breath do not.
  const r0 = autocorrelation(x, 0);
  const voicing = r0 > 0 ? clamp((autocorrelation(x, 1) / r0 - 0.3) / 0.45, 0, 1) : 0;

  // Pre-emphasis and a Hamming window, then LPC by Levinson–Durbin.
  for (let i = length - 1; i > 0; i -= 1) x[i] = (x[i] ?? 0) - 0.97 * (x[i - 1] ?? 0);
  for (let i = 0; i < length; i += 1) x[i] = (x[i] ?? 0) * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (length - 1)));
  const order = Math.min(length - 1, Math.round(rate / 1000) + 2);
  const r = new Float64Array(order + 1);
  for (let k = 0; k <= order; k += 1) r[k] = autocorrelation(x, k);
  r[0] = (r[0] ?? 0) * 1.0001; // a touch of white noise keeps the recursion stable
  const a = levinson(r, order);

  const [f1, f2] = formants(a, rate);
  const level = loud * voicing;
  if (level <= 0 || f1 <= 0) return { level, voicing, f1, f2, weights, top: null };

  let total = 0;
  let top: Vowel = "aa";
  let best = Infinity;
  for (const vowel of Object.keys(PROTOTYPES) as Vowel[]) {
    // F1 differences matter more per octave than F2 ones.
    const d = Math.min(
      ...PROTOTYPES[vowel].map(([p1, p2]) => (Math.log2(f1 / p1) / 0.5) ** 2 + (Math.log2(f2 / p2) / 0.7) ** 2),
    );
    if (d < best) {
      best = d;
      top = vowel;
    }
    const w = Math.exp(-d / SOFTNESS);
    weights[vowel] = w;
    total += w;
  }
  if (total > 0) for (const vowel of Object.keys(weights) as Vowel[]) weights[vowel] /= total;
  return { level, voicing, f1, f2, weights, top };
}

function autocorrelation(x: Float64Array, lag: number): number {
  let sum = 0;
  for (let i = lag; i < x.length; i += 1) sum += (x[i] ?? 0) * (x[i - lag] ?? 0);
  return sum;
}

/** Prediction polynomial A(z) = 1 + a1 z^-1 + ... from autocorrelation r. */
function levinson(r: Float64Array, order: number): Float64Array {
  const a = new Float64Array(order + 1);
  a[0] = 1;
  let error = r[0] ?? 0;
  if (error <= 0) return a;
  for (let i = 1; i <= order; i += 1) {
    let acc = r[i] ?? 0;
    for (let j = 1; j < i; j += 1) acc += (a[j] ?? 0) * (r[i - j] ?? 0);
    const k = -acc / error;
    const previous = a.slice();
    for (let j = 1; j < i; j += 1) a[j] = (previous[j] ?? 0) + k * (previous[i - j] ?? 0);
    a[i] = k;
    error *= 1 - k * k;
    if (error <= 0) break;
  }
  return a;
}

/**
 * F1 and F2 from the roots of A(z): each complex root pair is a resonance at
 * angle × rate / 2π with bandwidth −ln|z| × rate / π. Roots keep close formants
 * apart (back vowels put F1 and F2 a few hundred Hz apart), where peaks of the
 * envelope merge. Wide or very low resonances are not formants.
 */
function formants(a: Float64Array, rate: number): [number, number] {
  const found: number[] = [];
  for (const [re, im] of roots(a)) {
    if (im <= 0) continue;
    const hz = (Math.atan2(im, re) * rate) / (2 * Math.PI);
    const bandwidth = (-Math.log(Math.hypot(re, im)) * rate) / Math.PI;
    if (hz > 180 && hz < MAX_HZ && bandwidth < 500) found.push(hz);
  }
  found.sort((x, y) => x - y);
  const f1 = found.find((hz) => hz <= 1150) ?? 0;
  if (!f1) return [0, 0];
  const f2 = found.find((hz) => hz > f1 + 120) ?? 0;
  return f2 ? [f1, f2] : [0, 0];
}

/** All roots of 1 + a1 z^-1 + ... + an z^-n (as a polynomial in z), by Durand–Kerner. */
function roots(a: Float64Array): Array<[number, number]> {
  const n = a.length - 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    // Start on a circle inside the unit disc, off the real axis.
    const angle = (2 * Math.PI * i) / n + 0.4;
    re[i] = 0.9 * Math.cos(angle);
    im[i] = 0.9 * Math.sin(angle);
  }
  for (let iteration = 0; iteration < 60; iteration += 1) {
    let moved = 0;
    for (let i = 0; i < n; i += 1) {
      const zr = re[i] ?? 0;
      const zi = im[i] ?? 0;
      // p(z) = z^n + a1 z^(n-1) + ... + an, by Horner.
      let pr = 1;
      let pi = 0;
      for (let k = 1; k <= n; k += 1) {
        const nr = pr * zr - pi * zi + (a[k] ?? 0);
        pi = pr * zi + pi * zr;
        pr = nr;
      }
      // q = product of (z - other roots).
      let qr = 1;
      let qi = 0;
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        const dr = zr - (re[j] ?? 0);
        const di = zi - (im[j] ?? 0);
        const nr = qr * dr - qi * di;
        qi = qr * di + qi * dr;
        qr = nr;
      }
      const denominator = qr * qr + qi * qi || 1e-30;
      const stepR = (pr * qr + pi * qi) / denominator;
      const stepI = (pi * qr - pr * qi) / denominator;
      re[i] = zr - stepR;
      im[i] = zi - stepI;
      moved = Math.max(moved, Math.abs(stepR) + Math.abs(stepI));
    }
    if (moved < 1e-7) break;
  }
  return Array.from({ length: n }, (_, i) => [re[i] ?? 0, im[i] ?? 0] as [number, number]);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
