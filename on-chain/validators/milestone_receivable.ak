//// Milestone receivable validator: a thin wrapper over
//// `lib/milestone_receivable/receivable.ak`. See `spec/milestone-receivable.md`.

use aiken/collection/dict
use aiken/collection/list
use cardano/address.{Address, Credential, Script}
use cardano/assets.{PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference, Transaction, find_input}
use contracts_library/withdraw_zero
use milestone_receivable/receivable.{
  Fee, SettlementDatum, only_burns, validate_guard, validate_issue,
  validate_settle,
}

validator milestone_receivable(
  vendor_script: ByteArray,
  owner: ByteArray,
  seed: OutputReference,
  settlement: Option<Address>,
  fee: Fee,
) {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    let minted = assets.tokens(self.mint, policy_id) |> dict.to_pairs
    if list.all(minted, fn(Pair(_, q)) { q > 0 }) {
      let seed_spent = list.any(
        self.inputs,
        fn(i) { i.output_reference == seed },
      )
      validate_issue(policy_id, vendor_script, seed_spent, self)
    } else {
      only_burns(policy_id, self)
    }
  }

  spend(
    datum: Option<SettlementDatum>,
    _redeemer: Data,
    utxo: OutputReference,
    self: Transaction,
  ) {
    expect Some(settlement) = datum
    expect Some(input) = find_input(self.inputs, utxo)
    expect Script(own_hash) = input.output.address.payment_credential
    validate_settle(own_hash, settlement, self)
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    validate_guard(own_hash, vendor_script, owner, settlement, fee, self)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    withdraw_zero.accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
