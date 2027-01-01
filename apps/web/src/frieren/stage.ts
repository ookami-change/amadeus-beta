import type { Live2DAvatar } from "../live2d/avatar";
import { startCubism } from "../live2d/core";
import { frieren, frierenFull } from "../live2d/profile";
import { neutralPose } from "../pose";
import { speechTrack } from "../facial";
import { clips, type Clip, type View } from "./reactions";
import { performer, rehearsal } from "./perform";

const base = import.meta.env.BASE_URL;
type Start = () => Promise<typeof Live2DAvatar>;
const web: Start = async () => {
  await startCubism(base + "live2d/live2dcubismcore.min.js");
  return (await import("../live2d/avatar")).Live2DAvatar;
};

export async function stage(canvas: HTMLCanvasElement, start: Start = web) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true })
    ?? canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) throw Error("浏览器未开启 WebGL");
  const Avatar = await start();
  const rigs = new Map<boolean, Promise<{ rig: Live2DAvatar; show: ReturnType<typeof performer> }>>();
  const load = (full: boolean) => {
    const profile = full ? frierenFull : frieren;
    if (!rigs.has(full)) {
      const pending = Avatar.load(gl, base + profile.dir, profile.file, base + "live2d/shaders/")
        .then(rig => ({ rig, show: performer(rig, full) }));
      rigs.set(full, pending);
      pending.catch(() => rigs.delete(full));
    }
    return rigs.get(full)!;
  };
  let active = await load(false);
  let view: View = "portrait", ticket = 0;
  const resize = () => {
    const dpr = Math.min(2, devicePixelRatio, 2048 / Math.max(1, canvas.clientHeight, canvas.clientWidth));
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w !== canvas.width || h !== canvas.height) {
      canvas.width = w; canvas.height = h;
      active.rig.resize(w, h);
    }
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  canvas.dataset.view = view;
  async function switchTo(next: View) {
    const token = ++ticket;
    const target = await load(next === "full");
    if (token !== ticket) return;
    active = target;
    view = next;
    canvas.dataset.view = next;
    active.rig.resize(canvas.width, canvas.height);
  }

  const tracks = new Map<string, ReturnType<typeof speechTrack>>();
  async function prepare(id: string, url: string) {
    const data = await (await fetch(url)).arrayBuffer();
    const audio = new OfflineAudioContext(1, 1, 32000);
    const pcm = await audio.decodeAudioData(data);
    tracks.set(id, speechTrack(pcm.getChannelData(0), pcm.sampleRate));
  }
  let previous = rehearsal(0), from = previous, lastClip: Clip | undefined, blend = 1;
  function draw(dt: number, elapsed: number, clip?: Clip, at = 0, voice?: string, voiceTime = at) {
    const p = neutralPose();
    const f = rehearsal(elapsed, clip, at);
    if (lastClip !== clip) { from = previous; blend = 0; lastClip = clip; }
    blend = Math.min(1, blend + dt / .22);
    if (blend < 1) {
      const eased = blend * blend * (3 - 2 * blend);
      for (const k of Object.keys(f) as Array<keyof typeof f>) f[k] = from[k] + (f[k] - from[k]) * eased;
    }
    previous = f;
    p.breath = f.Breath;
    if (voice) tracks.get(voice)?.(voiceTime, p.vowels);
    active.show(p, dt, f);
    const w = canvas.width, h = canvas.height;
    const framing = view === "full" ? { height: Math.min(2.03, 5.3 * w / h), x: 0, y: .005 } : view === "close"
      ? closeUp(w / h, p.headYaw)
      : frieren.framing(w / h);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null);
    gl!.viewport(0, 0, w, h);
    gl!.clearColor(0, 0, 0, 0);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    active.rig.draw(gl!, framing);
    canvas.dataset.mouth = active.rig.mouthWeight().toFixed(3);
    canvas.dataset.eyes = p.eyeOpen.toFixed(3);
    canvas.dataset.yaw = p.headYaw.toFixed(2);
    canvas.dataset.action = clip ?? "idle";
    canvas.dataset.phase = at.toFixed(3);
  }
  return { switchTo, prepare, draw, load };
}

// Track a little of the head turn in the tighter shot. On a narrow
// screen favour the eyes. The portrait always includes both ears.
function closeUp(aspect: number, yaw: number) {
  const height = Math.min(3.54, Math.max(2.68, 2.87 * aspect));
  return { height, x: -yaw * .00165 * height, y: .89 - .438 * height };
}

export function run(player: Awaited<ReturnType<typeof stage>>, audio: HTMLAudioElement,
  scene: () => Clip, buttons: HTMLButtonElement[]) {
  let elapsed = 0, last = 0, action: Clip | undefined, began = 0;
  function set(clip?: Clip) {
    began = elapsed;
    action = clip;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.action === clip));
  }
  audio.addEventListener("play", () => set());
  for (const b of buttons) b.onclick = () => set(b.dataset.action as Clip);
  function loop(now: number) {
    const dt = Math.min(.075, Math.max(0, (now - last) / 1000));
    last = now;
    elapsed += dt;
    if (action && elapsed - began >= clips[action].seconds) set();
    const talking = !audio.paused && !audio.ended && !audio.seeking;
    const clip = action ?? (talking ? scene() : undefined);
    player.draw(dt, elapsed, clip, action ? elapsed - began : audio.currentTime, talking ? scene() : undefined, audio.currentTime);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}
