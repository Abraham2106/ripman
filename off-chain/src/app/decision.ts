export type Ref = { txHash: string; outputIndex: number };
export type ClaimState = "active" | "matured" | "settled" | "paused" | "delivered" | "unverified" | "pending";
export const reasons = {
  pending: "Evidence incomplete. Retry after the indexer catches up.",
  unverified: "Could not confirm a direct payment from this treasury.",
  paused: "Oversight paused this payment.",
  delivered: "Payment delivered. The remaining token is a receipt.",
  notListed: "No current offer.",
  changed: "The offer or its backing changed. Refresh before buying.",
};
export type BlockReason = keyof typeof reasons;
export class ClaimError extends Error {
  constructor(readonly code: BlockReason) {
    super(reasons[code]);
    this.name = "ClaimError";
  }
}
export type Inspection = {
  unit: string;
  network: string;
  treasury: string;
  observedAt: number;
  expiresAt?: number;
  state: ClaimState;
  purchasable: boolean;
  reason?: BlockReason;
  message?: string;
  origin?: "Fund";
  funding?: Ref;
  offer?: Ref;
  seller?: string;
  backing?: Ref;
  deliveryTx?: string;
  maturation?: number;
  face?: bigint;
  fee?: bigint;
  net?: bigint;
  price?: bigint;
  margin?: bigint;
  trail?: Ref[];
  treasuryRoot?: Ref;
  proof?: "indexed-fund";
  oversight?: { canPause: boolean; canSweep: boolean };
};
