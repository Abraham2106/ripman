// Script instances for the milestone receivable and the treasury contracts.

import {
  applyParamsToScript,
  resolveScriptHash,
  serializePlutusScript,
  serializeRewardAddress,
  stringToHex,
} from "@meshsdk/core";

import { bundledBlueprint } from "../blueprint.generated.js";
import { findValidator } from "../contract.js";
import {
  addressData,
  type Fee,
  feeData,
  type Multisig,
  multisigData,
  optionData,
  outputReference,
  type PlutusData,
} from "./data.js";
import { ONESHOT_CODE, TREASURY_CODE, VENDOR_CODE } from "./treasury.generated.js";

export const PLUTUS_VERSION = "V3" as const;

/** A parameterized Plutus V3 script with its hash. */
export type Script = { code: string; hash: string };

function instantiate(code: string, params: PlutusData[]): Script {
  const applied = applyParamsToScript(code, params as object[], "JSON");
  return { code: applied, hash: resolveScriptHash(applied, PLUTUS_VERSION) };
}

/** Address paying to a script, with an optional script stake credential. */
export function scriptAddress(script: Script, networkId: number, stakeScriptHash?: string): string {
  return serializePlutusScript(
    { code: script.code, version: PLUTUS_VERSION },
    stakeScriptHash,
    networkId,
    stakeScriptHash !== undefined,
  ).address;
}

/** Asset name of the registry NFT, as the treasury contracts expect it. */
export const REGISTRY_NAME = stringToHex("REGISTRY");

export type TreasuryParams = {
  /** UTxO spent once to mint the registry NFT. */
  registrySeed: { txHash: string; outputIndex: number };
  /** Treasury permissions. Intersect uses committee multisigs; any form works. */
  reorganize: Multisig;
  sweep: Multisig;
  fund: Multisig;
  disburse: Multisig;
  /** Vendor permissions (oversight). */
  pause: Multisig;
  resume: Multisig;
  modify: Multisig;
  /** POSIX ms after which unspent funds can be swept back. */
  expiration: number;
  /** Latest maturation (POSIX ms) a funded payout may have. */
  payoutUpperbound: number;
};

/** The three treasury contract instances, as Intersect deploys them. */
export type TreasuryScripts = {
  registry: Script;
  treasury: Script;
  vendor: Script;
  registryAddress: (networkId: number) => string;
  /** Treasury and vendor outputs carry their own script as stake credential. */
  treasuryAddress: (networkId: number) => string;
  vendorAddress: (networkId: number) => string;
};

export function treasuryScripts(p: TreasuryParams): TreasuryScripts {
  const registry = instantiate(ONESHOT_CODE, [
    outputReference(p.registrySeed.txHash, p.registrySeed.outputIndex),
  ]);
  const ms = multisigData;
  const treasury = instantiate(TREASURY_CODE, [
    {
      constructor: 0,
      fields: [
        { bytes: registry.hash },
        { constructor: 0, fields: [ms(p.reorganize), ms(p.sweep), ms(p.fund), ms(p.disburse)] },
        { int: p.expiration },
        { int: p.payoutUpperbound },
      ],
    },
  ]);
  const vendor = instantiate(VENDOR_CODE, [
    {
      constructor: 0,
      fields: [
        { bytes: registry.hash },
        { constructor: 0, fields: [ms(p.pause), ms(p.resume), ms(p.modify)] },
        { int: p.expiration },
      ],
    },
  ]);
  return {
    registry,
    treasury,
    vendor,
    registryAddress: (n) => scriptAddress(registry, n),
    treasuryAddress: (n) => scriptAddress(treasury, n, treasury.hash),
    vendorAddress: (n) => scriptAddress(vendor, n, vendor.hash),
  };
}

export type ReceivableParams = {
  /** Script hash of the treasury vendor contract the claims are drawn on. */
  vendorScript: string;
  /** Payment key hash of the vendor company; consents to funding and changes. */
  owner: string;
  /** UTxO spent once to issue the claims. */
  seed: { txHash: string; outputIndex: number };
  /**
   * Where matured payouts settle (bech32), for example a claim vault. Leave it
   * out to settle into the receivable's own lock.
   */
  settlement?: string;
  /** Platform fee charged at settlement; `bps: 0` charges nothing. */
  fee: Fee;
};

/** One milestone receivable instance: claim policy, guard and settlement lock. */
export type Receivable = Script & {
  /** Reward address of the withdraw-0 guard. */
  rewardAddress: (networkId: 0 | 1) => string;
  /** Where matured payouts wait for their claim holder. */
  settlementAddress: (networkId: number) => string;
  /** The platform fee this instance charges at settlement. */
  fee: Fee;
};

export function receivableScript(p: ReceivableParams, code = receivableCode()): Receivable {
  const script = instantiate(code, [
    { bytes: p.vendorScript },
    { bytes: p.owner },
    outputReference(p.seed.txHash, p.seed.outputIndex),
    optionData(p.settlement === undefined ? undefined : addressData(p.settlement)),
    feeData(p.fee),
  ]);
  return {
    ...script,
    rewardAddress: (n) => serializeRewardAddress(script.hash, true, n as 0 | 1),
    settlementAddress: (n) => p.settlement ?? scriptAddress(script, n),
    fee: p.fee,
  };
}

/** The receivable's unparameterized compiled code, from the bundled blueprint. */
export function receivableCode(): string {
  if (bundledBlueprint === null) {
    throw new Error("No bundled blueprint: build the on-chain component first.");
  }
  return findValidator(bundledBlueprint, "milestone_receivable.milestone_receivable.mint");
}
