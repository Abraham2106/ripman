//// Unit tests for the milestone receivable predicates. Each test builds the
//// smallest transaction that exercises one rule.

use aiken/interval
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  placeholder,
}
use milestone_receivable/receivable.{
  Fee, SettlementDatum, burns_every_claim, claim_name, fee_of,
  settlement_address, validate_guard, validate_issue, validate_settle,
}
use milestone_receivable/treasury.{
  Active, Adjudicate, Modify, Paused, Payout, ScriptCondition, Signature,
  SweepVendor, VendorDatum, Withdraw,
}

const own = #"aa00000000000000000000000000000000000000000000000000000a"

const vendor_hash = #"bb00000000000000000000000000000000000000000000000000000b"

const holder = #"cc00000000000000000000000000000000000000000000000000000c"

const m1 = 1_700_000_000_000

const m2 = 1_800_000_000_000

fn vendor_address() -> Address {
  Address { payment_credential: Script(vendor_hash), stake_credential: None }
}

fn key_address(h: ByteArray) -> Address {
  Address { payment_credential: VerificationKey(h), stake_credential: None }
}

fn ada_payout(maturation: Int, lovelace: Int, status) -> Payout {
  Payout { maturation, value: [Pair("", [Pair("", lovelace)])], status }
}

fn two_payouts() -> VendorDatum {
  VendorDatum {
    vendor: ScriptCondition { script_hash: own },
    payouts: [
      ada_payout(m1, 100_000_000, Active),
      ada_payout(m2, 50_000_000, Active),
    ],
  }
}

fn vendor_ref() -> OutputReference {
  OutputReference { transaction_id: #"01", output_index: 0 }
}

fn vendor_input(datum: VendorDatum) -> Input {
  Input {
    output_reference: vendor_ref(),
    output: Output {
      address: vendor_address(),
      value: assets.from_lovelace(150_000_000),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn settlement_out(claim: ByteArray, lovelace: Int) -> Output {
  Output {
    address: settlement_address(own, None),
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(SettlementDatum { policy: own, claim }),
    reference_script: None,
  }
}

fn withdraw_tx(datum: VendorDatum, redeemer: Data, outputs: List<Output>) {
  Transaction {
    ..placeholder,
    inputs: [vendor_input(datum)],
    outputs,
    redeemers: [Pair(Spend(vendor_ref()), redeemer)],
    validity_range: interval.after(m1 + 1),
  }
}

fn mint_of(name: ByteArray, q: Int) {
  assets.from_asset(own, name, q)
}

// ---------- claim names

test claim_name_is_eight_bytes_big_endian() {
  claim_name(1) == #"0000000000000001" && claim_name(m1) == #"0000018bcfe56800"
}

// ---------- issue

fn issue_tx(datum: VendorDatum, mint) -> Transaction {
  Transaction { ..placeholder, reference_inputs: [vendor_input(datum)], mint }
}

fn both_claims() {
  mint_of(claim_name(m1), 1) |> assets.merge(mint_of(claim_name(m2), 1))
}

test issue_one_claim_per_payout() {
  validate_issue(own, vendor_hash, True, issue_tx(two_payouts(), both_claims()))
}

test issue_requires_the_seed() fail {
  validate_issue(
    own,
    vendor_hash,
    False,
    issue_tx(two_payouts(), both_claims()),
  )
}

test issue_rejects_a_missing_claim() fail {
  validate_issue(
    own,
    vendor_hash,
    True,
    issue_tx(two_payouts(), mint_of(claim_name(m1), 1)),
  )
}

test issue_rejects_two_tokens_for_one_payout() fail {
  validate_issue(
    own,
    vendor_hash,
    True,
    issue_tx(
      two_payouts(),
      mint_of(claim_name(m1), 2) |> assets.merge(mint_of(claim_name(m2), 1)),
    ),
  )
}

test issue_rejects_a_vendor_that_is_not_this_script() fail {
  let datum = VendorDatum { ..two_payouts(), vendor: Signature(holder) }
  validate_issue(own, vendor_hash, True, issue_tx(datum, both_claims()))
}

test issue_rejects_duplicate_maturations() fail {
  let datum = VendorDatum {
    ..two_payouts(),
    payouts: [ada_payout(m1, 1, Active), ada_payout(m1, 2, Active)],
  }
  validate_issue(
    own,
    vendor_hash,
    True,
    issue_tx(datum, mint_of(claim_name(m1), 1)),
  )
}

fn no_fee() -> Fee {
  Fee { address: key_address(#"fee0"), bps: 0 }
}

// Test fixture only: the real rate is a business decision.
fn one_percent() -> Fee {
  Fee { address: key_address(#"fee0"), bps: 100 }
}

fn fee_out(lovelace: Int) -> Output {
  Output {
    address: key_address(#"fee0"),
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

// ---------- settlement into another script (a vault)

fn vault_address() -> Address {
  Address { payment_credential: Script(#"dd"), stake_credential: None }
}

test withdraw_settles_into_the_configured_address() {
  validate_guard(
    own,
    vendor_hash,
    holder,
    Some(vault_address()),
    no_fee(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [
        Output {
          ..settlement_out(claim_name(m1), 100_000_000),
          address: vault_address(),
        },
      ],
    ),
  )
}

test withdraw_rejects_settling_at_home_when_a_vault_is_set() {
  !validate_guard(
    own,
    vendor_hash,
    holder,
    Some(vault_address()),
    no_fee(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 100_000_000)],
    ),
  )
}

test settle_rejects_a_datum_naming_another_policy() {
  let foreign = SettlementDatum { policy: #"ff", claim: claim_name(m1) }
  let input = Input {
    output_reference: OutputReference { transaction_id: #"04", output_index: 0 },
    output: Output {
      ..settlement_out(claim_name(m1), 2_000_000),
      datum: InlineDatum(foreign),
    },
  }
  let tx = Transaction {
    ..placeholder,
    inputs: [input],
    mint: assets.from_asset(#"ff", claim_name(m1), -1),
  }
  !validate_settle(own, foreign, tx)
}

// ---------- fee

test fee_is_rounded_down() {
  and {
    fee_of(100_000_000, 100) == 1_000_000,
    fee_of(99, 100) == 0,
    fee_of(100_000_000, 0) == 0,
  }
}

test withdraw_with_a_fee_pays_the_holder_less_the_fee() {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    one_percent(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 99_000_000), fee_out(1_000_000)],
    ),
  )
}

test withdraw_rejects_skipping_the_fee() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    one_percent(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 100_000_000)],
    ),
  )
}

test withdraw_rejects_a_fee_taken_from_the_holder_beyond_the_rate() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    one_percent(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 98_999_999), fee_out(1_000_001)],
    ),
  )
}

test withdraw_rejects_a_rate_above_one_hundred_percent() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    Fee { ..one_percent(), bps: 10_001 },
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 0), fee_out(100_010_000)],
    ),
  )
}

// ---------- withdraw guard

test withdraw_settles_the_matured_payout() {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 100_000_000)],
    ),
  )
}

test withdraw_rejects_paying_anyone_else() fail {
  let elsewhere = Output {
    ..settlement_out(claim_name(m1), 100_000_000),
    address: key_address(holder),
  }
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(two_payouts(), Withdraw, [elsewhere]),
  )
}

test withdraw_rejects_settling_under_the_wrong_claim() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m2), 100_000_000)],
    ),
  )
}

test withdraw_rejects_short_settlement() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 99_999_999)],
    ),
  )
}

test withdraw_rejects_when_nothing_matured() fail {
  let tx = Transaction {
    ..withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 100_000_000)],
    ),
    validity_range: interval.after(m1 - 1),
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

test withdraw_ignores_a_paused_payout() fail {
  let datum = VendorDatum {
    ..two_payouts(),
    payouts: [ada_payout(m1, 100_000_000, Paused)],
  }
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(datum, Withdraw, [settlement_out(claim_name(m1), 100_000_000)]),
  )
}

test withdraw_rejects_minting_claims() fail {
  let tx = Transaction {
    ..withdraw_tx(
      two_payouts(),
      Withdraw,
      [settlement_out(claim_name(m1), 100_000_000)],
    ),
    mint: mint_of(claim_name(m1), -1),
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

// ---------- modify consent

test modify_passes_when_every_claim_is_burned() {
  let tx = Transaction {
    ..withdraw_tx(two_payouts(), Modify, []),
    extra_signatories: [holder],
    mint: mint_of(claim_name(m1), -1)
      |> assets.merge(mint_of(claim_name(m2), -1)),
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

fn vendor_out(datum: VendorDatum) -> Output {
  Output {
    address: vendor_address(),
    value: assets.from_lovelace(150_000_000),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

test modify_rejects_keeping_the_receivable_as_vendor() fail {
  let tx = Transaction {
    ..withdraw_tx(two_payouts(), Modify, [vendor_out(two_payouts())]),
    extra_signatories: [holder],
    mint: mint_of(claim_name(m1), -1)
      |> assets.merge(mint_of(claim_name(m2), -1)),
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

test modify_hands_the_contract_to_another_vendor() {
  let back = VendorDatum {
    ..two_payouts(),
    vendor: Signature { key_hash: holder },
  }
  let tx = Transaction {
    ..withdraw_tx(two_payouts(), Modify, [vendor_out(back)]),
    extra_signatories: [holder],
    mint: mint_of(claim_name(m1), -1)
      |> assets.merge(mint_of(claim_name(m2), -1)),
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

test modify_fails_while_a_claim_is_outstanding() {
  let tx = Transaction {
    ..withdraw_tx(two_payouts(), Modify, []),
    mint: mint_of(claim_name(m1), -1),
  }
  !burns_every_claim(own, two_payouts(), tx)
}

test other_vendor_actions_get_no_approval() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(two_payouts(), SweepVendor, []),
  )
}

test adjudicate_gets_no_approval() fail {
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(two_payouts(), Adjudicate { statuses: [Paused, Active] }, []),
  )
}

// ---------- settlement release

fn settlement_input(ix: Int, claim: ByteArray) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"02",
      output_index: ix,
    },
    output: settlement_out(claim, 100_000_000),
  }
}

test settle_releases_against_a_burn() {
  let tx = Transaction {
    ..placeholder,
    inputs: [settlement_input(0, claim_name(m1))],
    mint: mint_of(claim_name(m1), -1),
  }
  validate_settle(
    own,
    SettlementDatum { policy: own, claim: claim_name(m1) },
    tx,
  )
}

test settle_requires_a_burn() {
  let tx = Transaction {
    ..placeholder,
    inputs: [settlement_input(0, claim_name(m1))],
  }
  !validate_settle(
    own,
    SettlementDatum { policy: own, claim: claim_name(m1) },
    tx,
  )
}

test settle_rejects_the_wrong_claim() {
  let tx = Transaction {
    ..placeholder,
    inputs: [settlement_input(0, claim_name(m1))],
    mint: mint_of(claim_name(m2), -1),
  }
  !validate_settle(
    own,
    SettlementDatum { policy: own, claim: claim_name(m1) },
    tx,
  )
}

test settle_one_burn_releases_one_output() {
  let tx = Transaction {
    ..placeholder,
    inputs: [
      settlement_input(0, claim_name(m1)),
      settlement_input(1, claim_name(m1)),
    ],
    mint: mint_of(claim_name(m1), -1),
  }
  !validate_settle(
    own,
    SettlementDatum { policy: own, claim: claim_name(m1) },
    tx,
  )
}

test settle_counts_no_junk_inputs() {
  let junk = Input {
    output_reference: OutputReference { transaction_id: #"03", output_index: 0 },
    output: Output { ..settlement_out(#"", 2_000_000), datum: NoDatum },
  }
  let tx = Transaction {
    ..placeholder,
    inputs: [settlement_input(0, claim_name(m1)), junk],
    mint: mint_of(claim_name(m1), -1),
  }
  validate_settle(
    own,
    SettlementDatum { policy: own, claim: claim_name(m1) },
    tx,
  )
}

// ---------- funding and opting in

test fund_needs_the_owner_signature() {
  let tx = Transaction {
    ..placeholder,
    outputs: [vendor_input(two_payouts()).output],
    extra_signatories: [holder],
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

test fund_without_the_owner_fails() {
  !validate_guard(own, vendor_hash, holder, None, no_fee(), placeholder)
}

test modify_without_the_owner_fails() {
  let tx = Transaction {
    ..withdraw_tx(two_payouts(), Modify, []),
    mint: mint_of(claim_name(m1), -1)
      |> assets.merge(mint_of(claim_name(m2), -1)),
  }
  !validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

test opt_in_modify_needs_only_the_owner() {
  let existing = VendorDatum { ..two_payouts(), vendor: Signature(holder) }
  let tx = Transaction {
    ..withdraw_tx(existing, Modify, []),
    extra_signatories: [holder],
  }
  validate_guard(own, vendor_hash, holder, None, no_fee(), tx)
}

test withdraw_on_someone_elses_contract_gets_no_approval() fail {
  let existing = VendorDatum { ..two_payouts(), vendor: Signature(holder) }
  validate_guard(
    own,
    vendor_hash,
    holder,
    None,
    no_fee(),
    withdraw_tx(
      existing,
      Withdraw,
      [settlement_out(claim_name(m1), 100_000_000)],
    ),
  )
}
