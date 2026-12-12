// The live instruments in the market band: the vault's outflow meter, the
// yield curve of claims for sale, where the ada sits right now, and the feed
// of what just happened on chain. Each one draws only what the chain returned;
// with nothing to show it says so.

import { useState } from "react";
import type { app } from "ripman-off-chain";

import { ago, CountTween, left, useClock } from "./motion";
import { pct, yieldOf } from "./market";
import type { ClaimInfo, Snapshot } from "./types";

const DAY = 86_400_000;
const adaOf = (l: bigint) => Number(l) / 1e6;
const fig = (l: bigint) => adaOf(l).toLocaleString("en-US", { maximumFractionDigits: 0 });
const compact = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : `${+n.toFixed(0)}`);

/**
 * What the meter allows at `now`, as the vault validator counts it (the same
 * rule as `app.headroom` in the off-chain library): a window that has run out
 * counts nothing.
 */
export function room(m: app.MeterState, now: number) {
  const end = m.windowStart + m.window;
  const used = now >= end ? 0n : m.spent;
  return { used, left: m.cap > used ? m.cap - used : 0n, resetsAt: used > 0n ? end : undefined };
}

const minutes = (ms: number) => (ms % 3_600_000 === 0 ? `${ms / 3_600_000} h` : `${Math.round(ms / 60_000)} min`);

/* ---------- Vault meter ---------- */

/**
 * The claim vault's circuit breaker: how much of this window's cap the
 * upgradeable delivery path has already let out. A holder's own exit never
 * goes through it.
 */
export function MeterGauge({ meter, known }: { meter?: app.MeterState; known: boolean }) {
  const now = useClock();
  const r = meter ? room(meter, now) : undefined;
  const k = meter && r ? Math.min(1, adaOf(r.used) / Math.max(adaOf(meter.cap), 1e-9)) : 0;
  const R = 78;
  const len = Math.PI * R;
  const hot = k >= 0.8;
  return (
    <figure className="instrument gauge" aria-label="Claim vault outflow meter">
      <figcaption>
        <span className="t">Vault outflow</span>
        <span className="s">{meter ? `Capped at ${fig(meter.cap)} ada per ${minutes(meter.window)}` : known ? "No meter on chain for this deployment" : "Reading the chain…"}</span>
      </figcaption>
      <svg viewBox="0 0 200 116" role="img" aria-label={meter && r ? `${fig(r.used)} of ${fig(meter.cap)} ada out in this window` : "No reading"}>
        <path className="track" d={`M ${100 - R} 100 A ${R} ${R} 0 0 1 ${100 + R} 100`} pathLength={len} />
        <path
          className={hot ? "fill hot" : "fill"}
          d={`M ${100 - R} 100 A ${R} ${R} 0 0 1 ${100 + R} 100`}
          pathLength={len}
          strokeDasharray={len}
          strokeDashoffset={len * (1 - k)}
        />
        {Array.from({ length: 11 }, (_, i) => {
          const a = Math.PI * (1 - i / 10);
          const [c, s] = [Math.cos(a), Math.sin(a)];
          return <line key={i} className="tick" x1={100 + c * (R + 9)} y1={100 - s * (R + 9)} x2={100 + c * (R + (i % 5 ? 13 : 16))} y2={100 - s * (R + (i % 5 ? 13 : 16))} />;
        })}
        <text className="g-big" x="100" y="86">{meter && r ? pct(k * 100).replace(/\.0+%$/, "%") : "—"}</text>
        <text className="g-sm" x="100" y="104">of the cap used</text>
      </svg>
      <dl className="g-facts">
        <div><dt>Out this window</dt><dd>{meter && r ? <>{fig(r.used)}<small>ada</small></> : "—"}</dd></div>
        <div><dt>Left to deliver</dt><dd>{meter && r ? <>{fig(r.left)}<small>ada</small></> : "—"}</dd></div>
        <div><dt>Window resets</dt><dd>{r?.resetsAt ? left(r.resetsAt, now) : meter ? "open" : "—"}</dd></div>
      </dl>
      <p className="note">A holder burning a claim to exit never counts against the cap.</p>
    </figure>
  );
}

/* ---------- Yield curve ---------- */

type Pt = { unit: string; days: number; y: number; payout: bigint; price: bigint };

function niceStep(max: number, n = 4) {
  const raw = max / n;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return ([1, 2, 2.5, 5, 10].find((k) => k * p >= raw) ?? 10) * p;
}

function caption(plotted: number, listed: number | undefined, feeBps: number) {
  if (listed === undefined) return "Reading the chain…";
  if (!listed) return "Nothing is for sale right now";
  const off = listed - plotted;
  const rest = off ? ` · ${off} more mature${off > 1 ? "" : "s"} within a day, too close to plot a yield` : "";
  if (!plotted) return `${listed} claim${listed > 1 ? "s" : ""} for sale, all maturing within a day, too close to plot a yield`;
  return `${plotted} claim${plotted > 1 ? "s" : ""} on the curve · dot size is the payout · after the ${feeBps / 100}% fee${rest}`;
}

/** Every claim for sale, by days to maturity and the yield a buyer earns a year. */
export function YieldCurve({ snap, claims, feeBps }: { snap?: Snapshot; claims: Map<string, ClaimInfo>; feeBps: number }) {
  const [on, setOn] = useState<string>();
  const now = Date.now();
  const pts: Pt[] = [];
  for (const l of snap?.listings ?? []) {
    const c = claims.get(l.unit);
    if (!c?.maturation || c.settled) continue;
    const y = yieldOf(l.price, c.lovelace, c.maturation, feeBps);
    if (y === undefined) continue;
    pts.push({ unit: l.unit, days: (c.maturation - now) / DAY, y, payout: c.lovelace, price: l.price });
  }
  const W = 560, H = 230, L = 44, B = 30, T = 14, Rm = 14;
  const xStep = niceStep(Math.max(30, ...pts.map((p) => p.days)));
  const xMax = Math.ceil(Math.max(30, ...pts.map((p) => p.days)) / xStep) * xStep;
  const yStep = niceStep(Math.max(10, ...pts.map((p) => p.y)));
  const yMax = Math.ceil(Math.max(10, ...pts.map((p) => p.y)) / yStep) * yStep;
  const x = (d: number) => L + (d / xMax) * (W - L - Rm);
  const y = (v: number) => H - B - (Math.max(0, v) / yMax) * (H - B - T);
  const big = Math.max(1, ...pts.map((p) => adaOf(p.payout)));
  const rad = (p: Pt) => 5 + 11 * Math.sqrt(adaOf(p.payout) / big);
  const sel = pts.find((p) => p.unit === on);

  return (
    <figure className="instrument curve">
      <figcaption>
        <span className="t">Yield curve</span>
        <span className="s">{caption(pts.length, snap?.listings.length, feeBps)}</span>
      </figcaption>
      <div className="curve-plot" onMouseLeave={() => setOn(undefined)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={pts.length ? `Yields from ${pct(Math.min(...pts.map((p) => p.y)))} to ${pct(Math.max(...pts.map((p) => p.y)))} a year` : "No claims for sale"}>
          {Array.from({ length: Math.round(yMax / yStep) + 1 }, (_, i) => i * yStep).map((v) => (
            <g key={`y${v}`}>
              <line className="gridline" x1={L} x2={W - Rm} y1={y(v)} y2={y(v)} />
              <text className="axis" x={L - 8} y={y(v) + 3.5} textAnchor="end">{compact(v)}%</text>
            </g>
          ))}
          {Array.from({ length: Math.round(xMax / xStep) + 1 }, (_, i) => i * xStep).map((d) => (
            <text key={`x${d}`} className="axis" x={x(d)} y={H - 10} textAnchor="middle">{d === 0 ? "today" : `${compact(d)} d`}</text>
          ))}
          {pts.length > 1 && (
            <polyline
              className="trend"
              points={[...pts].sort((a, b) => a.days - b.days).map((p) => `${x(p.days)},${y(p.y)}`).join(" ")}
            />
          )}
          {pts.map((p) => (
            <circle
              key={p.unit}
              className={on === p.unit ? "pt on" : "pt"}
              cx={x(p.days)}
              cy={y(p.y)}
              r={rad(p)}
              tabIndex={0}
              aria-label={`${fig(p.payout)} ada payout in ${Math.round(p.days)} days, asking ${fig(p.price)} ada, ${pct(p.y)} a year`}
              onMouseEnter={() => setOn(p.unit)}
              onFocus={() => setOn(p.unit)}
              onBlur={() => setOn(undefined)}
            />
          ))}
        </svg>
        {sel && (
          <span className="tip curve-tip" role="presentation" style={{ left: `${(x(sel.days) / W) * 100}%`, top: `${(y(sel.y) / H) * 100}%` }}>
            <b>{pct(sel.y)} a year</b>
            <span className="row"><span>Pays</span><span>{fig(sel.payout)} ada</span></span>
            <span className="row"><span>Asking</span><span>{fig(sel.price)} ada</span></span>
            <span className="row dim"><span>Matures in</span><span>{Math.round(sel.days)} days</span></span>
          </span>
        )}
      </div>
    </figure>
  );
}

/* ---------- Where the ada is ---------- */

/** The ada in the app's contracts right now, by where it sits. */
export function Holdings({ snap }: { snap?: Snapshot }) {
  const listed = new Set((snap?.listings ?? []).map((l) => l.unit));
  let forSale = 0n;
  let held = 0n;
  for (const a of snap?.advances ?? [])
    for (const m of a.milestones) (listed.has(m.claimUnit) ? (forSale += m.lovelace) : (held += m.lovelace));
  const vault = (snap?.settlements ?? []).reduce((s, x) => s + x.lovelace, 0n);
  const parts = [
    { key: "treasury", label: "Treasury instance", note: "not yet given to a vendor", l: snap?.treasury ?? 0n },
    { key: "held", label: "Held for milestones", note: "claims not for sale", l: held },
    { key: "sale", label: "Listed for sale", note: "claims on the market", l: forSale },
    { key: "vault", label: "In the claim vault", note: "matured, waiting for holders", l: vault },
  ];
  const total = parts.reduce((s, p) => s + p.l, 0n);
  return (
    <figure className="holdings">
      <figcaption>
        <span className="t">Where the ada is</span>
        <span className="s">{snap ? `${fig(total)} ada across the app's contracts` : "Reading the chain…"}</span>
      </figcaption>
      <div className="stack" aria-hidden="true">
        {parts.map((p) => (
          <span key={p.key} className={`part ${p.key}`} style={{ flexGrow: total > 0n ? adaOf(p.l) : 0 }} />
        ))}
      </div>
      <dl className="parts">
        {parts.map((p) => (
          <div key={p.key}>
            <dt><i className={`sw ${p.key}`} />{p.label}</dt>
            <dd>{snap ? <>{fig(p.l)}<small>ada</small></> : "—"}</dd>
            <p>{total > 0n ? `${pct((adaOf(p.l) / adaOf(total)) * 100)} · ` : ""}{p.note}</p>
          </div>
        ))}
      </dl>
    </figure>
  );
}

/* ---------- Activity feed ---------- */

const WORDS: Record<app.EventKind, [string, string]> = {
  opened: ["Advance opened", "held for milestones"],
  listed: ["Claim listed", "asked"],
  bought: ["Claim bought", "paid to the seller"],
  cancelled: ["Listing cancelled", "asked, withdrawn"],
  settled: ["Payouts settled", "into the claim vault"],
  delivered: ["Payout delivered", "paid to the claim holder"],
  collected: ["Payout collected", "claim burned"],
};

const EXPLORER: Record<string, string> = {
  mainnet: "https://cardanoscan.io/transaction/",
  preprod: "https://preprod.cardanoscan.io/transaction/",
  preview: "https://preview.cardanoscan.io/transaction/",
};

/** The app's transactions, newest first, as they land on chain. */
export function Feed({ events, network, known, first }: { events: app.ChainEvent[]; network: string; known: boolean; first: Set<string> }) {
  const now = useClock(5000);
  const base = EXPLORER[network];
  return (
    <figure className="instrument feed">
      <figcaption>
        <span className="t">On chain, live</span>
        <span className="s">{known ? (events.length ? "The app's latest transactions" : "No transactions at the app's contracts yet") : "Reading the chain…"}</span>
      </figcaption>
      <ol className="events" aria-live="polite">
        {events.map((e) => {
          const [what, how] = WORDS[e.kind];
          const body = (
            <>
              <span className={`ek ${e.kind}`} aria-hidden="true" />
              <span className="ew"><b>{what}</b><span>{fig(e.lovelace)} ada {how}</span></span>
              <span className="et">{e.time ? `${ago(e.time, now)} ago` : ""}<span>block <CountTween n={e.height} /></span></span>
            </>
          );
          return (
            <li key={e.hash} data-new={first.has(e.hash) ? undefined : ""}>
              {base ? <a href={base + e.hash} target="_blank" rel="noreferrer" title={e.hash}>{body}</a> : <span className="row-in" title={e.hash}>{body}</span>}
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

/* ---------- Block ticker ---------- */

/** The chain's newest block and how long ago it was made, pulsing as each one lands. */
export function Ticker({ tip, network }: { tip?: app.Tip; network: string }) {
  const now = useClock();
  return (
    <p className="ticker" aria-live="off">
      <span className={tip ? "beat" : "beat off"} key={tip?.height} aria-hidden="true" />
      {tip ? (
        <>
          <span>{network}</span>
          <span>block <b><CountTween n={tip.height} /></b></span>
          {tip.epoch > 0 && <span>epoch <b>{tip.epoch}</b></span>}
          <span>{ago(tip.time, now)} ago</span>
        </>
      ) : (
        <span>Waiting for the chain</span>
      )}
    </p>
  );
}
