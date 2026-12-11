//// Claim offer: sell a token at a fixed price in one transaction. See
//// `spec/claim-offer.md`. This module holds the rules;
//// `validators/claim_offer.ak` wraps them.
////
//// The seller locks the token at the offer script with its address and asking
//// price. Anyone can buy by paying the price, split between the seller and the
//// platform fee; the seller can cancel at any time. The offer does not look at
//// what it holds, so it works for any token, including milestone claims.

use aiken/collection/list
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{Input, Output, Transaction}

pub type OfferDatum {
  /// Where the price goes. Its payment key also cancels the offer.
  seller: Address,
  /// Asking price in lovelace, fee included.
  price: Int,
}

pub type OfferRedeemer {
  Buy
  Cancel
}

/// The platform fee on a price, rounded down. `fee_bps` is in basis points.
pub fn fee_of(price: Int, fee_bps: Int) -> Int {
  price * fee_bps / 10_000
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
///   cannot settle two offers), the seller receives the price minus the fee,
///   and the fee address receives the fee.
pub fn validate_offer(
  own_hash: ByteArray,
  fee_address: Address,
  fee_bps: Int,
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
      expect fee_bps >= 0 && fee_bps <= 10_000
      let fee = fee_of(datum.price, fee_bps)
      if fee_address == datum.seller {
        lovelace_to(tx.outputs, datum.seller) >= datum.price
      } else {
        and {
          lovelace_to(tx.outputs, datum.seller) >= datum.price - fee,
          lovelace_to(tx.outputs, fee_address) >= fee,
        }
      }
    }
  }
}
