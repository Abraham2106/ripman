// The demo treasury (FAKE on purpose, see deploy.ts): Intersect's audited
// treasury validators, instantiated with an open Fund permission so any vendor
// can try the whole flow on a test network. Browser-safe, so the app can
// rebuild the same scripts from a deployment file.

import { mint, output, type PartEntry, spend, type UTxO } from "@meshsdk/core";

import { REGISTRY_NAME, registryDatum, type TreasuryParams, type treasuryScripts, unit } from "../receivable/index.js";

type Ref = { txHash: string; outputIndex: number };

/**
 * The demo treasury's permissions: Fund is open to anyone (an empty AllOf);
 * every other permission, including the oversight of vendor contracts, is the
 * deployer's key.
 */
export function demoTreasuryParams(deployerKey: string, seed: Ref, times: { expiration: number; payoutUpperbound: number }): TreasuryParams {
  const deployerOnly = { signature: deployerKey };
  return {
    registrySeed: seed,
    reorganize: deployerOnly,
    sweep: deployerOnly,
    fund: { allOf: [] },
    disburse: deployerOnly,
    pause: deployerOnly,
    resume: deployerOnly,
    modify: deployerOnly,
    ...times,
  };
}

/** Mint the registry NFT and lock the demo treasury's test ada. */
export function demoTreasuryParts(t: ReturnType<typeof treasuryScripts>, seed: UTxO, lovelace: bigint, networkId: number): PartEntry[] {
  const json = (content: object) => ({ type: "JSON" as const, content });
  return [
    spend.pubKey({ utxo: seed }),
    mint.plutus({ script: { code: t.registry.code, version: "V3" }, redeemer: { data: json(unit) }, assets: { [REGISTRY_NAME]: 1n } }),
    output({
      address: t.registryAddress(networkId),
      value: [{ unit: "lovelace", quantity: "3000000" }, { unit: t.registry.hash + REGISTRY_NAME, quantity: "1" }],
      datum: { type: "inline", data: json(registryDatum(t.treasury.hash, t.vendor.hash)) },
    }),
    output({
      address: t.treasuryAddress(networkId),
      value: [{ unit: "lovelace", quantity: lovelace.toString() }],
      datum: { type: "hash", data: json(unit) },
    }),
  ];
}

