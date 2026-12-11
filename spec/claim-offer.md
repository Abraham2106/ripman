# Claim offer

Sell a token at a fixed price in one transaction. Ripman uses it to sell a
[milestone receivable](milestone-receivable.md) claim: the vendor lists the
claim below its payout, and an investor buys it without the vendor online.

- Validator: [`on-chain/validators/claim_offer.ak`](../on-chain/validators/claim_offer.ak)
- Rules and unit tests: [`on-chain/lib/claim_offer/`](../on-chain/lib/claim_offer/)
- Builders: [`off-chain/src/offer/`](../off-chain/src/offer/) (`list`, `buy`, `cancel`)

## Actors

| Actor  | Role |
|--------|------|
| Seller | Locks a token at the offer with its address and price. Can cancel. |
| Buyer  | Anyone. Pays the seller the price and takes the token. |

## Validator

`claim_offer` has no parameters and one spend handler.

Datum `OfferDatum { seller: Address, price: Int }` (price in lovelace).
Redeemer `Buy` (constructor 0) or `Cancel` (constructor 1).

- **Buy**: this is the only input at the offer script in the transaction, and
  the outputs to `seller` hold at least `price` lovelace in total. No
  signature is needed.
- **Cancel**: the seller's payment key signs. A seller address with a script
  payment credential cannot cancel.

The offer does not look at the token it holds; the buyer takes whatever the
UTxO carries.

## Invariants

1. A listed token leaves the offer only if the seller is paid its price, or the
   seller signs.
2. One payment pays for one offer: two offers can never be bought with the same
   output to a shared seller.

## Known limits

- One purchase per transaction. Buying several claims takes several
  transactions.
- The price is fixed in lovelace. Changing it means cancelling and listing
  again.
- No fee is charged on a sale. The platform fee is charged when a claim's
  payout settles.

## Evidence

- Unit tests: `cd on-chain && aiken check`.
- Devnet: the receivable end-to-end test lists a claim, rejects a purchase that
  underpays by one lovelace (the offer script fails), and sells it to the
  investor, who later redeems the payout. The 90 ada price there is an example
  for the test run, not a market price.
