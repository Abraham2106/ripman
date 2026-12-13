import { type CSSProperties, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { app } from "ripman-off-chain";

import type { Connected, Session } from "./chain";
import { ClaimReceipt, PreprodLedger } from "./PreprodLedger";
import { ENV_KEY, NETWORK, deploymentFor } from "./config";
import { type Installed, installedWallets } from "./wallets";
import { INTERSECT, sum, upcoming } from "./intersect";
import { Feed, Holdings, MeterGauge, Ticker, YieldCurve } from "./charts";
import { Build } from "./build";
import { Flow, Ladder, pct, TermSheet, yieldOf } from "./market";
import { AdaTween, CountTween } from "./motion";
import { Act, Investor, Keeper, Vendor } from "./panes";
import { SAMPLE, SAMPLE_ADDRESS, sampleSession, sampleSnapshot } from "./sample";
import type { ClaimInfo, Snapshot, Tab } from "./types";

const SPEC = "https://github.com/Abraham2106/ripman/blob/main/spec/milestone-receivable.md";
const REPO = "https://github.com/Abraham2106/ripman";

const TABS: { id: Tab; label: string }[] = [
  { id: "vendor", label: "Sell payouts" },
  { id: "investor", label: "Buy claims" },
  { id: "keeper", label: "Settle" },
];

/** Lovelace as a figure and its unit, for the ledger. */
function Ada({ l }: { l?: bigint }) {
  if (l === undefined) return <>—</>;
  const n = (Number(l) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 });
  return <>{n}<small>ada</small></>;
}

const short = (a: string) => `${a.slice(0, 12)}…${a.slice(-6)}`;

export function App() {
  const [apiKey, setApiKey] = useState(ENV_KEY);
  const [session, setSession] = useState<Session | undefined>(SAMPLE ? sampleSession(NETWORK) : undefined);
  const [wallets, setWallets] = useState<Installed[]>([]);
  const [conn, setConn] = useState<Connected | undefined>(SAMPLE ? { wallet: {} as app.Wallet, address: SAMPLE_ADDRESS } : undefined);
  const [snap, setSnap] = useState<Snapshot>();
  const [tip, setTip] = useState<app.Tip>();
  // The feed's first read shows as it is; only what lands after it slides in.
  const firstSeen = useRef<Set<string>>(undefined);
  const [tab, setTab] = useState<Tab>("investor");
  const [step, setStep] = useState("");
  const [phase, setPhase] = useState<app.TxProgress>();
  const [receipts, setReceipts] = useState<string[]>([]);
  const [busy, setBusy] = useState<string>();
  const [log, setLog] = useState<{ at: string; line: string }[]>([]);
  const confirmed = receipts[0];
  const running = useRef(false);
  const [error, setError] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  const [connecting, setConnecting] = useState(false);
  // The hero print runs once its image has arrived, never over an empty plate.
  const [inked, setInked] = useState(false);
  const steps = usePrintOnView<HTMLDivElement>();

  const say = (line: string) => setLog((l) => [{ at: new Date().toLocaleTimeString(), line }, ...l].slice(0, 30));

  useEffect(() => {
    setWallets(installedWallets());
    // Some extensions inject window.cardano a moment after the page loads.
    const late = setTimeout(() => setWallets(installedWallets()), 1000);
    if (!SAMPLE && (NETWORK === "devnet" || ENV_KEY)) void connect(ENV_KEY);
    return () => clearTimeout(late);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect(key: string) {
    setError(undefined);
    try {
      setSession(await (await import("./chain")).openSession(key));
    } catch {
      setError("Connection failed. Check the network, deployment and provider key.");
    }
  }

  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    if (!session) return;
    if (SAMPLE) return setSnap(sampleSnapshot());
    try {
      const r = session.ripman;
      const t = r.deployment.scripts?.treasury;
      const [{ advances, listings, settlements, blocked }, mine, treasuryUtxos, meter, events] = await Promise.all([
        r.claims.market(),
        conn ? r.claimsIn(conn.wallet) : Promise.resolve([]),
        t ? r.net.provider.fetchAddressUTxOs(t.treasuryAddress) : Promise.resolve([]),
        session.live.meter().catch(() => undefined),
        session.live.activity(10).catch(() => [] as app.ChainEvent[]),
      ]);
      const treasury = treasuryUtxos.reduce(
        (s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );
      if (request !== sequence.current) return;
      setUnavailable(false);
      firstSeen.current ??= new Set(events.map((e) => e.hash));
      setSnap({ advances, listings, blocked, settlements, mine, treasury, meter, events, at: Date.now() });
    } catch (error) {
      if (request === sequence.current) {
        setUnavailable(true);
        setSnap(undefined);
        throw error;
      }
    }
  }, [session, conn]);

  async function refreshOffers() {
    setError(undefined);
    try {
      await refresh();
    } catch {
      setUnavailable(true);
    }
  }

  // Follow the chain: read the tip every few seconds and re-read the app's
  // state whenever a new block lands. Paused while the tab is hidden.
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!session) return;
    let alive = true;
    let last = -1;
    let timer: ReturnType<typeof setTimeout>;
    const every = NETWORK === "devnet" ? 3_000 : 15_000;
    const beat = async () => {
      if (document.visibilityState !== "hidden") {
        try {
          const t = await session.live.tip();
          if (!alive) return;
          setTip(t);
          if (last !== -1 && t.height !== last) await latest.current();
          last = t.height;
        } catch {
          if (alive) {
            setUnavailable(true);
            sequence.current++;
            setSnap(undefined);
            last = -2;
          }
        }
      }
      if (alive) timer = setTimeout(beat, every);
    };
    void beat();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session]);

  useEffect(() => {
    void refresh().catch(() => setUnavailable(true));
  }, [refresh]);

  const claims = useMemo(() => {
    const m = new Map<string, ClaimInfo>();
    for (const a of snap?.advances ?? [])
      for (const ms of a.milestones) m.set(ms.claimUnit, { unit: ms.claimUnit, lovelace: ms.lovelace, maturation: ms.maturation, settled: false });
    for (const s of snap?.settlements ?? []) m.set(s.unit, { unit: s.unit, lovelace: s.lovelace, settled: true });
    return m;
  }, [snap]);

  function onStep(label: string, index: number, total: number) {
    say(label);
    setStep(`Step ${index} of ${total} · ${label}`);
    setPhase(undefined);
  }

  /** Run one action: show progress, log the result, refresh. */
  async function run(label: string, f: () => Promise<string | void>) {
    if (running.current) return;
    running.current = true;
    setBusy(label);
    setStep("");
    setPhase(undefined);
    const client = session?.ripman;
    if (client && !SAMPLE) client.onTransaction = event => {
      setPhase(event);
      if (event.phase === "indexed") {
        setReceipts(previous => [event.hash, ...previous.filter(h => h !== event.hash)].slice(0, 8));
      } else if (event.phase === "submitted") {
        setReceipts(previous => previous.filter(h => h !== event.hash));
      }
    };
    setError(undefined);
    try {
      const hash = await f();
      say(`${label}: done${hash ? ` (tx ${hash.slice(0, 16)}…)` : ""}`);
      await latest.current().catch(() => {
        setSnap(undefined);
        setError("Action completed. Refresh to see the latest chain data.");
      });
    } catch (e) {
      // An empty wallet is the most common first-run failure; say so plainly.
      const empty = !(e instanceof Error && e.name === "SubmissionError") && !SAMPLE && conn && label !== "Connect wallet"
        && (await conn.wallet.getUtxos().then((u) => u.length === 0, () => false));
      if (empty) {
        setError(`${label}: This wallet has no test ada on ${NETWORK}. Fund it from the Cardano testnet faucet (choose ${NETWORK}), wait for it to arrive, then try again.`);
        setBusy(undefined);
        return;
      }
      const hash = (e as {txHash?: unknown} | null)?.txHash;
      const message = e instanceof Error && e.name === "SubmissionError"
        ? e.message + (typeof hash === "string" && /^[0-9a-f]{64}$/i.test(hash) ? " " + hash : "")
        : SAMPLE ? "Sample data only. Connect to a network to act."
        : e instanceof Error && (e.name === "ClaimError" || e.message === "Every milestone needs a date." ||
            e.message === "Enter a positive ada amount with at most six decimal places.") ? e.message
        : e instanceof Error && e.message.startsWith("the wallet needs") ? `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.`
        : label === "Connect wallet" ? "Check wallet permissions and the selected network."
        : "Could not confirm the action. Check wallet activity before retrying.";
      setError(label + ": " + message);
      // Surface the error even when the same provider also stalls during refresh.
      void latest.current().catch(() => {});
    } finally {
      running.current = false;
      if (client && !SAMPLE) client.onTransaction = undefined;
      setBusy(undefined);
    }
  }

  const test = NETWORK !== "mainnet";
  const held = snap?.advances.reduce((s, a) => s + a.held, 0n);
  const waiting = snap?.settlements.reduce((s, x) => s + x.lovelace, 0n);
  const deployment = session?.ripman.deployment ?? deploymentFor(NETWORK);
  const recorded = NETWORK === "preprod" && !SAMPLE && !snap;
  const feeBps = deployment?.fee?.bps ?? 0;
  const fee = feeBps / 100;
  const treasuryAddr = deployment?.scripts?.treasury?.treasuryAddress;
  const pane = { session: session!, conn, snap, claims, busy: !!busy, run, feeBps };
  const asked = snap?.listings.reduce((s, l) => s + l.price, 0n);
  const best = snap?.listings.reduce<number | undefined>((m, l) => {
    const c = claims.get(l.unit);
    const y = c && !c.settled && l.inspection?.net !== undefined ? yieldOf(l.price, l.inspection.net, c.maturation) : undefined;
    return y !== undefined && (m === undefined || y > m) ? y : m;
  }, undefined);
  const stamp = snap ? `Read from the chain at ${new Date(snap.at).toLocaleTimeString()}, again on every new block` : unavailable ? "Chain unavailable" : session ? "Reading the chain…" : "Not connected";

  return (
    <>
      {test && (
        <div className="strip">
          <div className="wrap"><b>Test ada</b>On {NETWORK}, Ripman runs against its own demo instance of the Intersect treasury contracts. Anyone may fund vendor contracts from it.</div>
        </div>
      )}

      <div className="wrap">
        <header className="bar">
          <a className="mark" href="#top"><strong>Ripman</strong><span>treasury receivables</span></a>
          <nav>
            <a href="#live">{recorded ? "Preprod activity" : "Live"}</a>
            <a href="#how">How it works</a>
            <a href="#console">Console</a>
            <a href="#build">Build on it</a>
            <a href={SPEC} target="_blank" rel="noreferrer">Spec</a>
          </nav>
          <span className="net">{NETWORK}</span>
          {conn ? (
            <span className="who" title={conn.address}>{short(conn.address)}</span>
          ) : (
            <WalletPicker wallets={wallets} disabled={!session || !!busy} onPick={(id) => run("Connect wallet", async () => setConn(await (await import("./chain")).connectWallet(id, session!.ripman.net.networkId)))} />
          )}
        </header>

        <section className="hero" id="top">
          <div>
            <p className="kicker">Cardano treasury · milestone receivables</p>
            <h1>Turn Cardano treasury milestones into <em>tradable claims.</em></h1>
            <p className="lede">
              Ripman lets vendors sell future payouts and gives developers a TypeScript SDK to verify claim provenance, settlement and marketplace eligibility.
            </p>
            <div className="ctas">
              {NETWORK === "preprod" && <a className="btn primary" href="/preprod.html">Explore a real transaction ↗</a>}
              <a className="btn" href={REPO + "/blob/main/docs/DEVX.md"}>Build with the SDK ↗</a>
              <a className="btn" href="#console">{NETWORK === "preprod" ? "Launch Preprod" : "Open the console"} ↓</a>
            </div>
          </div>
          <figure className="plate" data-inked={inked || undefined}>
            <div className="ground">
              <span className="print">
                <img
                  className="pixel"
                  src="/art/hero-mercury.png"
                  width={768}
                  height={1152}
                  fetchPriority="high"
                  alt="A dithered print of a marble statue of Mercury holding a coin purse"
                  ref={(el) => { if (el?.complete) setInked(true); }}
                  onLoad={() => setInked(true)}
                  onError={() => setInked(true)}
                />
              </span>
            </div>
            {recorded ? <ClaimReceipt /> : <TermSheet snap={snap} claims={claims} feeBps={feeBps} />}
            <figcaption>Mercury, patron of merchants</figcaption>
          </figure>
        </section>
      </div>

      <section className="market" id="live" aria-label={recorded ? "Treasury and recorded sale" : "The market, read from the chain"}>
        <div className="wrap">
          {recorded ? <PreprodLedger /> : <>
            <Ticker tip={tip} network={NETWORK} />
            <div className="market-top">
              <div className="headline">
                <p className="lbl">In the treasury instance</p>
                <p className="big"><AdaTween l={snap?.treasury} /></p>
                <p className="stamp"><span className={snap ? "dot live" : "dot"} />{stamp}</p>
              </div>
              <dl className="stats">
                <div><dt>Held for milestones</dt><dd><AdaTween l={held} /></dd><p>{snap ? `across ${snap.advances.length} open advance${snap.advances.length === 1 ? "" : "s"}` : "\u00a0"}</p></div>
                <div><dt>Claims for sale</dt><dd><CountTween n={snap?.listings.length} /></dd><p>{asked !== undefined ? <><Ada l={asked} /> asked</> : "\u00a0"}</p></div>
                <div><dt>Best yield on offer</dt><dd className="hot">{snap ? pct(best) : "—"}</dd><p>a year, after the {fee ?? 0}% fee</p></div>
                <div><dt>Awaiting holders</dt><dd><AdaTween l={waiting} /></dd><p>in the claim vault</p></div>
              </dl>
            </div>
            <div className="instruments">
              <YieldCurve snap={snap} claims={claims} feeBps={feeBps} />
              <MeterGauge meter={snap?.meter} known={!!snap} />
              <Feed events={snap?.events ?? []} network={NETWORK} known={!!snap} first={firstSeen.current ?? new Set()} />
            </div>
            <Holdings snap={snap} />
            <Ladder snap={snap} />
            {INTERSECT && <MainnetPanel s={INTERSECT} />}
          </>}
          <ul className="facts-row">
            <li>Treasury contracts vendored unchanged</li>
            <li>Validators written in Aiken</li>
            <li>Your wallet signs every action</li>
            <li>Platform fee {fee ?? 0}%, taken at settlement</li>
          </ul>
        </div>
      </section>

      <div className="wrap">

        <section className="how" id="how">
          <h2>Three parties, one claim token, no middleman.</h2>
          <Flow />
          <div className="steps" ref={steps.ref} data-print={steps.state}>
            <article className="step">
              <img className="pixel" src="/art/vendor-hand.png" width={480} height={480} loading="lazy" decoding="async" alt="" />
              <span className="n">01 · Vendor</span>
              <h3>Sell a payout</h3>
              <p>Open an advance on up to three of your contract's milestones. Each one mints a claim; list any of them at the price you want.</p>
            </article>
            <article className="step">
              <img className="pixel" src="/art/investor-scale.png" width={480} height={480} loading="lazy" decoding="async" alt="" />
              <span className="n">02 · Investor</span>
              <h3>Buy the claim</h3>
              <p>Compare the price with the expected payout after fees. Payments can be paused or reclaimed by treasury oversight.</p>
            </article>
            <article className="step">
              <img className="pixel" src="/art/keeper-key.png" width={480} height={480} loading="lazy" decoding="async" alt="" />
              <span className="n">03 · Keeper</span>
              <h3>Settle and deliver</h3>
              <p>Once an active payout matures, a keeper can settle it and deliver it to the holder. Only the keeper signs those transactions.</p>
            </article>
          </div>
        </section>

        <section className="console" id="console">
          <div className="console-head">
            <h2 className="title">Console</h2>
            <p className="sub">Sell a payout, buy a claim, or settle what has matured. Your wallet signs each transaction. Opening an advance takes three signatures (four the first time, if the wallet holds a single output).</p>
          </div>

          <div className="desk">
            <div className="desk-bar">
              {session ? <Tabs tab={tab} onChange={setTab} /> : <span className="desk-title">Ripman desk</span>}
              <div className="desk-meta">
                <span className="net">{NETWORK}</span>
                <span className="when">{snap ? new Date(snap.at).toLocaleTimeString() : "—"}</span>
                {session && <Act className="quiet" disabled={!!busy} onAct={refreshOffers} title="Refresh from chain">Refresh <span className="arrow spin">↻</span></Act>}
              </div>
            </div>
            <div className="desk-body">
            <div className="pane" {...(session ? { role: "tabpanel", id: "desk", "aria-labelledby": `tab-${tab}` } : {})}>
              {SAMPLE && <p className="notice sample">Sample data for layout review. None of it is on chain and every action is refused.</p>}

              {!session && NETWORK !== "devnet" && (
                <div className="connect">
                  <h3>Connect to {NETWORK}</h3>

                  <p className="sub">Select Preprod in Lace or Eternl. Enter your Demeter key for {NETWORK}. It stays in memory for this session.</p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setConnecting(true);
                      await connect(apiKey);
                      setConnecting(false);
                    }}
                  >
                    <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="blockfrost1…" autoComplete="off" aria-label="Demeter API key" />
                    <button className="primary act" type="submit" disabled={connecting} data-pending={connecting || undefined} aria-busy={connecting || undefined}>
                      <span className="act-label">Connect</span>
                      <span className="dots" aria-hidden="true"><i /><i /><i /></span>
                    </button>
                  </form>
                  {/* Under the form, not above it: a refusal must not push the field away. */}
                  {error && <p className="notice error">{error}</p>}
                </div>
              )}
              {!session && NETWORK === "devnet" && (error
                ? <div role="alert">{error} <Act onAct={() => connect(ENV_KEY)}>Retry connection</Act></div>
                : <p className="empty">Connecting to the local devnet…</p>)}
              {session && !snap && <p className="empty" role="status">
                {unavailable ? "Chain data unavailable. Check the provider and select Refresh to retry." : "Reading the chain…"}
              </p>}

              {session && confirmed && <details className="notice">
                <summary>Confirmed transactions · {short(confirmed)}</summary>
                {receipts.map(hash => <p key={hash}><TxLink hash={hash} /></p>)}
              </details>}
              {session && snap && tab === "vendor" && <Vendor {...pane} say={say} onStep={onStep} />}
              {session && snap && tab === "investor" && <Investor {...pane} refreshOffers={refreshOffers} />}
              {session && snap && tab === "keeper" && <Keeper {...pane} />}
            </div>

            <aside className="side">
              <h4>{session ? "Session" : "Deployment"}</h4>
              <dl className="facts">
                <div><dt>Network</dt><dd>{NETWORK}</dd></div>
                {session && <div><dt>Wallet</dt><dd>{conn ? short(conn.address) : "not connected"}</dd></div>}
                {treasuryAddr && <div><dt>Treasury</dt><dd title={treasuryAddr}>{short(treasuryAddr)}</dd></div>}
              </dl>
              <h4>{session ? "Activity" : "Recorded activity"}</h4>
              {log.length === 0 ? (
                NETWORK === "preprod" ? <p className="muted"><a href="/preprod.html">View the completed sale and four Lace signatures ↗</a></p> : <p className="muted mono">Activity appears after your first action.</p>
              ) : (
                <ul className="log">{log.map((l, i) => <li key={i}><time>{l.at}</time>{l.line}</li>)}</ul>
              )}
            </aside>
            </div>
          </div>
        </section>
      </div>

      <Build />

      <footer className="foot">
        <img className="pixel" src="/art/column-fragment.png" width={1200} height={800} loading="lazy" decoding="async" alt="" />
        <div className="wrap">
          <div>
            <strong>Ripman</strong>
            <p>Built on the Intersect / SundaeSwap treasury contracts, vendored unchanged. The holder's exit never depends on Ripman's upgradeable logic.</p>
            <p className="muted">Not deployed to mainnet.</p>
            <div className="links">
              <a href={SPEC} target="_blank" rel="noreferrer">Spec</a>
              <a href={REPO} target="_blank" rel="noreferrer">Source</a>
            </div>
          </div>
        </div>
      </footer>

      <Status phase={phase} step={step} busy={busy} error={session ? error : undefined} log={log} onDismiss={() => setError(undefined)} />
    </>
  );
}

/** The three desks as a segmented control: one ink plate that slides under the labels. */
function Tabs({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // Switching by keyboard is instant; only a click gets the slide.
  const [instant, setInstant] = useState(false);
  const at = TABS.findIndex((t) => t.id === tab);

  function onKey(e: KeyboardEvent) {
    const n = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (n === undefined) return;
    e.preventDefault();
    const next = (n + TABS.length) % TABS.length;
    setInstant(true);
    onChange(TABS[next]!.id);
    refs.current[next]?.focus();
  }

  return (
    <div className="tabs" role="tablist" aria-label="Console desks" style={{ "--at": at } as CSSProperties} data-instant={instant || undefined}>
      {TABS.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => { refs.current[i] = el; }}
          role="tab"
          id={`tab-${t.id}`}
          aria-controls="desk"
          aria-selected={i === at}
          tabIndex={i === at ? 0 : -1}
          onClick={() => { setInstant(false); onChange(t.id); }}
          onKeyDown={onKey}
        >
          {t.label}
        </button>
      ))}
      <div className="tabs-ink" aria-hidden="true">{TABS.map((t) => <span key={t.id}>{t.label}</span>)}</div>
    </div>
  );
}

const phaseText = {
  signature: "Review and sign in your wallet.",
  submitting: "Signed. Sending to the network…",
  submitted: "Submitted. Waiting for the chain to confirm…",
  indexed: "Confirmed on chain. Waiting for wallet sync. Keep this tab open and check your wallet before retrying.",
  synced: "Wallet synced. Updating the app…",
};

function TxLink({ hash }: { hash: string }) {
  return NETWORK === "preprod" || NETWORK === "preview"
    ? <a href={`https://${NETWORK}.cardanoscan.io/transaction/${hash}`} target="_blank" rel="noreferrer">Cardanoscan ↗ {short(hash)}</a>
    : <span>{short(hash)}</span>;
}

type Ticket = { kind: "busy" | "error" | "done"; text: string };
const KIND = { busy: "Working", error: "Check status", done: "Done" };

/**
 * One ticket, bottom right, for whatever the console is doing: working, a
 * refusal (it stays until dismissed) or the last thing that went through
 * (it leaves on its own). It floats, so no row moves under the pointer when
 * an action starts or fails.
 */
function Status({ busy, error, log, onDismiss, phase, step }: { phase?: app.TxProgress; step: string; busy?: string; error?: string; log: { line: string }[]; onDismiss: () => void }) {
  const [recent, setRecent] = useState<string>();
  const latest = log[0]?.line;
  useEffect(() => {
    if (!latest) return;
    setRecent(latest);
    const t = setTimeout(() => setRecent(undefined), 4000);
    return () => clearTimeout(t);
  }, [log, latest]);

  const now: Ticket | undefined = busy
    ? { kind: "busy", text: step || busy }
    : error
      ? { kind: "error", text: error }
      : recent
        ? { kind: "done", text: recent }
        : undefined;
  // Keep the last ticket's words while it leaves, so it doesn't empty out mid-exit.
  const last = useRef<Ticket>(undefined);
  if (now) last.current = now;
  const shown = now ?? last.current;

  return (
    <div className="ticket" role="status" aria-live="polite" data-open={now ? "" : undefined} data-kind={shown?.kind} inert={!now}>
      {shown && (
        <>
          <span className="mk" aria-hidden="true" />
          <div>
            <b>{KIND[shown.kind]}</b>
            <p>{shown.text}</p>
            {busy && phase && <p>{phaseText[phase.phase]}</p>}
            {busy && phase && "hash" in phase && <TxLink hash={phase.hash} />}
          </div>
          {shown.kind === "error" && <button className="quiet x" onClick={onDismiss} aria-label="Dismiss">✕</button>}
        </>
      )}
    </div>
  );
}

/** Mark a block of prints to run once, the first time it scrolls into view. */
function usePrintOnView<T extends Element>() {
  const ref = useRef<T>(null);
  const [state, setState] = useState<"wait" | "run">("wait");
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return setState("run");
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        setState("run");
        io.disconnect();
      },
      { rootMargin: "0px 0px -15% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, state };
}

/** Intersect's real treasury on mainnet, from the last `just intersect` read. */
function MainnetPanel({ s }: { s: NonNullable<typeof INTERSECT> }) {
  const now = Date.now();
  const future = s.vendors.flatMap((v) => v.payouts).filter((p) => p.maturation > now);
  const next = future.reduce<number | undefined>((m, p) => (m === undefined || p.maturation < m ? p.maturation : m), undefined);
  const contracts = new Set(s.vendors.map((v) => v.address)).size;
  return (
    <div className="mainnet">
      <div className="market-top">
        <div className="headline">
          <p className="lbl">Intersect's treasury on mainnet</p>
          <p className="big"><Ada l={sum(s.vendors.map((v) => v.lovelace))} /></p>
          <p className="stamp"><span className="dot" />In vendor contracts, read on {new Date(s.readAt).toLocaleString()} through {s.indexer}</p>
        </div>
        <dl className="stats">
          <div><dt>In the reserves</dt><dd><Ada l={sum(s.reserves.map((r) => r.lovelace))} /></dd><p>not yet given to a vendor</p></div>
          <div><dt>Vendor contracts</dt><dd>{contracts}</dd><p>each one a project</p></div>
          <div><dt>Payouts to come</dt><dd>{future.length}</dd><p><Ada l={sum(future.map((p) => p.lovelace))} /> scheduled</p></div>
          <div><dt>Next one due</dt><dd>{next ? new Date(next).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}</dd><p>{next ? new Date(next).getFullYear() : "\u00a0"}</p></div>
        </dl>
      </div>
      <Ladder advances={upcoming(s, now)} title="What Ripman could advance" sub="Intersect's real milestone payouts by the month they fall due" />
    </div>
  );
}

function WalletPicker({ wallets, disabled, onPick }: { wallets: Installed[]; disabled: boolean; onPick: (id: string) => Promise<void> }) {
  if (wallets.length === 0) return <span className="mono muted">{NETWORK === "preprod" ? "Read only" : "No CIP-30 wallet"}</span>;
  return (
    <span className="wallets">
      {wallets.map((w) => (
        <Act key={w.id} disabled={disabled} onAct={() => onPick(w.id)}>
          <img src={w.icon} alt="" width={16} height={16} /> {w.name}
        </Act>
      ))}
    </span>
  );
}
