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
| Open an advance | vendor | the receivable guard, a vendor contract funded from the treasury with the receivable as its vendor, one claim token per payout |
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
