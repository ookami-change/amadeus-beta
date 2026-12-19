import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { kurisu } from "./src/live2d/profile";

// Keep the Cubism manifest's relative paths intact. Editor projects, PSDs,
// reference art and recordings never belong in the web server's public tree.
function kurisuModel(): Plugin {
  const root = fileURLToPath(new URL(`../../assets/live2d/kurisu/v4/${kurisu.rig}/model/`, import.meta.url));
  const manifest = kurisu.file;
  const refs = JSON.parse(readFileSync(join(root, manifest), "utf8")).FileReferences;
  const motions = Object.values<{ File: string }[]>(refs.Motions).flat();
  const files = [
    manifest, refs.Moc, refs.Physics, refs.DisplayInfo, ...refs.Textures,
    ...[...refs.Expressions, ...motions].map(entry => entry.File),
  ];
  const runtime = new Map<string, string>();
  for (const file of files) {
    if (!/^(avatar\.2048\/texture_\d+\.png|avatar\.moc3|[\w.-]+\.(model3|physics3|cdi3|motion3|exp3)\.json)$/.test(file)) {
      throw Error("Unexpected Kurisu model resource " + file);
    }
    runtime.set(kurisu.dir + file, join(root, file));
  }
  return {
    name: "kurisu-cubism-assets",
    apply: config => !config.build?.lib && process.env.VITE_BENCH !== "1",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = runtime.get(req.url?.split("?")[0].slice(1) ?? "");
        if (!path) return next();
        res.setHeader("Content-Type", path.endsWith(".json") ? "application/json" :
          path.endsWith(".png") ? "image/png" : "application/octet-stream");
        res.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const [fileName, path] of runtime) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
      }
    },
  };
}

export default defineConfig({
  plugins: [kurisuModel()],
  resolve: {
    // Framework source from the official SDK, fetched by `pnpm download:live2d`.
    alias: { "@framework": fileURLToPath(new URL("./vendor/live2d/Framework/src", import.meta.url)) },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
