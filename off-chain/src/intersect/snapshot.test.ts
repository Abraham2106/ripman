import { serializeData } from "@meshsdk/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { vendorDatum } from "../receivable/data.js";
import { KNOWN_VENDORS, RESERVES, snapshot } from "./snapshot.js";

// The indexer is faked with Blockfrost-shaped answers, so this checks how the
// snapshot walks reserves, transactions and vendor outputs, not mainnet itself.

const RESERVE_ADDR = "addr1xreserve";
const FUNDED_VENDOR = "addr1xfundedvendor";
const datum = (payouts: { maturation: number; lovelace: bigint }[]) =>
  serializeData(vendorDatum({ signature: "ab".repeat(28) }, payouts) as never, "JSON");
const ada = (n: number) => [{ unit: "lovelace", quantity: String(n * 1e6) }];

function fakeIndexer() {
  const routes: Record<string, unknown> = {
    [`accounts/${RESERVES[0]!.stake}/addresses`]: [{ address: RESERVE_ADDR }],
    [`addresses/${RESERVE_ADDR}/utxos`]: [{ address: RESERVE_ADDR, amount: ada(1000), inline_datum: null, tx_hash: "r", output_index: 0 }],
    [`addresses/${RESERVE_ADDR}/transactions`]: [{ tx_hash: "fund" }],
    "txs/fund/utxos": {
      outputs: [
        { address: RESERVE_ADDR, amount: ada(900), inline_datum: null },
        { address: FUNDED_VENDOR, amount: ada(100), inline_datum: datum([{ maturation: 1, lovelace: 100_000_000n }]) },
        { address: "addr1xchange", amount: ada(1), inline_datum: "d87980" },
      ],
    },
    [`addresses/${FUNDED_VENDOR}/utxos`]: [
      { address: FUNDED_VENDOR, amount: ada(100), inline_datum: datum([{ maturation: 1, lovelace: 60_000_000n }, { maturation: 2, lovelace: 40_000_000n }]), tx_hash: "v", output_index: 1 },
    ],
    [`addresses/${KNOWN_VENDORS[0]}/utxos`]: [{ address: KNOWN_VENDORS[0], amount: ada(5), inline_datum: null, tx_hash: "k", output_index: 0 }],
  };
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname.replace(/^\/api\/v0\//, "");
    const page = new URL(url).searchParams.get("page");
    const body = page && page !== "1" ? [] : routes[path];
    return body === undefined ? new Response("not found", { status: 404 }) : Response.json(body);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("Intersect snapshot", () => {
  it("finds the vendor contracts a reserve funded and decodes their payouts", async () => {
    vi.stubGlobal("fetch", fakeIndexer());
    const s = await snapshot("key");

    expect(s.reserves[0]).toMatchObject({ addresses: [RESERVE_ADDR], lovelace: "1000000000" });
    expect(s.reserves[1]).toMatchObject({ addresses: [], lovelace: "0" });
    expect(s.vendors).toEqual([
      {
        address: FUNDED_VENDOR,
        utxo: "v#1",
        lovelace: "100000000",
        payouts: [
          { maturation: 1, lovelace: "60000000", status: "active" },
          { maturation: 2, lovelace: "40000000", status: "active" },
        ],
      },
    ]);
    expect(s.skipped).toEqual([{ address: KNOWN_VENDORS[0], utxo: "k#0", reason: "no inline datum" }]);
  });
});
