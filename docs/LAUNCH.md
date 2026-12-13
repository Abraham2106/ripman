# Ripman on Cardano Preprod

The [public app](https://ripman.vercel.app/) uses test ADA only. The
[transaction record](https://ripman.vercel.app/preprod.html) is public and
needs no wallet. The treasury is the demonstration deployment with open
Fund permission. It is not a production treasury.

## Public activity panel

The Vercel rewrites in [vercel.json](../frontend/public/vercel.json) and the Vite development server expose two read paths. `/ledger/tip` reads the Preprod tip. `/ledger/treasury` reads unspent amounts for the configured treasury address. The page polls once a minute without wallet credentials. The two reads are independent. The displayed block identifies the tip observed during the refresh.

On timeout or inconsistent data the panel labels its saved observation at block 5524998. The sale timeline always describes a completed transaction history. Neither the saved balance nor the Koios panel supplies transaction inputs. Connecting the console uses the SDK provider. Check both routes after deployment and keep the treasury address aligned with the manifest when deploying a new instance.

## Reproduce the deployment checks

Use Node 22.18+ or 24, Aiken 1.1.24 and just 1.59.0. See [DEVX](DEVX.md)
for the full CI test environment. In a clean checkout, keep the root
`CARDANO_NETWORK=preprod` and `INDEXER_URL` blank for a public build.
Never copy a local devnet endpoint into a release.

```sh
just build
node off-chain/scripts/check-preprod.mjs
node frontend/smoke/public-build.mjs
```

For live checks, set `DEMETER_API_KEY_PREPROD` or
`BLOCKFROST_PROJECT_ID_PREPROD` in the operator's environment or ignored
`off-chain/.env.local`. Run `node off-chain/scripts/live-preprod.mjs`.
The check requires network magic 1, verifies the recorded transactions
and checks live balances. The SDK and browser walkthrough use Demeter.

## Four test wallets

The Windows operator tool reuses the funded deployment administrator.
Its mnemonic belongs only in the ignored operator file. The admin address
must match the manifest. For a fresh deployment use an isolated checkout
and a new disposable admin funded from the
[Cardano faucet](https://docs.cardano.org/cardano-testnets/tools/faucet)
on Preprod. Review the treasury budget, run `just deploy preprod --dry-run`,
then `just deploy preprod` once. An existing manifest resumes that deployment.
Do not overwrite the published record to start another deployment.

From the repo root, run each command separately and inspect the result.

```sh
node off-chain/scripts/preprod-roles.mjs init
node off-chain/scripts/preprod-roles.mjs status
node off-chain/scripts/preprod-roles.mjs fund-roles
node off-chain/scripts/preprod-roles.mjs open
```

The first command stores the three new test keys using Windows CurrentUser
DPAPI under `~/.ripman/preprod`. Keep this directory private and available
on that account. The next transfer allocates 35, 120 and 20 tADA to vendor,
investor and keeper. Opening uses 100 tADA from the demo treasury, a
five-minute maturity and a 94 tADA offer. The keeper settles, the investor
burns the claim to collect. Network fees are separate.

Read `events.jsonl` and confirm every submitted hash on Preprod if a step
stops. Do not remove locks to retry. When Fund is confirmed and the original
seed is still unspent, the `issue` action recovers that output and continues.
Use `inspect` for a read-only claim lookup, `trade` for an already issued
claim before purchase, and `settle` after a confirmed purchase. Never
resubmit an uncertain transaction automatically.

## Browser and hosting

Choose Preprod in Lace or Eternl before connecting. Testnet ID 0 alone
cannot distinguish Preview from Preprod. Confirm the network in the
extension, then verify a known wallet balance and the deployment in the app.
The public build takes a visitor's Demeter key in memory. No key should be
configured as a public Vite environment variable.

Deploy only the checked contents of `frontend/dist` to the existing Vercel
project. Keep the operator directory, source tree and env files out of the
upload. Check the HTTPS homepage, the evidence page and the production
wallet connection on a clean browser profile. The CI job runs on pushes to
main or codex/preprod-release, pull requests and manual dispatch.
