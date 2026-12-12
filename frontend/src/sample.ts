// Sample data for looking at the page without a chain: dev server only, and
// only with ?sample in the URL. Nothing here is on chain; every action refuses.

import type { app } from "ripman-off-chain";

import type { Session } from "./chain";
import type { Snapshot } from "./types";

export const SAMPLE = import.meta.env.DEV && new URLSearchParams(location.search).has("sample");

const DAY = 86_400_000;
const ME = "addr_test1qsample0wallet0000000000000000000000000000000000000x7k2p";

const utxo = (n: number) => ({ input: { txHash: `sample${n}`.padEnd(64, "0"), outputIndex: 0 }, output: { amount: [] } });
const ms = (unit: string, lovelace: number, inDays: number) => ({
  claimUnit: unit,
  lovelace: BigInt(lovelace * 1e6),
  maturation: Date.now() + inDays * DAY,
  state: inDays <= 0 ? "matured" : "waiting",
});

export function sampleSnapshot(): Snapshot {
  const advances = [
    { utxo: utxo(1), milestones: [ms("c1", 12_000, -2), ms("c2", 18_000, 128), ms("c3", 20_000, 221)], held: 50_000_000_000n },
    { utxo: utxo(2), milestones: [ms("c4", 7_500, 63), ms("c5", 7_500, 163)], held: 15_000_000_000n },
    { utxo: utxo(7), milestones: [ms("c6", 9_000, 34), ms("c7", 11_000, 95), ms("c8", 14_000, 402)], held: 34_000_000_000n },
  ] as unknown as app.Advance[];
  const listings = [
    { utxo: utxo(3), unit: "c2", seller: "addr_test1qother", price: 17_280_000_000n },
    { utxo: utxo(4), unit: "c4", seller: "addr_test1qother", price: 7_365_000_000n },
    { utxo: utxo(8), unit: "c7", seller: "addr_test1qother", price: 10_620_000_000n },
    { utxo: utxo(5), unit: "c5", seller: ME, price: 7_140_000_000n },
  ] as unknown as app.Listing[];
  const settlements = [{ utxo: utxo(6), unit: "c0", lovelace: 9_400_000_000n }] as unknown as app.Settlement[];
  return { advances, listings, settlements, mine: ["c3", "c0"], treasury: 412_380_000_000n, at: Date.now() };
}

/** A session whose reads are the sample and whose every action refuses. */
export function sampleSession(network: string): Session {
  const deployment = { fee: { bps: 50 }, scripts: { treasury: { treasuryAddress: "addr_test1wsample0treasury000000000000000000000000000q3m" } } };
  const refuse = () => Promise.reject(new Error("Sample data: connect to a network to act."));
  const ripman = new Proxy({ deployment }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : refuse) });
  return { ripman: ripman as unknown as app.Ripman, network };
}

export const SAMPLE_ADDRESS = ME;
