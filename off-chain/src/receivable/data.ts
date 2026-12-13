import { deserializeAddress } from "@meshsdk/core";

// Plutus data for the milestone receivable and the treasury contracts it plugs
// into, in MeshJS's "JSON" data form. Constructor and field order mirror
// on-chain/lib/milestone_receivable/treasury.ak and receivable.ak.

/** A Plutus data value in MeshJS's JSON form. */
export type PlutusData =
  | { constructor: number; fields: PlutusData[] }
  | { int: number | bigint }
  | { bytes: string }
  | { list: PlutusData[] }
  | { map: { k: PlutusData; v: PlutusData }[] };

const con = (constructor: number, fields: PlutusData[] = []): PlutusData => ({
  constructor,
  fields,
});
const bytes = (hex: string): PlutusData => ({ bytes: hex });
const int = (n: number | bigint): PlutusData => ({ int: n });

/** `sundae/multisig.MultisigScript`, restricted to the forms used here. */
export type Multisig =
  | { signature: string }
  | { script: string }
  | { allOf: Multisig[] }
  | { anyOf: Multisig[] }
  | { atLeast: number; of: Multisig[] };

export function multisigData(m: Multisig): PlutusData {
  if ("signature" in m) return con(0, [bytes(m.signature)]);
  if ("allOf" in m) return con(1, [{ list: m.allOf.map(multisigData) }]);
  if ("anyOf" in m) return con(2, [{ list: m.anyOf.map(multisigData) }]);
  if ("atLeast" in m) return con(3, [int(m.atLeast), { list: m.of.map(multisigData) }]);
  return con(6, [bytes(m.script)]);
}

/** One milestone payout. The treasury contracts pay in ada here. */
export type Payout = {
  /** POSIX time in milliseconds after which the payout matures. */
  maturation: number;
  lovelace: bigint;
  status?: "active" | "paused";
};

export function payoutData(p: Payout): PlutusData {
  return con(0, [
    int(p.maturation),
    { map: [{ k: bytes(""), v: { map: [{ k: bytes(""), v: int(p.lovelace) }] } }] },
    con(p.status === "paused" ? 1 : 0),
  ]);
}

/** `types.VendorDatum`. */
export function vendorDatum(vendor: Multisig, payouts: Payout[]): PlutusData {
  return con(0, [multisigData(vendor), { list: payouts.map(payoutData) }]);
}

/** Read a vendor datum back from its JSON form (as `deserializeDatum` returns it). */
export function parseVendorDatum(d: unknown): { vendor: PlutusData; payouts: Payout[] } {
  const datum = d as { fields: [PlutusData, { list: PlutusData[] }] };
  if (!datum.fields[1].list.length) throw new Error("Empty vendor schedule");
  const seen = new Set<number>();
  const payouts = datum.fields[1].list.map((raw) => {
    const p = raw as unknown as { fields: [{ int: number | bigint }, { map: { v: { map: { v: { int: number | bigint } }[] } }[] }, { constructor: number | bigint }] };
    const maturation = Number(p.fields[0].int);
    const value = p.fields[1].map;
    const lovelace = BigInt(value[0].v.map[0].v.int);
    const status = Number(p.fields[2].constructor);
    if (!Number.isSafeInteger(maturation) || maturation < 0 || seen.has(maturation) ||
        lovelace <= 0n || value.length !== 1 || value[0].v.map.length !== 1 ||
        (status !== 0 && status !== 1)) throw new Error("Invalid vendor schedule");
    seen.add(maturation);
    return { maturation, lovelace, status: status === 1 ? "paused" : "active" } satisfies Payout;
  });
  return { vendor: datum.fields[0], payouts };
}

/** `types.VendorSpendRedeemer`. */
export const vendorRedeemer = {
  withdraw: con(0),
  modify: con(2),
} as const;

/** `types.TreasurySpendRedeemer.Fund { amount }`, ada only. */
export function fundRedeemer(lovelace: bigint): PlutusData {
  return con(2, [{ map: [{ k: bytes(""), v: { map: [{ k: bytes(""), v: int(lovelace) }] } }] }]);
}

/** `cardano/transaction.OutputReference`. */
export function outputReference(txHash: string, index: number): PlutusData {
  return con(0, [bytes(txHash), int(index)]);
}

/** `types.ScriptHashRegistry { treasury, vendor }` with script credentials. */
export function registryDatum(treasuryHash: string, vendorHash: string): PlutusData {
  return con(0, [con(1, [bytes(treasuryHash)]), con(1, [bytes(vendorHash)])]);
}

/** `SettlementDatum { policy, claim }`: the claim token that releases a settlement output. */
export function settlementDatum(policy: string, claim: string): PlutusData {
  return con(0, [bytes(policy), bytes(claim)]);
}

/** Aiken `Option`: `Some(x)` or `None`. */
export function optionData(x: PlutusData | undefined): PlutusData {
  return x === undefined ? con(1) : con(0, [x]);
}

/** Claim token name of a payout: its maturation (ms) as 8 bytes, big-endian. */
export function claimName(maturation: number): string {
  return BigInt(maturation).toString(16).padStart(16, "0");
}

/** The empty redeemer the receivable's handlers ignore. */
export const unit: PlutusData = con(0);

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

/** The platform fee: `bps` basis points of each payout's lovelace, paid to `address` at settlement. */
export type Fee = { address: string; bps: number };

/** `Fee { address, bps }`. */
export function feeData(f: Fee): PlutusData {
  return con(0, [addressData(f.address), int(f.bps)]);
}

/** The fee on `lovelace`, rounded down, as the validator computes it. */
export function feeOf(lovelace: bigint, bps: number): bigint {
  return (lovelace * BigInt(bps)) / 10_000n;
}
