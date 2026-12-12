// Live reads for the screens: the chain's tip, the vault's outflow meter, and
// what happened lately at the app's own addresses. Everything here is read
// from the chain through the same Blockfrost-style API as the rest of the app;
// nothing is made up, and anything the reader cannot classify is left out.

import { deserializeAddress, deserializeDatum, serializeAddressObj } from "@meshsdk/core";

import { parseMeter } from "../vault/index.js";
import type { Ripman } from "./index.js";

/** The newest block the indexer has seen. */
export type Tip = { height: number; slot: number; epoch: number; time: number; hash: string };

export async function tip(r: Ripman): Promise<Tip> {
  const b = (await r.net.provider.get("blocks/latest")) as { height?: number; slot?: number; epoch?: number; time?: number; hash?: string };
  return {
    height: Number(b.height ?? 0),
    slot: Number(b.slot ?? 0),
    epoch: Number(b.epoch ?? 0),
    time: Number(b.time ?? 0) * 1000,
    hash: String(b.hash ?? ""),
  };
}

/** The vault's forward-path meter as the chain holds it, with the limit it enforces. */
export type MeterState = { windowStart: number; spent: bigint; cap: bigint; window: number };

export async function meterState(r: Ripman): Promise<MeterState | undefined> {
  const utxos = await r.net.provider.fetchAddressUTxOs(r.vault.address(r.net.networkId));
  const u = utxos.find((x) => x.output.amount.some((a) => a.unit === r.vault.meterUnit));
  if (!u?.output.plutusData) return undefined;
  const m = parseMeter(deserializeDatum(u.output.plutusData));
  return { ...m, cap: r.vault.limit.cap, window: r.vault.limit.window };
}

/**
 * What the meter allows at `now`: the outflow already counted in the open
 * window, what is left of the cap, and when the window closes. A window that
 * has run out counts nothing, as the validator does.
 */
export function headroom(m: MeterState, now: number): { used: bigint; left: bigint; resetsAt?: number } {
  const end = m.windowStart + m.window;
  const used = now >= end ? 0n : m.spent;
  const left = m.cap > used ? m.cap - used : 0n;
  return { used, left, resetsAt: used > 0n ? end : undefined };
}

/** What a transaction did, in the app's terms. */
export type EventKind = "opened" | "settled" | "listed" | "bought" | "cancelled" | "delivered" | "collected";

export type ChainEvent = {
  hash: string;
  /** Block time, POSIX ms. */
  time: number;
  height: number;
  kind: EventKind;
  /** The ada the event moved: the advance held, the price, the payout settled or paid. */
  lovelace: bigint;
  /** The claim it was about, when there is one. */
  unit?: string;
};

type Amount = { unit: string; quantity: string };
type TxIo = { address: string; amount: Amount[]; inline_datum?: string | null; collateral?: boolean; reference?: boolean };
export type TxUtxos = { inputs: TxIo[]; outputs: TxIo[] };

/** The app's addresses, by role. */
export type Addresses = { vendor: string; offer: string; vault: string; meterUnit: string; networkId: number };

const lovelace = (io: TxIo) => BigInt(io.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const tokenOf = (io: TxIo, skip?: string) => io.amount.find((a) => a.unit !== "lovelace" && a.unit !== skip)?.unit;
const sum = (ios: TxIo[]) => ios.reduce((s, io) => s + lovelace(io), 0n);
const keyOf = (address: string) => {
  try {
    const d = deserializeAddress(address);
    return d.pubKeyHash || d.scriptHash;
  } catch {
    return undefined;
  }
};

function offerTerms(io: TxIo, networkId: number): { seller: string; price: bigint } | undefined {
  if (!io.inline_datum) return undefined;
  try {
    const d = deserializeDatum(io.inline_datum) as { fields?: [unknown, { int: number | bigint }] };
    if (!d.fields) return undefined;
    const seller = serializeAddressObj(d.fields[0] as Parameters<typeof serializeAddressObj>[0], networkId);
    return { seller, price: BigInt(d.fields[1].int) };
  } catch {
    return undefined;
  }
}

/**
 * Name what a transaction did from its inputs and outputs at the app's
 * addresses, or undefined when it is none of the app's actions.
 */
export function classify(tx: TxUtxos, a: Addresses): Pick<ChainEvent, "kind" | "lovelace" | "unit"> | undefined {
  const ins = tx.inputs.filter((i) => !i.collateral && !i.reference);
  const outs = tx.outputs.filter((o) => !o.collateral);
  const at = (ios: TxIo[], address: string) => ios.filter((io) => io.address === address);

  const vaultIn = at(ins, a.vault);
  if (vaultIn.length > 0) {
    const payouts = vaultIn.filter((io) => !io.amount.some((x) => x.unit === a.meterUnit));
    if (payouts.length === 0) return undefined;
    const kind = vaultIn.length > payouts.length ? "delivered" : "collected";
    return { kind, lovelace: sum(payouts) };
  }

  const vendorIn = at(ins, a.vendor);
  const vaultOut = at(outs, a.vault);
  if (vendorIn.length > 0 && vaultOut.length > 0) return { kind: "settled", lovelace: sum(vaultOut) };

  const vendorOut = at(outs, a.vendor);
  if (vendorIn.length === 0 && vendorOut.length > 0) return { kind: "opened", lovelace: sum(vendorOut) };

  const offerIn = at(ins, a.offer)[0];
  if (offerIn) {
    const unit = tokenOf(offerIn);
    const terms = offerTerms(offerIn, a.networkId);
    const to = outs.find((o) => unit && o.amount.some((x) => x.unit === unit));
    if (!unit || !terms || !to) return undefined;
    const back = keyOf(to.address) === keyOf(terms.seller);
    return { kind: back ? "cancelled" : "bought", lovelace: terms.price, unit };
  }

  const offerOut = at(outs, a.offer)[0];
  if (offerOut) {
    const terms = offerTerms(offerOut, a.networkId);
    const unit = tokenOf(offerOut);
    if (!terms || !unit) return undefined;
    return { kind: "listed", lovelace: terms.price, unit };
  }
  return undefined;
}

type AddressTx = { tx_hash: string; block_height?: number; block_time?: number };

/**
 * The app's recent transactions, newest first. Each transaction is read once
 * and remembered, so a poll only reads what is new.
 */
export class Activity {
  private readonly seen = new Map<string, ChainEvent | null>();

  constructor(private readonly r: Ripman) {}

  addresses(): Addresses {
    const n = this.r.net.networkId;
    return {
      vendor: this.r.treasury.vendorAddress(n),
      offer: this.r.offer.address(n),
      vault: this.r.vault.address(n),
      meterUnit: this.r.vault.meterUnit,
      networkId: n,
    };
  }

  async recent(limit = 12): Promise<ChainEvent[]> {
    const a = this.addresses();
    const lists = await Promise.all(
      [a.vendor, a.offer, a.vault].map(
        (address) =>
          this.r.net.provider
            .get(`addresses/${address}/transactions?order=desc&count=${limit}`)
            .catch(() => []) as Promise<AddressTx[]>,
      ),
    );
    const txs = new Map<string, AddressTx>();
    for (const t of lists.flat()) if (t?.tx_hash) txs.set(t.tx_hash, t);
    const newest = [...txs.values()]
      .sort((x, y) => (y.block_height ?? 0) - (x.block_height ?? 0) || (y.block_time ?? 0) - (x.block_time ?? 0))
      .slice(0, limit * 2);

    for (const t of newest) {
      if (this.seen.has(t.tx_hash)) continue;
      try {
        const utxos = (await this.r.net.provider.get(`txs/${t.tx_hash}/utxos`)) as TxUtxos;
        const c = classify(utxos, a);
        this.seen.set(t.tx_hash, c ? { hash: t.tx_hash, time: Number(t.block_time ?? 0) * 1000, height: Number(t.block_height ?? 0), ...c } : null);
      } catch {
        // Not indexed yet: try again on the next poll.
      }
    }
    return newest
      .map((t) => this.seen.get(t.tx_hash))
      .filter((e): e is ChainEvent => !!e)
      .slice(0, limit);
  }
}
