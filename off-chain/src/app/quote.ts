import { feeOf } from "../receivable/data.js";

/** All amounts are integer lovelace. A vault payout already excludes the settlement fee. */
export function quoteClaim(face: bigint, feeBps: number, price?: bigint) {
  if (face <= 0n || (price !== undefined && price <= 0n)) throw new RangeError("Amounts must be positive lovelace");
  if (!Number.isSafeInteger(feeBps) || feeBps < 0 || feeBps > 10_000) throw new RangeError("Invalid fee basis points");
  const fee = feeOf(face, feeBps);
  const net = face - fee;
  return { face, fee, net, price, margin: price === undefined ? undefined : net - price };
}

export type MarketAmounts = { purchasable: boolean; price?: bigint; net?: bigint };

/** Keep unverified and unavailable amounts out of every aggregate. */
export function marketTotals(rows: readonly MarketAmounts[]) {
  let available = 0, asked = 0n, expectedNet = 0n;
  for (const row of rows) {
    if (!row.purchasable || row.price === undefined || row.net === undefined) continue;
    available++;
    asked += row.price;
    expectedNet += row.net;
  }
  return { total: rows.length, available, blocked: rows.length - available, asked, expectedNet, margin: expectedNet - asked };
}
