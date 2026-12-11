import {
  launchParts,
  proposalTiming,
  registerWithdrawalScript,
  registryApplyParts,
  registryProposeParts,
  registryToData,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScript,
  settingsScriptAddress,
} from "@contracts-library/meshjs";
import { deserializeDatum, resolveScriptHash, spend, type UTxO } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "../contract.js";
import {
  type Account,
  account,
  balanceOf,
  builder,
  chainNow,
  lovelaceOf,
  NET,
  outputAt,
  provider,
  rejected,
  sleep,
  slotAt,
  STORE,
  submit,
  submitParts,
  syncClock,
  utxosOf,
} from "../devnet/harness.js";
import {
  claimName,
  fund,
  issue,
  type Payout,
  type Receivable,
  receivableScript,
  REGISTRY_NAME,
  registerGuard,
  registryDatum,
  settle,
  type TreasuryScripts,
  treasuryScripts,
  unit,
} from "../receivable/index.js";
import { deliverParts, exitParts, initMeterParts, type Meter, parseMeter, type Vault, vaultScripts } from "./index.js";

// End to end on a Yaci devnet: matured treasury payouts settle into the claim
// vault, whose logic can be upgraded through a ContractsLibrary settings
// registry. The holder's exit never depends on that registry; the upgraded
// logic (delivery to the holder's wallet) is rate limited by the vault's cap.
//
// Not real, as in the receivable test: the treasury UTxO is a plain payment
// to the treasury address, standing in for a governance withdrawal.

const canRun = STORE !== "" && hasBundledBlueprint();

// Example limits for the devnet run only: 150 ada per hour on the forward path.
const CAP = 150_000_000n;
const WINDOW = 3_600_000;
const APPLY_DELAY = 4_000;
const PROPOSE_TTL = 10_000;

describe.skipIf(!canRun)("claim vault: guaranteed exit, upgradeable delivery, rate limit (devnet)", () => {
  let governor: Account; // settings governance and the treasury committee, one key on the devnet
  let company: Account; // the vendor, owed the milestones
  let investor: Account; // holds the three claims
  let keeper: Account; // anyone; settles and delivers

  let settings: ReturnType<typeof settingsScript>;
  let settingsUtxo: UTxO;
  let settingsDatum: SettingsDatum;
  let v: Vault;
  let t: TreasuryScripts;
  let r: Receivable;
  let payouts: Payout[];
  let meterUtxo: UTxO;
  let settlements: UTxO[];

  const governance = () => ({ kind: "key" as const, hash: governor.keyHash });
  const claimUnit = (i: number) => r.hash + claimName(payouts[i].maturation);
  const settlementOf = (i: number) =>
    settlements.find((u) => (deserializeDatum(u.output.plutusData!) as { fields: { bytes: string }[] }).fields[1].bytes === claimName(payouts[i].maturation))!;
  const holding = async (i: number) =>
    (await utxosOf(investor)).find((u) => u.output.amount.some((a) => a.unit === claimUnit(i)))!;
  const meterOf = (u: UTxO): Meter => parseMeter(deserializeDatum(u.output.plutusData!));
  const findMeter = async (hash: string) =>
    (await provider.fetchUTxOs(hash)).find((u) => u.output.amount.some((a) => a.unit === v.meterUnit))!;
  const slotStart = (ms: number) => Math.floor(ms / 1000) * 1000;

  beforeAll(async () => {
    await syncClock();
    governor = await account("governor");
    company = await account("company");
    investor = await account("investor");
    keeper = await account("keeper");

    // Every script here is parameterized by a UTxO it later spends once:
    // pick them before anything else moves.
    const [settingsSeed] = await utxosOf(governor);
    const [meterSeed] = await utxosOf(keeper);
    settings = settingsScript({
      seedUtxo: settingsSeed.input,
      proposeAuth: governance(),
      applyAuth: governance(),
      applyDelay: APPLY_DELAY,
      settingsTokenName: SETTINGS_TOKEN_NAME,
    });
    v = vaultScripts({
      settingsPolicy: resolveScriptHash(settings.code, "V3"),
      settingsTokenName: SETTINGS_TOKEN_NAME,
      meterSeed: meterSeed.input,
      limit: { cap: CAP, window: WINDOW },
    });

    // The settings instance starts with an empty registry: the vault has no
    // logic, so only the exit path works.
    settingsDatum = { current: registryToData(new Map()), next: null, nextApply: null };
    const launch = await submitParts(
      launchParts({ script: settings, seedUtxo: settingsSeed, datum: settingsDatum, applyAuth: governance(), networkId: NET }),
      governor,
    );
    settingsUtxo = await outputAt(launch, settingsScriptAddress(settings, NET));

    meterUtxo = await findMeter(await submitParts(initMeterParts(v, meterSeed, NET), keeper));
    // The delivery logic runs as a withdraw-0, so its reward account must exist.
    await submitParts(registerWithdrawalScript(v.delivery), keeper);
  }, 600_000);

  it("settles three matured payouts into the vault", async () => {
    const [registrySeed] = await utxosOf(governor);
    const committee = { signature: governor.keyHash };
    const year = 365 * 24 * 3600 * 1000;
    t = treasuryScripts({
      registrySeed: registrySeed.input,
      reorganize: committee, sweep: committee, fund: committee, disburse: committee,
      pause: committee, resume: committee, modify: committee,
      expiration: (await chainNow()) + year,
      payoutUpperbound: (await chainNow()) + year,
    });
    const deploy = builder()
      .txIn(registrySeed.input.txHash, registrySeed.input.outputIndex, registrySeed.output.amount, registrySeed.output.address)
      .mintPlutusScriptV3().mint("1", t.registry.hash, REGISTRY_NAME).mintingScript(t.registry.code).mintRedeemerValue(unit, "JSON")
      .txOut(t.registryAddress(NET), [{ unit: "lovelace", quantity: "3000000" }, { unit: t.registry.hash + REGISTRY_NAME, quantity: "1" }])
      .txOutInlineDatumValue(registryDatum(t.treasury.hash, t.vendor.hash), "JSON")
      // Stands in for the governance treasury withdrawal (see the header note).
      .txOut(t.treasuryAddress(NET), [{ unit: "lovelace", quantity: "500000000" }])
      .txOutDatumHashValue(unit, "JSON");
    const deployed = await submit(deploy, governor);
    const registry = await outputAt(deployed, t.registryAddress(NET));

    const [seed] = await utxosOf(company);
    r = receivableScript({
      vendorScript: t.vendor.hash,
      owner: company.keyHash,
      seed: seed.input,
      settlement: v.address(NET),
      // Example rate for the devnet run only (1%); the real one is a business decision.
      fee: { address: governor.address, bps: 100 },
    });
    await submit((() => { const tb = builder(); registerGuard(tb, r, NET); return tb; })(), keeper);

    const now = await chainNow();
    payouts = [40_000, 41_000, 42_000].map((d) => ({ maturation: now + d, lovelace: 100_000_000n }));
    const fundTx = builder();
    fund(fundTx, {
      treasury: t, receivable: r, owner: company.keyHash, registry,
      treasuryUtxo: await outputAt(deployed, t.treasuryAddress(NET)),
      payouts, networkId: NET, invalidHereafter: slotAt(now + 120_000),
    });
    fundTx.requiredSignerHash(governor.keyHash);
    const vendorUtxo = await outputAt(await submit(fundTx, governor, [governor, company]), t.vendorAddress(NET));

    const issueTx = builder();
    issue(issueTx, { receivable: r, seed: (await utxosOf(company)).find((u) => u.input.txHash === seed.input.txHash && u.input.outputIndex === seed.input.outputIndex)!, vendorUtxo, payouts, to: investor.address });
    await submit(issueTx, company);

    while ((await chainNow()) <= payouts[2].maturation + 2_000) await sleep(2_000);
    const settledAt = await chainNow();
    const settleTx = builder();
    settle(settleTx, { treasury: t, receivable: r, registry, vendorUtxo, payouts, networkId: NET, nowMs: settledAt, invalidBefore: slotAt(settledAt) - 1 });
    const settled = await submit(settleTx, keeper);
    settlements = (await provider.fetchUTxOs(settled)).filter((u) => u.output.address === v.address(NET));
    expect(settlements.map(lovelaceOf)).toEqual([99_000_000n, 99_000_000n, 99_000_000n]);
  }, 300_000);

  it("lets the holder exit the first payout by burning its claim, with no logic registered", async () => {
    const before = await balanceOf(investor);
    const claims = await holding(0);
    await submitParts([spend.pubKey({ utxo: claims }), exitParts({ v, claims: r, claimUnit: claimUnit(0), settlements: [settlementOf(0)] })], investor);
    expect((await balanceOf(investor)) - before).toBeGreaterThan(98_000_000n);
  }, 120_000);

  it("refuses a delivery the registry does not name", async () => {
    const now = slotStart(await chainNow());
    const parts = deliverParts({
      v, settingsUtxo, settlement: settlementOf(1), holding: await holding(1),
      meterUtxo, meter: meterOf(meterUtxo), nowMs: now, skipRegistryCheck: true,
    });
    const why = await rejected(() => submitParts(parts, keeper));
    expect(why).toMatch(/script|evaluation|failed/i);
  }, 120_000);

  it("upgrades the vault's logic to delivery through the settings registry", async () => {
    const next = new Map([[v.vault.hash, v.delivery.hash]]);
    const validFrom = await chainNow();
    const proposed = await submitParts(
      registryProposeParts({
        script: settings, settingsUtxo, datum: settingsDatum, validFrom, ttlMs: PROPOSE_TTL,
        proposeAuth: governance(), applyDelay: APPLY_DELAY, registry: next,
      }),
      governor,
    );
    const { nextApply } = proposalTiming({ validFrom, applyDelay: APPLY_DELAY, ttlMs: PROPOSE_TTL });
    const proposedDatum: SettingsDatum = { current: settingsDatum.current, next: registryToData(next), nextApply };
    while ((await chainNow()) < nextApply + 1_100) await sleep(1_000);
    const applied = await submitParts(
      registryApplyParts({
        script: settings, settingsUtxo: await outputAt(proposed, settingsScriptAddress(settings, NET)),
        datum: proposedDatum, validFrom: await chainNow(), applyAuth: governance(),
      }),
      governor,
    );
    settingsUtxo = await outputAt(applied, settingsScriptAddress(settings, NET));
    settingsDatum = { current: registryToData(next), next: null, nextApply: null };
  }, 180_000);

  it("delivers the second payout to the holder's wallet without the holder signing", async () => {
    const before = await balanceOf(investor);
    const now = slotStart(await chainNow());
    const parts = deliverParts({
      v, settingsUtxo, settlement: settlementOf(1), holding: await holding(1), meterUtxo, meter: meterOf(meterUtxo), nowMs: now,
    });
    const hash = await submitParts(parts, keeper);
    expect((await balanceOf(investor)) - before).toBe(99_000_000n);
    meterUtxo = await findMeter(hash);
    expect(meterOf(meterUtxo)).toEqual({ windowStart: now, spent: 99_000_000n });
  }, 120_000);

  it("refuses to deliver the third payout past the window's cap", async () => {
    const now = slotStart(await chainNow());
    const meter = meterOf(meterUtxo);
    const base = { v, settingsUtxo, settlement: settlementOf(2), holding: await holding(2), meterUtxo, meter, nowMs: now };
    // The builder refuses first, with the room left in the window...
    expect(() => deliverParts(base)).toThrow(/cap allows 51000000 more lovelace/);
    // ...and the vault itself refuses the transaction built anyway.
    const why = await rejected(() => submitParts(deliverParts({ ...base, skipCapCheck: true }), keeper));
    expect(why).toMatch(/script|evaluation|failed/i);
  }, 120_000);

  it("still lets the holder exit the third payout, whatever the cap", async () => {
    const before = await balanceOf(investor);
    const claims = await holding(2);
    await submitParts([spend.pubKey({ utxo: claims }), exitParts({ v, claims: r, claimUnit: claimUnit(2), settlements: [settlementOf(2)] })], investor);
    expect((await balanceOf(investor)) - before).toBeGreaterThan(98_000_000n);
    const left = (await utxosOf(investor)).flatMap((u) => u.output.amount).filter((a) => a.unit === claimUnit(2));
    expect(left).toHaveLength(0);
  }, 120_000);
});
