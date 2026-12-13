# Ripman app flow

The app layer (`off-chain/src/app/`) ties the milestone receivable, the claim
offer and the claim vault into the steps a vendor, an investor and a keeper
take. It has no validators of its own: every rule it relies on is enforced
by the scripts described in the other documents.

## Actors

- **Vendor**: holds an Intersect treasury vendor contract and wants paid now.
- **Investor**: buys a claim at a discount and collects at maturity.
- **Keeper**: anyone. Settles matured payouts into the vault and delivers
  them; neither step needs the vendor's or the holder's signature.

## Steps

| Step | Who signs | What lands on chain |
| --- | --- | --- |
| Open an advance | vendor | the receivable guard, a vendor contract funded from the treasury with the receivable as its vendor, one claim token per payout. If the wallet holds a single plain-ada output (a fresh faucet wallet), it first sends itself 5 ada: the largest plain-ada output is kept for collateral, and the claims are issued from a separate one |
| List a claim | vendor (or any holder) | an offer UTxO holding the claim at a fixed price |
| Buy | investor | the offer is spent, the claim moves to the investor, the price to the seller |
| Settle | keeper | matured payouts leave the vendor contract into the vault, one per claim, minus the platform fee |
| Exit | claim holder | the claim is burned and its payout leaves the vault |
| Deliver | keeper | the registered vault logic pays a settled payout to the claim holder's wallet |

## Discovery

The receivable script is parameterized by the vendor's key hash and a seed
UTxO, so the app has to find those to rebuild it. Fund and settle
transactions carry transaction metadata under label `8021`:
`{ owner, seed, ix }`. A fresh client reads the vendor contract UTxOs at the
treasury's vendor address, reads the metadata of the transaction that
created each one, and rebuilds the receivable from it. The metadata is a
hint, not a rule: the rebuilt script hash has to match the one in the vendor
datum or the advance is skipped.

## Demo treasury (FAKE)

A real Intersect treasury only funds vendor contracts its oversight
committee approves, so on preprod and devnet the deploy command makes its
own instance of the same, unchanged treasury validators. **It is FAKE as a
treasury**: its Fund permission is open (`allOf: []`), so any wallet can
open a vendor contract and walk the full flow. Every other permission
(reorganize, sweep, disburse, pause, resume, modify) needs the deployer's
key. The amounts in it are test ada put there by the deployer, not a
treasury withdrawal.

On mainnet the app would point at Intersect's own treasury instance instead,
and opening an advance would need that committee's approval of the vendor
contract, as it does today.

## Wallets

Actions take any CIP-30 shaped wallet (`getChangeAddress`, `getUtxos`,
`getCollateral`, `signTx`): Mesh's `BrowserWallet` in the browser, a
`MeshWallet` in tests and scripts. Collateral falls back to a plain UTxO of
at least 5 ada when the wallet has none set.

## Platform fee

Each settlement sends `feeBps` of every payout to the fee address recorded
in the deployment (100 bps by default, a placeholder). The receivable
enforces the split, so a keeper cannot skip it.

## Verified marketplace (SDK and web app)

The market accepts direct Fund advances from the configured demo treasury.
The SDK's claims.inspect(unit) returns the current decision, amounts in
integer lovelace, network, treasury, observation time, backing reference,
funding reference and remaining oversight powers when known. claims.market()
separates eligible listings from informational rows. The lower-level
listings() read remains unfiltered so a seller can cancel an offer.

- Active and matured payments may trade while the claim has an offer.
  The fee is calculated on the nominal payout, rounded down in lovelace.
  A settlement in the vault must match the net amount. The displayed fee
  for that state is historical and is not deducted again.
- An explicit pause blocks purchase. A live offer alone does not establish
  backing. Unknown or incomplete data blocks purchase, including unavailable
  history. A meter-assisted spend of a matching settlement is delivery
  evidence. An absent settlement alone never marks a claim as delivered.
- A fresh read follows the actual vendor input references, including partial
  withdrawals, to the originating transaction. This version supports the
  single-vendor ADA-only shape produced by the app. It checks the configured
  treasury input and net outflow, scheduled value, vendor identity and the
  policy reconstructed from funding metadata. Verify the indexed Fund spend
  against the exact amount and the matching guard reward purpose. Follow
  treasury change through earlier Fund spends to the deployment transaction.
  Vendor withdrawals must match the vendor script and Withdraw data hash.
  Modify and independent oversight transitions are outside this release.
- Listing requires a positive price, a verified unlisted claim and a wallet
  output containing exactly one copy. Existing offers remain cancellable
  even when their backing can no longer be verified.
- Before building a buy and again before asking for a signature, the app
  requires a reviewed listing from claims.market(). It matches the offer
  reference, seller, network, treasury, payment terms, funding and backing
  against fresh evidence. The original review must be at most 60 seconds old at both checks. Raw listings are for discovery and cancellation. A changed
  quote requires a fresh decision. ClaimError.code distinguishes changed,
  paused, delivered, pending and unverified offers.

These checks are client policy and rely on an honest, up-to-date indexer.
They do not change the offer validator. The buy transaction references its backing UTxO as a read-only input.
If that output is spent before inclusion, the buyer must refresh and rebuild. The off-chain Fund check matches the transaction's
inputs, outputs and indexed redeemer hashes without replaying scripts.
Vendor and treasury paths are each bounded to 16 transactions. Receipt lookup checks up to four pages of 12 vault transactions, newest first.
A repeated page stops the search. Missing history remains pending. Older or ambiguous histories can remain unavailable.

## Submission progress and wallet synchronization

An advance has three signed steps, or four when an initial ADA split is
needed. A transaction hash means submitted. Indexer visibility is distinct
from the wallet reporting its change. Once indexed, poll the wallet alone
and always recheck the provider before continuing. Require a shared output
reference (transaction hash and output index). A failed recheck retracts
the receipt. The five-minute confirmation budget includes stalled reads.
A submission RPC exceeding 60 seconds has unknown status. Its request may
still complete, so check wallet activity before any manual retry.
If the output disappears, return to waiting for confirmation. A timeout
never triggers a new signature or automatic resubmission. Coin selection,
collateral and seed discovery continue to use the wallet's UTxOs.
