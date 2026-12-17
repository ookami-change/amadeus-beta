import { VOWELS, type Pose, type Vowel } from "./pose";
import { estimateVowel } from "./vowel";

export interface VisemeKey {
  t: number;
  v: Vowel;
  w: number;
}

/** What the lip sync listens to: an audio element in the demo, the voice player in conversation. */
export interface VoiceSource {
  playing(): boolean;
  /** Seconds into the current line, for the timestamp mode. */
  time(): number;
}

export function elementSource(audio: HTMLAudioElement): VoiceSource {
  return { playing: () => !audio.paused && !audio.ended, time: () => audio.currentTime };
}

/**
 * Audio-driven 5-vowel estimate (formants, see vowel.ts), plus a timestamp player.
 * Mouth shapes follow the audio clock, not Date.now().
 */
export class LipSync {
  private readonly weights: Record<Vowel, number> = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  private readonly time = new Float32Array(1024);
  private timeline: VisemeKey[] = [];
  mode: "audio" | "timestamp" = "audio";
  readout = "—";

  constructor(
    private readonly analyser: AnalyserNode,
    private source: VoiceSource,
  ) {
    this.analyser.fftSize = 1024;
  }

  listen(source: VoiceSource): void {
    this.source = source;
  }

  setTimeline(keys: VisemeKey[]): void {
    this.timeline = [...keys].sort((a, b) => a.t - b.t);
  }

  update(pose: Pose, delta: number): void {
    const playing = this.source.playing();
    if (!playing) this.readout = "—";
    const targets = playing ? this.targets() : blank();
    for (const vowel of VOWELS) {
      const tau = targets[vowel] > this.weights[vowel] ? 0.04 : 0.09;
      const gain = 1 - Math.exp(-delta / tau);
      this.weights[vowel] += (targets[vowel] - this.weights[vowel]) * gain;
      pose.vowels[vowel] = this.weights[vowel];
    }
  }

  private targets(): Record<Vowel, number> {
    if (this.mode === "timestamp") return this.timestampTargets(this.source.time());
    return this.audioTargets();
  }

  private audioTargets(): Record<Vowel, number> {
    this.analyser.getFloatTimeDomainData(this.time);
    const estimate = estimateVowel(this.time, this.analyser.context.sampleRate);
    const result = blank();
    if (!estimate.top) {
      this.readout = "音频 —";
      return result;
    }
    // Weights sum to 1; scaled by loudness they also say how open the mouth is.
    for (const vowel of VOWELS) result[vowel] = estimate.weights[vowel] * estimate.level;
    this.readout = `音频 ${estimate.top} ${estimate.level.toFixed(2)}`;
    return result;
  }

  private timestampTargets(time: number): Record<Vowel, number> {
    const result = blank();
    let chosen: VisemeKey | null = null;
    for (const key of this.timeline) {
      if (key.t > time) break;
      chosen = key;
    }
    if (!chosen) {
      this.readout = "时间轴 —";
      return result;
    }
    result[chosen.v] = clamp(chosen.w, 0, 1);
    this.readout = `时间轴 ${chosen.v} ${result[chosen.v].toFixed(2)}`;
    return result;
  }
}

function blank(): Record<Vowel, number> {
  return { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
