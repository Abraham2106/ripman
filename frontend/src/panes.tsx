// The three desks of the console: sell payouts, buy claims, settle.

import { type CSSProperties, type ReactNode, useState } from "react";

import type { Connected } from "./chain";
import { netPayout, discountedPrice, ada, toLovelace, when } from "./format";
import { room } from "./charts";
import { discountOf, pct, yieldOf } from "./market";
import { Countdown, left, useClock } from "./motion";
import type { PaneProps } from "./types";

/** An ada figure with its unit set small, the way the ledger sets it. */
const Fig = ({ l }: { l: bigint }) => <>{ada(l).slice(0, -4)}<small>ada</small></>;
const Amount = ({ l }: { l?: bigint }) => (l === undefined ? <>?</> : <Fig l={l} />);

/**
 * A button that runs an action and shows, on itself, that it is working. The
 * label stays in the layout (only hidden), so the button keeps its width and
 * nothing around it moves; the working marks appear only if the action takes
 * longer than a blink, so a fast refusal doesn't flash.
 */
export function Act({ onAct, className, disabled, children, title }: { onAct: () => Promise<unknown>; className?: string; disabled?: boolean; children: ReactNode; title?: string }) {
  const [pending, setPending] = useState(false);
  return (
    <button
      className={className ? `act ${className}` : "act"}
      disabled={disabled || pending}
      data-pending={pending || undefined}
      aria-busy={pending || undefined}
      title={title}
      onClick={async () => {
        setPending(true);
        try {
          await onAct();
        } finally {
          setPending(false);
        }
      }}
    >
      <span className="act-label">{children}</span>
      <span className="dots" aria-hidden="true"><i /><i /><i /></span>
    </button>
  );
}

const inDays = (ms: number) => {
  const d = Math.round((ms - Date.now()) / 86_400_000);
  return d > 1 ? `in ${d} days` : d === 1 ? "tomorrow" : d === 0 ? "today" : `${-d} days ago`;
};

/** What a typed asking price means to a buyer, before it is listed. */
function quoteFor(text: string | undefined, payout?: bigint, maturation?: number, feeBps = 0) {
  if (!text || !payout) return undefined;
  let price: bigint;
  try { price = toLovelace(text); } catch { return undefined; }
  const y = yieldOf(price, payout, maturation, feeBps);
  const net = netPayout(payout, feeBps);
  return `Net ${ada(net)} · fee ${ada(payout - net)} · ${price > net ? "price exceeds net · " : ""}${pct(discountOf(price, payout))} off${y !== undefined ? ` · estimated annual yield ${pct(y)}` : ""}`;
}

function NeedWallet({ conn }: { conn?: Connected }) {
  return conn ? null : <p className="need">Connect a wallet to act.</p>;
}

type Row = { date: string; amount: string };

export function Vendor({ session, conn, snap, claims, busy, run, say, feeBps, onStep }: PaneProps & { say: (l: string) => void; onStep: (label: string, index: number, total: number) => void }) {
  const r = session.ripman;
  const [rows, setRows] = useState<Row[]>([{ date: "", amount: "" }]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const mine = snap?.mine ?? [];
  const myListings = [...(snap?.listings ?? []), ...(snap?.blocked ?? [])].filter((l) => l.seller === conn?.address);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const open = () =>
    run("Open advance", async () => {
      const payouts = rows.map((row) => {
        const maturation = new Date(row.date).getTime();
        if (!Number.isFinite(maturation)) throw new Error("Every milestone needs a date.");
        return { maturation, lovelace: toLovelace(row.amount) };
      });
      const a = await r.openAdvance(conn!.wallet, payouts, onStep);
      say(`advance opened: ${a.milestones.length} claims, ${ada(a.held)} held`);
    });

  return (
    <>
      <h3>Open an advance</h3>
      <p className="sub">Enter up to three milestone payouts. Each one becomes a claim token in your wallet that you can sell today; the buyer collects when it matures.</p>
      <NeedWallet conn={conn} />
      <div className="rows">
        {rows.map((row, i) => (
          <div className="row" key={i}>
            <span className="idx">{String(i + 1).padStart(2, "0")}</span>
            <label className="field">Matures<input type="datetime-local" value={row.date} onChange={(e) => set(i, { date: e.target.value })} /></label>
            <label className="field">Payout, ada<input inputMode="decimal" placeholder="0.00" value={row.amount} onChange={(e) => set(i, { amount: e.target.value })} /></label>
            {rows.length > 1 && <button className="quiet" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
      </div>
      <div className="actions">
        <Act className="primary" disabled={!conn || busy} onAct={open}>Open advance <span className="arrow right">→</span></Act>
        {rows.length < 3 && <button onClick={() => setRows([...rows, { date: "", amount: "" }])}>Add a milestone</button>}
      </div>

      <h3>Your claims</h3>
      {mine.length === 0 ? (
        <p className="empty">No claims in this wallet.</p>
      ) : (
        <table>
          <thead><tr><th className="r">Payout</th><th>Status</th><th className="r">Ask</th></tr></thead>
          <tbody>
            {mine.map((unit) => {
              const c = claims.get(unit);
              const quote = quoteFor(prices[unit], c?.lovelace, c?.maturation, feeBps);
              return (
                <tr key={unit}>
                  <td className="amt r" data-label="Payout"><Amount l={c?.lovelace} /></td>
                  <td className="state" data-label="Status">{c?.settled ? "Settled, in the vault" : c?.maturation ? `Matures ${inDays(c.maturation)}` : "No confirmed backing"}</td>
                  <td className="ask">
                    <span className="inline">
                      <input inputMode="decimal" placeholder="price, ada" aria-label="Asking price in ada" value={prices[unit] ?? ""} onChange={(e) => setPrices({ ...prices, [unit]: e.target.value })} />
                      <Act disabled={busy || !c} onAct={() => run("List claim", () => r.list(conn!.wallet, unit, toLovelace(prices[unit] ?? "")))}>List</Act>
                    </span>
                    {c && !c.settled && (
                      <Discount
                        payout={c.lovelace}
                        price={prices[unit]}
                        onPrice={(p) => setPrices({ ...prices, [unit]: p })}
                      />
                    )}
                    {/* Always set, blank until there is a price, so typing never grows the row. */}
                    <span className="quote" aria-live="polite">{quote ?? "\u00a0"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {myListings.length > 0 && (
        <>
          <h3>Your listings</h3>
          <table>
            <thead><tr><th className="r">Payout</th><th className="r">Asking</th><th className="r">Buyer's yield</th><th /></tr></thead>
            <tbody>
              {myListings.map((l) => (
                <tr key={l.unit}>
                  <td className="amt r" data-label="Payout"><Amount l={claims.get(l.unit)?.lovelace} /></td>
                  <td className="amt r" data-label="Asking"><Fig l={l.price} />
                    {l.inspection?.reason && <p className="evidence">{l.inspection.state} · {l.inspection.message}</p>}
                  </td>
                  <td className="off r" data-label="Buyer's yield">{(() => { const c = claims.get(l.unit); return pct(c && !l.inspection?.reason && l.inspection?.net !== undefined ? yieldOf(l.price, l.inspection.net, c.maturation) : undefined); })()}</td>
                  <td className="r go grow"><Act className="quiet" disabled={busy} onAct={() => run("Cancel listing", () => r.cancel(conn!.wallet, l))}>Cancel</Act></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

export function Investor({ session, conn, snap, claims, busy, run, feeBps, refreshOffers }: PaneProps & { refreshOffers: () => Promise<void> }) {
  const now = useClock();
  const r = session.ripman;
  // Best yield first: that is the question a buyer comes with.
  const listings = (snap?.listings ?? [])
    .filter((l) => l.seller !== conn?.address)
    .map((l) => {
      const c = claims.get(l.unit);
      return { l, c, y: c && l.inspection?.net !== undefined ? yieldOf(l.price, l.inspection.net, c.maturation) : undefined };
    })
    .sort((a, b) => (b.y ?? -Infinity) - (a.y ?? -Infinity));
  const asked = listings.reduce((s, x) => s + x.l.price, 0n);
  const expectedNet = listings.every(x => x.l.inspection?.net !== undefined)
    ? listings.reduce((s, x) => s + x.l.inspection!.net!, 0n) : undefined;
  const mine = snap?.mine ?? [];
  return (
    <>
      <h3>Claims for sale</h3>
      <p className="sub">Only verified offers are available. Oversight can pause or reclaim unsettled payouts under treasury rules. Network fees are separate.</p>
      <NeedWallet conn={conn} />
      {listings.length === 0 ? (
        <p className="empty">No verified offers are available right now.</p>
      ) : (
        <>
        <p className="tally">
          <span><b>{listings.length}</b> for sale</span>
          <span><b>{ada(asked).slice(0, -4)}</b> ada asked</span>
          {expectedNet !== undefined && <>
            <span><b>{ada(expectedNet)}</b> expected net</span>
            <span><b>{ada(expectedNet - asked)}</b> before network fees</span>
          </>}
          <span>best <b className="hot">{pct(listings[0]!.y)}</b> a year</span>
        </p>
        <table>
          <thead><tr><th className="r">You pay</th><th className="r">Expected net</th><th className="r">Discount</th><th className="r">Yield, a year</th><th>Matures</th><th /></tr></thead>
          <tbody>
            {listings.map(({ l, c, y }) => {
              const expired = l.inspection?.expiresAt !== undefined && now > l.inspection.expiresAt;
              return (
                <tr key={l.unit}>
                  <td className="amt r" data-label="You pay"><Fig l={l.price} />
                    {l.inspection && <details className="evidence">
                      <summary>{l.inspection.network === "sample" ? "Sample" : "Verified"} · {l.inspection.state}</summary>
                      <p>{l.inspection.network} · Demo treasury · Fund</p>
                      <p>Face <Amount l={l.inspection.face} /> · Fee <Amount l={l.inspection.fee} /> · Net <Amount l={l.inspection.net} /></p>
                      <p>Claim <code>{l.unit}</code></p>
                      <p>Treasury <code>{l.inspection.treasury}</code></p>
                      {l.inspection.funding && <p>Funding <code>{l.inspection.funding.txHash}#{l.inspection.funding.outputIndex}</code></p>}
                      {l.inspection.backing && <p>Backing <code>{l.inspection.backing.txHash}#{l.inspection.backing.outputIndex}</code></p>}
                      {l.inspection.treasuryRoot && <p>Treasury origin <code>{l.inspection.treasuryRoot.txHash}#{l.inspection.treasuryRoot.outputIndex}</code></p>}
                      {l.inspection.margin !== undefined && <p>Net minus price <Amount l={l.inspection.margin} /> before network fees</p>}
                      <p>Checked {when(l.inspection.observedAt)}</p>
                    </details>}
                  </td>
                  <td className="amt r" data-label="Expected net"><Amount l={l.inspection?.net} /></td>
                  <td className="num r" data-label="Discount">{c ? pct(discountOf(l.price, c.lovelace)) : ""}</td>
                  <td className="off r" data-label="Yield, a year">{pct(y)}</td>
                  <td className="state" data-label="Matures" title={c?.maturation ? when(c.maturation) : undefined}>{c?.settled ? "Already settled" : c?.maturation ? inDays(c.maturation) : ""}</td>
                  <td className="r go">
                    <details className="evidence" key={[l.utxo.input.txHash, l.utxo.input.outputIndex, l.inspection?.backing?.txHash, l.inspection?.backing?.outputIndex, l.inspection?.state, l.price, l.inspection?.net, l.seller, conn?.address].join(":")}>
                      <summary>Review purchase</summary>
                      <p>Pay {ada(l.price)} to <code>{l.seller}</code></p>
                      <p>Expected net <Amount l={l.inspection?.net} /> before network costs.</p>
                      {l.inspection?.net !== undefined && l.price > l.inspection.net && <p>Price exceeds the expected payout.</p>}
                      {!conn && <p>Connect a wallet to buy.</p>}
                      {l.inspection?.oversight?.canSweep && <p>Oversight can pause or reclaim this payout.</p>}
                      {l.inspection?.network === "sample" && <p>Sample only. Purchases disabled.</p>}
                      {expired && <p>Quote expired. Refresh and review the terms again.</p>}
                      {expired ? <Act className="quiet" disabled={busy} onAct={refreshOffers}>Refresh offers</Act> :
                      <Act className="primary" disabled={!conn || busy || l.inspection?.network === "sample" || !l.inspection?.purchasable || l.inspection.net === undefined} onAct={() => run("Buy claim", () => r.buy(conn!.wallet, l))}>Buy</Act>}
                    </details>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </>
      )}

      {!!snap?.blocked?.length && <section>
        <h3>Unavailable offers</h3>
        <p className="sub">Excluded from market totals. Verification runs again on new blocks.</p>
        {snap.blocked.map(l => <details className="evidence" key={l.utxo.input.txHash + ":" + l.utxo.input.outputIndex}>
          <summary>{l.inspection?.state} · {l.unit.slice(-12)} · {l.inspection?.message}</summary>
          <code>{l.unit}</code>
          <p>{session.network} · Asked {ada(l.price)} · Purchase unavailable</p>
        </details>)}
      </section>}
      <h3>Your claims</h3>
      {mine.length === 0 ? (
        <p className="empty">No claims in this wallet.</p>
      ) : (
        <>
        <Portfolio units={mine} claims={claims} feeBps={feeBps} />
        <table>
          <thead><tr><th className="r">Payout</th><th>Status</th><th /></tr></thead>
          <tbody>
            {mine.map((unit) => {
              const c = claims.get(unit);
              return (
                <tr key={unit}>
                  <td className="amt r" data-label="Payout"><Amount l={c?.lovelace} /></td>
                  <td className={c?.settled ? "state ready" : "state"} data-label="Status">{c?.settled ? "Settled, ready to collect" : c?.maturation ? <>Matures in <Countdown to={c.maturation} done="now, waiting to be settled" /></> : "No confirmed backing"}</td>
                  <td className="r go">{c?.settled && <Act className="primary" disabled={busy} onAct={() => run("Collect payout", () => r.exit(conn!.wallet, unit))}>Collect</Act>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </>
      )}
    </>
  );
}

export function Keeper({ session, conn, snap, busy, run }: PaneProps) {
  const r = session.ripman;
  const now = useClock();
  const cap = snap?.meter ? room(snap.meter, now) : undefined;
  const due = (snap?.advances ?? []).filter((a) => a.milestones.some((m) => m.state === "matured"));
  const settlements = snap?.settlements ?? [];
  return (
    <>
      <h3>Matured payouts to settle</h3>
      <p className="sub">Anyone can run these. Settling moves matured payouts from the treasury's vendor contract into the claim vault; delivering pays a settled payout to whoever holds its claim. Neither needs the vendor's or the holder's signature.</p>
      <NeedWallet conn={conn} />
      {due.length === 0 ? (
        <p className="empty">Nothing has matured.</p>
      ) : (
        <table>
          <thead><tr><th>Advance</th><th>Matured</th><th className="r">Amount</th><th /></tr></thead>
          <tbody>
            {due.map((a) => {
              const matured = a.milestones.filter((m) => m.state === "matured");
              return (
                <tr key={`${a.utxo.input.txHash}#${a.utxo.input.outputIndex}`}>
                  <td className="mono" data-label="Advance" title={a.utxo.input.txHash}>{a.utxo.input.txHash.slice(0, 10)}…</td>
                  <td className="state" data-label="Matured">{matured.length} of {a.milestones.length}</td>
                  <td className="amt r" data-label="Amount"><Fig l={matured.reduce((s, m) => s + m.lovelace, 0n)} /></td>
                  <td className="r go"><Act className="primary" disabled={!conn || busy} onAct={() => run("Settle", () => r.settle(conn!.wallet, a))}>Settle</Act></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h3>Settled payouts to deliver</h3>
      {cap && (
        <p className="tally">
          <span><b>{ada(cap.left).slice(0, -4)}</b> ada can go out this window</span>
          {cap.resetsAt && <span>resets in <b>{left(cap.resetsAt, now)}</b></span>}
        </p>
      )}
      {settlements.length === 0 ? (
        <p className="empty">The vault is empty.</p>
      ) : (
        <table>
          <thead><tr><th className="r">Amount</th><th>Cap</th><th /></tr></thead>
          <tbody>
            {settlements.map((s) => {
              const over = !!cap && s.lovelace > cap.left;
              return (
              <tr key={s.unit}>
                <td className="amt r" data-label="Amount"><Fig l={s.lovelace} /></td>
                <td className={over ? "state" : "state ready"} data-label="Cap">{!cap ? "" : over ? (cap.resetsAt ? <>Over this window's cap, fits in <Countdown to={cap.resetsAt} done="now" /></> : "Larger than the whole cap: the holder collects it") : "Fits in this window"}</td>
                <td className="r go grow">
                  <Act
                    disabled={!conn || busy || over}
                    onAct={() =>
                      run("Deliver", async () => {
                        const holder = await r.holderOf(s.unit);
                        if (!holder) throw new Error("Could not find a single holder for this claim.");
                        return r.deliver(conn!.wallet, s, holder);
                      })
                    }
                  >
                    Deliver to holder
                  </Act>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

/**
 * Set an asking price by its discount: a slider over 0 to 30% off the payout
 * that writes the price into the field, and follows the field when it is typed.
 */
function Discount({ payout, price, onPrice }: { payout: bigint; price?: string; onPrice: (p: string) => void }) {
  let discount: number | undefined;
  try { discount = discountOf(toLovelace(price ?? ""), payout); } catch { /* empty or incomplete input */ }
  const off = Math.min(30, Math.max(0, discount ?? 0));
  return (
    <label className="discount">
      <span>Discount</span>
      <input
        type="range"
        min={0}
        max={30}
        step={0.25}
        value={off}
        style={{ "--k": `${(off / 30) * 100}%` } as CSSProperties}
        onChange={(e) => onPrice(discountedPrice(payout, Math.round(Number(e.target.value) * 100)))}
        aria-valuetext={`${off.toFixed(2)}% off`}
      />
      <b>{discount === undefined ? "—" : discount.toFixed(2) + "%"}</b>
    </label>
  );
}

/** What the claims in a wallet add up to, and the next one to mature. */
function Portfolio({ units, claims, feeBps }: { units: string[]; claims: Map<string, import("./types").ClaimInfo>; feeBps: number }) {
  const cs = units.map((u) => claims.get(u)).filter((c): c is import("./types").ClaimInfo => !!c);
  // A settled claim's amount is already net of the fee; a waiting one pays the fee at settlement.
  const ready = cs.filter((c) => c.settled).reduce((s, c) => s + c.lovelace, 0n);
  const net = cs.reduce((sum, c) => sum + (c.settled ? c.lovelace : netPayout(c.lovelace, feeBps)), 0n);
  const next = cs.filter((c) => !c.settled && c.maturation).map((c) => c.maturation!).sort((a, b) => a - b)[0];
  return (
    <p className="tally">
      <span><b>{cs.length}</b> claim{cs.length === 1 ? "" : "s"}</span>
      <span><b>{ada(net).slice(0, -4)}</b> ada to collect after the fee</span>
      {ready > 0n && <span><b className="hot">{ada(ready).slice(0, -4)}</b> ada ready now</span>}
      {next && <span>next matures in <b><Countdown to={next} /></b></span>}
    </p>
  );
}
