import { beforeAll, describe, expect, it, vi } from "vitest";

import type { Chain } from "../chain.js";
import { hasBundledBlueprint } from "../contract.js";
import { deploy, type Deployment, newDeployment } from "../deploy/deploy.js";
import {
  type Account,
  account,
  balanceOf,
  chainNow,
  evaluator,
  NET,
  partsBuilder,
  provider,
  sleep,
  STORE,
  syncClock,
} from "../devnet/harness.js";
import { Activity, headroom, meterState, openNet, Ripman, tip } from "./index.js";

// The app's own code path end to end on an ephemeral devnet, with key wallets
// standing in for browser wallets (both have the CIP-30 shape the app takes):
// deploy, a vendor opens an advance on the demo treasury and sells a claim,
// an investor buys it, a keeper settles the matured payouts into the vault,
// the investor exits with the payout, and a keeper delivers a second payout
// to its holder through the vault's upgraded logic, and a second advance
// funds from what the first left in the treasury.
//
// FAKE, as in production on a test network: the demo treasury is our own
// instance of Intersect's treasury validators holding faucet ada.

// The standalone test phase can run without Yaci. A live required devnet
// must exercise Ripman rather than silently skipping a missing blueprint.
if (process.env.CARDANO_INIT_REQUIRE_DEVNET?.trim() && STORE && !hasBundledBlueprint()) {
  throw new Error("Devnet is live but the Ripman blueprint is missing. Build on-chain first.");
}

const canRun = STORE !== "" && hasBundledBlueprint();

describe.skipIf(!canRun)("the Ripman app (devnet)", () => {
  let deployer: Account;
  let vendor: Account;
  let investor: Account;
  let keeper: Account;
  let app: Ripman;
  let m1: number;
  let m2: number;
  let claim1: string;
  let claim2: string;
  // Example amounts for the devnet run only.
  const PRICE = 90_000_000n;

  beforeAll(async () => {
    await syncClock();
    deployer = await account("deployer");
    vendor = await account("vendor");
    investor = await account("investor");
    keeper = await account("keeper");
    const chain: Chain = { name: "devnet", networkId: NET, provider, builder: partsBuilder(), now: chainNow, magic: async () => undefined };
    let d: Deployment = newDeployment("devnet", deployer.address, {
      cap: 150_000_000n, window: 3_600_000, applyDelay: 4_000, proposeTtl: 10_000, treasuryLovelace: 400_000_000n, feeBps: 100,
    });
    d = await deploy(chain, deployer.wallet, d);
    // The browser connects the same way: openNet on the store URL.
    const net = await openNet({ kind: "yaci", url: STORE }, { evaluator });
    app = new Ripman(net, d);
  }, 600_000);

  it("rejects inconsistent deployment fees and offer scripts", () => {
    const d = structuredClone(app.deployment);
    d.fee!.bps++;
    expect(() => new Ripman(app.net, d)).toThrow(/Deployment/);
    d.fee!.bps--;
    d.scripts!.claimOffer.scriptHash = "00".repeat(28);
    expect(() => new Ripman(app.net, d)).toThrow(/Deployment/);
  });

  it("opens an advance: guard, vendor contract from the demo treasury, one claim per milestone", async () => {
    const now = await chainNow();
    m1 = now + 70_000;
    m2 = now + 75_000;
    const steps: string[] = [];
    const a = await app.openAdvance(
      vendor.wallet,
      [
        { maturation: m1, lovelace: 100_000_000n },
        { maturation: m2, lovelace: 60_000_000n },
        { maturation: now + 30 * 24 * 3600 * 1000, lovelace: 50_000_000n },
      ],
      (_, index, total) => steps.push(index + "/" + total),
    );
    expect(steps).toEqual(["1/3", "2/3", "3/3"]);
    expect(a.held).toBe(210_000_000n);
    expect(a.milestones.map((m) => m.state)).toEqual(["waiting", "waiting", "waiting"]);
    [claim1, claim2] = a.milestones.map((m) => m.claimUnit);
    expect((await app.claimsIn(vendor.wallet)).sort()).toEqual(a.milestones.map((m) => m.claimUnit).sort());
  }, 300_000);

  it("finds the advance again from the chain alone, in a fresh app", async () => {
    const fresh = new Ripman(app.net, app.deployment);
    const [a] = await fresh.advances();
    expect(a.milestones[0].claimUnit).toBe(claim1);
  }, 60_000);

  it("lists the first claim and sells it to the investor", async () => {
    await app.list(vendor.wallet, claim1, PRICE);
    const raw = await app.listings();
    const [l] = (await app.claims.market()).listings;
    expect(l).toMatchObject({ unit: claim1, seller: vendor.address, price: PRICE });
    const check = await app.claims.inspect(claim1);
    expect(check).toMatchObject({ origin: "Fund", purchasable: true, net: 99_000_000n, price: PRICE });
    expect(check.funding).toEqual((await app.advances())[0].utxo.input);
    const sign = vi.spyOn(investor.wallet, "signTx");
    const offers = vi.spyOn(app, "listings");
    try {
      await expect(app.buy(investor.wallet, raw[0])).rejects.toMatchObject({ code: "changed" });
      // Simulate cancellation after building but before the wallet prompt.
      offers.mockResolvedValueOnce(raw).mockResolvedValueOnce([]);
      await expect(app.buy(investor.wallet, l)).rejects.toMatchObject({ code: "changed" });
      expect(sign).not.toHaveBeenCalled();
    } finally {
      offers.mockRestore();
      sign.mockRestore();
    }
    const before = await balanceOf(vendor);
    await app.buy(investor.wallet, l);
    expect(await app.listings()).toHaveLength(0);
    expect(await balanceOf(vendor)).toBe(before + PRICE);
    expect(await app.claimsIn(investor.wallet)).toEqual([claim1]);
    // The claim moved mint -> offer -> investor: the lookup must find its latest holder.
    expect(await app.holderOf(claim1)).toBe(investor.address);
  }, 240_000);

  it("refuses to settle before maturity, then a keeper settles both matured milestones into the vault", async () => {
    const [early] = await app.advances();
    await expect(app.settle(keeper.wallet, early)).rejects.toThrow(/matured/);
    while ((await chainNow()) < m2 + 2_000) await sleep(2_000);
    const [a] = await app.advances();
    expect(a.milestones.map((m) => m.state)).toEqual(["matured", "matured", "waiting"]);
    await app.settle(keeper.wallet, a);
    const settled = await app.settlements();
    // 1% example fee: 99 and 59.4 ada wait for their claims.
    expect(settled.map((s) => [s.unit, s.lovelace]).sort()).toEqual(
      [[claim1, 99_000_000n], [claim2, 59_400_000n]].sort(),
    );
    const [rest] = await app.advances();
    expect(rest.milestones).toHaveLength(1);
    expect(rest.held).toBe(50_000_000n);
    const fresh = new Ripman(app.net, app.deployment);
    const remaining = await fresh.claims.inspect(rest.milestones[0].claimUnit);
    expect(remaining).toMatchObject({ origin: "Fund", state: "active", backing: rest.utxo.input });
    const ready = await fresh.claims.inspect(claim1);
    expect(ready).toMatchObject({ state: "settled", net: 99_000_000n, funding: remaining.funding });
  }, 240_000);

  it("lets the investor exit with the payout by burning the claim", async () => {
    const before = await balanceOf(investor);
    await app.exit(investor.wallet, claim1);
    expect(await app.claimsIn(investor.wallet)).toEqual([]);
    expect((await app.settlements()).map((s) => s.unit)).toEqual([claim2]);
    const gained = (await balanceOf(investor)) - before;
    expect(gained > 98_000_000n && gained < 99_000_000n).toBe(true);
  }, 180_000);

  it("lets a keeper deliver the second payout to the vendor, who still holds its claim", async () => {
    const [s] = await app.settlements();
    const before = await balanceOf(vendor);
    expect(await app.holderOf(s.unit)).toBe(vendor.address);
    const deliveryTx = await app.deliver(keeper.wallet, s, vendor.address);
    const fresh = new Ripman(app.net, app.deployment);
    expect(await fresh.claims.inspect(claim2)).toMatchObject({ state: "delivered", purchasable: false, deliveryTx });
    expect(await app.settlements()).toHaveLength(0);
    expect((await balanceOf(vendor)) - before).toBe(59_400_000n);
  }, 180_000);

  it("opens a second advance from what the first left in the treasury", async () => {
    const now = await chainNow();
    const a = await app.openAdvance(vendor.wallet, [{ maturation: now + 30 * 24 * 3600 * 1000, lovelace: 20_000_000n }]);
    expect(a.held).toBe(20_000_000n);
    expect(await app.claims.inspect(a.milestones[0].claimUnit)).toMatchObject({
      proof: "indexed-fund", treasuryRoot: { txHash: app.deployment.txs.treasury },
    });
    expect(await app.advances()).toHaveLength(2);
  }, 300_000);

  it("reads the whole story back from the chain: tip, meter and every action, newest first", async () => {
    const t = await tip(app);
    expect(t.height).toBeGreaterThan(0);
    const m = await meterState(app);
    expect(m?.spent).toBe(59_400_000n);
    expect(headroom(m!, t.time).left).toBe(m!.cap - 59_400_000n);
    // The claim offer takes no parameters, so other deployments on the same
    // devnet share its address: this run's seven actions are the newest.
    const kinds = (await new Activity(app).recent(12)).slice(0, 7).map((e) => [e.kind, e.lovelace]);
    expect(kinds).toEqual([
      ["opened", 20_000_000n],
      ["delivered", 59_400_000n],
      ["collected", 99_000_000n],
      ["settled", 158_400_000n],
      ["bought", 90_000_000n],
      ["listed", 90_000_000n],
      ["opened", 210_000_000n],
    ]);
  }, 120_000);
});
