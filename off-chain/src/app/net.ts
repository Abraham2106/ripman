// Connect the app to a chain from a browser or from Node, with no Node-only
// imports: a local Yaci devnet (its Blockfrost-compatible store URL) or a
// Blockfrost-compatible API such as Demeter's, keyed in its URL.

import {
  BlockfrostProvider,
  customNetwork,
  type IEvaluator,
  SLOT_CONFIG_NETWORK,
  TxBuilder,
  unixTimeToEnclosingSlot,
  YaciProvider,
} from "@meshsdk/core";

import { patchYaci } from "../yaci.js";
import type { Net, Provider } from "./index.js";

export type PublicNetwork = "preprod" | "preview" | "mainnet";

export type NetConfig =
  /** A local Yaci devnet: the store's API URL, e.g. http://localhost:8080/api/v1/ */
  | { kind: "yaci"; url: string }
  /** A Blockfrost-compatible API whose URL already carries the key. */
  | { kind: "blockfrost"; url: string; network: PublicNetwork };

/** Demeter's Blockfrost-compatible API URL for `network`, keyed by `apiKey`. */
export const demeterUrl = (network: PublicNetwork, apiKey: string) =>
  `https://${apiKey.trim()}.cardano-${network}.blockfrost-m1.dmtr.host/api/v0`;

type Tip = { time: number; slot: number };

/**
 * Open a connection the app can use. Scripts are evaluated by `evaluator`
 * when given, and otherwise by the provider (Yaci Store and Blockfrost both
 * evaluate through their node).
 */
export async function openNet(config: NetConfig, opts: { evaluator?: IEvaluator } = {}): Promise<Net> {
  if (config.kind === "yaci") {
    const provider = patchYaci(new YaciProvider(config.url), config.url);
    const tip = () => (provider as unknown as Provider).get("blocks/latest") as Promise<Tip>;
    const t = await tip();
    const zeroTime = t.time * 1000 - t.slot * 1000;
    const network = customNetwork({ networkId: 0, systemStart: zeroTime, slotLengthMs: 1000, epochLength: 432000 });
    return {
      name: "devnet",
      networkId: 0,
      provider: provider as unknown as Provider,
      evaluator: opts.evaluator,
      now: async () => (await tip()).time * 1000,
      slotAt: (ms) => Math.floor((ms - zeroTime) / 1000),
      parts: () => new TxBuilder({ network, provider, evaluator: opts.evaluator ?? provider }),
    };
  }
  const provider = new BlockfrostProvider(config.url);
  const slots = SLOT_CONFIG_NETWORK[config.network];
  return {
    name: config.network,
    networkId: config.network === "mainnet" ? 1 : 0,
    provider: provider as unknown as Provider,
    evaluator: opts.evaluator,
    now: async () => Number(((await provider.get("blocks/latest")) as Tip).time) * 1000,
    slotAt: (ms) => unixTimeToEnclosingSlot(ms, slots),
    parts: () => new TxBuilder({ network: config.network, provider, evaluator: opts.evaluator ?? provider }),
  };
}
