import { deserializeDatum, resolveDataHash } from "@meshsdk/core";
import { fundRedeemer, vendorRedeemer, claimName, feeOf, parseVendorDatum, type Payout } from "../receivable/index.js";
import type { Ripman } from "./index.js";

import { ClaimError, type Ref } from "./decision.js";
type Io = {
  address: string;
  amount: { unit: string; quantity: string }[];
  tx_hash?: string;
  output_index: number;
  inline_datum?: string | null;
  collateral?: boolean;
  reference?: boolean;
};
type Tx = { inputs: Io[]; outputs: Io[] };
const ada = (io: Io) => BigInt(io.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0);
const spends = (tx: Tx) => tx.inputs.filter((i) => !i.reference && !i.collateral);
const ref = (i: Io): Ref => {
  if (!i.tx_hash || !Number.isInteger(i.output_index)) throw new ClaimError("pending");
  return { txHash: i.tx_hash, outputIndex: i.output_index };
};
export const same = (a: Ref, b: Ref) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;
export function confirm(ok: unknown): asserts ok {
  if (!ok) throw new ClaimError("unverified");
}
function payoutAt(io: Io, policy: string, name: string) {
  if (!io.inline_datum) throw new ClaimError("pending");
  let parsed: ReturnType<typeof parseVendorDatum>;
  try { parsed = parseVendorDatum(deserializeDatum(io.inline_datum)); }
  catch { throw new ClaimError("unverified"); }
  const { vendor, payouts } = parsed;
  confirm(
    "fields" in vendor &&
      Number(vendor.constructor) === 6 &&
      "bytes" in vendor.fields[0] &&
      vendor.fields[0].bytes === policy,
  );
  confirm(payouts.reduce((n, p) => n + p.lovelace, 0n) === ada(io));
  const matches = payouts.filter((p) => claimName(p.maturation) === name);
  confirm(matches.length === 1 && matches[0].lovelace > 0n);
  return matches[0];
}
function matchesSettlement(io: Io, unit: string) {
  if (!io.inline_datum) return false;
  try {
    const d = deserializeDatum(io.inline_datum) as { fields?: { bytes?: string }[] };
    return d.fields?.length === 2 && d.fields[0]?.bytes === unit.slice(0, 56) && d.fields[1]?.bytes === unit.slice(56);
  } catch {
    // An unrelated vault input must not obscure another claim's receipt.
    return false;
  }
}

/** One read cycle. Only immutable transaction reads are shared within a cycle. */
export class Evidence {
  private readonly cache = new Map<string, Promise<Tx>>();
  private readonly scripts = new Map<string, Promise<{purpose:string; script_hash:string; redeemer_data_hash:string}[]>>();
  private async verifySpend(hash: string, script: string, dataHash: string, policy?: string) {
    if (!this.scripts.has(hash)) {
      this.scripts.set(hash, this.app.net.provider.get(`txs/${hash}/redeemers`));
    }
    const rows = await this.scripts.get(hash)!;
    if (!rows?.length) throw new ClaimError("pending");
    const matches = rows.filter(row => row.purpose === "spend" && row.script_hash === script);
    confirm(matches.length === 1 && matches[0].redeemer_data_hash === dataHash);
    if (policy) confirm(rows.some(row => row.purpose === "reward" && row.script_hash === policy));
  }

  private async treasuryRoot(input: Io, address: string): Promise<Ref> {
    const seed = this.app.deployment.txs.treasury;
    if (!seed) throw new ClaimError("pending");
    for (let depth = 0; depth < 16; depth++) {
      const point = ref(input);
      const tx = await this.tx(point.txHash);
      const outputs = tx.outputs.filter(o => !o.collateral && o.address === address);
      confirm(outputs.length === 1 && outputs[0].output_index === point.outputIndex && ada(outputs[0]) === ada(input));
      if (point.txHash === seed) return point;
      const parents = spends(tx).filter(i => i.address === address);
      confirm(parents.length === 1 && ada(parents[0]) > ada(input));
      const amount = ada(parents[0]) - ada(input);
      await this.verifySpend(point.txHash, this.app.treasury.treasury.hash, resolveDataHash(fundRedeemer(amount), "JSON"));
      input = parents[0];
    }
    throw new ClaimError("pending");
  }
  constructor(private readonly app: Ripman) {}
  private tx(hash: string) {
    if (!this.cache.has(hash)) this.cache.set(hash, this.app.net.provider.get(`txs/${hash}/utxos`) as Promise<Tx>);
    return this.cache.get(hash)!;
  }

  // Recognize the single-vendor, ADA-only shape emitted by Ripman's Fund builder.
  // Follow the consumed output reference rather than trusting metadata as provenance.
  async trace(unit: string, current: Ref, settled: boolean) {
    const r = this.app,
      n = r.net.networkId;
    const vendor = r.treasury.vendorAddress(n),
      treasury = r.treasury.treasuryAddress(n);
    const vault = r.vault.address(n),
      policy = unit.slice(0, 56);
    const trail: Ref[] = [];
    let payment: Payout | undefined;
    for (let depth = 0; depth < 16; depth++) {
      trail.push(current);
      const tx = await this.tx(current.txHash);
      const ins = spends(tx),
        outs = tx.outputs.filter((o) => !o.collateral);
      const out = outs.find((o) => o.output_index === current.outputIndex);
      if (!out) throw new ClaimError("pending");
      const parents = ins.filter((i) => i.address === vendor);
      if (settled) {
        confirm(out.address === vault && matchesSettlement(out, unit) && parents.length === 1);
        settled = false;
      } else {
        confirm(out.address === vendor && outs.filter((o) => o.address === vendor).length === 1);
        const p = payoutAt(out, policy, unit.slice(56));
        payment ??= p;
        confirm(payment.lovelace === p.lovelace && payment.maturation === p.maturation);
        if (parents.length === 0) {
          const source = ins.filter((i) => i.address === treasury);
          const change = outs.filter((o) => o.address === treasury).reduce((v, o) => v + ada(o), 0n);
          confirm(source.length === 1 && ada(source[0]) - change === ada(out));
          const record = await r.recordOf(current.txHash);
          if (!record) throw new ClaimError("pending");
          confirm(r.receivable(record).hash === policy);
          await this.verifySpend(current.txHash, r.treasury.treasury.hash, resolveDataHash(fundRedeemer(ada(out)), "JSON"), policy);
          const treasuryRoot = await this.treasuryRoot(source[0], treasury);
          return { funding: current, payment, trail, treasuryRoot, proof: "indexed-fund" as const };
        }
        confirm(parents.length === 1 && outs.some((o) => o.address === vault) && ada(parents[0]) > ada(out));
      }
      await this.verifySpend(current.txHash, r.treasury.vendor.hash, resolveDataHash(vendorRedeemer.withdraw, "JSON"), policy);
      current = ref(parents[0]);
    }
    throw new ClaimError("pending");
  }

  private readonly pages = new Map<number, { tx_hash: string }[]>();

  private async *recentTransactions(vault: string) {
    const seen = new Set<string>();
    const size = 12;
    for (let page = 1; page <= 4; page++) {
      let rows = this.pages.get(page);
      if (!rows) {
        const path = "addresses/" + vault + "/transactions?order=desc&count=" + size + "&page=" + page;
        const result = await this.app.net.provider.get(path);
        if (!Array.isArray(result) || result.length > size) throw new ClaimError("pending");
        rows = result;
        this.pages.set(page, rows);
      }
      const previous = seen.size;
      for (const row of rows) {
        if (!row?.tx_hash || seen.has(row.tx_hash)) continue;
        seen.add(row.tx_hash);
        yield row.tx_hash;
      }
      if (rows.length < size || seen.size === previous) break;
    }
  }

  // A missing UTxO alone never proves delivery. Require an observed meter spend.
  async receipt(unit: string) {
    const r = this.app,
      vault = r.vault.address(r.net.networkId);
    for await (const hash of this.recentTransactions(vault)) {
      const ins = spends(await this.tx(hash)).filter((i) => i.address === vault);
      if (!ins.some((i) => i.amount.some((a) => a.unit === r.vault.meterUnit))) continue;
      const paid = ins.find((i) => matchesSettlement(i, unit));
      if (paid) {
        const proof = await this.trace(unit, ref(paid), true);
        const amount = proof.payment.lovelace;
        confirm(ada(paid) === amount - feeOf(amount, r.deployment.fee!.bps));
        const { payment, ...history } = proof;
        return { deliveryTx: hash, ...history };
      }
    }
    throw new ClaimError("pending");
  }
}
