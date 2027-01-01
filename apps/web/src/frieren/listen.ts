import dawn from "../../../../assets/live2d/frieren/v1/dawn.wav";
import bookmark from "../../../../assets/live2d/frieren/v1/bookmark.wav";
import quiet from "../../../../assets/live2d/frieren/v1/quiet.wav";
import { scenes } from "../../../../evals/tts/frieren/report.json";
import { image } from "./portrait";
import { stage, run } from "./stage";
import { clips as gestures, signatures, type Clip, type View } from "./reactions";
import "./listen.css";

const clips: Record<string, { title: string; src: string }> = {
  dawn: { title: "明早出发", src: dawn },
  bookmark: { title: "书签魔法", src: bookmark },
  quiet: { title: "安静一会儿", src: quiet },
};

const play = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3 21 12 6 21Z"/></svg>';
const pause = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4H10V20H5ZM14 4H19V20H14Z"/></svg>';

export async function listen(startModel?: Parameters<typeof stage>[1]): Promise<void> {
  document.title = "芙莉莲 · 旅途片刻";
  document.body.className = "frieren-listen";
  const root = document.createElement("main");
  root.className = "frieren-samples";
  root.innerHTML = `
    <section class="landscape" aria-label="芙莉莲 Live2D">
      <canvas class="frieren-art" aria-label="芙莉莲，银白双马尾、绿眼睛和红色耳坠"></canvas>
      <output role="status">正在加载芙莉莲…</output>
      <figure aria-live="polite"><figcaption></figcaption><p lang="ja"></p></figure>
    </section>
    <section class="folio" aria-label="日语对白试听">
      <header>
        <div class="edition"><span>AMADEUS</span><i></i>旅途片刻</div>
        <h1>芙莉莲 <small lang="ja">フリーレン</small></h1>
        <div class="shots" role="group" aria-label="选择取景">
          <button data-view="portrait" aria-pressed="true">胸像</button>
          <button data-view="close" aria-pressed="false">特写</button>
          <button data-view="full" aria-pressed="false">全身</button>
        </div>
      </header>
      <div class="scenes" role="group" aria-label="选择对话"></div>
      <div class="actions" role="group" aria-label="试演动作"></div>
      <footer>
        <button class="toggle" type="button" aria-label="播放">${play}</button>
        <input type="range" aria-label="播放进度" min="0" step="0.01" value="0">
        <time></time>
        <button type="button" class="again" aria-label="从头播放" title="从头播放">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10a9 9 0 1 1 2 8M3 4v6h6" /></svg>
        </button>
        <audio preload="metadata"></audio>
      </footer>
    </section>`;
  document.body.replaceChildren(root);
  const canvas = root.querySelector("canvas")!;
  const notice = root.querySelector("output")!;
  const shots = root.querySelector<HTMLElement>(".shots")!;
  const group = root.querySelector<HTMLElement>(".actions")!;
  const actions = ([...signatures, "listen", "look", "deny", "blink"] as const).map(name => {
    const b = document.createElement("button");
    b.dataset.action = name;
    b.textContent = gestures[name].label;
    b.setAttribute("aria-pressed", "false");
    group.append(b);
    return b;
  });
  const audio = root.querySelector("audio")!;
  const choices = root.querySelector(".scenes")!;
  const toggle = root.querySelector<HTMLButtonElement>(".toggle")!;
  const zh = root.querySelector("figcaption")!;
  const ja = root.querySelector("p")!;
  const seek = root.querySelector("input")!;
  const time = root.querySelector("time")!;
  let current = 0;
  let frame = 0;

  const buttons = scenes.map((scene, index) => {
    const button = document.createElement("button");
    button.type = "button";
    const title = clips[scene.id].title;
    button.innerHTML = `<span class="number">0${index + 1}</span><span><b>${title}</b><span class="line"></span></span>`;
    button.querySelector(".line")!.textContent = scene.user;
    button.onclick = () => {
      if (current !== index) select(index);
      replay();
    };
    choices.append(button);
    return button;
  });

  // Cue boundaries are exact PCM sample offsets. Pausing, seeking and replaying
  // always read the same media clock, including after a mid-line switch.
  function sync(): void {
    const at = audio.currentTime;
    const lines = scenes[current].lines;
    const line = lines.reduce((last, item) => item.start <= at ? item : last);
    if (zh.textContent !== line.zh || ja.textContent !== line.ja) {
      zh.textContent = line.zh;
      ja.textContent = line.ja;
    }
    seek.value = String(at);
    seek.style.setProperty("--played", 100 * at / Number(seek.max) + "%");
    time.textContent = at.toFixed(1) + " / " + Number(seek.max).toFixed(1) + " s";
    cancelAnimationFrame(frame);
    if (!audio.paused && !audio.ended) frame = requestAnimationFrame(sync);
  }

  function select(index: number): void {
    audio.pause();
    current = index;
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(index === i)));
    const scene = scenes[index];
    audio.src = clips[scene.id].src;
    seek.max = String(scene.lines.reduce((total, line) => total + line.seconds, 0));
    sync();
  }

  function controls(): void {
    toggle.innerHTML = audio.paused ? play : pause;
    toggle.setAttribute("aria-label", audio.paused ? "播放" : "暂停");
    sync();
  }

  async function start(): Promise<void> {
    try {
      await audio.play();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      zh.textContent = "无法播放这段试音，请重新打开页面。";
      ja.textContent = "";
    }
  }

  function replay(): void {
    audio.currentTime = 0;
    sync();
    void start();
  }

  toggle.onclick = () => audio.paused ? void start() : audio.pause();
  root.querySelector<HTMLButtonElement>(".again")!.onclick = replay;
  seek.oninput = () => { audio.currentTime = seek.valueAsNumber; sync(); };
  audio.onplay = audio.onpause = audio.onended = controls;
  audio.onseeked = sync;
  select(0);
  const controlsAll = root.querySelectorAll("button");
  controlsAll.forEach(b => b.disabled = true);
  try {
    const player = await stage(canvas, startModel);
    await Promise.all(Object.entries(clips).map(([id, c]) => player.prepare(id, c.src)));
    const views = Array.from(shots.querySelectorAll("button"));
    for (const b of views) b.onclick = async () => {
      const view = b.dataset.view as View;
      if (view === "full") notice.textContent = "正在加载全身模型…";
      try {
        await player.switchTo(view);
        for (const v of views) v.setAttribute("aria-pressed", String(v.dataset.view === canvas.dataset.view));
        notice.textContent = "";
      } catch {
        notice.textContent = "模型加载失败，请重新选择取景。";
      }
    };
    notice.textContent = "";
    run(player, audio, () => scenes[current].id as Clip, actions);
    canvas.dataset.model = "frieren";
  } catch (error) {
    console.error(error);
    notice.textContent = "Live2D 加载失败，已切换到静态试听。";
    canvas.replaceWith(image());
    group.hidden = shots.hidden = true;
  } finally {
    controlsAll.forEach(b => b.disabled = false);
  }
}
