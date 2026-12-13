// The market around the console: the yield arithmetic, the term sheet in the
// hero, the payout ladder in the market band, and the flow of money.

import { useState } from "react";
import type { app } from "ripman-off-chain";

import { ada, netPayout } from "./format";
import { INTERSECT, nextPayout } from "./intersect";
import type { ClaimInfo, Snapshot } from "./types";

const DAY = 86_400_000;

/**
 * What a buyer earns a year, simple (not compounded): the payout less the
 * platform fee, over the price, spread over the days left. Undefined once the
 * claim is due, where a yearly rate stops meaning anything.
 */
export function yieldOf(price: bigint, payout: bigint, maturation: number | undefined, feeBps = 0): number | undefined {
  if (!maturation || price <= 0n) return undefined;
  const days = (maturation - Date.now()) / DAY;
  if (days < 1) return undefined;
  const collect = netPayout(payout, feeBps);
  return (Number(collect - price) / Number(price)) * (365 / days) * 100;
}

export const discountOf = (price: bigint, payout: bigint) =>
  payout > 0n ? Number(((payout - price) * 10_000n) / payout) / 100 : undefined;

export const pct = (n?: number) => (n === undefined || !Number.isFinite(n) ? "—" : `${n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)}%`);

const figure = (l: bigint) => ada(l).slice(0, -4);
const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const policy = (unit: string) => (unit.length >= 56 ? `${unit.slice(0, 6)}…${unit.slice(50, 56)}` : unit);

/* ---------- Term sheet ---------- */

type Sheet = {
  real: boolean;
  unit: string;
  net?: bigint;
  payout: bigint;
  price: bigint;
  maturation: number;
  of?: [number, number];
};

/** The best-yielding claim for sale right now, or an illustration when there is none. */
function pick(snap: Snapshot | undefined, claims: Map<string, ClaimInfo>): Sheet {
  let best: { s: Sheet; y: number } | undefined;
  for (const l of snap?.listings ?? []) {
    const c = claims.get(l.unit);
    if (!c?.maturation || c.settled) continue;
    if (l.inspection?.net === undefined) continue;
    const y = yieldOf(l.price, l.inspection.net, c.maturation);
    if (y === undefined || (best && best.y >= y)) continue;
    const a = snap!.advances.find((x) => x.milestones.some((m) => m.claimUnit === l.unit));
    const i = a?.milestones.findIndex((m) => m.claimUnit === l.unit) ?? -1;
    best = { y, s: { real: true, net: l.inspection.net, unit: l.unit, payout: c.lovelace, price: l.price, maturation: c.maturation, of: a && i >= 0 ? [i + 1, a.milestones.length] : undefined } };
  }
  return best?.s ?? { real: false, unit: "", payout: 18_000_000_000n, price: 17_280_000_000n, maturation: Date.now() + 128 * DAY, of: [2, 3] };
}

export function TermSheet({ snap, claims, feeBps }: { snap?: Snapshot; claims: Map<string, ClaimInfo>; feeBps: number }) {
  const s = pick(snap, claims);
  const real = !s.real && INTERSECT ? nextPayout(INTERSECT) : undefined;
  if (real) return <MainnetSheet p={real} readAt={INTERSECT!.readAt} />;
  const days = Math.max(0, Math.round((s.maturation - Date.now()) / DAY));
  // A twelve-month ruler, one cell a month, with the maturity marked on it.
  const at = Math.min(11, Math.floor(days / 30.44));
  return (
    <aside className="sheet" aria-label={s.real ? "Best-yielding claim for sale" : "Illustration of a claim"}>
      <header>
        <span className="tag">{s.real ? "For sale" : "Illustration"}</span>
        <span>Claim{s.of ? ` · milestone ${s.of[0]} of ${s.of[1]}` : ""}</span>
      </header>
      <p className="lbl">Face value</p>
      <p className="big">{figure(s.payout)}<small>ada</small></p>
      <dl>
        <div><dt>Price today</dt><dd>{figure(s.price)}<small>ada</small></dd></div>
        <div><dt>Discount</dt><dd>{pct(discountOf(s.price, s.payout))}</dd></div>
        <div><dt>Matures</dt><dd>{date(s.maturation)}</dd></div>
        <div><dt>Yield, a year</dt><dd className="hot">{pct(yieldOf(s.price, s.net ?? netPayout(s.payout, feeBps), s.maturation))}</dd></div>
      </dl>
      <div className="ruler" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => <i key={i} className={i < at ? "run" : i === at ? "due" : ""} />)}
      </div>
      <p className="foot-note">
        <span>Today</span>
        <span>{days} days</span>
        <span>12 mo</span>
      </p>
      {s.real && <p className="pol">policy {policy(s.unit)}</p>}
    </aside>
  );
}

/** With nothing for sale, the next real payout on Intersect's mainnet treasury instead of an illustration. */
function MainnetSheet({ p, readAt }: { p: import("./intersect").RealPayout; readAt: string }) {
  const days = Math.max(0, Math.round((p.maturation - Date.now()) / DAY));
  const at = Math.min(11, Math.floor(days / 30.44));
  return (
    <aside className="sheet" aria-label="Next milestone payout on Intersect's mainnet treasury">
      <header>
        <span className="tag">Mainnet</span>
        <span>Intersect vendor contract · milestone {p.of[0]} of {p.of[1]}</span>
      </header>
      <p className="lbl">Pays at maturity</p>
      <p className="big">{figure(p.lovelace)}<small>ada</small></p>
      <dl>
        <div><dt>Contract holds</dt><dd>{figure(p.held)}<small>ada</small></dd></div>
        <div><dt>For sale</dt><dd>No</dd></div>
        <div><dt>Matures</dt><dd>{date(p.maturation)}</dd></div>
        <div><dt>Read on</dt><dd>{date(Date.parse(readAt))}</dd></div>
      </dl>
      <div className="ruler" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => <i key={i} className={i < at ? "run" : i === at ? "due" : ""} />)}
      </div>
      <p className="foot-note">
        <span>Today</span>
        <span>{days} days</span>
        <span>12 mo</span>
      </p>
      <p className="pol">The next payout due in Intersect's treasury, read from mainnet</p>
    </aside>
  );
}

/* ---------- Payout ladder ---------- */

type Bucket = { label: string; long: string; listed: bigint; open: bigint; n: number; nListed: number };

/** Every scheduled payout, by the month it falls due, split into listed for sale and not. */
function ladder(advances: app.Advance[], listed: Set<string>): Bucket[] {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const buckets: Bucket[] = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    return {
      label: d.toLocaleDateString("en-GB", { month: "short" }),
      long: d.toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
      listed: 0n,
      open: 0n,
      n: 0,
      nListed: 0,
    };
  });
  const later: Bucket = { label: "Later", long: "Later than a year", listed: 0n, open: 0n, n: 0, nListed: 0 };
  for (const a of advances)
    for (const m of a.milestones) {
      const d = new Date(m.maturation);
      const i = Math.max(0, (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth() - start.getMonth());
      const b = i < 12 ? buckets[i]! : later;
      b.n++;
      if (listed.has(m.claimUnit)) {
        b.listed += m.lovelace;
        b.nListed++;
      } else b.open += m.lovelace;
    }
  return later.n ? [...buckets, later] : buckets;
}

/** A round top for the scale: 1, 2 or 5 times a power of ten, in ada. */
function niceMax(ada: number) {
  if (ada <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(ada));
  return ([1, 2, 5, 10].find((k) => k * p >= ada) ?? 10) * p;
}

const compact = (n: number) => (n >= 1e6 ? `${n / 1e6}M` : n >= 1000 ? `${n / 1000}k` : `${n}`);

export function Ladder({ snap, advances, title = "Payout ladder", sub = "Scheduled milestone payouts by the month they fall due" }: {
  snap?: Snapshot;
  /** Payouts to chart instead of the market's, none of them listed. */
  advances?: app.Advance[];
  title?: string;
  sub?: string;
}) {
  const [hover, setHover] = useState<number>();
  const listed = new Set(advances ? [] : (snap?.listings ?? []).map((l) => l.unit));
  const rows = ladder(advances ?? snap?.advances ?? [], listed);
  const known = !!advances || !!snap;
  const top = niceMax(Math.max(0, ...rows.map((b) => Number(b.listed + b.open) / 1e6)));
  const h = (l: bigint) => `${(Number(l) / 1e6 / top) * 100}%`;
  const total = rows.reduce((s, b) => s + b.listed + b.open, 0n);

  return (
    <figure className="ladder">
      <figcaption>
        <span className="t">{title}</span>
        <span className="s">{sub}{known ? ` · ${figure(total)} ada in all` : ""}</span>
        {!advances && (
          <span className="key">
            <span><i className="k-listed" />Listed for sale</span>
            <span><i className="k-open" />Not listed</span>
          </span>
        )}
      </figcaption>
      <div className="plot" onMouseLeave={() => setHover(undefined)}>
        <div className="grid" aria-hidden="true">
          <span style={{ bottom: "100%" }}>{compact(top)}</span>
          <span style={{ bottom: "50%" }}>{compact(top / 2)}</span>
          <span style={{ bottom: "0%" }}>0</span>
        </div>
        <ol className="cols">
          {rows.map((b, i) => {
            const sum = b.listed + b.open;
            const words = sum ? `${b.long}: ${figure(sum)} ada due across ${b.n} claim${b.n > 1 ? "s" : ""}, ${figure(b.listed)} ada listed for sale` : `${b.long}: nothing due`;
            return (
              <li
                key={b.long}
                tabIndex={sum ? 0 : -1}
                aria-label={words}
                data-on={hover === i || undefined}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(undefined)}
              >
                <span className="bar">
                  {b.open > 0n && <span className="seg open" style={{ height: h(b.open) }} />}
                  {b.listed > 0n && <span className="seg listed" style={{ height: h(b.listed) }} />}
                </span>
                <span className="m">{b.label}</span>
                {hover === i && sum > 0n && (
                  <span className="tip" role="presentation">
                    <b>{b.long}</b>
                    <span className="row"><span>Due</span><span>{figure(sum)} ada</span></span>
                    <span className="row"><span><i className="k-listed" />Listed</span><span>{figure(b.listed)} ada</span></span>
                    <span className="row"><span><i className="k-open" />Not listed</span><span>{figure(b.open)} ada</span></span>
                    <span className="row dim"><span>Claims</span><span>{b.n}</span></span>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </figure>
  );
}

/* ---------- Flow ---------- */

/** Where the money goes, as rails between the parties. */
export function Flow() {
  return (
    <ol className="flow" aria-label="How a payout moves">
      <li><span className="node">Intersect treasury</span><span className="edge">pays on a schedule</span></li>
      <li><span className="node">Vendor contract</span><span className="edge">each milestone mints</span></li>
      <li><span className="node hot">Claim token</span><span className="edge">sold at a discount</span></li>
      <li><span className="node">Investor</span><span className="edge back">collects the payout at maturity</span></li>
    </ol>
  );
}
