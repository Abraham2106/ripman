use aiken/collection/list
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use claim_offer/offer.{Buy, Cancel, OfferDatum, fee_of, validate_offer}

const own = #"aa"

const seller_key = #"5e11"

const buyer_key = #"b0b0"

// Test fixture only: the real fee is a business decision.
const fee_bps = 100

fn key_address(h: ByteArray) -> Address {
  Address { payment_credential: VerificationKey(h), stake_credential: None }
}

fn fee_address() -> Address {
  key_address(#"fee0")
}

fn offer() -> OfferDatum {
  OfferDatum { seller: key_address(seller_key), price: 90_000_000 }
}

fn offer_input(ix: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"01",
      output_index: ix,
    },
    output: Output {
      address: Address {
        payment_credential: Script(own),
        stake_credential: None,
      },
      value: assets.from_lovelace(2_000_000)
        |> assets.add(#"c1a1", #"0001", 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn pay(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn buy_tx(outputs: List<Output>) -> Transaction {
  Transaction { ..placeholder, inputs: [offer_input(0)], outputs }
}

test fee_is_rounded_down() {
  and {
    fee_of(90_000_000, 100) == 900_000,
    fee_of(99, 100) == 0,
    fee_of(10_000, 0) == 0,
  }
}

test buy_pays_seller_and_fee() {
  let tx = buy_tx(
    [pay(key_address(seller_key), 89_100_000), pay(fee_address(), 900_000)],
  )
  validate_offer(own, fee_address(), fee_bps, offer(), Buy, tx)
}

test buy_rejects_underpaying_the_seller() fail {
  let tx = buy_tx(
    [pay(key_address(seller_key), 89_099_999), pay(fee_address(), 900_000)],
  )
  validate_offer(own, fee_address(), fee_bps, offer(), Buy, tx)
}

test buy_rejects_skipping_the_fee() fail {
  let tx = buy_tx([pay(key_address(seller_key), 90_000_000)])
  validate_offer(own, fee_address(), fee_bps, offer(), Buy, tx)
}

test buy_with_no_fee_pays_only_the_seller() {
  let tx = buy_tx([pay(key_address(seller_key), 90_000_000)])
  validate_offer(own, fee_address(), 0, offer(), Buy, tx)
}

test buy_rejects_two_offers_sharing_one_payment() fail {
  let tx = Transaction {
    ..buy_tx(
      [pay(key_address(seller_key), 89_100_000), pay(fee_address(), 900_000)],
    ),
    inputs: [offer_input(0), offer_input(1)],
  }
  validate_offer(own, fee_address(), fee_bps, offer(), Buy, tx)
}

test buy_rejects_a_fee_outside_basis_points() fail {
  let tx = buy_tx([pay(key_address(seller_key), 90_000_000)])
  validate_offer(own, fee_address(), -100, offer(), Buy, tx)
}

test buy_when_the_seller_is_the_fee_address() {
  let tx = buy_tx([pay(key_address(seller_key), 90_000_000)])
  validate_offer(own, key_address(seller_key), fee_bps, offer(), Buy, tx)
}

test cancel_by_the_seller() {
  let tx = Transaction {
    ..placeholder,
    inputs: [offer_input(0)],
    extra_signatories: [seller_key],
  }
  validate_offer(own, fee_address(), fee_bps, offer(), Cancel, tx)
}

test cancel_by_anyone_else_fails() {
  let tx = Transaction {
    ..placeholder,
    inputs: [offer_input(0)],
    extra_signatories: [buyer_key],
  }
  !validate_offer(own, fee_address(), fee_bps, offer(), Cancel, tx)
}

test buyer_needs_no_signature() {
  let tx = buy_tx(
    [pay(key_address(seller_key), 89_100_000), pay(fee_address(), 900_000)],
  )
  list.is_empty(tx.extra_signatories) && validate_offer(
    own,
    fee_address(),
    fee_bps,
    offer(),
    Buy,
    tx,
  )
}
