// Sample data for looking at the page without a chain: dev server only, and
// only with ?sample in the URL. Nothing here is on chain; every action refuses.

import type { app } from "ripman-off-chain";

import type { Session } from "./chain";
import type { Snapshot } from "./types";

export const SAMPLE = import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("sample");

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
  const now = Date.now();
  // These labels only exist in the explicit dev-only sample. No sample is actionable.
  for (const offer of listings) {
    const m = advances.flatMap(a => a.milestones).find(m => m.claimUnit === offer.unit)!;
    const fee = m.lovelace / 100n;
    offer.inspection = {
      unit: offer.unit, network: "sample", treasury: "sample", observedAt: now, expiresAt: now + 60_000,
      state: "active", purchasable: false, face: m.lovelace, net: m.lovelace - fee, fee, margin: m.lovelace - fee - offer.price,
      funding: utxo(1).input, backing: utxo(2).input,
    };
  }
  const blocked: app.Listing[] = [{
    ...listings[0]!, seller: ME, unit: "sample-paused",
    inspection: { unit: "sample-paused", network: "sample", treasury: "sample",
      observedAt: now, state: "paused", reason: "paused", purchasable: false,
      message: "Oversight paused this payment." },
  }];
  const ev = (kind: app.EventKind, ada: number, minsAgo: number, unit?: string) =>
    ({ hash: `sample${kind}${minsAgo}`.padEnd(64, "0"), time: now - minsAgo * 60_000, height: 1000 - minsAgo, kind, lovelace: BigInt(ada * 1e6), unit });
  const events = [
    ev("bought", 10_620, 3, "c7"), ev("listed", 10_620, 9, "c7"), ev("delivered", 9_400, 26), ev("settled", 9_400, 31),
    ev("listed", 17_280, 58, "c2"), ev("opened", 34_000, 75),
  ];
  const meter = { windowStart: now - 22 * 60_000, spent: 9_400_000_000n, cap: 15_000_000_000n, window: 3_600_000 };
  return { advances, listings, blocked, settlements, mine: ["c3", "c0"], treasury: 412_380_000_000n, meter, events, at: now };
}

/** A session whose reads are the sample and whose every action refuses. */
export function sampleSession(network: string): Session {
  const deployment = { fee: { bps: 100 }, scripts: { treasury: { treasuryAddress: "addr_test1wsample0treasury000000000000000000000000000q3m" } } };
  const refuse = () => Promise.reject(new Error("Sample data: connect to a network to act."));
  const ripman = new Proxy({ deployment }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : refuse) });
  const start = Date.now();
  const live = {
    tip: async () => {
      const n = Math.floor((Date.now() - start) / 20_000);
      return { height: 3_140_000 + n, slot: 0, epoch: 512, time: start + n * 20_000, hash: "" };
    },
    meter: refuse,
    activity: refuse,
  };
  return { ripman: ripman as unknown as app.Ripman, network, live };
}

export const SAMPLE_ADDRESS = ME;
