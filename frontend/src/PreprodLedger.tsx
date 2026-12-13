import { useEffect, useState } from "react";
import { deploymentFor } from "./config";
import run from "../../deployments/preprod-run.json";
import "./ledger.css";

const treasury = deploymentFor("preprod")?.scripts?.treasury?.treasuryAddress;
const explorer = "https://preprod.cardanoscan.io/transaction/";
const archive = { amount: 90_000_000n, height: 5524998, at: 0 };
type Balance = typeof archive;

// Only this display component reads Koios. A signing session uses its own SDK provider.
async function readBalance(signal: AbortSignal): Promise<Balance> {
  async function read(path: string) {
    const res = await fetch(path, { signal, credentials: "omit", cache: "no-store", redirect: "error" });
    if (!res.ok) throw new Error("Read unavailable");
    return res.json();
  }
  const [tip, rows] = await Promise.all([read("/ledger/tip"), read("/ledger/treasury")]);
  const block = tip?.[0];
  if (!treasury || !Number.isSafeInteger(block?.block_height) || block.block_height < archive.height ||
      !Number.isSafeInteger(block.block_time) || !Array.isArray(rows) || rows.length >= 1000) {
    throw new Error("Incomplete snapshot");
  }
  let amount = 0n;
  for (const row of rows) {
    if (row.address !== treasury || typeof row.value !== "string" || !/^\d+$/.test(row.value)) {
      throw new Error("Unexpected treasury output");
    }
    amount += BigInt(row.value);
  }
  return { amount, height: block.block_height, at: block.block_time * 1000 };
}

export function ClaimReceipt() {
  return <aside className="sheet receipt" aria-label="Completed Preprod sale">
    <header><span className="tag">Collected</span> Preprod · 13 Dec 2026</header>
    <p className="lbl">Milestone value</p>
    <p className="big">100<small>tADA</small></p>
    <dl>
      <div><dt>Sold for</dt><dd>94<small>tADA</small></dd></div>
      <div><dt>Vault payout</dt><dd>99<small>tADA</small></dd></div>
      <div><dt>Platform fee</dt><dd>1<small>tADA</small></dd></div>
      <div><dt>Token supply</dt><dd>0</dd></div>
    </dl>
    <a href={explorer + run.transactions.exit} target="_blank" rel="noreferrer">View burn · block 5522845 ↗</a>
  </aside>;
}

const steps = [
  ["fund", "Funding", "100", "The treasury funded the vendor’s milestone.", 5522825],
  ["issue", "Issuance", "1", "The vendor received one transferable claim token.", 5522828],
  ["buy", "Purchase", "94", "An investor bought the claim and the vendor received 94 tADA.", 5522831],
  ["settle", "Settlement", "99", "The keeper sent 99 tADA to the vault and 1 tADA to the fee address.", 5522835],
  ["exit", "Collection", "98.427343", "The investor burned the token and collected the payout after the exit fee.", 5522845],
] as const;

export function PreprodLedger() {
  const [balance, setBalance] = useState(archive);
  const [selected, pick] = useState(3);
  const [key, label, amount, note, block] = steps[selected]!;
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let current: AbortController;
    async function refresh() {
      current = new AbortController();
      const timeout = setTimeout(() => current.abort(), 8000);
      try {
        const next = await readBalance(current.signal);
        if (active) setBalance(next);
      } catch {
        if (active) setBalance(archive);
      } finally {
        clearTimeout(timeout);
        if (active) timer = setTimeout(refresh, 60_000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); current.abort(); };
  }, []);
  const fraction = (balance.amount % 1_000_000n).toString().padStart(6,"0").replace(/0+$/, "");
  return <div className="ledger">
    <div className="ledger-top">
      <div>
        <p className="lbl">Preprod treasury</p>
        <p className="big">{String(balance.amount / 1_000_000n)}{fraction && "." + fraction}<small>tADA</small></p>
        <p className="stamp" data-source={balance.at ? "koios" : "archive"}>
          {balance.at ? "Koios · " + new Date(balance.at).toISOString().slice(0,19).replace("T"," ") + " UTC" : "Recorded 13 Dec 2026"} · block {balance.height}
        </p>
      </div>
      <div className="ledger-index">
        <a href="/preprod.html#deployment"><b>06</b>Deployments ↗</a>
        <a href="/preprod.html#step-1"><b>08</b>Claim flow ↗</a>
        <a href="/preprod.html#lace"><b>04</b>Lace signatures ↗</a>
      </div>
    </div>
    <div className="ledger-story">
      <div>
        <p className="lbl">Completed sale · 13 Dec 2026</p>
        <h2>Follow the payout</h2>
      </div>
      <div className="ledger-controls" role="group" aria-label="Recorded transaction">
        {steps.map(([id, title], i) => <button key={id} aria-label={title} aria-pressed={selected === i} onClick={() => pick(i)}><span className="ledger-long">{title}</span><span className="ledger-short">{["Fund", "Issue", "Buy", "Settle", "Collect"][i]}</span></button>)}
      </div>
    </div>
    <div className="ledger-proof" aria-live="polite">
      <div className="ledger-detail" key={key}>
        <div><span className="lbl">{label}</span><p>{amount} <small>{key === "issue" ? "token" : "tADA"}</small></p></div>
        <div>{note}<a href={explorer + run.transactions[key]} target="_blank" rel="noreferrer">Block {block} · {run.transactions[key].slice(0,12)}… ↗</a></div>
      </div>
      <div className="ledger-split">
        <div><span>Vault</span><b>99 tADA</b></div>
        <div><span>Platform fee</span><b>1 tADA</b></div>
        <div className="ledger-bar" aria-hidden="true" />
        <small>Settlement of the original 100 tADA milestone</small>
      </div>
    </div>
  </div>;
}
