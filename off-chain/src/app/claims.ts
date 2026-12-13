import { ClaimError, reasons, type Inspection } from "./decision.js";
export { ClaimError, type Inspection, type BlockReason, type ClaimState } from "./decision.js";
import { Evidence, same, confirm } from "./evidence.js";
import { marketTotals, quoteClaim } from "./quote.js";
import type { Advance, Listing, Ripman, Settlement } from "./index.js";
const reviewLifetimeMs = 60_000;
type Snapshot = { advances: Advance[]; settlements: Settlement[]; listings: Listing[] };
export class Claims {
  constructor(private readonly app: Ripman) {}

  private async snapshot(): Promise<Snapshot> {
    const [advances, settlements, listings] = await Promise.all([
      this.app.advances(),
      this.app.settlements(),
      this.app.listings(),
    ]);
    return { advances, settlements, listings };
  }

  private base(unit: string) {
    return {
      unit,
      network: this.app.deployment.network,
      treasury: this.app.treasury.treasuryAddress(this.app.net.networkId),
      observedAt: Date.now(),
    };
  }

  private async check(unit: string, s: Snapshot, evidence: Evidence): Promise<Inspection> {
    const base = this.base(unit);
    const offers = s.listings.filter((l) => l.unit === unit);
    const price = offers[0]?.price;
    try {
      confirm(/^[0-9a-f]{72}$/.test(unit) && offers.length <= 1);
      if (offers.length) {
        const tokens = offers[0].utxo.output.amount.filter((a) => a.unit !== "lovelace");
        confirm(tokens.length === 1 && tokens[0].unit === unit && tokens[0].quantity === "1" && price! > 0n);
      }
      const open = s.advances.filter((a) => a.milestones.some((m) => m.claimUnit === unit));
      const settled = s.settlements.filter((v) => v.unit === unit);
      if (!open.length && !settled.length) {
        const receipt = await evidence.receipt(unit);
        return {
          ...base,
          ...receipt,
          price,
          state: "delivered",
          purchasable: false,
          reason: "delivered",
          message: reasons.delivered,
          origin: "Fund",
        };
      }
      confirm(open.length + settled.length === 1);
      const backing = (open[0] ?? settled[0]).utxo.input;
      const { payment, ...provenance } = await evidence.trace(unit, backing, !!settled.length);
      const { face, fee, net, margin } = quoteClaim(payment.lovelace, this.app.deployment.fee!.bps, price);
      const m = open[0]?.milestones.find((p) => p.claimUnit === unit);
      if (settled.length) confirm(settled[0].lovelace === net);
      else confirm(m && m.lovelace === face && m.maturation === payment.maturation);
      const state = settled.length
        ? "settled"
        : payment.status === "paused"
          ? "paused"
          : m?.state === "matured"
            ? "matured"
            : "active";
      const reason = state === "paused" ? "paused" : !offers.length ? "notListed" : undefined;
      return {
        ...base,
        state,
        expiresAt: reason ? undefined : base.observedAt + reviewLifetimeMs,
        offer: offers[0] && { ...offers[0].utxo.input },
        seller: offers[0]?.seller,
        price,
        face,
        fee,
        net,
        margin,
        maturation: payment.maturation,
        backing,
        ...provenance,
        origin: "Fund",
        purchasable: !reason,
        reason,
        message: reason && reasons[reason],
        oversight: { canPause: !settled.length, canSweep: !settled.length },
      };
    } catch (error) {
      const reason = error instanceof ClaimError && error.code === "unverified" ? "unverified" : "pending";
      return { ...base, price, state: reason, reason, message: reasons[reason], purchasable: false };
    }
  }

  async inspect(unit: string): Promise<Inspection> {
    return (await this.inspectMany([unit]))[0];
  }

  /** One snapshot for the batch. Preserve order and share duplicate lookups. */
  async inspectMany(units: readonly string[]): Promise<Inspection[]> {
    if (!units.length) return [];
    const snapshot = await this.snapshot().catch(() => undefined);
    const evidence = new Evidence(this.app);
    const results = new Map<string, Inspection>();
    for (const unit of new Set(units)) {
      results.set(unit, snapshot ? await this.check(unit, snapshot, evidence) :
        { ...this.base(unit), state: "pending", purchasable: false, reason: "pending", message: reasons.pending });
    }
    return units.map(unit => results.get(unit)!);
  }

  async market() {
    const s = await this.snapshot().catch(() => { throw new ClaimError("pending"); }),
      evidence = new Evidence(this.app);
    const listings: Listing[] = [],
      blocked: Listing[] = [];
    for (const l of s.listings) {
      const inspection = await this.check(l.unit, s, evidence);
      (inspection.purchasable ? listings : blocked).push({ ...l, inspection });
    }
    const totals = marketTotals([...listings, ...blocked].map(l => l.inspection!));
    return { ...s, listings, blocked, totals };
  }

  async requireOffer(expected: Listing) {
    const s = await this.snapshot().catch(() => {
      throw new ClaimError("pending");
    });
    const live = s.listings.find((l) => l.unit === expected.unit && same(l.utxo.input, expected.utxo.input));
    if (!live || live.price !== expected.price || live.seller !== expected.seller) throw new ClaimError("changed");
    const check = await this.check(live.unit, s, new Evidence(this.app));
    if (!check.purchasable) throw new ClaimError(check.reason ?? "pending");
    const old = expected.inspection;
    const age = old ? Date.now() - old.observedAt : NaN;
    if (!(age >= 0 && age <= reviewLifetimeMs) || old?.state !== check.state || !old?.purchasable || !old.backing || !check.backing || !same(old.backing, check.backing) ||
        !old.offer || !same(old.offer, live.utxo.input) || old.seller !== live.seller ||
        old.network !== check.network || old.treasury !== check.treasury || old.unit !== check.unit ||
        old.price !== check.price || old.net !== check.net || old.fee !== check.fee ||
        old.face !== check.face || old.maturation !== check.maturation ||
        old.proof !== check.proof || !old.funding || !check.funding || !same(old.funding, check.funding)) {
      throw new ClaimError("changed");
    }
    return { ...live, inspection: check };
  }
}
