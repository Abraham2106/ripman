import { useCallback, useEffect, useMemo, useState } from "react";
import type { app } from "ripman-off-chain";

import { ada, connectWallet, type Connected, type Installed, installedWallets, openSession, type Session, toLovelace, when } from "./chain";
import { ENV_KEY, NETWORK } from "./config";

type Tab = "overview" | "vendor" | "investor" | "keeper";

type Snapshot = {
  advances: app.Advance[];
  listings: app.Listing[];
  settlements: app.Settlement[];
  mine: string[];
  treasury: bigint;
  at: number;
};

/** What we know about a claim: the payout it is for, settled or not. */
type ClaimInfo = { unit: string; lovelace: bigint; maturation?: number; settled: boolean };

export function App() {
  const [apiKey, setApiKey] = useState(ENV_KEY);
  const [session, setSession] = useState<Session>();
  const [wallets, setWallets] = useState<Installed[]>([]);
  const [conn, setConn] = useState<Connected>();
  const [snap, setSnap] = useState<Snapshot>();
  const [tab, setTab] = useState<Tab>("overview");
  const [busy, setBusy] = useState<string>();
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string>();

  const say = (line: string) => setLog((l) => [`${new Date().toLocaleTimeString()}  ${line}`, ...l].slice(0, 30));

  useEffect(() => {
    installedWallets().then(setWallets, () => setWallets([]));
    if (NETWORK === "devnet" || ENV_KEY) void connect(ENV_KEY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect(key: string) {
    setError(undefined);
    try {
      setSession(await openSession(key));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const refresh = useCallback(async () => {
    if (!session) return;
    const r = session.ripman;
    const t = r.deployment.scripts?.treasury;
    const [advances, listings, settlements, mine, treasuryUtxos] = await Promise.all([
      r.advances(),
      r.listings(),
      r.settlements(),
      conn ? r.claimsIn(conn.wallet) : Promise.resolve([]),
      t ? r.net.provider.fetchAddressUTxOs(t.treasuryAddress) : Promise.resolve([]),
    ]);
    const treasury = treasuryUtxos.reduce(
      (s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
      0n,
    );
    setSnap({ advances, listings, settlements, mine, treasury, at: Date.now() });
  }, [session, conn]);

  useEffect(() => {
    refresh().catch((e) => setError((e as Error).message));
  }, [refresh]);

  const claims = useMemo(() => {
    const m = new Map<string, ClaimInfo>();
    for (const a of snap?.advances ?? [])
      for (const ms of a.milestones) m.set(ms.claimUnit, { unit: ms.claimUnit, lovelace: ms.lovelace, maturation: ms.maturation, settled: false });
    for (const s of snap?.settlements ?? []) m.set(s.unit, { unit: s.unit, lovelace: s.lovelace, settled: true });
    return m;
  }, [snap]);

  /** Run one action: show progress, log the result, refresh. */
  async function run(label: string, f: () => Promise<string | void>) {
    setBusy(label);
    setError(undefined);
    try {
      const hash = await f();
      say(`${label}: done${hash ? ` (tx ${hash.slice(0, 16)}…)` : ""}`);
      await refresh();
    } catch (e) {
      setError(`${label}: ${(e as Error).message}`);
    } finally {
      setBusy(undefined);
    }
  }

  const fake = NETWORK !== "mainnet";

  return (
    <main>
      <header>
        <h1>Ripman</h1>
        <span className="badge">{NETWORK}</span>
        {conn ? (
          <span className="addr" title={conn.address}>{conn.address.slice(0, 14)}…{conn.address.slice(-6)}</span>
        ) : (
          <WalletPicker wallets={wallets} disabled={!session} onPick={(id) => run("Connect wallet", async () => setConn(await connectWallet(id, session!.ripman.net.networkId)))} />
        )}
      </header>
      <p className="lede">Sell a treasury milestone payout today at a discount; whoever holds its claim collects when it matures.</p>
      {fake && (
        <p className="fake">FAKE treasury: on {NETWORK} this app runs against our own instance of the Intersect treasury contracts, which anyone may fund vendor contracts from. Amounts are test ada.</p>
      )}

      {!session && NETWORK !== "devnet" && (
        <section>
          <h2>Connect to {NETWORK}</h2>
          <p>Paste a Demeter API key for {NETWORK}. It stays in this page's memory only.</p>
          <form onSubmit={(e) => { e.preventDefault(); void connect(apiKey); }}>
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Demeter API key" autoComplete="off" />
            <button type="submit">Connect</button>
          </form>
        </section>
      )}

      {error && <p className="error">{error}</p>}
      {busy && <p className="busy">{busy}…</p>}

      {session && (
        <>
          <nav>
            {(["overview", "vendor", "investor", "keeper"] as Tab[]).map((t) => (
              <button key={t} className={t === tab ? "on" : ""} onClick={() => setTab(t)}>{t}</button>
            ))}
            <button onClick={() => run("Refresh", refresh)} disabled={!!busy}>refresh</button>
          </nav>
          {tab === "overview" && <Overview snap={snap} session={session} />}
          {tab === "vendor" && <Vendor session={session} conn={conn} snap={snap} claims={claims} busy={!!busy} run={run} say={say} />}
          {tab === "investor" && <Investor session={session} conn={conn} snap={snap} claims={claims} busy={!!busy} run={run} />}
          {tab === "keeper" && <Keeper session={session} conn={conn} snap={snap} claims={claims} busy={!!busy} run={run} />}
        </>
      )}

      {log.length > 0 && (
        <section className="log">
          <h2>Activity</h2>
          <ul>{log.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </section>
      )}
    </main>
  );
}

function WalletPicker({ wallets, disabled, onPick }: { wallets: Installed[]; disabled: boolean; onPick: (id: string) => void }) {
  if (wallets.length === 0) return <span className="muted">No CIP-30 wallet found in this browser</span>;
  return (
    <span className="wallets">
      {wallets.map((w) => (
        <button key={w.id} disabled={disabled} onClick={() => onPick(w.id)}>
          <img src={w.icon} alt="" width={16} height={16} /> {w.name}
        </button>
      ))}
    </span>
  );
}

type Props = {
  session: Session;
  conn?: Connected;
  snap?: Snapshot;
  claims: Map<string, ClaimInfo>;
  busy: boolean;
  run: (label: string, f: () => Promise<string | void>) => Promise<void>;
};

function Overview({ snap, session }: { snap?: Snapshot; session: Session }) {
  if (!snap) return <p className="muted">Reading the chain…</p>;
  const held = snap.advances.reduce((s, a) => s + a.held, 0n);
  const waiting = snap.settlements.reduce((s, x) => s + x.lovelace, 0n);
  const t = session.ripman.deployment.scripts?.treasury;
  return (
    <section>
      <h2>On chain now</h2>
      <dl className="stats">
        <div><dt>Treasury</dt><dd>{ada(snap.treasury)}</dd></div>
        <div><dt>Open advances</dt><dd>{snap.advances.length}</dd></div>
        <div><dt>Held for milestones</dt><dd>{ada(held)}</dd></div>
        <div><dt>Claims for sale</dt><dd>{snap.listings.length}</dd></div>
        <div><dt>Settled, waiting for holders</dt><dd>{ada(waiting)}</dd></div>
      </dl>
      <p className="muted">Read from the chain at {new Date(snap.at).toLocaleTimeString()}. Platform fee: {(session.ripman.deployment.fee?.bps ?? 0) / 100}% of each payout at settlement (a placeholder).</p>
      {t && <p className="muted mono">treasury {t.treasuryAddress}</p>}
    </section>
  );
}

function needWallet(conn?: Connected) {
  return conn ? null : <p className="muted">Connect a wallet to act.</p>;
}

type Row = { date: string; amount: string };

function Vendor({ session, conn, snap, claims, busy, run, say }: Props & { say: (l: string) => void }) {
  const r = session.ripman;
  const [rows, setRows] = useState<Row[]>([{ date: "", amount: "" }]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const mine = snap?.mine ?? [];
  const myListings = (snap?.listings ?? []).filter((l) => l.seller === conn?.address);

  const open = () =>
    run("Open advance", async () => {
      const payouts = rows.map((row) => {
        const maturation = new Date(row.date).getTime();
        if (!Number.isFinite(maturation)) throw new Error("Every milestone needs a date.");
        return { maturation, lovelace: toLovelace(row.amount) };
      });
      const a = await r.openAdvance(conn!.wallet, payouts, (s) => say(s));
      say(`advance opened: ${a.milestones.length} claims, ${ada(a.held)} held`);
    });

  return (
    <section>
      <h2>Open an advance</h2>
      {needWallet(conn)}
      <p>One claim token per milestone payout goes to your wallet. Sell any of them today; the buyer collects when it matures.</p>
      {rows.map((row, i) => (
        <div className="row" key={i}>
          <label>Matures <input type="datetime-local" value={row.date} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} /></label>
          <label>Payout (ada) <input inputMode="decimal" value={row.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} /></label>
          {rows.length > 1 && <button onClick={() => setRows(rows.filter((_, j) => j !== i))}>remove</button>}
        </div>
      ))}
      <div className="row">
        {rows.length < 3 && <button onClick={() => setRows([...rows, { date: "", amount: "" }])}>add milestone</button>}
        <button className="primary" disabled={!conn || busy} onClick={open}>Open advance</button>
      </div>

      <h2>Your claims</h2>
      {mine.length === 0 && <p className="muted">None in this wallet.</p>}
      <table>
        <tbody>
          {mine.map((unit) => {
            const c = claims.get(unit);
            return (
              <tr key={unit}>
                <td>{c ? ada(c.lovelace) : "?"}</td>
                <td>{c?.settled ? "settled, in the vault" : c?.maturation ? `matures ${when(c.maturation)}` : ""}</td>
                <td>
                  <input inputMode="decimal" placeholder="price in ada" value={prices[unit] ?? ""} onChange={(e) => setPrices({ ...prices, [unit]: e.target.value })} />
                  <button disabled={busy} onClick={() => run("List claim", () => r.list(conn!.wallet, unit, toLovelace(prices[unit] ?? "")))}>list</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {myListings.length > 0 && (
        <>
          <h2>Your listings</h2>
          <table>
            <tbody>
              {myListings.map((l) => (
                <tr key={l.unit}>
                  <td>{ada(claims.get(l.unit)?.lovelace ?? 0n)} payout</td>
                  <td>for {ada(l.price)}</td>
                  <td><button disabled={busy} onClick={() => run("Cancel listing", () => r.cancel(conn!.wallet, l))}>cancel</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function Investor({ session, conn, snap, claims, busy, run }: Props) {
  const r = session.ripman;
  const listings = (snap?.listings ?? []).filter((l) => l.seller !== conn?.address);
  const mine = snap?.mine ?? [];
  return (
    <section>
      <h2>Claims for sale</h2>
      {needWallet(conn)}
      {listings.length === 0 && <p className="muted">Nothing listed right now.</p>}
      <table>
        <thead><tr><th>You pay</th><th>You collect</th><th>Discount</th><th>Matures</th><th /></tr></thead>
        <tbody>
          {listings.map((l) => {
            const c = claims.get(l.unit);
            const discount = c && c.lovelace > 0n ? Number(((c.lovelace - l.price) * 10000n) / c.lovelace) / 100 : undefined;
            return (
              <tr key={l.unit}>
                <td>{ada(l.price)}</td>
                <td>{c ? ada(c.lovelace) : "?"}</td>
                <td>{discount !== undefined ? `${discount}%` : ""}</td>
                <td>{c?.settled ? "already settled" : c?.maturation ? when(c.maturation) : ""}</td>
                <td><button disabled={!conn || busy} onClick={() => run("Buy claim", () => r.buy(conn!.wallet, l))}>buy</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted">The amount you collect is the payout after the platform fee is taken at settlement.</p>

      <h2>Your claims</h2>
      {mine.length === 0 && <p className="muted">None in this wallet.</p>}
      <table>
        <tbody>
          {mine.map((unit) => {
            const c = claims.get(unit);
            return (
              <tr key={unit}>
                <td>{c ? ada(c.lovelace) : "?"}</td>
                <td>{c?.settled ? "settled, ready to collect" : c?.maturation ? `matures ${when(c.maturation)}` : ""}</td>
                <td>{c?.settled && <button disabled={busy} onClick={() => run("Collect payout", () => r.exit(conn!.wallet, unit))}>collect</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Keeper({ session, conn, snap, busy, run }: Props) {
  const r = session.ripman;
  const due = (snap?.advances ?? []).filter((a) => a.milestones.some((m) => m.state === "matured"));
  return (
    <section>
      <h2>Matured payouts to settle</h2>
      <p>Anyone can do this. Settling moves matured payouts from the treasury's vendor contract into the claim vault; delivering pays a settled payout to whoever holds its claim. Neither needs the vendor's or the holder's signature.</p>
      {needWallet(conn)}
      {due.length === 0 && <p className="muted">Nothing has matured.</p>}
      <table>
        <tbody>
          {due.map((a) => (
            <tr key={`${a.utxo.input.txHash}#${a.utxo.input.outputIndex}`}>
              <td>{a.milestones.filter((m) => m.state === "matured").length} matured</td>
              <td>{ada(a.milestones.filter((m) => m.state === "matured").reduce((s, m) => s + m.lovelace, 0n))}</td>
              <td><button disabled={!conn || busy} onClick={() => run("Settle", () => r.settle(conn!.wallet, a))}>settle</button></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Settled payouts to deliver</h2>
      {(snap?.settlements ?? []).length === 0 && <p className="muted">The vault is empty.</p>}
      <table>
        <tbody>
          {(snap?.settlements ?? []).map((s) => (
            <tr key={s.unit}>
              <td>{ada(s.lovelace)}</td>
              <td>
                <button
                  disabled={!conn || busy}
                  onClick={() =>
                    run("Deliver", async () => {
                      const holder = await r.holderOf(s.unit);
                      if (!holder) throw new Error("Could not find a single holder for this claim.");
                      return r.deliver(conn!.wallet, s, holder);
                    })
                  }
                >
                  deliver
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
