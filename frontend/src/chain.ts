// Connect to the chain and to a CIP-30 browser wallet.

import { BrowserWallet } from "@meshsdk/core";
import { app } from "ripman-off-chain";

import { deploymentFor, INDEXER_URL, NETWORK } from "./config";

export type Session = { ripman: app.Ripman; network: string };

/** Open the app on this page's network. `apiKey` is needed off a devnet. */
export async function openSession(apiKey: string): Promise<Session> {
  const deployment = deploymentFor(NETWORK);
  if (!deployment) throw new Error(`No deployment for ${NETWORK}: run \`just deploy ${NETWORK}\` first.`);
  let config: app.NetConfig;
  if (NETWORK === "devnet") {
    config = { kind: "yaci", url: INDEXER_URL };
  } else {
    if (!["preprod", "preview", "mainnet"].includes(NETWORK)) throw new Error(`Unknown network ${NETWORK}.`);
    if (!apiKey) throw new Error("Enter a Demeter API key for this network.");
    const network = NETWORK as app.PublicNetwork;
    config = { kind: "blockfrost", url: app.demeterUrl(network, apiKey), network };
  }
  const net = await app.openNet(config);
  return { ripman: new app.Ripman(net, deployment), network: NETWORK };
}

export type Installed = { id: string; name: string; icon: string };

export async function installedWallets(): Promise<Installed[]> {
  return (await BrowserWallet.getInstalledWallets()).map((w) => ({ id: w.id, name: w.name, icon: w.icon }));
}

export type Connected = { wallet: app.Wallet; address: string };

export async function connectWallet(id: string, networkId: number): Promise<Connected> {
  const wallet = await BrowserWallet.enable(id);
  const walletNet = await wallet.getNetworkId();
  if (walletNet !== networkId) {
    throw new Error(`The wallet is on ${walletNet === 1 ? "mainnet" : "a test network"}; switch it to ${NETWORK}.`);
  }
  return { wallet, address: await wallet.getChangeAddress() };
}

export const ada = (l: bigint) =>
  `${(Number(l) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} ada`;

export const toLovelace = (adaText: string): bigint => {
  const n = Number(adaText);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`"${adaText}" is not an amount in ada.`);
  return BigInt(Math.round(n * 1e6));
};

export const when = (ms: number) => new Date(ms).toLocaleString();
