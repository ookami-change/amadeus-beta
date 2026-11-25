import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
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
