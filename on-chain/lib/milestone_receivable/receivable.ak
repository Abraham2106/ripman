//// Milestone receivable: turn the payouts of a treasury vendor contract into
//// tokens. See `spec/milestone-receivable.md`. This module holds the
//// reusable predicates; `validators/milestone_receivable.ak` wraps them.
////
//// One script, parameterized by the vendor contract's script hash and a
//// one-shot seed, plays four roles:
////
////   - **Claim policy.** Issues one claim token per payout of a funded vendor
////     UTxO whose `vendor` is this script. A token's name is its payout's
////     maturation, so a claim can never be redeemed for another milestone.
////   - **Withdraw guard** (withdraw-0). The vendor contract's `Withdraw` only
////     passes with this script's approval, which requires every matured payout
////     to be paid into a settlement output named after its claim. Anyone may
////     build that transaction, so the holder can be offline.
////   - **Settlement lock** (spend). A settlement output is released only by
////     burning its claim token, so whoever holds the token collects. An
////     instance may settle into another script instead (for example the claim
////     vault), which then applies the same release rule.
////   - **Vendor consent.** The treasury's `Fund` and the vendor's `Modify` both
////     need the vendor's approval. Funding a new receivable, or moving an
////     existing vendor contract onto one (opting in with `Modify`), needs the
////     owner's signature. Modifying a contract that already backs claims also
////     needs every claim on it burned in the same transaction: the holders
////     consent by giving them up.

use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/interval.{is_entirely_after}
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Input, Output, Spend, Transaction}
use milestone_receivable/treasury.{
  Active, Modify, Payout, ScriptCondition, VendorDatum, VendorSpendRedeemer,
  Withdraw,
}

/// The platform fee: `bps` basis points of each payout's lovelace, paid to
/// `address` when the payout settles. `bps` 0 charges nothing. The rate is a
/// business decision; this code only enforces whatever the instance sets.
pub type Fee {
  address: Address,
  bps: Int,
}

/// The fee on `lovelace`, rounded down.
pub fn fee_of(lovelace: Int, bps: Int) -> Int {
  lovelace * bps / 10_000
}

/// The datum of a settlement output: which claim releases it. It names the
/// claim's policy too, so a settlement script elsewhere (a vault) can read it
/// without knowing the receivable's hash.
pub type SettlementDatum {
  policy: PolicyId,
  claim: AssetName,
}

/// Claim token name for a payout: its maturation (POSIX ms) as 8 bytes,
/// big-endian.
pub fn claim_name(maturation: Int) -> AssetName {
  bytearray.from_int_big_endian(maturation, 8)
}

/// Where matured payouts are settled: the instance's `settlement` address if
/// it has one, otherwise this script, with no stake credential.
pub fn settlement_address(
  own_hash: ByteArray,
  settlement: Option<Address>,
) -> Address {
  when settlement is {
    Some(address) -> address
    None ->
      Address { payment_credential: Script(own_hash), stake_credential: None }
  }
}

/// `left` holds at least every asset quantity in `right`.
pub fn covers(left: Assets, right: Assets) -> Bool {
  right
    |> assets.flatten
    |> list.all(fn((p, n, q)) { assets.quantity_of(left, p, n) >= q })
}

fn vendor_datum_of(output: Output) -> VendorDatum {
  expect InlineDatum(raw) = output.datum
  expect datum: VendorDatum = raw
  datum
}

fn payout_value(payout: Payout) -> Assets {
  assets.from_asset_list(payout.value)
}

/// Issue: mint exactly one claim per payout of the single vendor UTxO read as
/// a reference input, which must name this script as its vendor. The seed
/// makes issuance one-shot.
///
/// > [!CAUTION]
/// > Anyone can create a UTxO at the vendor address with any datum. This
/// > check proves the claims match that datum, not that the treasury funded
/// > it. Buyers must check the vendor UTxO's provenance off-chain.
pub fn validate_issue(
  own_policy: PolicyId,
  vendor_script: ByteArray,
  seed_spent: Bool,
  tx: Transaction,
) -> Bool {
  expect seed_spent
  expect [vendor_ref] = list.filter(
    tx.reference_inputs,
    fn(i) { i.output.address.payment_credential == Script(vendor_script) },
  )
  let datum = vendor_datum_of(vendor_ref.output)
  expect datum.vendor == ScriptCondition { script_hash: own_policy }
  let names = list.map(datum.payouts, fn(p) { claim_name(p.maturation) })
  // Maturations must be unique, or two payouts would share one claim.
  expect list.unique(names) == names
  let expected = list.foldl(
    names,
    dict.empty,
    fn(n, acc) { dict.insert(acc, n, 1) },
  )
  assets.tokens(tx.mint, own_policy) == expected
}

/// The withdraw-0 guard over the vendor contract. `owner` is the vendor
/// company's key: it consents to funding and to modifications.
pub fn validate_guard(
  own_hash: ByteArray,
  vendor_script: ByteArray,
  owner: ByteArray,
  settlement: Option<Address>,
  fee: Fee,
  tx: Transaction,
) -> Bool {
  let owner_signed = list.has(tx.extra_signatories, owner)
  when
    list.filter(
      tx.inputs,
      fn(i) { i.output.address.payment_credential == Script(vendor_script) },
    )
  is {
    // No vendor input: the treasury is funding a new vendor contract that
    // names this script (the vendor contract allows one vendor input at most).
    [] -> owner_signed
    [vendor_input] -> {
      expect Some(raw_redeemer) = pairs.get_first(
        tx.redeemers,
        Spend(vendor_input.output_reference),
      )
      expect redeemer: VendorSpendRedeemer = raw_redeemer
      let datum = vendor_datum_of(vendor_input.output)
      let ours = datum.vendor == ScriptCondition { script_hash: own_hash }
      when redeemer is {
        Withdraw ->
          ours && settles_matured(
            own_hash,
            settlement_address(own_hash, settlement),
            fee,
            datum,
            tx,
          )
        Modify ->
          owner_signed && if ours {
            and {
              burns_every_claim(own_hash, datum, tx),
              hands_off(own_hash, vendor_script, tx),
            }
          } else {
            True
          }
        _ -> False
      }
    }
    _ -> False
  }
}

/// Every matured payout is paid into settlement outputs named after its claim,
/// less the platform fee, and the fees go to the fee address. Mirrors the
/// vendor contract's own maturity rule, so both scripts agree on which payouts
/// leave. No claim is minted or burned here.
pub fn settles_matured(
  own_hash: ByteArray,
  settlement: Address,
  fee: Fee,
  datum: VendorDatum,
  tx: Transaction,
) -> Bool {
  expect fee.bps >= 0 && fee.bps <= 10_000
  let matured = list.filter(
    datum.payouts,
    fn(p) {
      is_entirely_after(tx.validity_range, p.maturation) && p.status == Active
    },
  )
  expect [_, ..] = matured
  expect dict.is_empty(assets.tokens(tx.mint, own_hash))
  let fee_on = fn(p) { fee_of(assets.lovelace_of(payout_value(p)), fee.bps) }
  let settled = list.all(
    matured,
    fn(p) {
      let claim = claim_name(p.maturation)
      let owed = matured
        |> list.filter(fn(q) { claim_name(q.maturation) == claim })
        |> list.foldl(
            assets.zero,
            fn(q, sum) {
              assets.merge(sum, payout_value(q))
                |> assets.add(
                    assets.ada_policy_id,
                    assets.ada_asset_name,
                    -fee_on(q),
                  )
            },
          )
      let paid = tx.outputs
        |> list.filter(
            fn(o) {
              o.address == settlement && o.datum == InlineDatum(
                SettlementDatum { policy: own_hash, claim },
              )
            },
          )
        |> list.foldl(assets.zero, fn(o, sum) { assets.merge(sum, o.value) })
      covers(paid, owed)
    },
  )
  let total_fee = list.foldl(matured, 0, fn(p, sum) { sum + fee_on(p) })
  let fee_paid = tx.outputs
    |> list.filter(fn(o) { o.address == fee.address })
    |> list.foldl(0, fn(o, sum) { sum + assets.lovelace_of(o.value) })
  settled && fee_paid >= total_fee
}

/// `Modify` rewrites or cancels the payouts, so every claim on them must be
/// burned in the same transaction: the holders consent by giving them up.
pub fn burns_every_claim(
  own_hash: ByteArray,
  datum: VendorDatum,
  tx: Transaction,
) -> Bool {
  list.all(
    datum.payouts,
    fn(p) {
      assets.quantity_of(tx.mint, own_hash, claim_name(p.maturation)) < 0
    },
  )
}

/// Once its claims are burned, a vendor contract must leave this receivable:
/// no vendor output may still name it. Its seed is spent, so no new claims can
/// be issued, and payouts settled under burned claims could never be released.
pub fn hands_off(
  own_hash: ByteArray,
  vendor_script: ByteArray,
  tx: Transaction,
) -> Bool {
  let us = ScriptCondition { script_hash: own_hash }
  list.all(
    tx.outputs,
    fn(o) {
      if o.address.payment_credential == Script(vendor_script) {
        when o.datum is {
          InlineDatum(raw) ->
            if raw is datum: VendorDatum {
              datum.vendor != us
            } else {
              True
            }
          _ -> True
        }
      } else {
        True
      }
    },
  )
}

/// Releasing settlement outputs held by this script: the datum must name one
/// of this script's own claims, then `releases` applies.
pub fn validate_settle(
  own_hash: ByteArray,
  datum: SettlementDatum,
  tx: Transaction,
) -> Bool {
  datum.policy == own_hash && releases(own_hash, datum, tx)
}

/// The release rule for any script that holds settlement outputs: burn at
/// least one `datum` claim per input of that script carrying the same datum
/// (no double release).
pub fn releases(
  holder_hash: ByteArray,
  datum: SettlementDatum,
  tx: Transaction,
) -> Bool {
  let released = list.count(
    tx.inputs,
    fn(i) {
      and {
        i.output.address.payment_credential == Script(holder_hash),
        i.output.datum == InlineDatum(datum),
      }
    },
  )
  -assets.quantity_of(tx.mint, datum.policy, datum.claim) >= released
}

/// Burning: every quantity under the policy is negative. Burning alone is
/// always allowed; the spend and guard rules decide what a burn unlocks.
pub fn only_burns(own_policy: PolicyId, tx: Transaction) -> Bool {
  let minted = assets.tokens(tx.mint, own_policy) |> dict.to_pairs
  expect [_, ..] = minted
  list.all(minted, fn(Pair(_, q)) { q < 0 })
}
