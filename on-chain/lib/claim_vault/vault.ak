//// Claim vault: a ContractsLibrary forwarder that holds settled payouts. See
//// `spec/claim-vault.md`. This module holds the reusable predicates;
//// `validators/claim_vault.ak` wraps them.
////
//// Two ways out, checked in this order:
////
////   - **Exit.** A settlement output is released by burning its claim, with
////     the receivable's own rule (`releases`). This path never reads the
////     settings instance, so it keeps working whatever logic is registered,
////     and even after the settings instance is closed.
////   - **Forward.** Anything else needs the logic script the settings
////     registry names for this vault (ContractsLibrary forced forwarding).
////     Whatever that logic is, the vault meters it: the lovelace it moves out
////     of settlement outputs counts against `cap` per `window`, recorded in a
////     meter output that every such transaction must update.

use aiken/cbor
use aiken/collection/dict.{Dict}
use aiken/collection/dict/strategy
use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use milestone_receivable/receivable.{SettlementDatum, releases}

/// The meter's state: when the current window started (POSIX ms) and how much
/// lovelace has left the vault through the forward path in it.
pub type Meter {
  window_start: Int,
  spent: Int,
}

/// The meter token's name.
pub const meter_name: AssetName = "meter"

/// The rate limit on the forward path.
pub type Limit {
  /// Policy of the one-shot meter token (`validators/vault_meter.ak`).
  meter_policy: PolicyId,
  /// Most lovelace the forward path may move out per window.
  cap: Int,
  /// Window length, POSIX ms.
  window: Int,
}

fn at(o: Output, holder: ByteArray) -> Bool {
  o.address.payment_credential == Script(holder)
}

fn carries_meter(o: Output, limit: Limit) -> Bool {
  assets.quantity_of(o.value, limit.meter_policy, meter_name) == 1
}

/// The bucket an output's lovelace belongs to: its settlement datum, or one
/// shared bucket for anything else (the meter included).
fn bucket(o: Output) -> ByteArray {
  when o.datum is {
    InlineDatum(raw) ->
      if raw is s: SettlementDatum {
        cbor.serialise(s)
      } else {
        #""
      }
    _ -> #""
  }
}

fn tally(outputs: List<Output>, holder: ByteArray) -> Dict<ByteArray, Int> {
  list.foldl(
    outputs,
    dict.empty,
    fn(o, acc) {
      if at(o, holder) {
        dict.insert_with(
          acc,
          bucket(o),
          assets.lovelace_of(o.value),
          strategy.sum(),
        )
      } else {
        acc
      }
    },
  )
}

/// Lovelace moved out of the vault, bucket by bucket: what a bucket lost
/// counts even when another bucket gained. Moving value from one claim to
/// another is an outflow, so logic cannot re-label payouts to dodge the cap.
pub fn outflow(holder: ByteArray, tx: Transaction) -> Int {
  let ins = tally(list.map(tx.inputs, fn(i: Input) { i.output }), holder)
  let outs = tally(tx.outputs, holder)
  dict.foldl(
    ins,
    0,
    fn(key, amount, sum) {
      let kept = dict.get(outs, key) |> option_or_zero
      if amount > kept {
        sum + amount - kept
      } else {
        sum
      }
    },
  )
}

fn option_or_zero(o: Option<Int>) -> Int {
  when o is {
    Some(n) -> n
    None -> 0
  }
}

fn meter_of(o: Output) -> Meter {
  expect InlineDatum(raw) = o.datum
  expect m: Meter = raw
  m
}

/// The forward path's rate limit. With no meter input, nothing may leave.
/// With one, the meter must come back to the vault, holding its token, with
/// the window rolled forward only once it has elapsed and the spend added.
pub fn metered(holder: ByteArray, limit: Limit, tx: Transaction) -> Bool {
  let out = outflow(holder, tx)
  when
    list.filter(
      tx.inputs,
      fn(i) { at(i.output, holder) && carries_meter(i.output, limit) },
    )
  is {
    [] -> out == 0
    [meter_input] -> {
      let old = meter_of(meter_input.output)
      expect Finite(now) = tx.validity_range.lower_bound.bound_type
      expect [meter_output] = list.filter(
        tx.outputs,
        fn(o) { carries_meter(o, limit) },
      )
      expect at(meter_output, holder)
      let new = meter_of(meter_output)
      let fresh = now >= old.window_start + limit.window
      let start = if fresh {
        now
      } else {
        old.window_start
      }
      let base = if fresh {
        0
      } else {
        old.spent
      }
      and {
        new.window_start == start,
        new.spent == base + out,
        new.spent <= limit.cap,
      }
    }
    _ -> False
  }
}

/// The exit path: the spent output is a settlement output and its claim is
/// burned per `releases`.
pub fn exits(holder: ByteArray, input: Input, tx: Transaction) -> Bool {
  when input.output.datum is {
    InlineDatum(raw) ->
      if raw is s: SettlementDatum {
        releases(holder, s, tx)
      } else {
        False
      }
    _ -> False
  }
}
