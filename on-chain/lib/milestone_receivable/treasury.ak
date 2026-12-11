//// Mirrors of the Intersect / SundaeSwap treasury-contracts types that the
//// milestone receivable reads (github.com/SundaeSwap-finance/treasury-contracts
//// at 21276eb, `lib/types.ak` and aicone `sundae/multisig`). Only the on-chain
//// encoding matters: constructor order and field order must match theirs.

use cardano/assets.{AssetName, PolicyId}

/// `sundae/multisig.MultisigScript`. The receivable only ever builds
/// `ScriptCondition`, which the vendor contract treats as satisfied when the
/// transaction withdraws from that script's stake credential.
pub type MultisigScript {
  Signature { key_hash: ByteArray }
  AllOf { scripts: List<MultisigScript> }
  AnyOf { scripts: List<MultisigScript> }
  AtLeast { required: Int, scripts: List<MultisigScript> }
  Before { time: Int }
  After { time: Int }
  ScriptCondition { script_hash: ByteArray }
}

/// `types.PayoutStatus`. A `Paused` payout cannot be withdrawn.
pub type PayoutStatus {
  Active
  Paused
}

/// `types.Payout`: `maturation` is a POSIX time in milliseconds.
pub type Payout {
  maturation: Int,
  value: Pairs<PolicyId, Pairs<AssetName, Int>>,
  status: PayoutStatus,
}

/// `types.VendorDatum`, the datum of a funded vendor UTxO.
pub type VendorDatum {
  vendor: MultisigScript,
  payouts: List<Payout>,
}

/// `types.VendorSpendRedeemer`.
pub type VendorSpendRedeemer {
  Withdraw
  Adjudicate { statuses: List<PayoutStatus> }
  Modify
  SweepVendor
  Malformed
}
