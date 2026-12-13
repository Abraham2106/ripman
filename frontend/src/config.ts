// What this page talks to: the network named in the repo's shared .env, a
// local devnet when INDEXER_URL is set there, and the deployment record that
// `just deploy <network>` wrote.

import type { app } from "ripman-off-chain";

type Deployment = app.Deployment;

export const INDEXER_URL: string = __INDEXER_URL__;
export const NETWORK: string = INDEXER_URL !== "" ? "devnet" : __CARDANO_NETWORK__;
// Only the local Vite server may opt into a key. Production always prompts.
export const ENV_KEY = import.meta.env.DEV && NETWORK === "preprod"
  ? (import.meta.env.VITE_DEMETER_API_KEY_PREPROD ?? "").trim()
  : "";

const records = import.meta.env.PROD
  ? import.meta.glob<Deployment>("../../deployments/preprod.json", { eager: true, import: "default" })
  : import.meta.glob<Deployment>("../../deployments/*.json", { eager: true, import: "default" });

export function deploymentFor(network: string): Deployment | undefined {
  return Object.entries(records).find(([path]) => path.endsWith(`/${network}.json`))?.[1];
}
