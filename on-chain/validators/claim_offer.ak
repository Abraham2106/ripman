//// Claim offer validator: a thin wrapper over `lib/claim_offer/offer.ak`.
//// See `spec/claim-offer.md`.

use cardano/address.{Address, Script}
use cardano/transaction.{OutputReference, Transaction, find_input}
use claim_offer/offer.{OfferDatum, OfferRedeemer, validate_offer}

/// `fee_bps` is the platform fee in basis points, paid to `fee_address` on
/// every sale. The value is a business decision, not set by this code.
validator claim_offer(fee_address: Address, fee_bps: Int) {
  spend(
    datum: Option<OfferDatum>,
    redeemer: OfferRedeemer,
    utxo: OutputReference,
    self: Transaction,
  ) {
    expect Some(offer) = datum
    expect Some(input) = find_input(self.inputs, utxo)
    expect Script(own_hash) = input.output.address.payment_credential
    validate_offer(own_hash, fee_address, fee_bps, offer, redeemer, self)
  }

  else(_) {
    fail
  }
}
