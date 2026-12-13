import type { app } from "ripman-off-chain";

import type { Connected, Session } from "./chain";

export type Tab = "vendor" | "investor" | "keeper";

export type Snapshot = {
  advances: app.Advance[];
  listings: app.Listing[];
  blocked?: app.Listing[];
  settlements: app.Settlement[];
  mine: string[];
  treasury: bigint;
  /** The vault's forward-path meter, when the deployment has one on chain. */
  meter?: app.MeterState;
  /** The app's recent transactions, newest first. */
  events: app.ChainEvent[];
  at: number;
};

/** What we know about a claim: the payout it is for, settled or not. */
export type ClaimInfo = { unit: string; lovelace: bigint; maturation?: number; settled: boolean };

export type Run = (label: string, f: () => Promise<string | void>) => Promise<void>;

export type PaneProps = {
  session: Session;
  conn?: Connected;
  snap?: Snapshot;
  claims: Map<string, ClaimInfo>;
  busy: boolean;
  run: Run;
  /** The platform fee, in basis points of each payout: it comes out of what a holder collects. */
  feeBps: number;
};
