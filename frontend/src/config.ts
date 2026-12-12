// What this page talks to: the network named in the repo's shared .env, a
// local devnet when INDEXER_URL is set there, and the deployment record that
// `just deploy <network>` wrote.

import type { app } from "ripman-off-chain";

type Deployment = app.Deployment;

export const INDEXER_URL: string = __INDEXER_URL__;
export const NETWORK: string = INDEXER_URL !== "" ? "devnet" : __CARDANO_NETWORK__;
const KEYS: Record<string, string | undefined> = {
  preview: import.meta.env.VITE_DEMETER_API_KEY_PREVIEW,
  preprod: import.meta.env.VITE_DEMETER_API_KEY_PREPROD,
  mainnet: import.meta.env.VITE_DEMETER_API_KEY_MAINNET,
};
/** The Demeter key for this page's network: its own variable, or the shared one. */
export const ENV_KEY: string = (KEYS[NETWORK] ?? import.meta.env.VITE_DEMETER_API_KEY ?? "").trim();

const records = import.meta.glob<Deployment>("../../deployments/*.json", { eager: true, import: "default" });

export function deploymentFor(network: string): Deployment | undefined {
  return Object.entries(records).find(([path]) => path.endsWith(`/${network}.json`))?.[1];
}
