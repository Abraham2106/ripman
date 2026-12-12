// For developers: Ripman is one app on a reusable module. This section shows
// what the module is, how to wire it into another project, and what it takes
// to run on Intersect's real treasury.

import { useState } from "react";

const REPO = "https://github.com/Abraham2106/ripman";
const SPEC = `${REPO}/blob/main/spec/milestone-receivable.md`;
const VAULT = `${REPO}/blob/main/spec/claim-vault.md`;

const SNIPPETS = {
  ts: {
    label: "TypeScript",
    file: "off-chain · MeshJS 2.0.1",
    code: `import { receivable } from "ripman-off-chain";

const t = receivable.treasuryScripts(treasuryParams); // the deployed instance
const r = receivable.receivableScript({
  vendorScript: t.vendor.hash, owner, seed,
  fee: { address: feeAddress, bps },                  // bps 0: no fee
});

receivable.registerGuard(tb, r, networkId);           // once
receivable.fund(tb, { treasury: t, receivable: r, owner, registry,
  treasuryUtxo, payouts, networkId, invalidHereafter }); // oversight + owner
receivable.issue(tb, { receivable: r, seed: seedUtxo, vendorUtxo, payouts, to });
receivable.settle(tb, { treasury: t, receivable: r, registry, vendorUtxo,
  payouts, networkId, nowMs, invalidBefore });        // anyone
receivable.redeem(tb, { receivable: r, settlementUtxo, claimUtxo, claim });`,
  },
  aiken: {
    label: "Aiken",
    file: "on-chain · validators/milestone_receivable.ak",
    code: `validator milestone_receivable(
  vendor_script: ByteArray,     // the treasury's vendor script
  owner: ByteArray,             // who opens advances
  seed: OutputReference,        // one-shot: one receivable, one policy
  settlement: Option<Address>,  // None: settle in place; Some: a claim vault
  fee: Fee,
) {
  mint(_r, policy_id, self)     { /* issue one claim per payout, or burn */ }
  withdraw(_r, account, self)   { /* guard every vendor action */ }
  spend(datum, _r, utxo, self)  { /* release a settlement to its claim */ }
  publish(_r, certificate, _s)  { /* register the guard */ }
  else(_)                       { fail }
}`,
  },
  sh: {
    label: "Shell",
    file: "the whole project, one command each",
    code: `just build            # Aiken validators, MeshJS library, this page
just test             # unit tests, then the devnet end-to-end flow
just demo             # the full story on a local devnet, narrated
just deploy preprod   # one command, with a dry run and a preflight
just frontend         # this page, on the network in .env`,
  },
} as const;

type Lang = keyof typeof SNIPPETS;

export function Build() {
  const [lang, setLang] = useState<Lang>("ts");
  const [copied, setCopied] = useState(false);
  const s = SNIPPETS[lang];

  async function copy() {
    try {
      await navigator.clipboard.writeText(s.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="build" id="build" aria-labelledby="build-title">
      <div className="wrap">
        <div className="build-head">
          <p className="kicker">For developers</p>
          <h2 id="build-title">Ripman is the first app on a module you can reuse.</h2>
          <p className="lede">
            Any project paid by the Cardano treasury can turn its milestones into claim tokens with one Aiken validator and a handful of MeshJS builders. Each builder adds only its own inputs, outputs and scripts, so it drops into the transactions you already build.
          </p>
        </div>

        <div className="build-grid">
          <ul className="pillars">
            <li>
              <span className="n">01</span>
              <h3>One validator, every role</h3>
              <p>The same script mints the claims, guards every vendor action, releases settlements and registers itself. One seed, one policy, one receivable.</p>
            </li>
            <li>
              <span className="n">02</span>
              <h3>Treasury contracts unchanged</h3>
              <p>It runs on the Intersect and SundaeSwap treasury contracts exactly as published. The receivable simply becomes the vendor.</p>
            </li>
            <li>
              <span className="n">03</span>
              <h3>The exit never waits on an upgrade</h3>
              <p>A holder's exit from the claim vault reads no settings at all. Upgrades only reach the delivery path, and that path is capped per window.</p>
            </li>
          </ul>

          <div className="code">
            <div className="code-bar">
              <div className="code-tabs" role="tablist" aria-label="Code samples">
                {(Object.keys(SNIPPETS) as Lang[]).map((k) => (
                  <button key={k} role="tab" aria-selected={lang === k} className={lang === k ? "on" : ""} onClick={() => setLang(k)}>
                    {SNIPPETS[k].label}
                  </button>
                ))}
              </div>
              <button className="copy" onClick={copy} aria-live="polite">{copied ? "Copied" : "Copy"}</button>
            </div>
            <p className="code-file">{s.file}</p>
            <pre><code>{s.code}</code></pre>
          </div>
        </div>

        <div className="path">
          <h3>What it takes on mainnet</h3>
          <ol>
            <li><b>Intersect funds a receivable.</b> Oversight opens a vendor contract whose vendor is the project's receivable, or moves an existing one to it with Modify, which the vendor and oversight sign together.</li>
            <li><b>The project sells what it chooses.</b> Claims mint to the project's wallet, one per milestone. It lists any of them; the rest wait.</li>
            <li><b>The treasury pays on its own schedule.</b> Anyone settles a matured payout into the claim vault, and whoever holds the claim collects.</li>
          </ol>
          <p className="muted">Not deployed to mainnet. Running there needs Intersect's oversight to take part, which this hackathon build does not assume.</p>
          <div className="links">
            <a className="btn" href={SPEC} target="_blank" rel="noreferrer">Receivable spec <span className="arrow out">↗</span></a>
            <a className="btn" href={VAULT} target="_blank" rel="noreferrer">Claim vault spec <span className="arrow out">↗</span></a>
            <a className="btn primary" href={REPO} target="_blank" rel="noreferrer">Source <span className="arrow out">↗</span></a>
          </div>
        </div>
      </div>
    </section>
  );
}
