import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { offerDatum } from "../offer/index.js";
import { type Addresses, classify, headroom, type TxUtxos } from "./live.js";

// Real-shaped test addresses (from the preview deployment record) so the
// address parsing runs as it does on chain.
const A: Addresses = {
  vendor: "addr_test1wptrft64kz72cwvh26jdgnf9fs9u8yhw8ct5dwn6anccdzgwghhsa",
  offer: "addr_test1wph6k3rquhfwk8hc8s7tx6t95tah5722dh6zhnz7vs0a0ksr646jx",
  vault: "addr_test1wzawefxzahkr7x9uh8x6ctc9pwngz3taakc9fclevxwhnucw6xe4j",
  meterUnit: "3053c9706ea1654cc8edad95fca8eccaeddb70306753464107671e896d65746572",
  networkId: 0,
};
const SELLER = "addr_test1qq6v8laj9gzf039gu9ysw3u2ch5hxv7v52mr2mdelfgk68xxvrfm4zcv2c70zdct49l4jgpeyfamc8h7uzw9257emnsq6sh4vs";
const BUYER = "addr_test1wrfn2lhvmae2p56kpxfk2vt2qa96jxct6pdxjv7whdcm7rc2452r9";
const CLAIM = "ab".repeat(28) + "cd";

const ada = (n: number, ...tokens: string[]) => [{ unit: "lovelace", quantity: String(n * 1e6) }, ...tokens.map((unit) => ({ unit, quantity: "1" }))];
const io = (address: string, amount: { unit: string; quantity: string }[], inline_datum: string | null = null) => ({ address, amount, inline_datum });
const offered = serializeData(offerDatum(SELLER, 9_500_000_000n) as never, "JSON");

describe("classify", () => {
  it("names an advance opened from the treasury", () => {
    const tx: TxUtxos = { inputs: [io("addr_test1xtreasury", ada(500))], outputs: [io(A.vendor, ada(100)), io("addr_test1xtreasury", ada(399))] };
    expect(classify(tx, A)).toEqual({ kind: "opened", lovelace: 100_000_000n });
  });

  it("names a listing with its asking price and claim", () => {
    const tx: TxUtxos = { inputs: [io(SELLER, ada(50, CLAIM))], outputs: [io(A.offer, ada(2, CLAIM), offered), io(SELLER, ada(47))] };
    expect(classify(tx, A)).toEqual({ kind: "listed", lovelace: 9_500_000_000n, unit: CLAIM });
  });

  it("tells a purchase from a cancellation by where the claim goes", () => {
    const listing = io(A.offer, ada(2, CLAIM), offered);
    const bought: TxUtxos = { inputs: [listing, io(BUYER, ada(10_000))], outputs: [io(SELLER, ada(9_500)), io(BUYER, ada(499, CLAIM))] };
    const cancelled: TxUtxos = { inputs: [listing, io(SELLER, ada(5))], outputs: [io(SELLER, ada(6, CLAIM))] };
    expect(classify(bought, A)).toEqual({ kind: "bought", lovelace: 9_500_000_000n, unit: CLAIM });
    expect(classify(cancelled, A)).toEqual({ kind: "cancelled", lovelace: 9_500_000_000n, unit: CLAIM });
  });

  it("names a settlement into the vault and what left it", () => {
    const settled: TxUtxos = { inputs: [io(A.vendor, ada(100))], outputs: [io(A.vault, ada(59)), io(A.vendor, ada(40))] };
    expect(classify(settled, A)).toEqual({ kind: "settled", lovelace: 59_000_000n });

    const meter = io(A.vault, ada(2, A.meterUnit));
    const delivered: TxUtxos = { inputs: [io(A.vault, ada(59)), meter], outputs: [io(BUYER, ada(59)), meter] };
    const collected: TxUtxos = { inputs: [io(A.vault, ada(59)), io(BUYER, ada(5, CLAIM))], outputs: [io(BUYER, ada(63))] };
    expect(classify(delivered, A)).toEqual({ kind: "delivered", lovelace: 59_000_000n });
    expect(classify(collected, A)).toEqual({ kind: "collected", lovelace: 59_000_000n });
  });

  it("ignores collateral and transactions that are none of the app's", () => {
    const tx: TxUtxos = { inputs: [{ ...io(A.vault, ada(5)), collateral: true }], outputs: [io(BUYER, ada(4))] };
    expect(classify(tx, A)).toBeUndefined();
    expect(classify({ inputs: [io(BUYER, ada(5))], outputs: [io(SELLER, ada(4))] }, A)).toBeUndefined();
  });
});

describe("headroom", () => {
  const m = { windowStart: 1_000, spent: 100n, cap: 150n, window: 3_600_000 };
  it("counts the open window's outflow against the cap", () => {
    expect(headroom(m, 2_000)).toEqual({ used: 100n, left: 50n, resetsAt: 3_601_000 });
  });
  it("counts nothing once the window has run out", () => {
    expect(headroom(m, 3_601_000)).toEqual({ used: 0n, left: 150n, resetsAt: undefined });
  });
});
