//// Delivery logic for the claim vault (withdraw-0), registered through the
//// settings registry. See `lib/claim_vault/delivery.ak`.

use cardano/address.{Credential}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use claim_vault/delivery.{validate_delivery}
use claim_vault/vault.{Limit}
use contracts_library/upgradeability/delegate.{Delegated, delegated_to}
use contracts_library/withdraw_zero.{accept_registration}

validator vault_delivery(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  limit: Limit,
) {
  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    let Delegated { inputs, mints, withdrawals, certificates, votes } = delegated_to(
      self,
      settings_policy,
      settings_token_name,
      account,
    )
    and {
      validate_delivery(inputs, limit, self),
      mints == [],
      withdrawals == [],
      certificates == [],
      votes == [],
    }
  }

  /// Registering this script's stake credential is the only certificate it
  /// accepts: withdraw-0 needs it registered.
  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
