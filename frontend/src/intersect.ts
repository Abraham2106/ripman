// Intersect's real treasury on mainnet, as `just intersect` last read it into
// deployments/intersect-mainnet.json. When that file is absent the page shows
// nothing from mainnet rather than made-up figures.

import type { app } from "ripman-off-chain";

export type IntersectSnapshot = {
  readAt: string;
  indexer: string;
  reserves: { stake: string; source: string; addresses: string[]; lovelace: string }[];
  vendors: {
    address: string;
    utxo: string;
    lovelace: string;
    payouts: { maturation: number; lovelace: string; status: "active" | "paused" }[];
  }[];
};

const files = import.meta.env.DEV ? import.meta.glob<IntersectSnapshot>("../../deployments/intersect-mainnet.json", { eager: true, import: "default" }) : {};

export const INTERSECT: IntersectSnapshot | undefined = Object.values(files)[0];

/** Each vendor contract's payouts still to come, in the shape the payout ladder reads. */
export function upcoming(s: IntersectSnapshot, now = Date.now()): app.Advance[] {
  return s.vendors.map((v) => ({
    milestones: v.payouts
      .map((p, i) => ({ claimUnit: `${v.utxo}/${i}`, lovelace: BigInt(p.lovelace), maturation: p.maturation }))
      .filter((m) => m.maturation > now),
  })) as unknown as app.Advance[];
}

export type RealPayout = { lovelace: bigint; maturation: number; of: [number, number]; held: bigint };

/** The next payout to fall due across Intersect's vendor contracts. */
export function nextPayout(s: IntersectSnapshot, now = Date.now()): RealPayout | undefined {
  let best: RealPayout | undefined;
  for (const v of s.vendors)
    v.payouts.forEach((p, i) => {
      if (p.maturation <= now || p.status === "paused" || (best && best.maturation <= p.maturation)) return;
      best = { lovelace: BigInt(p.lovelace), maturation: p.maturation, of: [i + 1, v.payouts.length], held: BigInt(v.lovelace) };
    });
  return best;
}

export const sum = (xs: string[]) => xs.reduce((n, x) => n + BigInt(x), 0n);
