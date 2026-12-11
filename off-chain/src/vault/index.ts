// Off-chain builders for the claim vault (`spec/claim-vault.md`). They return
// MeshJS transaction parts, like ContractsLibrary's builders, so a caller
// mixes them with the library's settings and upgradeability parts and builds
// with a Mesh `TxBuilder`.

import { delegateInvocationParts } from "@contracts-library/meshjs";
import {
  applyCborEncoding,
  applyParamsToScript,
  mint,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  serializePlutusScript,
  serializeRewardAddress,
  spend,
  stringToHex,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { bundledBlueprint } from "../blueprint.generated.js";
import { findValidator } from "../contract.js";
import { outputReference, type PlutusData, unit } from "../receivable/data.js";

const con = (constructor: number, fields: PlutusData[] = []): PlutusData => ({ constructor, fields });
const json = (content: PlutusData) => ({ type: "JSON" as const, content });

/** Asset name of the meter token. */
export const METER_NAME = stringToHex("meter");

/** The forward path's rate limit: at most `cap` lovelace out per `window` ms. */
export type Limit = { cap: bigint; window: number };

/** `vault.Meter { window_start, spent }`. */
export type Meter = { windowStart: number; spent: bigint };

export function meterData(m: Meter): PlutusData {
  return con(0, [{ int: m.windowStart }, { int: m.spent }]);
}

export function parseMeter(d: unknown): Meter {
  const m = d as { fields: [{ int: number | bigint }, { int: number | bigint }] };
  return { windowStart: Number(m.fields[0].int), spent: BigInt(m.fields[1].int) };
}

export type VaultParams = {
  /** Policy of the settings instance that holds the upgrade registry. */
  settingsPolicy: string;
  /** Its token name (ContractsLibrary's `SETTINGS_TOKEN_NAME` by default). */
  settingsTokenName: string;
  /** UTxO spent once to mint the meter token. */
  meterSeed: { txHash: string; outputIndex: number };
  limit: Limit;
};

/** A parameterized script with its hash, in the form Mesh's builders take. */
export type Script = PlutusScript & { hash: string };

export type Vault = {
  vault: Script;
  meter: Script;
  delivery: Script;
  limit: Limit;
  address: (networkId: number) => string;
  meterUnit: string;
  deliveryRewardAddress: (networkId: 0 | 1) => string;
};

function code(suffix: string): string {
  if (bundledBlueprint === null) {
    throw new Error("No bundled blueprint: build the on-chain component first.");
  }
  return applyCborEncoding(findValidator(bundledBlueprint, suffix));
}

function instantiate(suffix: string, params: PlutusData[]): Script {
  const applied = applyParamsToScript(code(suffix), params as object[], "JSON");
  return { code: applied, version: "V3", hash: resolveScriptHash(applied, "V3") };
}

/** The vault, its meter policy and the delivery logic for one settings instance. */
export function vaultScripts(p: VaultParams): Vault {
  const meter = instantiate("vault_meter.vault_meter.mint", [
    outputReference(p.meterSeed.txHash, p.meterSeed.outputIndex),
  ]);
  const limit = con(0, [{ bytes: meter.hash }, { int: p.limit.cap }, { int: p.limit.window }]);
  const settings = [{ bytes: p.settingsPolicy }, { bytes: p.settingsTokenName }];
  const vault = instantiate("claim_vault.claim_vault.else", [...settings, limit]);
  const delivery = instantiate("vault_delivery.vault_delivery.withdraw", [...settings, limit]);
  return {
    vault,
    meter,
    delivery,
    limit: p.limit,
    address: (n) => serializePlutusScript(vault, undefined, n).address,
    meterUnit: meter.hash + METER_NAME,
    deliveryRewardAddress: (n) => serializeRewardAddress(delivery.hash, true, n),
  };
}

/** Mint the meter token into the vault, with an empty meter. Spends `seed`. */
export function initMeterParts(v: Vault, seed: UTxO, networkId: number): PartEntry[] {
  return [
    spend.pubKey({ utxo: seed }),
    mint.plutus({ script: v.meter, redeemer: { data: json(unit) }, assets: { [METER_NAME]: 1n } }),
    output({
      address: v.address(networkId),
      value: [{ unit: "lovelace", quantity: "2000000" }, { unit: v.meterUnit, quantity: "1" }],
      datum: { type: "inline", data: json(meterData({ windowStart: 0, spent: 0n })) },
    }),
  ];
}

/**
 * Exit: release settlement outputs of one claim by burning that claim, one
 * token per output. Works whatever logic the registry names, and with none.
 */
export function exitParts(p: {
  v: Vault;
  /** The receivable whose policy issued the claim. */
  claims: { code: string };
  claimUnit: string;
  settlements: UTxO[];
}): PartEntry[] {
  return [
    ...p.settlements.map((utxo) => spend.plutus({ utxo, script: p.v.vault, redeemer: { data: json(unit) } })),
    mint.plutus({
      script: { code: p.claims.code, version: "V3" },
      redeemer: { data: json(unit) },
      assets: { [p.claimUnit.slice(56)]: -BigInt(p.settlements.length) },
    }),
  ];
}

const lovelace = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

/**
 * The meter after moving `outflow` lovelace out at `nowMs`, as the vault
 * checks it. `nowMs` must be a slot start: it becomes the lower validity bound.
 */
export function nextMeter(old: Meter, outflow: bigint, nowMs: number, limit: Limit): Meter {
  const fresh = nowMs >= old.windowStart + limit.window;
  const next = { windowStart: fresh ? nowMs : old.windowStart, spent: (fresh ? 0n : old.spent) + outflow };
  if (next.spent > limit.cap) {
    throw new Error(`the vault's cap allows ${limit.cap - (fresh ? 0n : old.spent)} more lovelace in this window`);
  }
  return next;
}

/**
 * Delivery (needs the delivery logic registered for the vault): pay a
 * settlement output to the key address that holds its claim, read from
 * `holding` as a reference input. The holder does not sign. The meter
 * records the outflow; set `skipCapCheck` to build a transaction the cap
 * should reject (tests).
 */
export function deliverParts(p: {
  v: Vault;
  settingsUtxo: UTxO;
  settlement: UTxO;
  holding: UTxO;
  meterUtxo: UTxO;
  meter: Meter;
  nowMs: number;
  skipCapCheck?: boolean;
  /**
   * Invoke the delivery logic without checking the registry first. Only for
   * showing that the vault itself refuses a delivery the registry does not
   * name; real callers leave it unset and get an early, clear error.
   */
  skipRegistryCheck?: boolean;
}): PartEntry[] {
  const out = lovelace(p.settlement);
  const next = p.skipCapCheck
    ? (() => {
        const fresh = p.nowMs >= p.meter.windowStart + p.v.limit.window;
        return { windowStart: fresh ? p.nowMs : p.meter.windowStart, spent: (fresh ? 0n : p.meter.spent) + out };
      })()
    : nextMeter(p.meter, out, p.nowMs, p.v.limit);
  return [
    p.skipRegistryCheck
      ? [
          withdrawal.plutus({ script: p.v.delivery, redeemer: { data: json(unit) }, amount: 0n }),
          referenceInput({ utxo: p.settingsUtxo }),
        ]
      : delegateInvocationParts({
          ownHash: p.v.vault.hash,
          delegateAuthorizer: { scriptCbor: p.v.delivery.code },
          settingsUtxo: p.settingsUtxo,
        }),
    spend.plutus({ utxo: p.settlement, script: p.v.vault, redeemer: { data: json(unit) } }),
    spend.plutus({ utxo: p.meterUtxo, script: p.v.vault, redeemer: { data: json(unit) } }),
    referenceInput({ utxo: p.holding }),
    output({
      address: p.holding.output.address,
      value: p.settlement.output.amount,
      datum: {
        type: "inline",
        data: json(outputReference(p.settlement.input.txHash, p.settlement.input.outputIndex)),
      },
    }),
    output({
      address: p.meterUtxo.output.address,
      value: p.meterUtxo.output.amount,
      datum: { type: "inline", data: json(meterData(next)) },
    }),
    validity({ from: p.nowMs }),
  ];
}
