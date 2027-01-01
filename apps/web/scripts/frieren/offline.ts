// The classic Core script is embedded before this IIFE, so the Framework
// is safe to import synchronously here. The Vite app uses dynamic imports.
import { CubismFramework } from "@framework/live2dcubismframework";
import { Live2DAvatar } from "../../src/live2d/avatar";
import { listen } from "../../src/frieren/listen";

void listen(async () => {
  if (!CubismFramework.startUp()) throw Error("Cubism 未能启动");
  CubismFramework.initialize();
  return Live2DAvatar;
});
