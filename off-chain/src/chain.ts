// Node-side wiring to a chain for scripts that submit transactions (deploy,
// the devnet tests): the provider the environment names, with the fixes a
// Yaci devnet needs, a parts-based TxBuilder for that network, the chain's
// clock, and submit-and-wait.

import {
  type BlockfrostProvider,
  type MeshWallet,
  type NetworkInput,
  TxBuilder,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";

import { type ChainProvider, createProvider, type GiftCardEnv, resolveNetwork } from "./node.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Yaci Store's provider lacks cost models (the local evaluator needs them)
 * and expects HTTP 202 on submit where Yaci Store answers 200. Same fixes as
 * the ContractsLibrary e2e harness.
 */
export function patchYaci(provider: YaciProvider, storeUrl: string): YaciProvider {
  const base = storeUrl.endsWith("/") ? storeUrl : `${storeUrl}/`;
  let costModels: Promise<number[][]> | undefined;
  Object.assign(provider, {
    fetchCostModels: () =>
      (costModels ??= fetch(`${base}epochs/latest/parameters`)
        .then((r) => r.json() as Promise<{ cost_models_raw: Record<string, number[]> }>)
        .then(({ cost_models_raw: m }) => [m.PlutusV1, m.PlutusV2, m.PlutusV3])),
    submitTx: async (hex: string) => {
      const res = await fetch(`${base}tx/submit`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: hex });
      const body = await res.text();
      if (!res.ok) throw new Error(`node rejected the transaction (HTTP ${res.status}): ${body}`);
      return body.replace(/"/g, "");
    },
  });
  return provider;
}

export type Chain = {
  /** `devnet` for a local Yaci devnet, else the public network's name. */
  name: string;
  networkId: 0 | 1;
  provider: ChainProvider;
  builder: TxBuilder;
  /** POSIX ms of the latest block: the chain's clock, a slot start. */
  now: () => Promise<number>;
  /** Network magic the chain reports, when it reports one. */
  magic: () => Promise<number | undefined>;
};

export async function connect(env: GiftCardEnv): Promise<Chain> {
  const provider = createProvider(env.provider);
  if (provider instanceof YaciProvider && env.provider.kind === "yaci") patchYaci(provider, env.provider.url);
  const network: NetworkInput = await resolveNetwork(env, provider);
  return {
    name: env.provider.kind === "yaci" ? "devnet" : env.network,
    networkId: env.networkId,
    provider,
    builder: new TxBuilder({ network, provider }),
    now: async () => Number((await (provider as BlockfrostProvider).get("blocks/latest")).time) * 1000,
    magic: async () => {
      try {
        const g = await (provider as BlockfrostProvider).get("genesis");
        return Number.isSafeInteger(g?.network_magic) ? g.network_magic : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

/** Sign by `signers`, submit, and wait until the transaction's outputs are indexed. */
export async function signSubmitWait(
  chain: Pick<Chain, "provider">,
  tx: string,
  signers: Pick<MeshWallet, "signTx">[],
  timeoutMs = 180_000,
): Promise<string> {
  for (const s of signers) tx = await s.signTx(tx, true);
  const hash = await chain.provider.submitTx(tx);
  for (const start = Date.now(); Date.now() - start < timeoutMs; await sleep(2_000)) {
    if (await landed(chain, hash)) return hash;
  }
  throw new Error(`transaction ${hash} was submitted but has not shown up after ${timeoutMs / 1000} s`);
}

/** Whether the chain's indexer knows transaction `hash`. */
export async function landed(chain: Pick<Chain, "provider">, hash: string): Promise<boolean> {
  try {
    return (await chain.provider.fetchUTxOs(hash)).length > 0;
  } catch {
    return false;
  }
}

export const lovelaceOf = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
