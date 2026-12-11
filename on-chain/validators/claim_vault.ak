//// Claim vault validator: a thin wrapper over `lib/claim_vault/vault.ak`.
//// See `spec/claim-vault.md`.

use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/script_context.{ScriptContext, Spending}
use cardano/transaction.{find_input}
use claim_vault/vault.{Limit, exits, metered}
use contracts_library/upgradeability/forward.{validate_forward}

validator claim_vault(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  limit: Limit,
) {
  else(ctx: ScriptContext) {
    expect Spending { output: utxo, .. } = ctx.info
    let tx = ctx.transaction
    expect Some(input) = find_input(tx.inputs, utxo)
    expect Script(own_hash) = input.output.address.payment_credential
    or {
      exits(own_hash, input, tx),
      and {
        validate_forward(settings_policy, settings_token_name, ctx.info, tx),
        metered(own_hash, limit, tx),
      },
    }
  }
}
