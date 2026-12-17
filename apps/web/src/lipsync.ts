import { type Pose, type Vowel, clamp } from "./pose";
import { SpeechEnvelope, weightedVowels } from "./facial";
import { estimateVowel } from "./vowel";

export interface VisemeKey {
  t: number;
  v: Vowel;
  w: number;
}

/**
 * Audio-driven 5-vowel estimate (formants, see vowel.ts), plus a timestamp player.
 * Mouth shapes follow the audio element's clock, not Date.now().
 */
export class LipSync {
  private readonly envelope = new SpeechEnvelope();
  private readonly time = new Float32Array(1024);
  private timeline: VisemeKey[] = [];
  mode: "audio" | "timestamp" = "audio";
  readout = "—";

  constructor(
    private readonly analyser: AnalyserNode,
    private readonly audio: HTMLAudioElement,
  ) {
    this.analyser.fftSize = 1024;
  }

  setTimeline(keys: VisemeKey[]): void {
    this.timeline = [...keys].sort((a, b) => a.t - b.t);
  }

  update(pose: Pose): void {
    if (this.audio.paused || this.audio.ended || this.audio.seeking) {
      this.readout = "—";
      this.envelope.reset();
      Object.assign(pose.vowels, blank());
      return;
    }
    this.envelope.sample(this.audio.currentTime, this.targets(), pose.vowels);
  }

  private targets(): Record<Vowel, number> {
    if (this.mode === "timestamp") return this.timestampTargets(this.audio.currentTime);
    return this.audioTargets();
  }

  private audioTargets(): Record<Vowel, number> {
    this.analyser.getFloatTimeDomainData(this.time);
    const estimate = estimateVowel(this.time, this.analyser.context.sampleRate);
    this.readout = estimate.top ? `音频 ${estimate.top} ${estimate.level.toFixed(2)}` : "音频 —";
    return weightedVowels(estimate);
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
