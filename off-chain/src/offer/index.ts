// Claim offer: list a token for sale at a fixed price and buy it in one
// transaction. Mirrors on-chain/lib/claim_offer/offer.ak.

import {
  applyCborEncoding,
  type Asset,
  deserializeAddress,
  type MeshTxBuilder,
  resolveScriptHash,
  serializePlutusScript,
  type UTxO,
} from "@meshsdk/core";

import { bundledBlueprint } from "../blueprint.generated.js";
import { findValidator } from "../contract.js";
import type { PlutusData } from "../receivable/data.js";

const con = (constructor: number, fields: PlutusData[] = []): PlutusData => ({ constructor, fields });

/** `cardano/address.Address` for a bech32 address with a key or script payment part. */
export function addressData(bech32: string): PlutusData {
  const a = deserializeAddress(bech32);
  const payment = a.pubKeyHash ? con(0, [{ bytes: a.pubKeyHash }]) : con(1, [{ bytes: a.scriptHash }]);
  const stakeHash = a.stakeCredentialHash || a.stakeScriptCredentialHash;
  const stake = stakeHash
    ? con(0, [con(0, [a.stakeCredentialHash ? con(0, [{ bytes: stakeHash }]) : con(1, [{ bytes: stakeHash }])])])
    : con(1);
  return con(0, [payment, stake]);
}

export const offerRedeemer = { buy: con(0), cancel: con(1) } as const;

/** `OfferDatum { seller, price }`. */
export function offerDatum(seller: string, price: bigint): PlutusData {
  return con(0, [addressData(seller), { int: price }]);
}

export type Offer = { code: string; hash: string; address: (networkId: number) => string };

/** The offer script, from the bundled blueprint. It takes no parameters. */
export function offerScript(): Offer {
  if (bundledBlueprint === null) {
    throw new Error("No bundled blueprint: build the on-chain component first.");
  }
  // Blueprint code is CBOR-encoded once; Mesh expects it twice, as
  // applyParamsToScript returns it for parameterized scripts.
  const code = applyCborEncoding(findValidator(bundledBlueprint, "claim_offer.claim_offer.spend"));
  return {
    code,
    hash: resolveScriptHash(code, "V3"),
    address: (n) => serializePlutusScript({ code, version: "V3" }, undefined, n).address,
  };
}

/** List `unit` for sale: lock one of it at the offer with the seller and price. */
export function list(
  tb: MeshTxBuilder,
  a: { offer: Offer; unit: string; seller: string; price: bigint; networkId: number },
) {
  const value: Asset[] = [
    { unit: "lovelace", quantity: "2000000" },
    { unit: a.unit, quantity: "1" },
  ];
  tb.txOut(a.offer.address(a.networkId), value).txOutInlineDatumValue(offerDatum(a.seller, a.price), "JSON");
}

/** Buy a listed token: pay the seller the price. The token goes to change. */
export function buy(tb: MeshTxBuilder, a: { offer: Offer; offerUtxo: UTxO; seller: string; price: bigint }) {
  const u = a.offerUtxo;
  tb.spendingPlutusScriptV3()
    .txIn(u.input.txHash, u.input.outputIndex, u.output.amount, u.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(offerRedeemer.buy, "JSON")
    .txInScript(a.offer.code)
    .txOut(a.seller, [{ unit: "lovelace", quantity: a.price.toString() }]);
}

/** Cancel a listing: the seller takes the token back. */
export function cancel(tb: MeshTxBuilder, a: { offer: Offer; offerUtxo: UTxO; sellerKeyHash: string }) {
  const u = a.offerUtxo;
  tb.spendingPlutusScriptV3()
    .txIn(u.input.txHash, u.input.outputIndex, u.output.amount, u.output.address)
    .txInInlineDatumPresent()
    .txInRedeemerValue(offerRedeemer.cancel, "JSON")
    .txInScript(a.offer.code)
    .requiredSignerHash(a.sellerKeyHash);
}
