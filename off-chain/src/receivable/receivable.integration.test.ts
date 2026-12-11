import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  deserializeAddress,
  deserializeDatum,
  MeshTxBuilder,
  MeshWallet,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import { OfflineEvaluatorScalus } from "@meshsdk/core-cst";
import { beforeAll, describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "../contract.js";
import {
  claimName,
  fund,
  issue,
  parseVendorDatum,
  type Payout,
  receivableScript,
  redeem,
  REGISTRY_NAME,
  registerGuard,
  registryDatum,
  settle,
  treasuryScripts,
  unit,
  vendorDatum,
  vendorRedeemer,
} from "./index.js";
import * as offer from "../offer/index.js";

// End to end on a Yaci devnet, against the real (vendored) Intersect /
// SundaeSwap treasury validators: a treasury Fund creates a vendor contract
// whose vendor is the receivable, the vendor company issues claims, an
// investor holds one, anyone settles the matured payout, and only the holder
// can release it. Skips without a devnet, like the GiftCard round-trip.
//
// Not real: the treasury UTxO is created by a plain payment to the treasury
// address. On mainnet it comes from a governance treasury withdrawal, which a
// devnet test cannot enact. Everything after that point runs the real scripts.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
const STORE = (process.env.INDEXER_URL ?? "").trim();
const ADMIN = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = STORE !== "" && hasBundledBlueprint();
const NET = 0 as const;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- devnet plumbing (same patches as the ContractsLibrary e2e harness)

const provider = new YaciProvider(STORE || "http://localhost:8080/api/v1/", ADMIN);
let costModels: Promise<number[][]> | undefined;
const fetchCostModels = () =>
  (costModels ??= fetch(`${STORE}epochs/latest/parameters`)
    .then((r) => r.json())
    .then((d: { cost_models_raw: Record<string, number[]> }) => {
      const m = d.cost_models_raw;
      return [m.PlutusV1, m.PlutusV2, m.PlutusV3];
    }));
// Yaci's provider lacks cost models and expects HTTP 202 on submit; Yaci Store answers 200.
Object.assign(provider, {
  fetchCostModels,
  submitTx: async (hex: string) => {
    const res = await fetch(`${STORE}tx/submit`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: hex });
    const body = await res.text();
    if (!res.ok) throw new Error(`node rejected the transaction (HTTP ${res.status}): ${body}`);
    return body.replace(/"/g, "");
  },
});

type Tip = { time: number; slot: number };
const tip = async (): Promise<Tip> => (await fetch(`${STORE}blocks/latest`)).json() as Promise<Tip>;
let zeroTime = 0;
const slotAt = (ms: number) => Math.floor((ms - zeroTime) / 1000);
const chainNow = async () => (await tip()).time * 1000;

let evaluator: Promise<OfflineEvaluatorScalus> | undefined;
const builder = () =>
  new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    evaluator: {
      evaluateTx: async (tx: string, a?: UTxO[], b?: string[]) => {
        evaluator ??= fetchCostModels().then(
          (cm) => new OfflineEvaluatorScalus(provider, "testnet", { zeroTime, zeroSlot: 0, slotLength: 1000 }, cm),
        );
        return (await evaluator).evaluateTx(tx, a, b);
      },
    },
  });

type Account = { name: string; wallet: MeshWallet; address: string; keyHash: string };

async function account(name: string): Promise<Account> {
  const wallet = new MeshWallet({ networkId: NET, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: MeshWallet.brew() as string[] } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  // The faucet spends its own UTxO on every top-up, so wait for each one to
  // land before asking for the next; a top-up sent too soon fails with
  // "All inputs are spent".
  for (const [n, ada] of [[1, "1000"], [2, "1000"]] as const) {
    for (let i = 1; (await provider.fetchAddressUTxOs(address)).length < n; i++) {
      if (i > 8) throw new Error(`faucet top-up ${n} for ${name} never landed`);
      try {
        await provider.addressTopup(address, ada);
      } catch {
        // Retried once the faucet's previous top-up has settled.
      }
      for (let w = 0; w < 10 && (await provider.fetchAddressUTxOs(address)).length < n; w++) await sleep(1000);
    }
  }
  return { name, wallet, address, keyHash: deserializeAddress(address).pubKeyHash };
}

// MeshWallet caches its UTxOs, so always read them through the provider.
const utxosOf = (a: Account) => provider.fetchAddressUTxOs(a.address);
async function collateral(a: Account): Promise<UTxO> {
  const c = (await utxosOf(a)).find((u) => u.output.amount.length === 1 && BigInt(u.output.amount[0].quantity) >= 5_000_000n);
  if (!c) throw new Error(`${a.name} has no collateral`);
  return c;
}

/** Add collateral and change, complete (this runs the scripts), sign by `signers`, submit, wait. */
async function submit(tb: MeshTxBuilder, payer: Account, signers: Account[] = [payer]): Promise<string> {
  const c = await collateral(payer);
  tb.txInCollateral(c.input.txHash, c.input.outputIndex, c.output.amount, c.output.address)
    .changeAddress(payer.address)
    .selectUtxosFrom(await utxosOf(payer));
  let tx = await tb.complete();
  for (const s of signers) tx = await s.wallet.signTx(tx, true);
  const hash = await provider.submitTx(tx);
  for (let i = 0; i < 90; i++) {
    if ((await utxosOf(payer)).some((u) => u.input.txHash === hash)) return hash;
    await sleep(1000);
  }
  throw new Error(`transaction ${hash} never showed up`);
}

/** Build a transaction that must fail script evaluation; returns the error text. */
async function rejected(tb: MeshTxBuilder, payer: Account): Promise<string> {
  try {
    await submit(tb, payer);
  } catch (e) {
    const why = String((e as Error).message ?? e);
    console.info(`rejected as expected: ${why.slice(0, 300)}`);
    return why;
  }
  throw new Error("expected the transaction to be rejected, but it was accepted");
}

const outputAt = async (txHash: string, address: string) => {
  const u = (await provider.fetchUTxOs(txHash)).find((x) => x.output.address === address);
  if (!u) throw new Error(`no output at ${address} in ${txHash}`);
  return u;
};
const lovelaceOf = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);

// ---------- the scenario

describe.skipIf(!canRun)("milestone receivable on the real treasury contracts (devnet)", () => {
  let oversight: Account; // Intersect's committee, one key on the devnet
  let company: Account; // the vendor, owed the milestones
  let investor: Account; // buys the first milestone's claim
  let keeper: Account; // anyone; settles matured payouts
  let platform: Account; // receives the platform fee
  let t: ReturnType<typeof treasuryScripts>;
  let r: ReturnType<typeof receivableScript>;
  let registry: UTxO;
  let vendorUtxo: UTxO;
  let claims: UTxO;
  let payouts: Payout[];
  let m1: number;
  let receivableSeed: { txHash: string; outputIndex: number };
  let o: offer.Offer;
  // Example price for the devnet run only: 90 ada now for the 100 ada payout.
  const PRICE = 90_000_000n;

  beforeAll(async () => {
    const t0 = await tip();
    zeroTime = t0.time * 1000 - t0.slot * 1000;
    o = offer.offerScript();
    // One at a time: the accounts share the devnet's single faucet.
    oversight = await account("oversight");
    company = await account("company");
    investor = await account("investor");
    keeper = await account("keeper");
    platform = await account("platform");
  }, 300_000);

  it("deploys the treasury registry and a treasury UTxO", async () => {
    const [seed] = await utxosOf(oversight);
    const committee = { signature: oversight.keyHash };
    const year = 365 * 24 * 3600 * 1000;
    t = treasuryScripts({
      registrySeed: seed.input,
      reorganize: committee, sweep: committee, fund: committee, disburse: committee,
      pause: committee, resume: committee, modify: committee,
      expiration: (await chainNow()) + year,
      payoutUpperbound: (await chainNow()) + year,
    });
    const tb = builder()
      .txIn(seed.input.txHash, seed.input.outputIndex, seed.output.amount, seed.output.address)
      .mintPlutusScriptV3().mint("1", t.registry.hash, REGISTRY_NAME).mintingScript(t.registry.code).mintRedeemerValue(unit, "JSON")
      .txOut(t.registryAddress(NET), [{ unit: "lovelace", quantity: "3000000" }, { unit: t.registry.hash + REGISTRY_NAME, quantity: "1" }])
      .txOutInlineDatumValue(registryDatum(t.treasury.hash, t.vendor.hash), "JSON")
      // Stands in for the governance treasury withdrawal (see the header note).
      .txOut(t.treasuryAddress(NET), [{ unit: "lovelace", quantity: "500000000" }])
      .txOutDatumHashValue(unit, "JSON");
    const hash = await submit(tb, oversight);
    registry = await outputAt(hash, t.registryAddress(NET));
    expect(registry.output.amount.some((a) => a.unit === t.registry.hash + REGISTRY_NAME)).toBe(true);
  }, 120_000);

  it("funds a vendor contract whose vendor is the receivable (treasury Fund)", async () => {
    const [seed] = await utxosOf(company);
    receivableSeed = seed.input;
    r = receivableScript({
      vendorScript: t.vendor.hash,
      owner: company.keyHash,
      seed: seed.input,
      // Example rate for the devnet run only (1%); the real one is a business decision.
      fee: { address: platform.address, bps: 100 },
    });
    // Someone other than the company pays for the registration, so the seed stays unspent until issue.
    await submit((() => { const tb = builder(); registerGuard(tb, r, NET); return tb; })(), keeper);

    const now = await chainNow();
    m1 = now + 45_000;
    payouts = [
      { maturation: m1, lovelace: 100_000_000n },
      { maturation: now + 30 * 24 * 3600 * 1000, lovelace: 50_000_000n },
    ];
    const treasuryUtxo = await outputAt(registry.input.txHash, t.treasuryAddress(NET));
    const tb = builder();
    fund(tb, { treasury: t, receivable: r, owner: company.keyHash, registry, treasuryUtxo, payouts, networkId: NET, invalidHereafter: slotAt(now + 120_000) });
    tb.requiredSignerHash(oversight.keyHash);
    const hash = await submit(tb, oversight, [oversight, company]);
    vendorUtxo = await outputAt(hash, t.vendorAddress(NET));
    expect(lovelaceOf(vendorUtxo)).toBe(150_000_000n);
    expect(parseVendorDatum(deserializeDatum(vendorUtxo.output.plutusData!)).payouts).toHaveLength(2);
  }, 120_000);

  it("issues one claim per payout", async () => {
    const companySeed = (await utxosOf(company)).find(
      (u) => u.input.txHash === receivableSeed.txHash && u.input.outputIndex === receivableSeed.outputIndex,
    );
    expect(companySeed).toBeDefined();
    const tb = builder();
    issue(tb, { receivable: r, seed: companySeed!, vendorUtxo, payouts, to: company.address });
    const hash = await submit(tb, company);
    claims = await outputAt(hash, company.address);
    expect(claims.output.amount.filter((a) => a.unit.startsWith(r.hash))).toHaveLength(2);
  }, 120_000);

  let listing: UTxO;
  it("lists the first claim for sale through the claim offer", async () => {
    const tb = builder().txIn(claims.input.txHash, claims.input.outputIndex, claims.output.amount, claims.output.address);
    offer.list(tb, { offer: o, unit: r.hash + claimName(m1), seller: company.address, price: PRICE, networkId: NET });
    const hash = await submit(tb, company);
    listing = await outputAt(hash, o.address(NET));
  }, 120_000);

  it("refuses a purchase that underpays the seller", async () => {
    const tb = builder();
    offer.buy(tb, { offer: o, offerUtxo: listing, seller: company.address, price: PRICE - 1n });
    const why = await rejected(tb, investor);
    // The offer script itself must fail, not the builder.
    expect(why).not.toMatch(/TxPartError|locked by script/);
    expect(why).toMatch(/script|validation|failed/i);
  }, 120_000);

  it("sells the claim to the investor in one transaction", async () => {
    const tb = builder();
    offer.buy(tb, { offer: o, offerUtxo: listing, seller: company.address, price: PRICE });
    tb.txOut(investor.address, [{ unit: "lovelace", quantity: "2000000" }, { unit: r.hash + claimName(m1), quantity: "1" }]);
    const hash = await submit(tb, investor);
    claims = await outputAt(hash, investor.address);
    const paid = (await provider.fetchUTxOs(hash)).filter((u) => u.output.address === company.address);
    expect(paid.reduce((s, u) => s + lovelaceOf(u), 0n)).toBeGreaterThanOrEqual(PRICE);
  }, 120_000);

  it("refuses, after maturity, to let the company withdraw to itself", async () => {
    while ((await chainNow()) <= m1 + 2_000) await sleep(2_000);
    const now = await chainNow();
    const tb = builder()
      .spendingPlutusScriptV3()
      .txIn(vendorUtxo.input.txHash, vendorUtxo.input.outputIndex, vendorUtxo.output.amount, vendorUtxo.output.address)
      .txInInlineDatumPresent().txInRedeemerValue(vendorRedeemer.withdraw, "JSON").txInScript(t.vendor.code)
      .readOnlyTxInReference(registry.input.txHash, registry.input.outputIndex)
      .withdrawalPlutusScriptV3().withdrawal(r.rewardAddress(NET), "0").withdrawalScript(r.code).withdrawalRedeemerValue(unit, "JSON")
      .txOut(t.vendorAddress(NET), [{ unit: "lovelace", quantity: "50000000" }])
      .txOutInlineDatumValue(vendorDatum({ script: r.hash }, payouts.slice(1)), "JSON")
      .invalidBefore(slotAt(now) - 1);
    // The 100 ada would go to the company as change instead of a settlement output.
    const why = await rejected(tb, company);
    expect(why).toMatch(/Reward\[0\]|script/i);
  }, 180_000);

  let settlement: UTxO;
  it("lets anyone settle the matured payout, less the platform fee, into its claim's settlement output", async () => {
    const now = await chainNow();
    const tb = builder();
    settle(tb, { treasury: t, receivable: r, registry, vendorUtxo, payouts, networkId: NET, nowMs: now, invalidBefore: slotAt(now) - 1 });
    const hash = await submit(tb, keeper);
    settlement = await outputAt(hash, r.settlementAddress(NET));
    // The 100 ada payout less the example 1% fee, which goes to the platform.
    expect(lovelaceOf(settlement)).toBe(99_000_000n);
    expect(settlement.output.plutusData).toBeDefined();
    expect(lovelaceOf(await outputAt(hash, platform.address))).toBe(1_000_000n);
    const rest = await outputAt(hash, t.vendorAddress(NET));
    expect(lovelaceOf(rest)).toBe(50_000_000n);
    expect(parseVendorDatum(deserializeDatum(rest.output.plutusData!)).payouts.map((p) => p.maturation)).toEqual([payouts[1].maturation]);
  }, 120_000);

  it("refuses to release the settlement without burning its claim", async () => {
    const tb = builder()
      .spendingPlutusScriptV3()
      .txIn(settlement.input.txHash, settlement.input.outputIndex, settlement.output.amount, settlement.output.address)
      .txInInlineDatumPresent().txInRedeemerValue(unit, "JSON").txInScript(r.code);
    const why = await rejected(tb, keeper);
    expect(why).toMatch(/Spend|script/i);
  }, 120_000);

  it("releases the settlement to whoever burns the claim", async () => {
    const before = (await utxosOf(investor)).reduce((s, u) => s + lovelaceOf(u), 0n);
    const tb = builder();
    redeem(tb, { receivable: r, settlementUtxo: settlement, claimUtxo: claims, claim: claimName(m1) });
    await submit(tb, investor);
    const after = (await utxosOf(investor)).reduce((s, u) => s + lovelaceOf(u), 0n);
    expect(after - before).toBeGreaterThan(98_000_000n); // 99 ada less the tx fee
    const left = (await utxosOf(investor)).flatMap((u) => u.output.amount).filter((a) => a.unit.startsWith(r.hash));
    expect(left).toHaveLength(0);
  }, 120_000);

});
