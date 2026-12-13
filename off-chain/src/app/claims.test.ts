import { describe, expect, it } from "vitest";
import { resolveDataHash, serializeData } from "@meshsdk/core";
import { fundRedeemer, vendorRedeemer, claimName, settlementDatum, vendorDatum } from "../receivable/index.js";
import { Claims } from "./claims.js";
import type { Ripman } from "./index.js";

const policy = "ab".repeat(28),
  maturation = 1800000000000;
const name = claimName(maturation),
  unit = policy + name;
const amount = (n: number) => [{ unit: "lovelace", quantity: String(n * 1e6) }];
const funding = { txHash: "fund", outputIndex: 0 };
function fixture(status: "active" | "paused" = "active") {
  const payment = { maturation, lovelace: 100_000_000n, status };
  const vendor = (remaining: boolean) => ({
    address: "vendor",
    output_index: 0,
    amount: amount(remaining ? 100 : 120),
    inline_datum: serializeData(
      vendorDatum(
        { script: policy },
        remaining ? [payment] : [{ maturation: maturation - 1000, lovelace: 20_000_000n }, payment],
      ),
      "JSON",
    ),
  });
  const root = vendor(false);
  const vault = {
    address: "vault",
    output_index: 0,
    amount: amount(99),
    inline_datum: serializeData(settlementDatum(policy, name), "JSON"),
  };
  const scripts = (script_hash: string, redeemer_data_hash: string) => [
    { purpose: "spend", script_hash, redeemer_data_hash },
    { purpose: "reward", script_hash: policy },
  ];
  const withdraw = scripts("vendor", resolveDataHash(vendorRedeemer.withdraw, "JSON"));
  const history: Record<string, unknown> = {
    "txs/seed/utxos": { outputs: [{ address: "treasury", output_index: 1, amount: amount(120) }] },
    "txs/fund/redeemers": scripts("treasury", resolveDataHash(fundRedeemer(120_000_000n), "JSON")),
    "txs/partial/redeemers": withdraw,
    "txs/settle/redeemers": withdraw,
    "txs/fund/utxos": { inputs: [{ address: "treasury", tx_hash: "seed", output_index: 1, amount: amount(120) }], outputs: [root] },
    "txs/partial/utxos": {
      inputs: [{ ...root, tx_hash: "fund" }],
      outputs: [vendor(true), { address: "vault", output_index: 1 }],
    },
    "txs/settle/utxos": { inputs: [{ ...vendor(true), tx_hash: "partial" }], outputs: [vault] },
    "txs/delivery/utxos": {
      inputs: [
        { ...vault, tx_hash: "settle" },
        { address: "vault", amount: [{ unit: "meter" }] },
      ],
      outputs: [],
    },
  };
  const offer = {
    unit,
    seller: "vendor",
    price: 94_000_000n,
    utxo: { input: { txHash: "list", outputIndex: 1 }, output: { amount: [...amount(2), { unit, quantity: "1" }] } },
  };
  const app = {
    deployment: { txs: { treasury: "seed" }, network: "preprod", fee: { bps: 100 } },
    treasury: { treasury: {hash:"treasury"}, vendor: {hash:"vendor"}, treasuryAddress: () => "treasury", vendorAddress: () => "vendor" },
    vault: { address: () => "vault", meterUnit: "meter" },
    net: { networkId: 0, provider: { get: async (path: string) => history[path] } },
    recordOf: async () => ({}),
    receivable: () => ({ hash: policy }),
    advances: async () => [
      {
        utxo: { input: { txHash: "partial", outputIndex: 0 } },
        milestones: [{ ...payment, claimUnit: unit, state: "waiting" }],
      },
    ],
    settlements: async () => [],
    listings: async () => [offer],
  } as unknown as Ripman;
  return { app, history, root, claims: new Claims(app) };
}

describe("claim evidence", () => {
  it("traces a continuation to Fund and quotes net lovelace", async () => {
    const { claims } = fixture();
    expect(await claims.inspect(unit)).toMatchObject({
      state: "active",
      purchasable: true,
      price: 94_000_000n,
      face: 100_000_000n,
      fee: 1_000_000n,
      net: 99_000_000n,
      funding,
      oversight: { canPause: true },
    });
  });
  it("does not deduct the fee twice from a settled payment", async () => {
    const { app, claims } = fixture();
    app.advances = async () => [];
    app.settlements = async () =>
      [
        { unit, policy, claim: name, utxo: { input: { txHash: "settle", outputIndex: 0 } }, lovelace: 99_000_000n },
      ] as never;
    expect(await claims.inspect(unit)).toMatchObject({
      state: "settled",
      funding,
      net: 99_000_000n,
      purchasable: true,
    });
  });
  it("separates paused offers from tradable totals", async () => {
    const { claims } = fixture("paused");
    const { listings, blocked } = await claims.market();
    expect(listings).toHaveLength(0);
    expect(blocked[0].inspection).toMatchObject({ state: "paused", purchasable: false });
    await expect(claims.requireOffer(blocked[0])).rejects.toMatchObject({ code: "paused" });
  });
  it("reports incomplete evidence separately from a different origin", async () => {
    const { history, claims, root } = fixture();
    delete history["txs/fund/utxos"];
    expect(await claims.inspect(unit)).toMatchObject({ reason: "pending", purchasable: false });
    history["txs/fund/utxos"] = { inputs: [], outputs: [root] };
    expect(await claims.inspect(unit)).toMatchObject({ reason: "unverified", purchasable: false });
  });
  it("returns typed changes before signing", async () => {
    const { claims } = fixture();
    const [l] = (await claims.market()).listings;
    await expect(claims.requireOffer({ ...l, price: 1n })).rejects.toMatchObject({ code: "changed" });
  });
  it("keeps an unlisted claim readable and refuses a cancelled quote", async () => {
    const { app, claims } = fixture();
    const [listed] = (await claims.market()).listings;
    app.listings = async () => [];
    expect(await claims.inspect(unit)).toMatchObject({ state: "active", reason: "notListed", purchasable: false });
    await expect(claims.requireOffer(listed)).rejects.toMatchObject({ code: "changed" });
  });
  it("reports a provider outage without exposing provider messages", async () => {
    const { app, claims } = fixture();
    app.advances = async () => { throw new Error("provider unavailable"); };
    const result = await claims.inspect(unit);
    expect(result).toMatchObject({ state: "pending", purchasable: false });
    expect(result.message).not.toContain("provider unavailable");
    await expect(claims.market()).rejects.toMatchObject({code:"pending"});
  });
  it("requires a new decision when the backing reference changes", async () => {
    const { claims } = fixture();
    const [listed] = (await claims.market()).listings;
    await expect(claims.requireOffer({
      ...listed, inspection: { ...listed.inspection!, backing: funding },
    })).rejects.toMatchObject({ code: "changed" });
  });
  it("only marks a receipt after observing delivery", async () => {
    const { app, claims, history } = fixture();
    app.advances = async () => [];
    expect(await claims.inspect(unit)).toMatchObject({ reason: "pending" });
    history["addresses/vault/transactions?order=desc&count=12&page=1"] = [{ tx_hash: "delivery" }];
    expect(await claims.inspect(unit)).toMatchObject({
      state: "delivered",
      deliveryTx: "delivery",
      purchasable: false,
    });
  });
});

describe("indexed history", () => {
  it.each([
    ["txs/partial/redeemers", undefined, "pending"],
    ["txs/fund/redeemers", [], "pending"],
    ["txs/seed/utxos", {outputs:[{address:"treasury",output_index:0,amount:amount(120)}]}, "unverified"],
    ["txs/seed/utxos", {outputs:[{address:"treasury",output_index:1,amount:amount(119)}]}, "unverified"],
    ["txs/fund/redeemers", [
      {purpose:"spend",script_hash:"treasury",redeemer_data_hash:resolveDataHash(fundRedeemer(1n),"JSON")},
      {purpose:"reward",script_hash:policy},
    ], "unverified"],
    ["txs/partial/redeemers", [{purpose:"spend",script_hash:"vendor",redeemer_data_hash:"bad"}], "unverified"],
  ] as const)("blocks inconsistent or incomplete %s", async (path, data, reason) => {
    const {history, claims} = fixture();
    history[path] = data;
    expect(await claims.inspect(unit)).toMatchObject({reason,purchasable:false});
  });

  it("shares a snapshot and returns the path to the treasury", async () => {
    const {app, claims} = fixture();
    const list = app.listings;
    let calls = 0;
    app.listings = () => { calls++; return list(); };
    const batch = await claims.inspectMany([unit, "invalid", unit]);
    expect(calls).toBe(1);
    expect(batch.map(x => x.state)).toEqual(["active","unverified","active"]);
    expect(batch[0]).toMatchObject({proof:"indexed-fund", treasuryRoot:{txHash:"seed",outputIndex:1},
      trail:[{txHash:"partial",outputIndex:0},funding], margin:5_000_000n});
  });
});

describe("reviewed offers", () => {
  it("requires a review even for a valid live offer", async () => {
    const {app, claims} = fixture();
    await expect(claims.requireOffer((await app.listings())[0])).rejects.toMatchObject({code:"changed"});
    const [offer] = (await claims.market()).listings;
    await expect(claims.requireOffer(offer)).resolves.toMatchObject({unit});
    for (const change of [{observedAt:Date.now()-61000}, {observedAt:NaN}, {net:1n}, {network:"preview"}, {offer:funding}, {seller:"another"}, {purchasable:false}]) {
      const inspection = {...offer.inspection!, ...change};
      await expect(claims.requireOffer({...offer,inspection})).rejects.toMatchObject({code:"changed"});
    }
  });
});

describe("receipt history", () => {
  function paged(mode: "found" | "repeat" | "limit") {
    const {app, claims, history} = fixture();
    const pages: number[] = [];
    app.advances = async () => [];
    app.net.provider.get = async (path: string) => {
      if (!path.startsWith("addresses/vault/transactions?")) return history[path];
      const page = Number(new URLSearchParams(path.split("?")[1]).get("page"));
      pages.push(page);
      if (page > 4) throw new Error("page budget exceeded");
      if (mode === "found" && page === 2) return [{tx_hash:"delivery"}];
      return Array.from({length:12}, (_, i) => {
        const hash = "noise-" + (mode === "repeat" ? 1 : page) + "-" + i;
        history["txs/" + hash + "/utxos"] = {inputs:[],outputs:[]};
        return {tx_hash:hash};
      });
    };
    return {claims,pages};
  }

  it.each(["found","repeat","limit"] as const)("handles %s", async mode => {
    const {claims,pages} = paged(mode);
    expect(await claims.inspect(unit)).toMatchObject({
      state:mode === "found" ? "delivered" : "pending", purchasable:false,
    });
    expect(pages).toEqual(mode === "limit" ? [1,2,3,4] : [1,2]);
  });
});

describe("evidence boundaries", () => {
  it.each([15, 16])("traces %i preceding Fund spends within the treasury budget", async depth => {
    const { claims, history } = fixture();
    const treasury = (index: number) => ({
      address: "treasury", output_index: 1, amount: amount(120 + index * 120),
    });
    const origin = history["txs/fund/utxos"] as { inputs: {tx_hash:string}[] };
    origin.inputs[0].tx_hash = "change-0";
    for (let index = 0; index < depth; index++) {
      const parent = index + 1 === depth ? "seed" : "change-" + (index + 1);
      history["txs/change-" + index + "/utxos"] = {
        inputs: [{...treasury(index + 1), tx_hash:parent}], outputs:[treasury(index)],
      };
      history["txs/change-" + index + "/redeemers"] = history["txs/fund/redeemers"];
    }
    history["txs/seed/utxos"] = {outputs:[treasury(depth)]};
    expect(await claims.inspect(unit)).toMatchObject(depth === 15
      ? {state:"active", purchasable:true, treasuryRoot:{txHash:"seed",outputIndex:1}}
      : {state:"pending", purchasable:false});
  });

  it("keeps missing metadata separate from a mismatched policy", async () => {
    const {app, claims} = fixture();
    app.recordOf = async () => undefined;
    expect(await claims.inspect(unit)).toMatchObject({reason:"pending",purchasable:false});
    app.recordOf = async () => ({owner:policy,seed:funding});
    app.receivable = () => ({hash:"cd".repeat(28)}) as ReturnType<Ripman["receivable"]>;
    expect(await claims.inspect(unit)).toMatchObject({reason:"unverified",purchasable:false});
  });

  it("does not infer delivery from a vault exit without a meter spend", async () => {
    const {app, claims, history} = fixture();
    app.advances = async () => [];
    const tx = history["txs/delivery/utxos"] as {inputs:unknown[]};
    tx.inputs.pop();
    history["addresses/vault/transactions?order=desc&count=12&page=1"] = [{tx_hash:"delivery"}];
    expect(await claims.inspect(unit)).toMatchObject({reason:"pending",purchasable:false});
  });
});
