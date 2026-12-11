// Transaction steps for the milestone receivable. Each function adds its
// inputs, outputs, scripts and redeemers to a MeshTxBuilder; the caller adds
// collateral, change and fee inputs, then signs. Times are POSIX ms; slots come
// from the caller, who knows the network's slot clock.

import type { Asset, MeshTxBuilder, UTxO } from "@meshsdk/core";

import {
  claimName,
  feeOf,
  fundRedeemer,
  type Payout,
  type PlutusData,
  settlementDatum,
  unit,
  vendorDatum,
  vendorRedeemer,
} from "./data.js";
import type { Receivable, TreasuryScripts } from "./scripts.js";

const lovelace = (n: bigint): Asset[] => [{ unit: "lovelace", quantity: n.toString() }];
const lovelaceOf = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

/** The payouts the vendor contract pays at `nowMs` (matured and active). */
export function maturedAt(payouts: Payout[], nowMs: number): Payout[] {
  return payouts.filter((p) => p.maturation < nowMs && p.status !== "paused");
}

/** Run the receivable's withdraw-0 guard in this transaction. */
function withGuard(tb: MeshTxBuilder, r: Receivable, networkId: 0 | 1) {
  tb.withdrawalPlutusScriptV3()
    .withdrawal(r.rewardAddress(networkId), "0")
    .withdrawalScript(r.code)
    .withdrawalRedeemerValue(unit, "JSON");
}

/**
 * Register the guard's stake credential (once per receivable): a withdraw-0
 * only runs against a registered credential.
 */
export function registerGuard(tb: MeshTxBuilder, r: Receivable, networkId: 0 | 1) {
  tb.registerStakeCertificate(r.rewardAddress(networkId))
    .certificateScript(r.code, "V3")
    .certificateRedeemerValue(unit, "JSON");
}

/**
 * Treasury `Fund`: move `payouts` from a treasury UTxO into a new vendor
 * contract whose vendor is the receivable. Needs the treasury's fund
 * permission and the owner's signature (added here as a required signer).
 */
export function fund(
  tb: MeshTxBuilder,
  a: {
    treasury: TreasuryScripts;
    receivable: Receivable;
    owner: string;
    registry: UTxO;
    treasuryUtxo: UTxO;
    payouts: Payout[];
    networkId: 0 | 1;
    /** Slot after which the tx is invalid; must precede the treasury expiration
     * and stay inside the node's time horizon (a few minutes ahead). */
    invalidHereafter: number;
  },
) {
  const amount = a.payouts.reduce((s, p) => s + p.lovelace, 0n);
  const rest = lovelaceOf(a.treasuryUtxo) - amount;
  tb.spendingPlutusScriptV3()
    .txIn(a.treasuryUtxo.input.txHash, a.treasuryUtxo.input.outputIndex, a.treasuryUtxo.output.amount, a.treasuryUtxo.output.address)
    .txInDatumValue(unit, "JSON")
    .txInRedeemerValue(fundRedeemer(amount), "JSON")
    .txInScript(a.treasury.treasury.code)
    .readOnlyTxInReference(a.registry.input.txHash, a.registry.input.outputIndex)
    .txOut(a.treasury.vendorAddress(a.networkId), lovelace(amount))
    .txOutInlineDatumValue(vendorDatum({ script: a.receivable.hash }, a.payouts), "JSON");
  // The rest goes back with the same datum treasury UTxOs carry, so the next
  // advance can spend it like the first.
  if (rest > 0n) tb.txOut(a.treasury.treasuryAddress(a.networkId), lovelace(rest)).txOutDatumHashValue(unit, "JSON");
  withGuard(tb, a.receivable, a.networkId);
  tb.requiredSignerHash(a.owner).invalidHereafter(a.invalidHereafter);
}

/**
 * Issue one claim token per payout of a funded vendor UTxO and send them to
 * `to`. Spends the receivable's seed, so it can run once.
 */
export function issue(
  tb: MeshTxBuilder,
  a: { receivable: Receivable; seed: UTxO; vendorUtxo: UTxO; payouts: Payout[]; to: string },
) {
  tb.txIn(a.seed.input.txHash, a.seed.input.outputIndex, a.seed.output.amount, a.seed.output.address)
    .readOnlyTxInReference(a.vendorUtxo.input.txHash, a.vendorUtxo.input.outputIndex);
  for (const p of a.payouts) {
    tb.mintPlutusScriptV3()
      .mint("1", a.receivable.hash, claimName(p.maturation))
      .mintingScript(a.receivable.code)
      .mintRedeemerValue(unit, "JSON");
  }
  tb.txOut(a.to, [
    { unit: "lovelace", quantity: "2000000" },
    ...a.payouts.map((p) => ({ unit: a.receivable.hash + claimName(p.maturation), quantity: "1" })),
  ]);
}

/**
 * Settle: withdraw every matured payout from the vendor contract into
 * settlement outputs, one per claim, less the platform fee, which goes to the
 * fee address. Anyone can submit it; the claim holder does not need to be
 * online.
 */
export function settle(
  tb: MeshTxBuilder,
  a: {
    treasury: TreasuryScripts;
    receivable: Receivable;
    registry: UTxO;
    vendorUtxo: UTxO;
    payouts: Payout[];
    networkId: 0 | 1;
    nowMs: number;
    /** Slot whose start is after every payout being settled. */
    invalidBefore: number;
  },
) {
  const matured = maturedAt(a.payouts, a.nowMs);
  if (matured.length === 0) throw new Error("nothing has matured yet");
  const remaining = a.payouts.filter((p) => !matured.includes(p));
  const paid = matured.reduce((s, p) => s + p.lovelace, 0n);
  tb.spendingPlutusScriptV3()
    .txIn(a.vendorUtxo.input.txHash, a.vendorUtxo.input.outputIndex, a.vendorUtxo.output.amount, a.vendorUtxo.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(vendorRedeemer.withdraw, "JSON")
    .txInScript(a.treasury.vendor.code)
    .readOnlyTxInReference(a.registry.input.txHash, a.registry.input.outputIndex);
  const { bps, address: feeAddress } = a.receivable.fee;
  let totalFee = 0n;
  for (const p of matured) {
    const fee = feeOf(p.lovelace, bps);
    totalFee += fee;
    tb.txOut(a.receivable.settlementAddress(a.networkId), lovelace(p.lovelace - fee))
      .txOutInlineDatumValue(settlementDatum(a.receivable.hash, claimName(p.maturation)), "JSON");
  }
  // A fee below the minimum UTxO needs topping up by whoever submits.
  if (totalFee > 0n) tb.txOut(feeAddress, lovelace(totalFee));
  if (remaining.length > 0) {
    tb.txOut(a.treasury.vendorAddress(a.networkId), lovelace(lovelaceOf(a.vendorUtxo) - paid))
      .txOutInlineDatumValue(vendorDatum({ script: a.receivable.hash }, remaining), "JSON");
  }
  withGuard(tb, a.receivable, a.networkId);
  tb.invalidBefore(a.invalidBefore);
}

/** Redeem: burn the claim and release its settlement output. */
export function redeem(
  tb: MeshTxBuilder,
  a: { receivable: Receivable; settlementUtxo: UTxO; claimUtxo: UTxO; claim: string },
) {
  tb.spendingPlutusScriptV3()
    .txIn(a.settlementUtxo.input.txHash, a.settlementUtxo.input.outputIndex, a.settlementUtxo.output.amount, a.settlementUtxo.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(unit, "JSON")
    .txInScript(a.receivable.code)
    .txIn(a.claimUtxo.input.txHash, a.claimUtxo.input.outputIndex, a.claimUtxo.output.amount, a.claimUtxo.output.address)
    .mintPlutusScriptV3()
    .mint("-1", a.receivable.hash, a.claim)
    .mintingScript(a.receivable.code)
    .mintRedeemerValue(unit, "JSON");
}

/** Re-exported for callers that build their own outputs. */
export type { PlutusData };
