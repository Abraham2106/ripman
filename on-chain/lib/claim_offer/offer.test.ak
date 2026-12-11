use cardano/address.{Address, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use claim_offer/offer.{Buy, Cancel, OfferDatum, validate_offer}

const own = #"aa"

const seller_key = #"5e11"

const buyer_key = #"b0b0"

fn key_address(h: ByteArray) -> Address {
  Address { payment_credential: VerificationKey(h), stake_credential: None }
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

test buy_pays_the_seller_without_a_signature() {
  validate_offer(
    own,
    offer(),
    Buy,
    buy_tx([pay(key_address(seller_key), 90_000_000)]),
  )
}

test buy_counts_every_output_to_the_seller() {
  let tx = buy_tx(
    [
      pay(key_address(seller_key), 45_000_000),
      pay(key_address(seller_key), 45_000_000),
    ],
  )
  validate_offer(own, offer(), Buy, tx)
}

test buy_rejects_underpaying_the_seller() fail {
  validate_offer(
    own,
    offer(),
    Buy,
    buy_tx([pay(key_address(seller_key), 89_999_999)]),
  )
}

test buy_rejects_paying_someone_else() fail {
  validate_offer(
    own,
    offer(),
    Buy,
    buy_tx([pay(key_address(buyer_key), 90_000_000)]),
  )
}

test buy_rejects_two_offers_sharing_one_payment() fail {
  let tx = Transaction {
    ..buy_tx([pay(key_address(seller_key), 90_000_000)]),
    inputs: [offer_input(0), offer_input(1)],
  }
  validate_offer(own, offer(), Buy, tx)
}

test cancel_by_the_seller() {
  let tx = Transaction {
    ..placeholder,
    inputs: [offer_input(0)],
    extra_signatories: [seller_key],
  }
  validate_offer(own, offer(), Cancel, tx)
}

test cancel_by_anyone_else_fails() {
  let tx = Transaction {
    ..placeholder,
    inputs: [offer_input(0)],
    extra_signatories: [buyer_key],
  }
  !validate_offer(own, offer(), Cancel, tx)
}
