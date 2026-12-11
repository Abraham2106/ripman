// Claim offer: list a token for sale at a fixed price and buy it in one
// transaction. Mirrors on-chain/lib/claim_offer/offer.ak.

import {
  applyCborEncoding,
  type Asset,
  type MeshTxBuilder,
  resolveScriptHash,
  serializePlutusScript,
  type UTxO,
} from "@meshsdk/core";

import { bundledBlueprint } from "../blueprint.generated.js";
import { findValidator } from "../contract.js";
import { addressData, type PlutusData } from "../receivable/data.js";

export { addressData };

const con = (constructor: number, fields: PlutusData[] = []): PlutusData => ({ constructor, fields });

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
