// `just demo`: the whole Ripman flow on a running local devnet, narrated step
// by step with the transactions it lands, through the same app code a
// frontend calls. Start the devnet first: `just -f devnet/Justfile dev`.
//
// FAKE, and said so in the output: the wallets are throwaway devnet wallets
// funded by the devnet faucet, and the treasury is our own instance of the
// Intersect treasury validators with an open Fund permission.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { Chain } from "./chain.js";
import { hasBundledBlueprint } from "./contract.js";
import { deploy, newDeployment } from "./deploy/deploy.js";
import { account, balanceOf, chainNow, evaluator, NET, partsBuilder, provider, sleep, STORE, syncClock } from "./devnet/harness.js";
import { openNet, Ripman } from "./app/index.js";

const ada = (l: bigint) => `${(Number(l) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} ada`;
const say = (s: string) => console.log(s);
const step = (n: number, s: string) => console.log(`\n${n}. ${s}`);

async function main() {
  if (!STORE) throw new Error("No devnet is running: start one with `just -f devnet/Justfile dev`, then run `just demo`.");
  if (!hasBundledBlueprint()) throw new Error("No blueprint: run `just build` first.");
  say("Ripman on a local devnet. FAKE: throwaway wallets with faucet ada, and a demo treasury anyone may fund from.");

  await syncClock();
  const [deployer, vendor, investor, keeper] = await Promise.all(["deployer", "vendor", "investor", "keeper"].map(account));

  step(1, "Deploy the shared scripts and a demo treasury with 400 ada.");
  const chain: Chain = { name: "devnet", networkId: NET, provider, builder: partsBuilder(), now: chainNow, magic: async () => undefined };
  const d = await deploy(
    chain,
    deployer.wallet,
    newDeployment("devnet", deployer.address, {
      cap: 150_000_000n, window: 3_600_000, applyDelay: 4_000, proposeTtl: 10_000, treasuryLovelace: 400_000_000n, feeBps: 100,
    }),
  );
  const app = new Ripman(await openNet({ kind: "yaci", url: STORE }, { evaluator }), d);
  say(`   treasury ${d.scripts!.treasury!.treasuryAddress}`);
  // Local only (git-ignored): lets the frontend open this devnet's deployment.
  writeFileSync(resolve(process.cwd(), "..", "deployments", "devnet.json"), `${JSON.stringify(d, null, 2)}\n`);

  step(2, "The vendor opens an advance on three milestone payouts.");
  const now = await chainNow();
  // Long enough for steps 2 and 3 to land first (about a minute on a devnet).
  const m2 = now + 125_000;
  const a = await app.openAdvance(
    vendor.wallet,
    [
      { maturation: now + 120_000, lovelace: 100_000_000n },
      { maturation: m2, lovelace: 60_000_000n },
      { maturation: now + 30 * 24 * 3600 * 1000, lovelace: 50_000_000n },
    ],
    (s) => say(`   ${s}`),
  );
  const [claim1, claim2] = a.milestones.map((m) => m.claimUnit);
  say(`   vendor contract holds ${ada(a.held)}; one claim token per payout, all in the vendor's wallet`);

  step(3, "The vendor lists the first claim (100 ada at maturity) for 94 ada, and an investor buys it.");
  say(`   claim: ${claim1} · Fund: ${a.utxo.input.txHash}`);
  say(`   list: ${await app.list(vendor.wallet, claim1!, 94_000_000n)}`);
  const listing = (await app.claims.market()).listings.find(l => l.unit === claim1);
  if (!listing) throw new Error("The new offer could not be verified.");
  assert.equal(listing.inspection?.proof, "indexed-fund");
  assert.equal(listing.inspection.treasuryRoot?.txHash, d.txs.treasury);
  assert.equal(listing.price, 94_000_000n);
  assert.equal(listing.inspection.net, 99_000_000n);
  say(`   fee: ${ada(listing.inspection!.fee!)} · expected net: ${ada(listing.inspection!.net!)}`);
  const vendorBefore = await balanceOf(vendor);
  say(`   buy: ${await app.buy(investor.wallet, listing)}`);
  const received = (await balanceOf(vendor)) - vendorBefore;
  assert.equal(received, listing.price);
  assert.equal(await app.holderOf(claim1!), investor.address);
  say("   vendor got " + ada(received) + " today; the investor holds the claim");

  step(4, "A keeper tries to settle before maturity.");
  const early = (await app.advances()).find(x => x.receivable.hash === a.receivable.hash)!;
  if (early.milestones.some((m) => m.state === "matured")) {
    say("   skipped: a payout already matured while steps 2 and 3 landed");
  } else {
    await assert.rejects(app.settle(keeper.wallet, early), /matured/);
    say("   the SDK refused early settlement");
  }

  say("   waiting for the first two payouts to mature ...");
  while ((await chainNow()) < m2 + 2_000) await sleep(2_000);

  step(5, "The keeper settles the matured payouts into the claim vault (1% platform fee, a placeholder).");
  const settledHash = await app.settle(keeper.wallet, (await app.advances()).find(x => x.receivable.hash === a.receivable.hash)!);
  say("   settle: " + settledHash);
  const settlements = (await app.settlements()).filter(s => s.utxo.input.txHash === settledHash);
  assert.equal(settlements.find(s => s.unit === claim1)?.lovelace, 99_000_000n);
  assert.equal(settlements.find(s => s.unit === claim2)?.lovelace, 59_400_000n);
  const feeOutput = (await provider.fetchUTxOs(settledHash)).find(u => u.output.address === d.fee!.address);
  assert.equal(feeOutput?.output.amount.find(a => a.unit === "lovelace")?.quantity, "1600000");
  say("   verified 1.6 ada at the configured fee address");
  for (const s of settlements) say("   " + ada(s.lovelace) + " waits for claim " + (s.unit === claim1 ? "1" : "2"));

  step(6, "The investor exits: burns the claim and takes the payout, no other signature needed.");
  const investorBefore = await balanceOf(investor);
  say(`   exit: ${await app.exit(investor.wallet, claim1!)}`);
  const gained = (await balanceOf(investor)) - investorBefore;
  assert(gained > 98_000_000n && gained < 99_000_000n);
  say("   investor +" + ada(gained) + " after the transaction fee, for 94 ada paid");

  step(7, "The keeper delivers the second payout to whoever holds its claim (still the vendor).");
  const s2 = (await app.settlements()).find(s => s.unit === claim2);
  const holder = await app.holderOf(claim2!);
  const before = await balanceOf(vendor);
  say(`   deliver: ${await app.deliver(keeper.wallet, s2!, holder!)}`);
  say(`   vendor +${ada((await balanceOf(vendor)) - before)}, delivered without the vendor signing`);

  assert.equal((await balanceOf(vendor)) - before, 59_400_000n);
  assert.equal((await app.claims.inspect(claim2!)).state, "delivered");
  const rest = (await app.advances()).find(x => x.receivable.hash === a.receivable.hash);
  assert.equal(rest?.held, 50_000_000n);
  say(`\nDone. ${ada(rest?.held ?? 0n)} stays in the vendor contract for the last milestone.`);
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
});
