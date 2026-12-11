//// Delivery: a logic script the settings registry can point the claim vault
//// at. It lets anyone (a keeper) pay a settlement output straight to the
//// wallet that holds its claim, so the holder gets paid without signing.

use aiken/collection/list
use cardano/address.{VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, Input, Transaction}
use claim_vault/vault.{Limit, meter_name}
use milestone_receivable/receivable.{SettlementDatum, covers}

/// `input` is a settlement output paid in full to the key address of a
/// reference input that holds its claim. The payment carries the spent
/// input's reference as its datum, so one output cannot pay for two inputs.
///
/// > [!CAUTION]
/// > The claim is not burned: the holder never signs. After delivery the
/// > token is a receipt with nothing behind it. Buyers must check that a
/// > claim still has its settlement output before paying for it.
pub fn delivered(input: Input, tx: Transaction) -> Bool {
  expect InlineDatum(raw) = input.output.datum
  expect s: SettlementDatum = raw
  list.any(
    tx.reference_inputs,
    fn(r) {
      when r.output.address.payment_credential is {
        VerificationKey(_) -> and {
            assets.quantity_of(r.output.value, s.policy, s.claim) >= 1,
            list.any(
              tx.outputs,
              fn(o) {
                and {
                  o.address == r.output.address,
                  o.datum == InlineDatum(input.output_reference),
                  covers(o.value, input.output.value),
                }
              },
            ),
          }
        _ -> False
      }
    },
  )
}

/// Every input delegated to the delivery logic is either the vault's meter
/// (the vault itself checks how it moves) or a delivered settlement output.
pub fn validate_delivery(
  inputs: List<Input>,
  limit: Limit,
  tx: Transaction,
) -> Bool {
  list.all(
    inputs,
    fn(i) {
      if assets.quantity_of(i.output.value, limit.meter_policy, meter_name) == 1 {
        True
      } else {
        delivered(i, tx)
      }
    },
  )
}
