// Connect to the chain and to a CIP-30 browser wallet. The page loads this
// module on demand, so the Node shims come in with it, ahead of Mesh.

import "./polyfills";

import { BrowserWallet } from "@meshsdk/core";
import { app } from "ripman-off-chain";

import { deploymentFor, INDEXER_URL, NETWORK } from "./config";

/** The live reads: the chain's tip, the vault's meter and the app's recent transactions. */
export type Live = {
  tip(): Promise<app.Tip>;
  meter(): Promise<app.MeterState | undefined>;
  activity(limit?: number): Promise<app.ChainEvent[]>;
};

export type Session = { ripman: app.Ripman; network: string; live: Live };

function liveOf(ripman: app.Ripman): Live {
  const activity = new app.Activity(ripman);
  return {
    tip: () => app.tip(ripman),
    meter: () => app.meterState(ripman),
    activity: (limit) => activity.recent(limit),
  };
}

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
  const ripman = new app.Ripman(net, deployment);
  return { ripman, network: NETWORK, live: liveOf(ripman) };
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
