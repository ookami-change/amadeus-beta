/**
 * One conversation with the agent over WebSocket (protocol 0.3.0, packages/protocol).
 *
 * Mic frames go up as they are captured. Her audio comes down per utterance and
 * goes to the player; pause / resume / stop follow M1-3. Every playback event is
 * reported back, since history is cut to what was actually played.
 *
 * The client also measures T1 itself (M1-5): from where its own voice detector
 * last heard the user to the moment her first sample reaches the speaker. That
 * goes up as `client_turn`, next to the server's `turn_report` in the session log.
 */
import {
  MIC_SAMPLE_RATE,
  PROTOCOL_VERSION,
  decodeSpeech,
  encodeMessage,
  encodeMic,
  parseMessage,
  type ClientMessage,
  type DirectorState,
  type Expression,
  type ServerMessage,
  type TurnReport,
  type Verbosity,
  VERBOSITIES,
} from "@amadeus/protocol";
import type { PlayerEvent, StallEvent, VoiceIO } from "./audio/voice-io";

/** Gaps shorter than this are not reported: below what anyone hears as a stutter. */
const STALL_REPORT_MS = 20;

export interface ConversationHooks {
  state(state: DirectorState): void;
  /** The user's turn is over; she is about to speak (T2 cue). */
  prepare(): void;
  heard(text: string, final: boolean): void;
  /** A clause of hers, as it starts being said. */
  said(utterance: number, text: string): void;
  /** Her utterance's first sample reached the speaker. */
  audible(utterance: number): void;
  /** Her utterance stopped or finished playing. */
  quiet(utterance: number): void;
  t1(clientMs: number, turn: number): void;
  report(report: TurnReport): void;
  rtt(ms: number): void;
  problem(text: string): void;
  closed(reason: string): void;
  /** Her audio ran out mid-utterance for this long (already reported to the server). */
  stall?(ms: number): void;
  /** How her face goes for this utterance (only when the hello asked for expressions). */
  expression?(message: Expression): void;
}

/** Energy detector on the mic frames, only to timestamp the end of the user's speech for T1. */
export class ClientVad {
  private floor = 0.004;
  private run = 0;
  speaking = false;
  lastVoiceAt = -Infinity;

  update(rms: number, at: number): void {
    const threshold = Math.max(0.012, this.floor * 4);
    if (rms > threshold) {
      this.run += 20;
      if (this.run >= 60) this.speaking = true;
      if (this.speaking) this.lastVoiceAt = at;
      return;
    }
    this.run = 0;
    this.floor += (rms - this.floor) * 0.02;
    if (this.speaking && at - this.lastVoiceAt > 300) this.speaking = false;
  }
}

export class Conversation {
  private ws: WebSocket | null = null;
  private readonly turns = new Map<number, number>();
  private readonly t1Sent = new Set<number>();
  private pingTimer = 0;
  private pingId = 0;
  readonly vad = new ClientVad();

  constructor(
    private readonly url: string,
    private readonly io: VoiceIO,
    private readonly hooks: ConversationHooks,
    /** Who she remembers this as (MEM-0); null talks to her without memory. */
    private readonly user: string | null = null,
    /** How much she says; null leaves it to the server. */
    private verbosity: Verbosity | null = null,
    /** Ask for a face cue before each utterance (a model that can act on it). */
    private readonly expressions = false,
  ) {}

  /** Changes how much she says, from her next reply on. */
  setVerbosity(verbosity: Verbosity): void {
    if (verbosity === this.verbosity) return;
    this.verbosity = verbosity;
    this.send({ type: "settings", verbosity });
  }

  /** Opens the socket and waits for `welcome`. */
  async open(): Promise<void> {
    const ws = new WebSocket(this.url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("连接超时")), 10_000);
      ws.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error(`连不上对话服务（${this.url}）`));
      };
      ws.onclose = (event) => {
        window.clearTimeout(timer);
        reject(new Error(closeText(event)));
      };
      ws.onopen = () => {
        this.send({
          type: "hello",
          protocol: PROTOCOL_VERSION,
          client: "web",
          sample_rate: MIC_SAMPLE_RATE,
          user: this.user,
          verbosity: this.verbosity,
          expressions: this.expressions || null,
        });
      };
      ws.onmessage = (event: MessageEvent) => {
        if (typeof event.data !== "string") return;
        const message = parseMessage(event.data);
        if (message.type !== "welcome") return;
        window.clearTimeout(timer);
        if (message.speech_rate !== 32000) {
          reject(new Error(`服务端语音采样率 ${message.speech_rate}，客户端只支持 32000`));
          return;
        }
        ws.onmessage = (next: MessageEvent) => this.receive(next.data as string | ArrayBuffer);
        resolve();
      };
    });
    ws.onclose = (event) => {
      window.clearInterval(this.pingTimer);
      this.hooks.closed(closeText(event));
    };
    ws.onerror = null;
    this.io.onMic = (frame) => {
      this.vad.update(frame.rms, frame.at);
      if (ws.readyState === WebSocket.OPEN) ws.send(encodeMic(frame.pcm));
    };
    this.io.onPlayer = (event) => this.played(event);
    this.io.onStall = (event) => this.stalled(event);
    this.ping();
    this.pingTimer = window.setInterval(() => this.ping(), 5000);
  }

  close(): void {
    window.clearInterval(this.pingTimer);
    if (this.ws) this.ws.onclose = null; // leaving on purpose is not a dropped connection
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.send({ type: "bye" });
      this.ws.close(1000, "bye");
    }
    this.io.onMic = () => {};
    this.io.onStall = () => {};
    this.ws = null;
  }

  private send(message: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encodeMessage(message));
  }

  private ping(): void {
    this.pingId += 1;
    this.send({ type: "ping", id: this.pingId, client_ms: round(performance.now()) });
  }

  private receive(data: string | ArrayBuffer): void {
    if (data instanceof ArrayBuffer) {
      const frame = decodeSpeech(data);
      this.io.push(frame.utterance, frame.pcm);
      return;
    }
    let message: ServerMessage;
    try {
      message = parseMessage(data) as ServerMessage;
    } catch (error) {
      this.hooks.problem(`协议错误：${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    switch (message.type) {
      case "pong":
        this.hooks.rtt(performance.now() - message.client_ms);
        break;
      case "state":
        this.hooks.state(message.state);
        break;
      case "prepare":
        this.hooks.prepare();
        break;
      case "transcript":
        this.hooks.heard(message.text, message.final);
        break;
      case "speak_start":
        this.turns.set(message.utterance, message.turn);
        break;
      case "expression":
        this.hooks.expression?.(message);
        break;
      case "speak_text":
        this.hooks.said(message.utterance, message.text);
        break;
      case "speak_end":
        this.io.control("end", message.utterance);
        break;
      case "pause_audio":
        this.io.control("pause", message.utterance);
        break;
      case "resume_audio":
        this.io.control("resume", message.utterance);
        break;
      case "stop_audio":
        this.io.control("stop", message.utterance);
        break;
      case "turn_report":
        this.hooks.report(message);
        break;
      case "error":
        this.hooks.problem(message.retryable ? `出了点问题，下一句可能就好：${message.message}` : message.message);
        break;
      default:
        break;
    }
  }

  private stalled(event: StallEvent): void {
    if (event.stallMs < STALL_REPORT_MS) return;
    this.hooks.stall?.(event.stallMs);
    this.send({
      type: "stall",
      utterance: event.utterance,
      played_ms: round(event.playedMs),
      stall_ms: round(event.stallMs),
      client_ms: round(event.audibleAt),
    });
  }

  private played(event: PlayerEvent): void {
    this.send({
      type: "playback",
      utterance: event.utterance,
      event: event.kind,
      played_ms: round(event.playedMs),
      client_ms: round(event.audibleAt),
    });
    if (event.kind !== "started") {
      this.hooks.quiet(event.utterance);
      return;
    }
    this.hooks.audible(event.utterance);
    const turn = this.turns.get(event.utterance);
    if (turn === undefined || this.t1Sent.has(turn) || !Number.isFinite(this.vad.lastVoiceAt)) return;
    this.t1Sent.add(turn);
    const t1 = event.audibleAt - this.vad.lastVoiceAt;
    this.send({
      type: "client_turn",
      turn,
      utterance: event.utterance,
      speech_end_ms: round(this.vad.lastVoiceAt),
      audible_ms: round(event.audibleAt),
      t1_ms: round(t1),
    });
    this.hooks.t1(t1, turn);
  }
}

function closeText(event: CloseEvent): string {
  if (event.code === 1013) return "她现在在和别人说话，过一会儿再来。";
  if (event.reason === "idle") return "好久没人说话，这次先到这里。";
  return event.reason || `连接断开（${event.code}）`;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * This browser's id for her memory (MEM-0): random, made once, kept in local storage.
 * The project is for the owner's own use (2026-12-18): no accounts, this id is the user.
 */
const VERBOSITY_KEY = "amadeus.verbosity";

/** The length picked last time on this browser; balanced the first time. */
export function storedVerbosity(): Verbosity {
  try {
    const known = window.localStorage.getItem(VERBOSITY_KEY);
    if (known !== null && (VERBOSITIES as readonly string[]).includes(known)) return known as Verbosity;
  } catch {
    // no storage: the default below
  }
  return "balanced";
}

export function storeVerbosity(verbosity: Verbosity): void {
  try {
    window.localStorage.setItem(VERBOSITY_KEY, verbosity);
  } catch {
    // no storage: it lasts this visit only
  }
}

export function browserUser(persona?: string): string | null {
  const key = persona ? `amadeus.user.${persona}` : "amadeus.user";
  try {
    const known = window.localStorage.getItem(key);
    if (known !== null && /^[A-Za-z0-9_-]{6,64}$/.test(known)) return known;
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const made = "u-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    window.localStorage.setItem(key, made);
    return made;
  } catch {
    return null; // no storage (private mode, sandbox): she will not remember this visit
  }
}
