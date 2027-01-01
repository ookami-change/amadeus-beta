import artwork from "../../../../assets/live2d/frieren/v1/portrait.png";
import "./portrait.css";

export function image(): HTMLImageElement {
  const still = new Image();
  still.src = artwork;
  still.className = "frieren-art";
  still.alt = "芙莉莲，银白双马尾、绿眼睛和一对红色耳坠";
  still.dataset.model = "frieren";
  return still;
}

/** Static portrait for the call. Speech and captions still use the normal audio worklet. */
export async function portrait(stage: HTMLCanvasElement): Promise<void> {
  const still = image();
  document.title = "芙莉莲 · Amadeus";
  document.body.classList.add("frieren-call");
  stage.replaceWith(still);
  await still.decode();
}
