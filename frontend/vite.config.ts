import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

import { defineConfig, loadEnv } from "vite";

const shim = (name: string) => fileURLToPath(new URL(`./src/shims/${name}.ts`, import.meta.url));

// The network comes from the shared ../.env (the repo's connection seam);
// frontend/.env only holds the optional provider key (see .env.example).
export default defineConfig(({ mode }) => {
  const seam = loadEnv(mode, "..", ["CARDANO_NETWORK", "INDEXER_URL"]);
  return {
    plugins: [react()],
    define: {
      // Some of Mesh's dependencies read Node's `global`, which browsers lack.
      global: "globalThis",
      __CARDANO_NETWORK__: JSON.stringify((seam.CARDANO_NETWORK ?? "").trim() || "preprod"),
      __INDEXER_URL__: JSON.stringify((seam.INDEXER_URL ?? "").trim()),
    },
    resolve: {
      dedupe: ["@meshsdk/core", "@contracts-library/meshjs"],
      // Node built-ins that Mesh's dependencies load in the browser (src/shims).
      alias: { events: shim("events"), stream: shim("stream") },
    },
    server: { fs: { allow: [".."] } },
    // Mesh and its Cardano libraries make a large bundle; that is expected.
    build: { chunkSizeWarningLimit: 4096 },
  };
});
