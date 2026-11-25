/**
 * Load the Cubism Core runtime (a classic script that defines the global
 * Live2DCubismCore) and start the Framework. Some Framework modules read that
 * global when they are evaluated, so every Framework import must be dynamic and
 * happen after this resolves.
 */

let started: Promise<void> | null = null;

export function startCubism(coreUrl: string): Promise<void> {
  started ??= loadScript(coreUrl).then(async () => {
    const { CubismFramework, LogLevel, Option } = await import("@framework/live2dcubismframework");
    const option = new Option();
    option.logFunction = (message: string) => console.warn(message);
    option.loggingLevel = LogLevel.LogLevel_Warning;
    if (!CubismFramework.startUp(option)) throw new Error("Cubism Framework 没有启动");
    CubismFramework.initialize();
  });
  return started;
}

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`读不到 Cubism Core（${url}）。先运行 pnpm download:live2d`));
    document.head.append(script);
  });
}
