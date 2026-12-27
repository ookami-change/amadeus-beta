/**
 * Which way her face goes for a reply (owner, 2026-12-27): a preset reaction when one
 * fits the moment well enough, otherwise the continuous feelings.
 *
 * The fast model starts each reply with a hidden cue (server side, `agent/cue.py`): the
 * preset that fits best and how well, plus how she feels. The threshold is the page's:
 * low, and with few presets the same ones come up often; high, and the feelings carry
 * most replies.
 */
import type { Feeling, Feelings } from "./emotion";

/** Ids the server sends; each plays `reaction-<id>.motion3.json`. */
export const PRESETS = [
  "Return", "Angry", "Tsundere", "Cute", "Listen", "Question", "Correct", "Reflect",
  "Deflect", "Stay", "Startle", "Dry", "Deny", "Proud", "Sigh", "Laugh",
] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_NAMES: Record<Preset, string> = {
  Return: "回眸", Angry: "生气", Tsundere: "傲娇", Cute: "可爱", Listen: "倾听", Question: "追问",
  Correct: "纠正", Reflect: "思考", Deflect: "被夸", Stay: "陪伴", Startle: "惊讶", Dry: "吐槽",
  Deny: "慌忙否认", Proud: "得意", Sigh: "轻叹", Laugh: "忍笑",
};

export const presetFile = (preset: Preset) => `reaction-${preset}.motion3.json`;

export const DEFAULT_THRESHOLD = 0.75;

export interface Cue {
  preset: string | null;
  /** How well the preset fits, 0..1. */
  confidence: number;
  feelings: { name: string; level: number }[];
}

export type Choice =
  | { kind: "preset"; preset: Preset; feelings: Feelings }
  | { kind: "feelings"; feelings: Feelings };

export function feelingsOf(cue: Cue): Feelings {
  const out: Feelings = {};
  for (const { name, level } of cue.feelings) out[name as Feeling] = Math.max(0, Math.min(1, level));
  return out;
}

/**
 * A preset only when it is one she has and it fits at least as well as the threshold.
 * Her feelings come along either way: under a preset they are what is left on her face
 * when the clip ends.
 */
export function decide(cue: Cue, threshold: number): Choice {
  const feelings = feelingsOf(cue);
  const preset = PRESETS.find((one) => one === cue.preset);
  if (preset && cue.confidence >= threshold) return { kind: "preset", preset, feelings };
  return { kind: "feelings", feelings };
}

/** The page's threshold: `?match=0.6` sets and keeps it; otherwise what was kept, or the default. */
export function storedThreshold(search: string = location.search): number {
  const key = "amadeus.match";
  const asked = Number(new URLSearchParams(search).get("match"));
  try {
    if (asked > 0 && asked <= 1) {
      localStorage.setItem(key, String(asked));
      return asked;
    }
    const kept = Number(localStorage.getItem(key));
    if (kept > 0 && kept <= 1) return kept;
  } catch {
    // no storage
  }
  return asked > 0 && asked <= 1 ? asked : DEFAULT_THRESHOLD;
}

export function storeThreshold(value: number): void {
  try {
    localStorage.setItem("amadeus.match", String(value));
  } catch {
    // no storage: this visit only
  }
}
