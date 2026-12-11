//// Unit tests for the claim vault's exit and meter, and the delivery logic.
//// Each test builds the smallest transaction that exercises one rule. The
//// forwarding itself (the settings registry) is ContractsLibrary's and runs
//// in the devnet end-to-end test.

use aiken/interval.{Interval, IntervalBound, PositiveInfinity}
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use claim_vault/delivery.{delivered, validate_delivery}
use claim_vault/vault.{Limit, Meter, exits, meter_name, metered, outflow}
use milestone_receivable/receivable.{SettlementDatum}

const vault = #"dd00000000000000000000000000000000000000000000000000000d"

const claims = #"aa00000000000000000000000000000000000000000000000000000a"

const meter_policy = #"ee00000000000000000000000000000000000000000000000000000e"

const holder = #"cc00000000000000000000000000000000000000000000000000000c"

const ada = 1_000_000

const day = 86_400_000

const t0 = 1_700_000_000_000

/// Test fixture: 150 ada per day.
fn limit() -> Limit {
  Limit { meter_policy, cap: 150 * ada, window: day }
}

fn vault_address() -> Address {
  Address { payment_credential: Script(vault), stake_credential: None }
}

fn key_address(h: ByteArray) -> Address {
  Address { payment_credential: VerificationKey(h), stake_credential: None }
}

fn settlement(name: ByteArray) -> SettlementDatum {
  SettlementDatum { policy: claims, claim: name }
}

fn ref(i: Int) -> OutputReference {
  OutputReference { transaction_id: #"01", output_index: i }
}

fn payout(i: Int, name: ByteArray, lovelace: Int) -> Input {
  Input {
    output_reference: ref(i),
    output: Output {
      address: vault_address(),
      value: assets.from_lovelace(lovelace),
      datum: InlineDatum(settlement(name)),
      reference_script: None,
    },
  }
}

fn meter_output(m: Meter) -> Output {
  Output {
    address: vault_address(),
    value: assets.from_lovelace(2 * ada)
      |> assets.add(meter_policy, meter_name, 1),
    datum: InlineDatum(m),
    reference_script: None,
  }
}

fn meter_input(m: Meter) -> Input {
  Input { output_reference: ref(9), output: meter_output(m) }
}

fn from(now: Int) -> Interval {
  Interval {
    lower_bound: IntervalBound {
      bound_type: interval.Finite(now),
      is_inclusive: True,
    },
    upper_bound: IntervalBound {
      bound_type: PositiveInfinity,
      is_inclusive: True,
    },
  }
}

fn pay(address: Address, lovelace: Int, datum: Data) -> Output {
  Output {
    address,
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

// ---------- outflow

test outflow_counts_what_leaves() {
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada)],
    outputs: [pay(key_address(holder), 100 * ada, Void)],
  }
  outflow(vault, tx) == 100 * ada
}

test outflow_counts_a_payout_moved_to_another_claim() {
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada)],
    outputs: [pay(vault_address(), 100 * ada, settlement("b"))],
  }
  outflow(vault, tx) == 100 * ada
}

test outflow_ignores_value_that_stays_with_its_claim() {
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada)],
    outputs: [pay(vault_address(), 100 * ada, settlement("a"))],
  }
  outflow(vault, tx) == 0
}

// ---------- meter

test meter_is_needed_for_any_outflow() fail {
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada)],
    outputs: [pay(key_address(holder), 100 * ada, Void)],
    validity_range: from(t0),
  }
  metered(vault, limit(), tx)
}

test meter_records_a_spend_within_the_cap() {
  let old = Meter { window_start: t0, spent: 0 }
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada), meter_input(old)],
    outputs: [
      pay(key_address(holder), 100 * ada, Void),
      meter_output(Meter { window_start: t0, spent: 100 * ada }),
    ],
    validity_range: from(t0 + 1),
  }
  metered(vault, limit(), tx)
}

test meter_rejects_a_spend_over_the_cap() fail {
  let old = Meter { window_start: t0, spent: 100 * ada }
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada), meter_input(old)],
    outputs: [
      pay(key_address(holder), 100 * ada, Void),
      meter_output(Meter { window_start: t0, spent: 200 * ada }),
    ],
    validity_range: from(t0 + 1),
  }
  metered(vault, limit(), tx)
}

test meter_rejects_understating_the_spend() fail {
  let old = Meter { window_start: t0, spent: 100 * ada }
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada), meter_input(old)],
    outputs: [
      pay(key_address(holder), 100 * ada, Void),
      meter_output(Meter { window_start: t0, spent: 100 * ada }),
    ],
    validity_range: from(t0 + 1),
  }
  metered(vault, limit(), tx)
}

test meter_starts_a_new_window_once_the_old_one_ends() {
  let old = Meter { window_start: t0, spent: 150 * ada }
  let now = t0 + day
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada), meter_input(old)],
    outputs: [
      pay(key_address(holder), 100 * ada, Void),
      meter_output(Meter { window_start: now, spent: 100 * ada }),
    ],
    validity_range: from(now),
  }
  metered(vault, limit(), tx)
}

test meter_rejects_a_reset_before_the_window_ends() fail {
  let old = Meter { window_start: t0, spent: 150 * ada }
  let now = t0 + day - 1
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada), meter_input(old)],
    outputs: [
      pay(key_address(holder), 100 * ada, Void),
      meter_output(Meter { window_start: now, spent: 100 * ada }),
    ],
    validity_range: from(now),
  }
  metered(vault, limit(), tx)
}

test meter_must_stay_in_the_vault() fail {
  let old = Meter { window_start: t0, spent: 0 }
  let tx = Transaction {
    ..placeholder,
    inputs: [meter_input(old)],
    outputs: [
      Output {
        ..meter_output(Meter { window_start: t0, spent: 0 }),
        address: key_address(holder),
      },
    ],
    validity_range: from(t0 + 1),
  }
  metered(vault, limit(), tx)
}

test meter_needs_a_lower_bound() fail {
  let old = Meter { window_start: t0, spent: 0 }
  let tx = Transaction {
    ..placeholder,
    inputs: [payout(0, "a", 100 * ada), meter_input(old)],
    outputs: [
      pay(key_address(holder), 100 * ada, Void),
      meter_output(Meter { window_start: t0, spent: 100 * ada }),
    ],
  }
  metered(vault, limit(), tx)
}

// ---------- exit

test exit_releases_against_a_burn() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    mint: assets.from_asset(claims, "a", -1),
  }
  exits(vault, input, tx)
}

test exit_requires_a_burn() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction { ..placeholder, inputs: [input] }
  !exits(vault, input, tx)
}

test exit_counts_every_input_of_the_claim() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input, payout(1, "a", 50 * ada)],
    mint: assets.from_asset(claims, "a", -1),
  }
  !exits(vault, input, tx)
}

test exit_never_releases_the_meter() {
  let input = meter_input(Meter { window_start: t0, spent: 0 })
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    mint: assets.from_asset(claims, "a", -1),
  }
  !exits(vault, input, tx)
}

test exit_ignores_an_output_without_a_datum() {
  let input = Input {
    output_reference: ref(0),
    output: Output { ..payout(0, "a", ada).output, datum: NoDatum },
  }
  !exits(vault, input, Transaction { ..placeholder, inputs: [input] })
}

// ---------- delivery

fn holding(address: Address, name: ByteArray) -> Input {
  Input {
    output_reference: ref(7),
    output: Output {
      address,
      value: assets.from_lovelace(2 * ada) |> assets.add(claims, name, 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

test delivery_pays_the_claim_holder() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    reference_inputs: [holding(key_address(holder), "a")],
    outputs: [pay(key_address(holder), 100 * ada, ref(0))],
  }
  delivered(input, tx)
}

test delivery_rejects_paying_someone_else() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    reference_inputs: [holding(key_address(holder), "a")],
    outputs: [pay(key_address(#"ff"), 100 * ada, ref(0))],
  }
  !delivered(input, tx)
}

test delivery_rejects_a_holder_of_another_claim() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    reference_inputs: [holding(key_address(holder), "b")],
    outputs: [pay(key_address(holder), 100 * ada, ref(0))],
  }
  !delivered(input, tx)
}

test delivery_rejects_a_claim_held_by_a_script() {
  let listed = Address {
    payment_credential: Script(#"0f"),
    stake_credential: None,
  }
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    reference_inputs: [holding(listed, "a")],
    outputs: [pay(listed, 100 * ada, ref(0))],
  }
  !delivered(input, tx)
}

test delivery_rejects_paying_less() {
  let input = payout(0, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    reference_inputs: [holding(key_address(holder), "a")],
    outputs: [pay(key_address(holder), 99 * ada, ref(0))],
  }
  !delivered(input, tx)
}

test delivery_rejects_one_payment_for_two_payouts() {
  let first = payout(0, "a", 100 * ada)
  let second = payout(1, "a", 100 * ada)
  let tx = Transaction {
    ..placeholder,
    inputs: [first, second],
    reference_inputs: [holding(key_address(holder), "a")],
    outputs: [pay(key_address(holder), 100 * ada, ref(0))],
  }
  !validate_delivery([first, second], limit(), tx)
}

test delivery_passes_the_meter_through() {
  let input = payout(0, "a", 100 * ada)
  let meter = meter_input(Meter { window_start: t0, spent: 0 })
  let tx = Transaction {
    ..placeholder,
    inputs: [input, meter],
    reference_inputs: [holding(key_address(holder), "a")],
    outputs: [pay(key_address(holder), 100 * ada, ref(0))],
  }
  validate_delivery([input, meter], limit(), tx)
}
