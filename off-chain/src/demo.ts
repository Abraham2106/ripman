// `just demo`: the whole Ripman flow on a running local devnet, narrated step
// by step with the transactions it lands, through the same app code a
// frontend calls. Start the devnet first: `just -f devnet/Justfile dev`.
//
// FAKE, and said so in the output: the wallets are throwaway devnet wallets
// funded by the devnet faucet, and the treasury is our own instance of the
// Intersect treasury validators with an open Fund permission.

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

  step(3, "The vendor lists the first claim (100 ada at maturity) for 90 ada, and an investor buys it.");
  await app.list(vendor.wallet, claim1!, 90_000_000n);
  const [listing] = await app.listings();
  const vendorBefore = await balanceOf(vendor);
  await app.buy(investor.wallet, listing!);
  say(`   vendor got ${ada((await balanceOf(vendor)) - vendorBefore)} today; the claim is now in ${await app.holderOf(claim1!) === investor.address ? "the investor's" : "another"} wallet`);

  step(4, "A keeper tries to settle before maturity.");
  const early = (await app.advances())[0]!;
  if (early.milestones.some((m) => m.state === "matured")) {
    say("   skipped: a payout already matured while steps 2 and 3 landed");
  } else {
    try {
      await app.settle(keeper.wallet, early);
      say("   unexpected: it went through");
    } catch (e) {
      say(`   the app refuses: ${(e as Error).message}`);
    }
  }

  say("   waiting for the first two payouts to mature ...");
  while ((await chainNow()) < m2 + 2_000) await sleep(2_000);

  step(5, "The keeper settles the matured payouts into the claim vault (1% platform fee, a placeholder).");
  await app.settle(keeper.wallet, (await app.advances())[0]!);
  for (const s of await app.settlements()) say(`   ${ada(s.lovelace)} waits for claim ${s.unit === claim1 ? "1" : "2"}`);

  step(6, "The investor exits: burns the claim and takes the payout, no other signature needed.");
  const investorBefore = await balanceOf(investor);
  await app.exit(investor.wallet, claim1!);
  say(`   investor +${ada((await balanceOf(investor)) - investorBefore)} (after the transaction fee), for 90 ada paid`);

  step(7, "The keeper delivers the second payout to whoever holds its claim (still the vendor).");
  const [s2] = await app.settlements();
  const holder = await app.holderOf(claim2!);
  const before = await balanceOf(vendor);
  await app.deliver(keeper.wallet, s2!, holder!);
  say(`   vendor +${ada((await balanceOf(vendor)) - before)}, delivered without the vendor signing`);

  const [rest] = await app.advances();
  say(`\nDone. ${ada(rest?.held ?? 0n)} stays in the vendor contract for the last milestone.`);
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
});
