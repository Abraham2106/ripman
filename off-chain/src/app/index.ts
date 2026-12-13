// Ripman, the app: every action a vendor, an investor or a keeper takes, and
// every read the screens need, over one deployment (deployments/<network>.json).
//
// It takes a wallet with the CIP-30 shape Mesh gives both a browser wallet
// (`BrowserWallet`) and a key in memory (`MeshWallet`), so the browser runs the
// same code as the devnet test. Nothing here touches Node or the file system.
//
// Discovery: a receivable's script depends on its owner and seed, which the
// chain does not show on its own. Every transaction this app makes that creates
// a vendor contract or a settlement output carries them as metadata under
// RIPMAN_LABEL, so anyone can rebuild the script from the chain.

import {
  deserializeAddress,
  deserializeDatum,
  type IEvaluator,
  type IFetcher,
  type ISubmitter,
  MeshTxBuilder,
  type PartsInput,
  serializeAddressObj,
  type TxBuilder,
  type UTxO,
} from "@meshsdk/core";
import { SETTINGS_TOKEN_NAME } from "@contracts-library/meshjs";

import { submitOnce, SubmissionError, within } from "./submission.js";
export { SubmissionError } from "./submission.js";
import { Claims, ClaimError, type Inspection } from "./claims.js";
export { quoteClaim, marketTotals, type MarketAmounts } from "./quote.js";
export type { Ref } from "./decision.js";
export { Claims, ClaimError, type Inspection, type ClaimState, type BlockReason } from "./claims.js";
import type { Deployment } from "../deploy/deploy.js";
import { demoTreasuryParams } from "../deploy/treasury.js";
import * as offerLib from "../offer/index.js";
import {
  claimName,
  fund,
  REGISTRY_NAME,
  issue,
  maturedAt,
  parseVendorDatum,
  type Payout,
  type Receivable,
  receivableScript,
  registerGuard,
  settle,
  treasuryScripts,
  type TreasuryScripts,
} from "../receivable/index.js";
import { deliverParts, exitParts, parseMeter, type Vault, vaultScripts } from "../vault/index.js";

/** Transaction metadata label under which the app records a receivable's owner and seed. */
export const RIPMAN_LABEL = 8021;

/** What the app needs from a wallet. Mesh's `BrowserWallet` and `MeshWallet` both fit. */
export type Wallet = {
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<UTxO[]>;
  getCollateral(): Promise<UTxO[]>;
  signTx(tx: string, partialSign?: boolean): Promise<string>;
};

/** A chain provider that can also answer raw Blockfrost-style GETs. */
export type Provider = IFetcher & ISubmitter & { get(path: string): Promise<unknown> };

/** The network the app talks to. */
export type Net = {
  /** Distinguishes public test networks and local networks sharing network ID 0. */
  name?: string;
  networkId: 0 | 1;
  provider: Provider;
  /** Runs scripts while building; leave out to use the provider's own. */
  evaluator?: IEvaluator;
  /** Chain time, POSIX ms. */
  now(): Promise<number>;
  /** The slot that contains `ms`. */
  slotAt(ms: number): number;
  /** A parts-based builder for this network (the vault's builders use parts). */
  parts(): TxBuilder;
};

import type { Ref } from "./decision.js";

/** A receivable's own parameters, as recorded in metadata. */
export type ReceivableRecord = { owner: string; seed: Ref };

/** A milestone of an open advance. */
export type Milestone = Payout & {
  claimUnit: string;
  /** `waiting`: not matured yet; `matured`: can be settled now. */
  state: "waiting" | "matured";
};

/** A vendor contract of the treasury whose vendor is a Ripman receivable. */
export type Advance = {
  utxo: UTxO;
  receivable: Receivable;
  record: ReceivableRecord;
  milestones: Milestone[];
  /** Lovelace still held for the milestones. */
  held: bigint;
};

/** A claim for sale at the claim offer. */
export type Listing = { inspection?: Inspection; utxo: UTxO; unit: string; seller: string; price: bigint };

/** A matured payout waiting in the claim vault for its claim. */
export type Settlement = { utxo: UTxO; policy: string; claim: string; unit: string; lovelace: bigint };

const lovelaceOf = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const inlineDatum = (u: UTxO): unknown => {
  try { return u.output.plutusData ? deserializeDatum(u.output.plutusData) : undefined; }
  catch { return undefined; }
};

export type TxProgress =
  | { phase: "signature" | "submitting" }
  | { phase: "submitted" | "indexed" | "synced"; hash: string };

export class Ripman {
  /** Optional UI observer for a single interactive session. */
  onTransaction?: (event: TxProgress) => void;

  private notify(event: TxProgress) {
    try { this.onTransaction?.(event); } catch { /* A view must never interrupt a submission. */ }
  }

  readonly claims = new Claims(this);
  readonly treasury: TreasuryScripts;
  readonly vault: Vault;
  readonly offer: offerLib.Offer;
  private readonly records = new Map<string, ReceivableRecord>();

  constructor(
    readonly net: Net,
    readonly deployment: Deployment,
  ) {
    const d = deployment;
    if ((net.name && d.network !== net.name) || (d.network === "mainnet") !== (net.networkId === 1)) {
      throw new Error("Deployment network mismatch");
    }
    if (!d.scripts?.treasury || !d.seeds.treasury || !d.treasury || !d.seeds.meter || !d.fee) {
      throw new Error(`the ${d.network} deployment is not complete: run \`just deploy ${d.network}\``);
    }
    this.treasury = treasuryScripts(demoTreasuryParams(deserializeAddress(d.deployer).pubKeyHash, d.seeds.treasury, d.treasury));
    if (this.treasury.vendor.hash !== d.scripts.treasury.vendorHash) {
      throw new Error("the deployment file does not match the scripts this app builds (rebuild the on-chain code?)");
    }
    this.vault = vaultScripts({
      settingsPolicy: d.scripts.settings.policyId,
      settingsTokenName: SETTINGS_TOKEN_NAME,
      meterSeed: d.seeds.meter,
      limit: { cap: BigInt(d.config.cap), window: d.config.window },
    });
    this.offer = offerLib.offerScript();
    const s = d.scripts, n = net.networkId;
    if (d.fee.address !== d.deployer || d.fee.bps !== d.config.feeBps ||
        !Number.isSafeInteger(d.fee.bps) || d.fee.bps < 0 || d.fee.bps >= 10000 ||
        s.treasury!.treasuryHash !== this.treasury.treasury.hash ||
        s.treasury!.treasuryAddress !== this.treasury.treasuryAddress(n) ||
        s.treasury!.vendorAddress !== this.treasury.vendorAddress(n) ||
        s.treasury!.registryPolicy !== this.treasury.registry.hash ||
        s.treasury!.registryAddress !== this.treasury.registryAddress(n) ||
        s.claimVault.scriptHash !== this.vault.vault.hash || s.claimVault.address !== this.vault.address(n) ||
        s.vaultMeter.unit !== this.vault.meterUnit || s.vaultMeter.policyId !== this.vault.meter.hash ||
        s.vaultDelivery.scriptHash !== this.vault.delivery.hash ||
        s.vaultDelivery.rewardAddress !== this.vault.deliveryRewardAddress(n) ||
        s.claimOffer.scriptHash !== this.offer.hash || s.claimOffer.address !== this.offer.address(n)) {
      throw new Error("Deployment scripts or fee do not match the demo configuration");
    }
  }

  /** The receivable of one vendor, settling into the vault, charging the deployment's fee. */
  receivable(r: ReceivableRecord): Receivable {
    return receivableScript({
      vendorScript: this.treasury.vendor.hash,
      owner: r.owner,
      seed: r.seed,
      settlement: this.vault.address(this.net.networkId),
      fee: this.deployment.fee!,
    });
  }

  // ------------------------------------------------------------------ reads

  /** The receivable record a transaction carries, if it carries one. */
  async recordOf(txHash: string): Promise<ReceivableRecord | undefined> {
    let rows: unknown;
    try {
      rows = await this.net.provider.get(`txs/${txHash}/metadata`);
    } catch {
      return undefined;
    }
    for (const row of (rows as { label: string; json_metadata: Record<string, unknown> }[]) ?? []) {
      if (String(row.label) !== String(RIPMAN_LABEL)) continue;
      const m = row.json_metadata as { owner?: string; seed?: string; ix?: number };
      if (m && typeof m.owner === "string" && /^[a-f0-9]{56}$/.test(m.owner) &&
          typeof m.seed === "string" && /^[a-f0-9]{64}$/.test(m.seed) &&
          typeof m.ix === "number" && Number.isSafeInteger(m.ix) && m.ix >= 0 && m.ix <= 65535) {
        return { owner: m.owner, seed: { txHash: m.seed, outputIndex: m.ix } };
      }
    }
    return undefined;
  }

  private async record(policy: string, txHash: string): Promise<ReceivableRecord | undefined> {
    const known = this.records.get(policy);
    if (known) return known;
    const r = await this.recordOf(txHash);
    if (r && this.receivable(r).hash === policy) {
      this.records.set(policy, r);
      return r;
    }
    return undefined;
  }

  /** Open advances: the demo treasury's vendor contracts whose vendor is a Ripman receivable. */
  async advances(): Promise<Advance[]> {
    const now = await this.net.now();
    const out: Advance[] = [];
    for (const utxo of await this.net.provider.fetchAddressUTxOs(this.treasury.vendorAddress(this.net.networkId))) {
      const datum = inlineDatum(utxo);
      if (!datum) continue;
      let parsed: ReturnType<typeof parseVendorDatum>;
      try {
        parsed = parseVendorDatum(datum);
      } catch {
        continue;
      }
      const vendor = parsed.vendor as { constructor?: number | bigint; fields?: { bytes: string }[] };
      if (Number(vendor.constructor) !== 6 || !vendor.fields?.[0]?.bytes) continue;
      const policy = vendor.fields[0].bytes;
      const record = await this.record(policy, utxo.input.txHash);
      if (!record) continue;
      const receivable = this.receivable(record);
      const matured = new Set(maturedAt(parsed.payouts, now));
      out.push({
        utxo,
        receivable,
        record,
        held: lovelaceOf(utxo),
        milestones: parsed.payouts.map((p) => ({
          ...p,
          claimUnit: policy + claimName(p.maturation),
          state: matured.has(p) ? "matured" : "waiting",
        })),
      });
    }
    return out.sort((a, b) => a.milestones[0].maturation - b.milestones[0].maturation);
  }

  /** Claims for sale. */
  async listings(): Promise<Listing[]> {
    const out: Listing[] = [];
    for (const utxo of await this.net.provider.fetchAddressUTxOs(this.offer.address(this.net.networkId))) {
      const d = inlineDatum(utxo) as { fields?: [unknown, { int: number | bigint }] } | undefined;
      const token = utxo.output.amount.find((a) => a.unit !== "lovelace");
      if (!d?.fields || !token) continue;
      try {
        const seller = serializeAddressObj(d.fields[0] as Parameters<typeof serializeAddressObj>[0], this.net.networkId);
        out.push({ utxo, unit: token.unit, seller, price: BigInt(d.fields[1].int) });
      } catch {
        continue;
      }
    }
    return out;
  }

  /** Matured payouts waiting in the vault. */
  async settlements(): Promise<Settlement[]> {
    const out: Settlement[] = [];
    for (const utxo of await this.net.provider.fetchAddressUTxOs(this.vault.address(this.net.networkId))) {
      const d = inlineDatum(utxo) as { fields?: { bytes: string }[] } | undefined;
      if (!d?.fields || d.fields.length !== 2 || !d.fields[0]?.bytes || !d.fields[1]?.bytes) continue;
      const [policy, claim] = [d.fields[0].bytes, d.fields[1].bytes];
      out.push({ utxo, policy, claim, unit: policy + claim, lovelace: lovelaceOf(utxo) });
    }
    return out;
  }

  /** Claim tokens (of any receivable this app can see) the wallet holds. */
  /** The address holding `unit`, when exactly one does. */
  async holderOf(unit: string): Promise<string | undefined> {
    const holders = (await this.net.provider.fetchAssetAddresses(unit)).filter((h) => BigInt(h.quantity) > 0n);
    if (holders.length === 1) return holders[0]!.address;
    if (holders.length > 1) return undefined;
    // Some indexers (Yaci Store) leave the holder list empty: follow the
    // asset's latest transaction to the output that carries it, and check
    // that output is still unspent.
    const txs = (await this.net.provider.get(`assets/${unit}/transactions?order=desc&count=1`).catch(() => [])) as { tx_hash?: string }[];
    const hash = txs[0]?.tx_hash;
    if (!hash) return undefined;
    const out = (await this.net.provider.fetchUTxOs(hash)).find((u) => u.output.amount.some((a) => a.unit === unit));
    if (!out) return undefined;
    const live = await this.net.provider.fetchAddressUTxOs(out.output.address);
    return live.some((u) => u.input.txHash === hash && u.input.outputIndex === out.input.outputIndex) ? out.output.address : undefined;
  }

  async claimsIn(wallet: Wallet): Promise<string[]> {
    const policies = new Set([
      ...(await this.advances()).map((a) => a.receivable.hash),
      ...(await this.settlements()).map((s) => s.policy),
    ]);
    const units = new Set<string>();
    for (const u of await wallet.getUtxos()) {
      for (const a of u.output.amount) if (policies.has(a.unit.slice(0, 56))) units.add(a.unit);
    }
    return [...units];
  }

  // ---------------------------------------------------------------- actions

  /**
   * A vendor opens an advance: registers its receivable's guard, opens a
   * vendor contract with `payouts` from the demo treasury (FAKE: on mainnet,
   * Intersect's oversight funds the contract), and issues one claim per
   * payout to itself. Three signatures, plus one when a single output must be split.
   */
  async openAdvance(wallet: Wallet, payouts: Payout[], progress: (step: string, index: number, total: number) => void = () => {}): Promise<Advance> {
    const address = await wallet.getChangeAddress();
    const owner = deserializeAddress(address).pubKeyHash;
    let utxos = await wallet.getUtxos();
    // A wallet fresh from a faucet holds one UTxO. The largest plain-ada one is
    // kept for collateral, so split off a small output to issue the claims from.
    const plain = utxos.filter((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 2_000_000n);
    const splitNeeded = plain.length === 1 && lovelaceOf(plain[0]!) >= 12_000_000n;
    const total = splitNeeded ? 4 : 3;
    if (splitNeeded) {
      progress("splitting off an ada output to issue the claims from", 1, total);
      const split = this.builder();
      split.txOut(address, [{ unit: "lovelace", quantity: "5000000" }]).changeAddress(address).selectUtxosFrom(utxos);
      await this.signSubmitWait(wallet, await split.complete());
      utxos = await wallet.getUtxos();
    }
    const seedUtxo = utxos.find((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 2_000_000n && !this.isCollateral(u, utxos));
    if (!seedUtxo) throw new Error("the wallet needs one more plain-ada UTxO (2 ada or more) to issue claims from");
    const record: ReceivableRecord = { owner, seed: seedUtxo.input };
    const receivable = this.receivable(record);
    const keepSeed = (u: UTxO) => !(u.input.txHash === seedUtxo.input.txHash && u.input.outputIndex === seedUtxo.input.outputIndex);

    progress("registering the receivable", total - 2, total);
    const guard = this.builder();
    registerGuard(guard, receivable, this.net.networkId);
    await this.complete(wallet, guard, keepSeed);

    progress("opening the vendor contract", total - 1, total);
    const registry = await this.registryUtxo();
    const treasuryUtxo = await this.treasuryUtxoFor(payouts);
    const now = await this.net.now();
    const tb = this.builder();
    fund(tb, {
      treasury: this.treasury, receivable, owner, registry, treasuryUtxo, payouts,
      networkId: this.net.networkId,
      invalidHereafter: this.net.slotAt(now + 5 * 60_000),
    });
    tb.metadataValue(RIPMAN_LABEL, this.metadata(record));
    const fundHash = await this.complete(wallet, tb, keepSeed);
    const vendorUtxo = await this.outputAt(fundHash, this.treasury.vendorAddress(this.net.networkId));

    progress("issuing the claims", total, total);
    const seed = (await wallet.getUtxos()).find((u) => !keepSeed(u));
    if (!seed) throw new Error("the issue seed was spent before the claims were issued");
    const it = this.builder();
    issue(it, { receivable, seed, vendorUtxo, payouts, to: address });
    await this.complete(wallet, it);
    this.records.set(receivable.hash, record);
    const advance = (await this.advances()).find((a) => a.receivable.hash === receivable.hash);
    if (!advance) throw new Error("the vendor contract was opened but cannot be found");
    return advance;
  }

  /** Put one claim up for sale at `price` lovelace. */
  async list(wallet: Wallet, unit: string, price: bigint): Promise<string> {
    if (price <= 0n) throw new RangeError("A listing needs a positive price");
    const inspection = await this.claims.inspect(unit);
    if (inspection.reason !== "notListed") throw new ClaimError(inspection.reason ?? "changed");
    if (!(await wallet.getUtxos()).some(u => u.output.amount.some(a => a.unit === unit && a.quantity === "1"))) {
      throw new ClaimError("changed");
    }
    const tb = this.builder();
    offerLib.list(tb, { offer: this.offer, unit, seller: await wallet.getChangeAddress(), price, networkId: this.net.networkId });
    return this.complete(wallet, tb);
  }

  /** Buy a listed claim: the seller gets the price, the claim goes to the wallet. */
  async buy(wallet: Wallet, l: Listing): Promise<string> {
    const live = await this.claims.requireOffer(l);
    const tb = this.builder();
    const backing = live.inspection.backing!;
    tb.readOnlyTxInReference(backing.txHash, backing.outputIndex);
    offerLib.buy(tb, { offer: this.offer, offerUtxo: live.utxo, seller: live.seller, price: live.price });
    return this.complete(wallet, tb, undefined, () => this.claims.requireOffer(l));
  }

  /** Take a listing back (the seller's wallet only). */
  async cancel(wallet: Wallet, l: Listing): Promise<string> {
    const tb = this.builder();
    offerLib.cancel(tb, { offer: this.offer, offerUtxo: l.utxo, sellerKeyHash: deserializeAddress(l.seller).pubKeyHash });
    return this.complete(wallet, tb);
  }

  /**
   * Settle every matured payout of an advance into the vault, less the fee.
   * Anyone may do it; the wallet only pays the transaction fee.
   */
  async settle(wallet: Wallet, a: Advance): Promise<string> {
    const nowMs = await this.net.now();
    const matured = a.milestones.filter((m) => m.state === "matured");
    if (matured.length === 0) throw new Error("no milestone of this advance has matured yet");
    const after = Math.max(...matured.map((m) => m.maturation)) + 1;
    const tb = this.builder();
    settle(tb, {
      treasury: this.treasury, receivable: a.receivable, registry: await this.registryUtxo(),
      vendorUtxo: a.utxo, payouts: a.milestones.map(({ maturation, lovelace, status }) => ({ maturation, lovelace, status })),
      networkId: this.net.networkId, nowMs, invalidBefore: this.net.slotAt(after) + 1,
    });
    tb.metadataValue(RIPMAN_LABEL, this.metadata(a.record));
    return this.complete(wallet, tb);
  }

  /** The holder of a claim takes its settled payout out of the vault by burning the claim. */
  async exit(wallet: Wallet, claimUnit: string): Promise<string> {
    const settled = (await this.settlements()).filter((s) => s.unit === claimUnit);
    if (settled.length === 0) throw new Error("this claim has nothing settled in the vault yet");
    const record = await this.record(settled[0].policy, settled[0].utxo.input.txHash);
    if (!record) throw new Error("cannot find the receivable that issued this claim");
    const receivable = this.receivable(record);
    return this.completeParts(wallet, exitParts({ v: this.vault, claims: receivable, claimUnit, settlements: settled.map((s) => s.utxo) }));
  }

  /**
   * Deliver a settled payout to whoever holds its claim, without burning it,
   * through the vault's current logic and within the window cap. Anyone may
   * run it; `holder` is the claim holder's address, which must hold the claim
   * in one UTxO.
   */
  async deliver(wallet: Wallet, s: Settlement, holder: string): Promise<string> {
    const holding = (await this.net.provider.fetchAddressUTxOs(holder)).find((u) => u.output.amount.some((a) => a.unit === s.unit));
    if (!holding) throw new Error("the holder no longer holds this claim");
    const settingsUnit = this.deployment.scripts!.settings.policyId + SETTINGS_TOKEN_NAME;
    const settingsUtxo = (await this.net.provider.fetchAddressUTxOs(this.deployment.scripts!.settings.address)).find((u) =>
      u.output.amount.some((a) => a.unit === settingsUnit),
    );
    const meterUtxo = (await this.net.provider.fetchAddressUTxOs(this.vault.address(this.net.networkId))).find((u) =>
      u.output.amount.some((a) => a.unit === this.vault.meterUnit),
    );
    if (!settingsUtxo || !meterUtxo) throw new Error("the deployment's settings or meter UTxO is missing");
    const nowMs = await this.net.now();
    return this.completeParts(
      wallet,
      deliverParts({ v: this.vault, settingsUtxo, settlement: s.utxo, holding, meterUtxo, meter: parseMeter(inlineDatum(meterUtxo)), nowMs }),
    );
  }

  // ---------------------------------------------------------------- helpers

  private builder(): MeshTxBuilder {
    return new MeshTxBuilder({
      fetcher: this.net.provider,
      submitter: this.net.provider,
      evaluator: this.net.evaluator ?? (this.net.provider as unknown as IEvaluator),
    });
  }

  private metadata(r: ReceivableRecord) {
    return { owner: r.owner, seed: r.seed.txHash, ix: r.seed.outputIndex };
  }

  private isCollateral(u: UTxO, all: UTxO[]): boolean {
    // Keep the largest plain-ada UTxO for collateral and fees.
    const plain = all.filter((x) => x.output.amount.length === 1).sort((a, b) => Number(lovelaceOf(b) - lovelaceOf(a)));
    return plain[0] === u;
  }

  private async collateral(wallet: Wallet): Promise<UTxO> {
    let c: UTxO[] = [];
    try {
      c = await wallet.getCollateral();
    } catch {
      // Some wallets only offer collateral once the user sets it up.
    }
    const pick =
      c.find((u) => lovelaceOf(u) >= 5_000_000n) ??
      (await wallet.getUtxos()).find((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 5_000_000n);
    if (!pick) throw new Error("the wallet needs a plain-ada UTxO of 5 ada or more for collateral");
    return pick;
  }

  private async registryUtxo(): Promise<UTxO> {
    const unit = this.treasury.registry.hash + REGISTRY_NAME;
    const u = (await this.net.provider.fetchAddressUTxOs(this.treasury.registryAddress(this.net.networkId))).find((x) =>
      x.output.amount.some((a) => a.unit === unit),
    );
    if (!u) throw new Error("the demo treasury's registry is not on chain");
    return u;
  }

  private async treasuryUtxoFor(payouts: Payout[]): Promise<UTxO> {
    const need = payouts.reduce((s, p) => s + p.lovelace, 0n);
    const u = (await this.net.provider.fetchAddressUTxOs(this.treasury.treasuryAddress(this.net.networkId)))
      .filter((x) => x.output.amount.length === 1)
      .sort((a, b) => Number(lovelaceOf(b) - lovelaceOf(a)))[0];
    if (!u || lovelaceOf(u) < need) {
      throw new Error(`the demo treasury holds ${u ? Number(lovelaceOf(u)) / 1e6 : 0} ada in one UTxO; these milestones need ${Number(need) / 1e6}`);
    }
    return u;
  }

  /** Add collateral and change, build (running the scripts), sign, submit and wait. */
  private async complete(wallet: Wallet, tb: MeshTxBuilder, keep: (u: UTxO) => boolean = () => true, beforeSign?: () => Promise<unknown>): Promise<string> {
    const address = await wallet.getChangeAddress();
    const c = await this.collateral(wallet);
    tb.txInCollateral(c.input.txHash, c.input.outputIndex, c.output.amount, c.output.address)
      .changeAddress(address)
      .selectUtxosFrom((await wallet.getUtxos()).filter(keep));
    const unsigned = await tb.complete();
    await beforeSign?.();
    return this.signSubmitWait(wallet, unsigned);
  }

  private async completeParts(wallet: Wallet, parts: PartsInput): Promise<string> {
    const { tx } = await this.net.parts().build(parts, {
      payer: { changeAddress: await wallet.getChangeAddress(), utxos: await wallet.getUtxos() },
    });
    return this.signSubmitWait(wallet, tx);
  }

  private async signSubmitWait(wallet: Wallet, unsigned: string): Promise<string> {
    this.notify({ phase: "signature" });
    return submitOnce(wallet, this.net.provider, unsigned, async hash => {
      this.notify({ phase: "submitted", hash });
      await this.waitFor(hash, wallet);
      this.notify({ phase: "synced", hash });
    }, () => this.notify({ phase: "submitting" }));
  }

  /**
   * Wait until the transaction is on chain and the wallet sees its change, so
   * the next transaction does not pick an input this one spent.
   */
  async waitFor(hash: string, wallet?: Wallet, timeoutMs = 300_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const remaining = () => Math.max(0, deadline - Date.now());
    const indices = (rows: UTxO[]) => new Set(rows
      .filter(({ input }) => input.txHash === hash && Number.isSafeInteger(input.outputIndex) && input.outputIndex >= 0)
      .map(({ input }) => input.outputIndex));
    const readChain = async () => indices(await within(this.net.provider.fetchUTxOs(hash), remaining()));
    let indexed = false;
    for (; remaining() > 0; await sleep(Math.min(2000, remaining()))) {
      try {
        if (!indexed) {
          if (!(await readChain()).size || !remaining()) continue;
          indexed = true;
          this.notify({ phase: "indexed", hash });
        }
        if (!wallet) return;
        const mine = indices(await within(wallet.getUtxos(), remaining()));
        if (!mine.size || !remaining()) continue;
        // Revalidate even after an immediately successful wallet read.
        // A new step requires an exact output reference on both sides.
        indexed = false;
        try {
          const current = await readChain();
          if (remaining() && [...mine].some(index => current.has(index))) {
            indexed = true;
            return;
          }
        } finally {
          if (!indexed) this.notify({ phase: "submitted", hash });
        }
      } catch {
        // Retry reads only, within the original deadline.
      }
    }
    throw new SubmissionError(indexed ? "walletPending" : "confirmationPending", hash);
  }

  private async outputAt(hash: string, address: string): Promise<UTxO> {
    // Some providers expose the confirmed transaction before its output index.
    // Retry the read only. Rebuilding Fund here would spend the treasury twice.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const outputs = await this.net.provider.fetchUTxOs(hash);
        const match = outputs.find(x => x.output.address === address);
        if (match) return match;
      } catch {
        // The same hash is retried below, without signing or submitting.
      }
      if (attempt < 5) await sleep(2000);
    }
    throw new SubmissionError("confirmationPending", hash);
  }
}

export type { Payout };
export { demeterUrl, type NetConfig, openNet, type PublicNetwork } from "./net.js";
export type { Deployment } from "../deploy/deploy.js";
export { Activity, type ChainEvent, classify, type EventKind, headroom, type MeterState, meterState, type Tip, tip } from "./live.js";
