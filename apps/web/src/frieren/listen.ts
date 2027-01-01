import dawn from "../../../../assets/live2d/frieren/v1/dawn.wav";
import bookmark from "../../../../assets/live2d/frieren/v1/bookmark.wav";
import quiet from "../../../../assets/live2d/frieren/v1/quiet.wav";
import { scenes } from "../../../../evals/tts/frieren/report.json";
import { image } from "./portrait";
import "./listen.css";

const clips: Record<string, { title: string; src: string }> = {
  dawn: { title: "明早出发", src: dawn },
  bookmark: { title: "书签魔法", src: bookmark },
  quiet: { title: "安静一会儿", src: quiet },
};

const play = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3 21 12 6 21Z"/></svg>';
const pause = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4H10V20H5ZM14 4H19V20H14Z"/></svg>';

export function listen(): void {
  document.title = "芙莉莲 · 旅途片刻";
  document.body.className = "frieren-listen";
  const root = document.createElement("main");
  root.className = "frieren-samples";
  root.innerHTML = `
    <section class="landscape" aria-label="芙莉莲静态立绘">
      <figure aria-live="polite"><figcaption></figcaption><p lang="ja"></p></figure>
    </section>
    <section class="folio" aria-label="日语对白试听">
      <header>
        <div class="edition"><span>AMADEUS</span><i></i>旅途片刻</div>
        <h1>芙莉莲 <small lang="ja">フリーレン</small></h1>
      </header>
      <div class="scenes" role="group" aria-label="选择对话"></div>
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
  root.querySelector(".landscape")!.prepend(image());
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
}
