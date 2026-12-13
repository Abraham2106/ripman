import { rewrites } from "./public/vercel.json" with { type: "json" };
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

import { defineConfig, loadEnv } from "vite";

const shim = (name: string) => fileURLToPath(new URL(`./src/shims/${name}.ts`, import.meta.url));

// The network comes from the shared ../.env (the repo's connection seam);
// frontend/.env only holds the optional provider key (see .env.example).
export default defineConfig(({ mode, command }) => {
  const seam = loadEnv(mode, "..", ["CARDANO_NETWORK", "INDEXER_URL"]);
  const production = command === "build";
  if (production && (seam.INDEXER_URL?.trim() || (seam.CARDANO_NETWORK?.trim() || "preprod") !== "preprod")) {
    throw new Error("Public build requires Preprod and an empty INDEXER_URL");
  }
  return {
    envPrefix: production ? "RIPMAN_PUBLIC_" : "VITE_",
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
    server: {
      fs: { allow: [".."] },
      proxy: Object.fromEntries(rewrites.map(({ source, destination }) => {
        const endpoint = new URL(destination);
        return ["^" + source + "$", {
          target: endpoint.origin, changeOrigin: true,
          rewrite: () => endpoint.pathname + endpoint.search,
        }];
      })),
    },
    // Mesh and its Cardano libraries make a large bundle; that is expected.
    build: { chunkSizeWarningLimit: 4096 },
  };
});
