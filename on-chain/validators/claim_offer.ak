//// Claim offer validator: a thin wrapper over `lib/claim_offer/offer.ak`.
//// See `spec/claim-offer.md`.

use cardano/address.{Script}
use cardano/transaction.{OutputReference, Transaction, find_input}
use claim_offer/offer.{OfferDatum, OfferRedeemer, validate_offer}

validator claim_offer {
  spend(
    datum: Option<OfferDatum>,
    redeemer: OfferRedeemer,
    utxo: OutputReference,
    self: Transaction,
  ) {
    expect Some(offer) = datum
    expect Some(input) = find_input(self.inputs, utxo)
    expect Script(own_hash) = input.output.address.payment_credential
    validate_offer(own_hash, offer, redeemer, self)
  }

  else(_) {
    fail
  }
}
