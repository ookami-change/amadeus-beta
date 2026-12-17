/**
 * What an AudioWorklet module sees. TypeScript's DOM library has no types for the
 * worklet global scope, so the two worklets import these declarations instead.
 */
export interface Processor {
  readonly port: MessagePort;
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

export interface ScopeGlobals {
  sampleRate: number;
  currentTime: number;
  AudioWorkletProcessor: new () => Processor;
  registerProcessor(name: string, ctor: new () => Processor): void;
}

/** The worklet global scope, typed. Only call inside a worklet module. */
export function scope(): ScopeGlobals {
  return globalThis as unknown as ScopeGlobals;
}
