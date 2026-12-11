//// The claim vault's meter token: minted once, by spending `seed`, and never
//// burned. See `spec/claim-vault.md`.

use aiken/collection/dict
use aiken/collection/list
use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use claim_vault/vault.{meter_name}

validator vault_meter(seed: OutputReference) {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    and {
      list.any(self.inputs, fn(i) { i.output_reference == seed }),
      dict.to_pairs(assets.tokens(self.mint, policy_id)) == [
        Pair(meter_name, 1),
      ],
    }
  }

  else(_) {
    fail
  }
}
