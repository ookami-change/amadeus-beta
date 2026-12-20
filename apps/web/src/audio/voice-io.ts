/**
 * The page's audio: microphone up, her voice down, on one AudioContext.
 *
 * The mic goes through the browser's echo cancellation (M1-1: her voice from the
 * speaker must not be heard as the user). Her voice plays through an analyser so
 * the lip sync reads what is actually coming out.
 */
import micUrl from "./mic.worklet.ts?worker&url";
import playerUrl from "./player.worklet.ts?worker&url";

export interface PlayerEvent {
  kind: "started" | "stopped" | "finished";
  utterance: number;
  /** Milliseconds of her audio rendered when the event happened. */
  playedMs: number;
  /** performance.now() when that sample reaches the speaker. */
  audibleAt: number;
}

/** Her audio ran out mid-utterance and came back stallMs later (a heard stutter). */
export interface StallEvent {
  utterance: number;
  playedMs: number;
  stallMs: number;
  /** performance.now() when sound came back at the speaker. */
  audibleAt: number;
}

export interface MicFrame {
  pcm: Int16Array;
  rms: number;
  /** performance.now() when the frame was captured (input latency not included). */
  at: number;
}

export class VoiceIO {
  readonly analyser: AnalyserNode;
  onMic: (frame: MicFrame) => void = () => {};
  onPlayer: (event: PlayerEvent) => void = () => {};
  onCaption: (utterance: number, text: string) => void = () => {};
  onStall: (event: StallEvent) => void = () => {};
  private player: AudioWorkletNode | null = null;
  private micNode: AudioWorkletNode | null = null;
  private stream: MediaStream | null = null;
  private lastLevelAt = -Infinity;

  constructor(readonly context: AudioContext) {
    this.analyser = context.createAnalyser();
    this.analyser.connect(context.destination);
  }

  /** Loads the worklets and asks for the microphone. Call from a user gesture. */
  async start(): Promise<void> {
    await this.context.resume();
    await this.context.audioWorklet.addModule(playerUrl);
    await this.context.audioWorklet.addModule(micUrl);
    const player = new AudioWorkletNode(this.context, "amadeus-player", { outputChannelCount: [1] });
    player.connect(this.analyser);
    player.port.onmessage = (event: MessageEvent) => this.fromPlayer(event.data);
    this.player = player;

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const source = this.context.createMediaStreamSource(this.stream);
    const mic = new AudioWorkletNode(this.context, "amadeus-mic", { numberOfOutputs: 1 });
    mic.port.onmessage = (event: MessageEvent<{ pcm: Int16Array; rms: number; time: number }>) => {
      const { pcm, rms, time } = event.data;
      this.onMic({ pcm, rms, at: this.toPerformance(time) - this.outputLatencyMs() });
    };
    source.connect(mic);
    // A silent path to the destination keeps the worklet running in every browser.
    const mute = this.context.createGain();
    mute.gain.value = 0;
    mic.connect(mute);
    mute.connect(this.context.destination);
    this.micNode = mic;
  }

  push(utterance: number, pcm: Int16Array): void {
    const samples = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i += 1) samples[i] = (pcm[i] ?? 0) / 32768;
    this.player?.port.postMessage({ kind: "push", utterance, pcm: samples }, [samples.buffer]);
  }

  caption(utterance: number, text: string): void {
    this.player?.port.postMessage({ kind: "caption", utterance, text });
  }

  control(kind: "end" | "pause" | "resume" | "stop", utterance: number): void {
    this.player?.port.postMessage({ kind, utterance });
  }

  /** True while her voice is coming out (for the lip sync). */
  playing(): boolean {
    return performance.now() - this.lastLevelAt < 80;
  }

  stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.micNode?.disconnect();
    this.onCaption = () => {};
    this.player?.disconnect();
    this.stream = null;
    this.micNode = null;
    this.player = null;
  }

  private fromPlayer(data: {
    kind: string;
    utterance?: number;
    playedMs?: number;
    stallMs?: number;
    text?: string;
    time?: number;
    rms?: number;
  }): void {
    if (data.kind === "caption") {
      this.onCaption(data.utterance ?? 0, data.text ?? "");
      return;
    }
    if (data.kind === "stopped") this.onCaption(data.utterance ?? 0, "");
    if (data.kind === "level") {
      if ((data.rms ?? 0) > 1e-4) this.lastLevelAt = performance.now();
      return;
    }
    if (data.kind === "stall") {
      this.onStall({
        utterance: data.utterance ?? 0,
        playedMs: data.playedMs ?? 0,
        stallMs: data.stallMs ?? 0,
        audibleAt: this.toPerformance(data.time ?? this.context.currentTime),
      });
      return;
    }
    if (data.kind !== "started" && data.kind !== "stopped" && data.kind !== "finished") return;
    this.onPlayer({
      kind: data.kind,
      utterance: data.utterance ?? 0,
      playedMs: data.playedMs ?? 0,
      audibleAt: this.toPerformance(data.time ?? this.context.currentTime),
    });
  }

  /** A context time as performance.now() when that sample is at the speaker. */
  private toPerformance(contextTime: number): number {
    const stamp = this.context.getOutputTimestamp?.();
    if (stamp && stamp.contextTime !== undefined && stamp.performanceTime !== undefined && stamp.performanceTime > 0) {
      return stamp.performanceTime + (contextTime - stamp.contextTime) * 1000;
    }
    return performance.now() + (contextTime - this.context.currentTime) * 1000 + this.outputLatencyMs();
  }

  private outputLatencyMs(): number {
    const ctx = this.context as AudioContext & { outputLatency?: number };
    return ((ctx.outputLatency ?? 0) || ctx.baseLatency || 0) * 1000;
  }
}
