//// Claim offer: sell a token at a fixed price in one transaction. See
//// `spec/claim-offer.md`. This module holds the rules;
//// `validators/claim_offer.ak` wraps them.
////
//// The seller locks the token at the offer script with its address and asking
//// price. Anyone can buy by paying the seller that price; the seller can
//// cancel at any time. The offer does not look at what it holds, so it works
//// for any token, including milestone claims. It takes no fee: the platform
//// fee is charged when a claim's payout settles, not when it changes hands.

use aiken/collection/list
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{Input, Output, Transaction}

pub type OfferDatum {
  /// Where the price goes. Its payment key also cancels the offer.
  seller: Address,
  /// Asking price in lovelace.
  price: Int,
}

pub type OfferRedeemer {
  Buy
  Cancel
}

fn lovelace_to(outputs: List<Output>, address: Address) -> Int {
  outputs
    |> list.filter(fn(o) { o.address == address })
    |> list.foldl(0, fn(o, sum) { sum + assets.lovelace_of(o.value) })
}

/// The rules for spending one offer.
///
/// - **Cancel**: the seller's payment key signs.
/// - **Buy**: this is the only offer spent in the transaction (so one payment
///   cannot settle two offers), and the seller receives at least the price.
pub fn validate_offer(
  own_hash: ByteArray,
  datum: OfferDatum,
  redeemer: OfferRedeemer,
  tx: Transaction,
) -> Bool {
  when redeemer is {
    Cancel -> {
      expect VerificationKey(key) = datum.seller.payment_credential
      list.has(tx.extra_signatories, key)
    }
    Buy -> {
      expect [_] = list.filter(
        tx.inputs,
        fn(i: Input) { i.output.address.payment_credential == Script(own_hash) },
      )
      lovelace_to(tx.outputs, datum.seller) >= datum.price
    }
  }
}
