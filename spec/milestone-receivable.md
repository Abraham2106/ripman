# Milestone receivable

A reusable module that turns the payouts of a Cardano treasury vendor contract
(the [Intersect / SundaeSwap treasury contracts][sundae]) into tokens. Each
payout gets one **claim** token. Whoever holds the claim when the milestone
matures collects that payout, so a vendor can sell a claim today for money it
has already earned but will only receive later.

Ripman is the first application built on it. This document specifies the
module alone; the app is specified separately.

- Validator: [`on-chain/validators/milestone_receivable.ak`](../on-chain/validators/milestone_receivable.ak)
  (a thin wrapper)
- Rules: [`on-chain/lib/milestone_receivable/receivable.ak`](../on-chain/lib/milestone_receivable/receivable.ak),
  unit tests next to it in `receivable.test.ak`
- Treasury types it reads: [`on-chain/lib/milestone_receivable/treasury.ak`](../on-chain/lib/milestone_receivable/treasury.ak),
  a mirror of the upstream types
- Off-chain builders: [`off-chain/src/receivable/`](../off-chain/src/receivable/)
- Upstream validators, vendored unchanged with their hash:
  [`vendor/treasury-contracts/`](../vendor/treasury-contracts/)

## How the treasury contracts pay a vendor

The treasury contracts hold funds withdrawn from the Cardano treasury. An
oversight committee funds **vendor contracts**: UTxOs at the `vendor` script
whose datum lists a `vendor` (a `MultisigScript`) and its `payouts`, each a
maturation time, a value and a status (`Active` or `Paused`). After a payout
matures, the vendor withdraws it; the vendor script checks the vendor's
`MultisigScript` and keeps the remaining payouts in a continuation output. It
does **not** restrict where the withdrawn funds go.

`MultisigScript` has a `Script { script_hash }` case, satisfied when the
transaction withdraws from that script's stake credential (the withdraw-0
pattern). The treasury's own `allowlist_vendor` uses it. This module is such a
script: when the vendor is `Script(receivable)`, every vendor action runs the
receivable's rules.

## Actors

| Actor     | Role |
|-----------|------|
| Oversight | Intersect's committees. Fund, pause, resume, modify and sweep vendor contracts, as the treasury contracts allow. |
| Owner     | The vendor company. Its key consents to funding and to modifications, and it receives the claims at issue. |
| Holder    | Whoever holds a claim token. Collects the payout once it matures. |
| Keeper    | Anyone. Moves matured payouts into settlement outputs, so the holder can be offline at maturity. |

## Assets

- **Claim**: one token per payout, under the receivable's policy. Its asset
  name is the payout's maturation (POSIX ms) as 8 bytes, big-endian
  (`claim_name`). A claim can only ever release its own payout.
- **Settlement output**: a matured payout waiting for its claim, with inline
  datum `SettlementDatum { policy, claim }` (`policy` is the receivable's
  hash). It sits at the instance's `settlement` address, or at the
  receivable's own address (no stake credential) when there is none.

## The validator

`milestone_receivable(vendor_script, owner, seed, settlement, fee)`:

- `vendor_script: ByteArray`: hash of the treasury `vendor` script instance.
- `owner: ByteArray`: the vendor company's payment key hash.
- `seed: OutputReference`: a UTxO spent once, to issue the claims.
- `settlement: Option<Address>`: where matured payouts settle. `None` keeps
  them in the receivable's own lock. `Some(address)` sends them to another
  script that applies the same release rule, such as the claim vault
  (`spec/claim-vault.md`). The datum names the claim's policy, so that script
  needs no receivable parameter.
- `fee: Fee { address, bps }`: the platform fee, `bps` basis points (0 to
  10,000) of each payout's lovelace, paid to `address` when the payout
  settles. `bps: 0` charges nothing. The rate is a business decision; the
  module only enforces the one the instance sets.

One script plays four roles. All the rules live in the library; the validator
dispatches.

### mint: issue and burn claims

- **Issue** (every quantity positive), `validate_issue`:
  - the `seed` is spent;
  - exactly one reference input sits at the vendor script, and its datum names
    `Script(this policy)` as vendor;
  - the payouts' maturations are unique;
  - the transaction mints exactly one claim per payout, and nothing else under
    this policy.
- **Burn** (every quantity negative), `only_burns`: always allowed. What a
  burn unlocks is decided by the spend and withdraw rules.

### withdraw (withdraw-0 guard): approve vendor actions

`validate_guard` looks at the inputs at the vendor script:

| Vendor inputs | Vendor redeemer | Rule |
|---------------|-----------------|------|
| none | (treasury `Fund`) | The owner signs. |
| one, ours | `Withdraw` | Every matured `Active` payout is paid into settlement outputs carrying its claim, covering its value less the fee, and the fee address receives the fees. No claim is minted or burned. Anyone may submit. |
| one, ours | `Modify` | The owner signs, every claim on the contract is burned, and no vendor output still names this receivable. |
| one, not ours | `Modify` | The owner signs (opting an existing contract in). |
| one | any other | Rejected. |
| two or more | any | Rejected. |

"Matured" mirrors the vendor script's own rule: the validity range is entirely
after the maturation and the payout is `Active`. Both scripts therefore agree
on which payouts leave.

### spend: release settlement outputs

`validate_settle`: the datum must name this receivable's own policy, then
`releases` applies: the transaction burns at least as many of that claim as it
spends inputs of this script carrying the same datum. One burn releases one
output. `releases` is public, so another settlement script (the claim vault)
uses the same rule.

### publish

Accepts the stake registration of the guard (ContractsLibrary
`withdraw_zero.accept_registration`). A withdraw-0 only runs against a
registered credential.

## Transactions

| Step | Signed by | Inputs | Outputs | Mint | Scripts run |
|------|-----------|--------|---------|------|-------------|
| Register | anyone | fee | | | receivable (publish) |
| Fund | oversight + owner | treasury UTxO; registry as reference | vendor contract with vendor `Script(receivable)`; treasury remainder | | treasury (Fund), receivable (withdraw) |
| Issue | owner | seed; vendor contract as reference | claims to the owner | +1 per payout | receivable (mint) |
| Sell | holder | claim | claim to the buyer | | |
| Settle | anyone | vendor contract; registry as reference | one settlement output per matured payout, less the fee; the fee; continuation | | vendor (Withdraw), receivable (withdraw) |
| Redeem | holder | settlement output; claim | payout to the holder | -1 claim | receivable (spend, mint) |

The off-chain builders are `registerGuard`, `fund`, `issue`, `settle` and
`redeem`; a sale is a plain transfer.

## Invariants

1. A claim exists only for a payout listed in a vendor contract that names this
   receivable, and only one claim per payout, issued once.
2. A matured payout leaves the vendor contract only into a settlement output
   carrying its claim, less at most the instance's fee.
3. A settlement output is released only by burning its claim.
4. While any claim is outstanding, the owner cannot change or cancel the
   payouts: a `Modify` needs every claim burned, and burning a claim needs
   holding it.
5. A contract whose claims were all burned must leave the receivable, so no
   payout settles under a claim that no longer exists.

## Threat model and known limits

> [!CAUTION]
> **Provenance is checked off-chain.** Anyone can create a UTxO at the vendor
> address with any datum, and the owner could issue claims against it. Issue
> proves the claims match a vendor datum, not that the treasury funded it.
> Before buying a claim, check that the vendor UTxO was created by a treasury
> `Fund` (or by a `Modify` of a funded contract).

> [!CAUTION]
> **Oversight keeps its powers.** The vendor script lets oversight pause a
> payout (`Adjudicate`) and, after the treasury's expiration, sweep unpaid
> funds back (`SweepVendor`). Neither consults the vendor, so neither consults
> the receivable. A paused payout does not settle until it is resumed; a swept
> one never pays. A claim is worth its payout times the chance oversight lets
> it through, and should be priced that way.

- **Small fees.** The fee is rounded down. When it is below the minimum UTxO,
  whoever submits the settlement tops up the fee output.
- **Junk settlement outputs.** Anyone can send funds to the settlement address
  with any datum. They never block a real one: off-chain code picks the output
  with the payout's value.
- **Fund the receivable once.** The owner signs every `Fund` naming the
  receivable, and claims are issued once. A second vendor contract naming the
  same receivable would settle into claims that may not exist. Use a fresh
  receivable (a new seed) for each vendor contract.
- **Mainnet needs Intersect.** On a live treasury the vendor field is set by
  oversight. A receivable becomes the vendor either at `Fund`, or later by a
  `Modify` that oversight and the current vendor both sign. Neither can be done
  by the vendor alone.
- **Legal status.** _Placeholder, to be written by the team: whether a
  tokenized milestone receivable is a security in the relevant jurisdictions._

## Evidence

- Unit tests: `cd on-chain && aiken check` (every rule above has a passing and a
  failing case).
- End to end on a Yaci devnet against the vendored upstream validators:
  [`off-chain/src/receivable/receivable.integration.test.ts`](../off-chain/src/receivable/receivable.integration.test.ts).
  A real treasury `Fund` creates a vendor contract naming the receivable; the
  owner issues claims; one is sold through the [claim offer](claim-offer.md);
  the owner's withdraw to itself is rejected; a keeper settles, paying an
  example 1% fee; a release without a burn is rejected; the holder redeems.
  The treasury UTxO itself is a plain payment to the treasury address, standing
  in for the governance withdrawal (marked in the test). It runs in
  `just test` whenever a devnet is up, and in `just verify` always.

## Use it in your project

1. Add the module: copy `on-chain/lib/milestone_receivable/` and
   `on-chain/validators/milestone_receivable.ak` into your Aiken project, which
   needs `aiken-lang/stdlib` v4 and `contracts-library-aiken` v0.2.0.
2. Add the builders: copy `off-chain/src/receivable/` (MeshJS 2.0.1) and the
   vendored `vendor/treasury-contracts/plutus.json`; `npm run bundle-blueprint`
   turns both blueprints into TypeScript.
3. Wire it:

```ts
import { receivable } from "ripman-off-chain";

const t = receivable.treasuryScripts(treasuryParams); // the deployed instance
const r = receivable.receivableScript({ vendorScript: t.vendor.hash, owner, seed,
                                       fee: { address: feeAddress, bps } }); // bps 0: no fee

receivable.registerGuard(tb, r, networkId);       // once
receivable.fund(tb, { treasury: t, receivable: r, owner, registry, treasuryUtxo,
                      payouts, networkId, invalidHereafter });  // oversight + owner sign
receivable.issue(tb, { receivable: r, seed: seedUtxo, vendorUtxo, payouts, to });
receivable.settle(tb, { treasury: t, receivable: r, registry, vendorUtxo, payouts,
                        networkId, nowMs, invalidBefore });     // anyone
receivable.redeem(tb, { receivable: r, settlementUtxo, claimUtxo, claim });
```

Each builder only adds its own inputs, outputs, scripts and redeemers; add
collateral, change and signatures as usual. `receivable.integration.test.ts`
is a complete, runnable example.

[sundae]: https://github.com/SundaeSwap-finance/treasury-contracts
