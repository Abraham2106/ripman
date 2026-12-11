// Deploy Ripman's shared infrastructure to a network, one idempotent step at
// a time, recording every choice and transaction in a state file:
//
//   1. launch   a ContractsLibrary settings instance (empty registry)
//   2. meter    mint the claim vault's meter into the vault
//   3. register the delivery logic's stake credential (it runs as a withdraw-0)
//   4. propose  registry { vault -> delivery } on the settings instance
//   5. apply    it, once the settings timelock has passed
//   6. treasury a demo instance of Intersect's treasury contracts (see below)
//
// FAKE on purpose, step 6: on mainnet the treasury is Intersect's, and its
// funds come from a governance treasury withdrawal. Preprod has no Intersect
// treasury to draw on, so the deployment launches its own instance of the
// same audited validators, holding test ada the deployer locks there. Its fund
// permission is open (an empty AllOf), so any vendor can open a contract
// against it and try the whole flow; every other permission is the deployer's
// key. Everything after the Fund runs exactly as it would against Intersect.
//
// The milestone receivable is not deployed here: it is parameterized per
// vendor contract, so each vendor's instance is made when its contract is
// funded. The claim offer has no parameters, so its address only needs
// computing.
//
// A step whose transaction is already on chain is skipped, so re-running
// after an interruption continues where it stopped. A dry run builds every
// pending step (running the scripts locally) on top of the previous ones and
// submits nothing.

import {
  launchParts,
  proposalTiming,
  readRegistry,
  registerWithdrawalScript,
  registryApplyParts,
  registryProposeParts,
  registryToData,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScript,
  settingsScriptAddress,
} from "@contracts-library/meshjs";
import {
  type BuiltTxData,
  deserializeAddress,
  type MeshWallet,
  type PartsInput,
  resolveScriptHash,
  toMeshUtxo,
  type UTxO,
  utxosAfter,
} from "@meshsdk/core";

import { type Chain, landed, lovelaceOf, signSubmitWait } from "../chain.js";
import { offerScript } from "../offer/index.js";
import { treasuryScripts } from "../receivable/index.js";
import { demoTreasuryParams, demoTreasuryParts } from "./treasury.js";
import { initMeterParts, type Limit, type Vault, vaultScripts } from "../vault/index.js";

type Ref = { txHash: string; outputIndex: number };
const STEPS = ["launch", "meter", "register", "propose", "apply", "treasury"] as const;
export type Step = (typeof STEPS)[number];

export type DeployConfig = {
  /** Forward-path cap of the vault, lovelace per window. */
  cap: bigint;
  /** Window of the cap, ms. */
  window: number;
  /** Settings timelock between proposing and applying a registry change, ms. */
  applyDelay: number;
  /** Validity window of the propose transaction, ms. */
  proposeTtl: number;
  /** Test ada locked in the demo treasury, lovelace. */
  treasuryLovelace: bigint;
  /** Platform fee charged when a payout settles, basis points. A placeholder. */
  feeBps: number;
};

/** How long the demo treasury and its payouts stay valid. */
export const TREASURY_LIFETIME_MS = 365 * 24 * 3600 * 1000;

/** The state file: everything needed to resume, and the published addresses. */
export type Deployment = {
  network: string;
  deployer: string;
  config: { cap: string; window: number; applyDelay: number; proposeTtl: number; treasuryLovelace: string; feeBps: number };
  seeds: { settings?: Ref; meter?: Ref; treasury?: Ref };
  /** The demo treasury's parameters, fixed when its step first runs. */
  treasury?: { expiration: number; payoutUpperbound: number };
  txs: Partial<Record<Step, string>>;
  /** When the proposed registry change may be applied, POSIX ms. */
  nextApply?: number;
  scripts?: {
    settings: { policyId: string; address: string };
    claimVault: { scriptHash: string; address: string };
    vaultMeter: { policyId: string; unit: string };
    vaultDelivery: { scriptHash: string; rewardAddress: string };
    claimOffer: { scriptHash: string; address: string };
    treasury?: {
      registryPolicy: string;
      registryAddress: string;
      treasuryHash: string;
      treasuryAddress: string;
      vendorHash: string;
      vendorAddress: string;
    };
  };
  /** Who receives the platform fee, and how much it is. */
  fee?: { address: string; bps: number };
};

export type Signer = Pick<MeshWallet, "signTx" | "getChangeAddress">;

export function newDeployment(network: string, deployer: string, c: DeployConfig): Deployment {
  return {
    network,
    deployer,
    config: {
      cap: c.cap.toString(), window: c.window, applyDelay: c.applyDelay, proposeTtl: c.proposeTtl,
      treasuryLovelace: c.treasuryLovelace.toString(), feeBps: c.feeBps,
    },
    seeds: {},
    txs: {},
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sameRef = (u: UTxO, r: Ref) => u.input.txHash === r.txHash && u.input.outputIndex === r.outputIndex;
const pureAda = (u: UTxO) => u.output.amount.length === 1;

/** What the deployer's wallet must hold: outputs, a stake deposit and fees, with room to spare. */
export const DEPLOY_NEEDS_LOVELACE = 20_000_000n;
export const deployNeeds = (d: Deployment) => DEPLOY_NEEDS_LOVELACE + BigInt(d.config.treasuryLovelace);

export type DeployOptions = {
  dryRun?: boolean;
  /** Called after every change to the deployment, so the caller can save it. */
  save?: (d: Deployment) => void | Promise<void>;
  log?: (line: string) => void;
};

/**
 * Run (or, with `dryRun`, build) every pending step. Returns the deployment
 * with the steps done. A dry run saves nothing; what it returns shows the
 * addresses the deployment would have, and records no transaction.
 */
export async function deploy(chain: Chain, signer: Signer, input: Deployment, o: DeployOptions = {}): Promise<Deployment> {
  const log = o.log ?? (() => {});
  const d: Deployment = structuredClone(input);
  const deployer = await signer.getChangeAddress();
  if (deployer !== d.deployer) throw new Error(`the state file was made by ${d.deployer}, but the wallet is ${deployer}`);
  const save = async () => {
    if (!o.dryRun) await o.save?.(d);
  };

  // In a dry run nothing lands, so each step is built on top of the previous
  // ones: their outputs stand in for what the chain would hold.
  const built: BuiltTxData[] = [];
  let walletUtxos = await chain.provider.fetchAddressUTxOs(deployer);
  const done = async (step: Step) => d.txs[step] !== undefined && (await landed(chain, d.txs[step]!));

  const run = async (step: Step, parts: PartsInput): Promise<BuiltTxData> => {
    const tx = await chain.builder.build(parts, {
      payer: { changeAddress: deployer, utxos: walletUtxos },
      ...(built.length > 0 ? { after: built } : {}),
    });
    if (o.dryRun) {
      built.push(tx);
      walletUtxos = utxosAfter(walletUtxos, tx).map((u) => toMeshUtxo(u));
      log(`  ${step}: built, fee ${Number(tx.fee) / 1e6} ada (not submitted)`);
      return tx;
    }
    const hash = await signSubmitWait(chain, tx.tx, [signer]);
    d.txs[step] = hash;
    await save();
    walletUtxos = await chain.provider.fetchAddressUTxOs(deployer);
    log(`  ${step}: ${hash}`);
    return tx;
  };
  const outputsOf = (tx: BuiltTxData): UTxO[] => tx.outputs.map((u) => toMeshUtxo(u));

  // ---- seeds and scripts. The settings seed is picked once and recorded:
  // every script below depends on it.
  const freeSeed = (exclude?: Ref) => {
    const u = walletUtxos.find((x) => pureAda(x) && lovelaceOf(x) >= 2_000_000n && !(exclude && sameRef(x, exclude)));
    if (!u) throw new Error("the deployer wallet has no plain-ada UTxO to use as a seed");
    return u.input;
  };
  d.seeds.settings ??= freeSeed();
  const authKey = { kind: "key" as const, hash: deserializeAddress(deployer).pubKeyHash };
  const settings = settingsScript({
    seedUtxo: d.seeds.settings,
    proposeAuth: authKey,
    applyAuth: authKey,
    applyDelay: d.config.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  });
  const settingsPolicy = resolveScriptHash(settings.code, "V3");
  const settingsAddress = settingsScriptAddress(settings, chain.networkId);
  const settingsUnit = settingsPolicy + SETTINGS_TOKEN_NAME;
  const findSettings = async () =>
    (await chain.provider.fetchAddressUTxOs(settingsAddress)).find((u) => u.output.amount.some((a) => a.unit === settingsUnit));

  // ---- 1. launch
  let settingsUtxo: UTxO | undefined;
  if (await done("launch")) {
    settingsUtxo = await findSettings();
    if (!settingsUtxo) throw new Error("the settings instance was launched but its UTxO is gone (closed?)");
    log("  launch: already on chain");
  } else {
    const seed = walletUtxos.find((u) => sameRef(u, d.seeds.settings!));
    if (!seed) {
      throw new Error("the recorded settings seed is spent and the instance was never launched: delete the state file to start a fresh deployment");
    }
    const datum: SettingsDatum = { current: registryToData(new Map()), next: null, nextApply: null };
    const tx = await run("launch", launchParts({ script: settings, seedUtxo: seed, datum, applyAuth: authKey, networkId: chain.networkId }));
    settingsUtxo = o.dryRun ? outputsOf(tx).find((u) => u.output.address === settingsAddress) : await findSettings();
  }

  // ---- 2. meter. Its seed can still change until the meter is minted.
  const limit: Limit = { cap: BigInt(d.config.cap), window: d.config.window };
  const vaultOf = (seed: Ref): Vault =>
    vaultScripts({ settingsPolicy, settingsTokenName: SETTINGS_TOKEN_NAME, meterSeed: seed, limit });
  let v: Vault;
  if (await done("meter")) {
    v = vaultOf(d.seeds.meter!);
    log("  meter: already on chain");
  } else {
    const recorded = d.seeds.meter && walletUtxos.find((u) => sameRef(u, d.seeds.meter!));
    const seedRef = recorded ? recorded.input : freeSeed();
    if (!o.dryRun) d.seeds.meter = seedRef;
    v = vaultOf(seedRef);
    await run("meter", initMeterParts(v, walletUtxos.find((u) => sameRef(u, seedRef))!, chain.networkId));
  }
  const offer = offerScript();
  d.scripts = {
    settings: { policyId: settingsPolicy, address: settingsAddress },
    claimVault: { scriptHash: v.vault.hash, address: v.address(chain.networkId) },
    vaultMeter: { policyId: v.meter.hash, unit: v.meterUnit },
    vaultDelivery: { scriptHash: v.delivery.hash, rewardAddress: v.deliveryRewardAddress(chain.networkId) },
    claimOffer: { scriptHash: offer.hash, address: offer.address(chain.networkId) },
  };
  await save();

  // ---- 3. register the delivery logic's reward account
  if (await done("register")) log("  register: already on chain");
  else await run("register", [registerWithdrawalScript(v.delivery)]);

  // ---- 4 and 5. point the vault at the delivery logic
  const pointVault = async () => {
    const wanted = new Map([[v.vault.hash, v.delivery.hash]]);
    const applied = settingsUtxo !== undefined && readRegistry(settingsUtxo).get(v.vault.hash) === v.delivery.hash;
    if (applied) {
      log("  propose: already on chain");
      log("  apply: already on chain");
      return;
    }
    if (!settingsUtxo) throw new Error("no settings UTxO to propose on");
    const current = { current: registryToData(readRegistry(settingsUtxo)), next: null, nextApply: null };
    let proposedUtxo: UTxO | undefined;
    let nextApply: number;
    if ((await done("propose")) && settingsUtxo.input.txHash === d.txs.propose) {
      proposedUtxo = settingsUtxo;
      nextApply = d.nextApply!;
      log("  propose: already on chain");
    } else {
      const validFrom = await chain.now();
      nextApply = proposalTiming({ validFrom, applyDelay: d.config.applyDelay, ttlMs: d.config.proposeTtl }).nextApply;
      if (!o.dryRun) d.nextApply = nextApply;
      const tx = await run(
        "propose",
        registryProposeParts({
          script: settings, settingsUtxo, datum: current, validFrom, ttlMs: d.config.proposeTtl,
          proposeAuth: authKey, applyDelay: d.config.applyDelay, registry: wanted,
        }),
      );
      proposedUtxo = o.dryRun ? outputsOf(tx).find((u) => u.output.address === settingsAddress) : await findSettings();
    }

    const proposed: SettingsDatum = { current: current.current, next: registryToData(wanted), nextApply };
    if (o.dryRun) {
      // Built as if the timelock had passed: valid from next_apply.
      await run("apply", registryApplyParts({ script: settings, settingsUtxo: proposedUtxo!, datum: proposed, validFrom: nextApply, applyAuth: authKey }));
      return;
    }
    for (let now = await chain.now(); now < nextApply + 1_000; now = await chain.now()) {
      log(`  apply: waiting ${Math.ceil((nextApply + 1_000 - now) / 1000)} s for the settings timelock`);
      await sleep(Math.min(10_000, nextApply + 1_000 - now));
    }
    await run("apply", registryApplyParts({ script: settings, settingsUtxo: proposedUtxo!, datum: proposed, validFrom: await chain.now(), applyAuth: authKey }));
  };
  await pointVault();

  // ---- 6. the demo treasury (FAKE: see the header)
  const deployerKey = deserializeAddress(deployer).pubKeyHash;
  const treasurySeed = d.seeds.treasury ?? freeSeed();
  const now = await chain.now();
  const times = d.treasury ?? { expiration: now + TREASURY_LIFETIME_MS, payoutUpperbound: now + TREASURY_LIFETIME_MS };
  if (!o.dryRun) {
    d.seeds.treasury = treasurySeed;
    d.treasury = times;
  }
  const t = treasuryScripts(demoTreasuryParams(deployerKey, treasurySeed, times));
  d.scripts!.treasury = {
    registryPolicy: t.registry.hash,
    registryAddress: t.registryAddress(chain.networkId),
    treasuryHash: t.treasury.hash,
    treasuryAddress: t.treasuryAddress(chain.networkId),
    vendorHash: t.vendor.hash,
    vendorAddress: t.vendorAddress(chain.networkId),
  };
  d.fee = { address: deployer, bps: d.config.feeBps };
  await save();
  if (await done("treasury")) log("  treasury: already on chain");
  else {
    const seed = walletUtxos.find((u) => sameRef(u, treasurySeed));
    if (!seed) throw new Error("the recorded treasury seed is spent and the treasury was never deployed: delete the state file to start a fresh deployment");
    await run("treasury", demoTreasuryParts(t, seed, BigInt(d.config.treasuryLovelace), chain.networkId));
  }
  return d;
}

export { STEPS };
