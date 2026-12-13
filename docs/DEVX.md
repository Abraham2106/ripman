# Build with the Ripman SDK

[Judge route](../JUDGE.md) · [Architecture](ARCHITECTURE.md) · [Historical evidence](EVIDENCE.md) · [Security matrix](../SECURITY.md)

## Three examples without keys

Run `just build` from the repository root with the tools below. Each example uses the SDK's public ESM exports from inside the package. The commands need no wallet, provider or network after the build. For a standalone consumer, [CI installs the packed SDK](../off-chain/scripts/check-package.sh) and repeats the [eight checks](../off-chain/examples/devx/check.mjs).

### 1. Price a treasury milestone

[Source](../off-chain/examples/devx/quote.mjs) · Investment interface. Integer lovelace avoid floating-point rounding. A 100 tADA face value, 100 basis points and a 94 tADA asking price produce a 5 tADA difference before network costs.

```ts
import { app } from "ripman-off-chain";
const { fee, net, margin } = app.quoteClaim(100_000_000n, 100, 94_000_000n);
```

```sh
node off-chain/examples/devx/quote.mjs 94000000
# fee=1000000 net=99000000 margin=5000000
```

A zero or invalid price exits with status 1. The margin does not account for oversight risk or guarantee payment.

### 2. Filter a marketplace or treasury dashboard

[Source](../off-chain/examples/devx/market.mjs) · Two illustrative listings, one blocked. Only eligible rows contribute to financial totals. In a live app obtain eligibility from SDK inspection.

```ts
import { app } from "ripman-off-chain";
const totals = app.marketTotals([
  { ...app.quoteClaim(100_000_000n, 100, 94_000_000n), purchasable: true },
  { ...app.quoteClaim(50_000_000n, 100, 45_000_000n), purchasable: false },
]);
```

```sh
node off-chain/examples/devx/market.mjs blocked
# available=1 blocked=1 asked=94000000 net=99000000
```

Pass `eligible` to include the second listing. Unknown states exit with status 1.

### 3. Match a milestone in a claim tracker

[Source](../off-chain/examples/devx/maturity.mjs) · The default input is the [collected unit](../deployments/preprod-run.json). Compare its name to the scheduled timestamp.

```ts
import { receivable } from "ripman-off-chain";
const name = receivable.claimName(Date.parse("2026-12-13T03:12:15.000Z"));
```

```sh
node off-chain/examples/devx/maturity.mjs
# name=000001a26d630298 match=true
```

To check another pair, pass a full unit followed by a UTC timestamp. Invalid input exits with 1 and a mismatch with 2. This name check cannot establish provenance. A settlement monitor should call `client.claims.inspect(unit)` with a configured provider, keep uncertain reads pending and distinguish settlement from collection. The recorded claim is burned. See [fresh reads and limitations](EVIDENCE.md).

## 1. Reproduce

Needs [just](https://just.systems), Node.js 22+, Aiken v1.1.24 and
`@bloxbean/yaci-devkit@0.12` (the versions CI installs). On Windows, use
Ubuntu under WSL with Linux builds of the tools for the Yaci tests.
```bash
just verify    # Aiken fmt, TypeScript types, secret scan, then every test
just demo      # narrated flow on a running devnet (just -f devnet/Justfile dev)
just frontend  # the app at http://localhost:5173 (preprod; needs a Demeter key)
```

`just verify` requires the devnet; plain `just test` skips it silently if absent.

## 2. Local demo with illustrative amounts

Example values, not market prices: a payout of **100 tADA nominal**, its claim
listed at **94 tADA**, and the **1%** platform fee (a placeholder).

| Step | Who | Expected on chain (by the specs) |
|---|---|---|
| 1. Open an advance, 100 tADA, one milestone | wallet A (vendor) | guard, vendor contract from the demo treasury, one claim |
| 2. List the claim at 94 tADA | wallet A | offer UTxO holding the claim |
| 3. Buy it | wallet B (investor) | A receives 94 tADA, B holds the claim |
| 4. Settle once matured | anyone (keeper) | 99 tADA for the claim, 1 tADA to the fee address |
| 5. Exit | wallet B | claim burned, 99 tADA released to B |

By that arithmetic B pays 94 and can collect 99. Settling is refused before
maturity. Prepare a second, already matured payment before presenting and
identify its separate claim ID. A keeper can deliver instead of step 5.
The 5 tADA difference is conditional and excludes network costs.
The table describes a single-payment walkthrough. The automated devnet demo
opens three milestones (100, 60 and 50 tADA), buys the first for 94, settles
two together, and delivers the second to the vendor. Its early settlement
check runs in the SDK. The integration test uses a separate 90 tADA price.
The displayed oversight powers describe the assumed treasury rules. A real
oversight transition outside the supported history can appear unverified
instead of paused. Both states block purchase.

### Compare a claim with the public SDK

Copy the full claim unit from the offer details. With Node 22+, a built SDK
and a preprod key in the process environment (`DEMETER_API_KEY_PREPROD`):

```sh
just build
cd off-chain
npm run --silent inspect -- CLAIM_UNIT
```

Use the actual hex unit in place of the placeholder. For the local demo, use
the devnet's exported `INDEXER_URL` and the deployment written by `just demo`.
No wallet or React imports are needed. [TypeScript example](../off-chain/examples/inspect.ts).

Compare the same unspent backing reference, funding transaction, state and
net amount. For the active example, price is 94000000, fee 1000000 and net
99000000 lovelace (decimal strings in JSON). A settled payment already
contains its net amount. If the reference has changed, refresh both views.
Pending verification returns exit code 2. The timestamp is a local observation,
not a guarantee that all provider calls saw the same block.

### Integrate without a wallet

Run the following after building the SDK. The package test checks the npm
tarball from a separate consumer directory, reusing installed dependencies.
The manifest check is offline. Neither command submits a transaction.

```sh
cd off-chain
sh scripts/check-package.sh
sh scripts/check-package.sh --isolated  # install tarball outside the repo with npm
node scripts/check-preprod.mjs
```

Inside a TypeScript application with an initialized client (see the example
above), use the public namespace. Amounts are bigint lovelace.

```ts
import { app } from "ripman-off-chain";

export async function readMarket(client: app.Ripman, units: readonly string[]) {
  const decisions = await client.claims.inspectMany(units);
  const { listings, blocked, totals } = await client.claims.market();
  return { decisions, listings, blocked, totals };
}

const terms = app.quoteClaim(100_000_000n, 100, 94_000_000n);
// fee 1_000_000n, net 99_000_000n, margin 5_000_000n before network costs
```

Each method reads separately. A batch preserves input order and reads duplicate
units once. Market totals cover the entire verified book, including a connected
seller's own listings. The investor view excludes that seller's listings from
both its rows and sums. For purchase, pass the exact reviewed listing from
`claims.market()` to `client.buy(wallet, listing)`. Raw listings lack a review. The SDK checks the original quote twice, including
just before signing. The review expires after 60 seconds (local clock).
If it expires, use **Refresh offers** and review the new terms. On `ClaimError` with code
`changed`, refresh and review again. Never automatically retry a signature.
Handle `app.SubmissionError` per transaction. `signatureFailed` means that
step was never submitted by this client. For `submissionUnknown`, check
wallet activity. For `confirmationPending` or `walletPending`, look up
`txHash` and wait for the indexer or wallet to sync before continuing.
An advance can have earlier steps already on chain. Never retry the whole
sequence automatically.

### Read the evidence

Expand the offer in the investor view. Match the displayed funding output and
the current backing against `funding` and `backing`. The SDK returns the vendor
path in `trail` (newest first) and the deployment output in `treasuryRoot`.
The `indexed-fund` label assumes an honest indexer and a trusted deployment.
The provider must expose transaction UTxOs, inline datums, metadata and
redeemers including script and data hashes. Missing evidence blocks buying.
A deployment mismatch should be fixed at the source, never by editing the
generated blueprint.

### Check the browser with sample data

With a Vite development server running, use a Node environment with Playwright
and Chromium installed. Run from the repository root, adjusting the local
port to match Vite. The test uses two isolated browser contexts and no wallet.

```sh
node --input-type=module <<'JS'
import { chromium } from "playwright";
import { verifyMarket } from "./frontend/smoke/market.mjs";
const browser = await chromium.launch();
try {
  await verifyMarket(browser, "http://127.0.0.1:5173/");
} finally {
  await browser.close();
}
JS
```

The checks cover expiration and renewal, unavailable offers, the seller's
cancellation control, a price above the estimated net, 390 and 1400 px
viewports, and a simulated provider outage followed by recovery.
The sample cannot authorize a real purchase. Wallet signing and on-chain
execution require the separate devnet suite.

## 3. Preprod test treasury vs mainnet snapshot

- **Preprod, preview, devnet:** the treasury is **FAKE**: our own instance of
  Intersect's unchanged treasury validators holding test ada, with Fund open to
  any wallet. Addresses: README Preprod table.
- **Mainnet:** read-only. `just intersect` writes Intersect's real treasury
  contracts to `deployments/intersect-mainnet.json`; the page shows its panel
  only if that file exists. Nothing of Ripman is deployed on mainnet.

### Verify deployment references offline

From the repository root after `just build`, run
`node off-chain/scripts/check-preprod.mjs`. This derives addresses and script
hashes from the compiled SDK, deployment parameters and recorded seeds.
It also compares the README table. A match does not establish that a
transaction landed. Use the network explorer to check the transaction IDs
in [the preprod record](../deployments/preprod.json) separately.

## 4. CI

`.github/workflows/ci.yml` runs `just verify` on ubuntu-24.04 (pushes to `main`,
pull requests) with Node 22, Aiken v1.1.24, just 1.59.0 and Yaci DevKit 0.12,
devnet required. Devnet tests: `off-chain/src/receivable/`, `vault/`,
`app/app.integration.test.ts`. `just -f frontend/Justfile smoke` is separate and
drives no real wallet.

## 5. Original work vs upstream

- **Upstream:** Intersect / SundaeSwap treasury validators, vendored unchanged
  in `vendor/treasury-contracts/`; ContractsLibrary v0.2.0; the cardano-init
  scaffold ([initial commit](https://github.com/Abraham2106/ripman/commit/59f763f)). The example was removed from the release.
- **Original:** milestone receivable, claim offer, claim vault, meter and
  delivery logic (`on-chain/`, specs in `spec/`); MeshJS SDK, app layer and
  deploy command (`off-chain/src/`); the web app (`frontend/`).

**ContractsLibrary features used:** a settings instance whose registry names the
vault's logic, changed by timelocked propose/apply; `validate_forward` (the
forward path runs the registered delegate as a withdraw-0);
`withdraw_zero.accept_registration` for the receivable guard; and
`@contracts-library/meshjs` parts (`launchParts`, `registryProposeParts`,
`registryApplyParts`) in the vault builders.

## 6. Limits of trust

- **Provenance is checked off-chain.** Anyone can create a vendor UTxO with any
  datum; check the treasury funded it before buying a claim.
- **Oversight keeps its powers.** It can pause a payout or sweep unpaid funds,
  and the receivable is not consulted.
- **A delivered claim is a receipt.** The token stays in the wallet with nothing
  behind it, and the offer script does not check a payout still exists.
- The vault cap counts lovelace only; the meter is one UTxO (sequential). Cap,
  fee and the 94 ada demo price are examples. No audit is recorded.

## 7. Recheck for every release

- `just verify` output from a clean clone, devnet required
- A green CI run on the submitted commit
- `deployments/preprod.json` and the README Preprod table, matching
- Preprod transaction hashes for the five demo steps, from two wallets
- `deployments/intersect-mainnet.json`, if the mainnet panel is shown
- Optional hosted page matches the final commit and uses only public demo configuration
- `vendor/treasury-contracts/` diffed against upstream, no changes
