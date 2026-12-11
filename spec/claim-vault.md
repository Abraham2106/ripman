# Claim vault

Hold settled [milestone receivable](milestone-receivable.md) payouts behind
logic that can be upgraded through a ContractsLibrary settings registry,
while the claim holder can always take their payout out without that logic.

A receivable whose `settlement` parameter is the vault's address settles
matured payouts into the vault instead of its own lock. From there:

- **Exit** (always open): whoever burns a payout's claim releases its
  settlement output, exactly as in the receivable's own lock. It never reads
  the settings registry, so no upgrade, no closed settings instance and no
  missing registry entry can block it.
- **Forward** (upgradeable): any other spend runs whatever logic the registry
  names for the vault, and moves at most `cap` lovelace out of the vault per
  `window`, counted on a meter UTxO.

The first logic is **delivery**: anyone pays a settlement output straight to
the wallet that holds its claim, so a holder who never comes online still gets
paid.

- Validators: [`claim_vault.ak`](../on-chain/validators/claim_vault.ak),
  [`vault_meter.ak`](../on-chain/validators/vault_meter.ak),
  [`vault_delivery.ak`](../on-chain/validators/vault_delivery.ak)
- Rules and unit tests: [`on-chain/lib/claim_vault/`](../on-chain/lib/claim_vault/)
- Builders: [`off-chain/src/vault/`](../off-chain/src/vault/)
  (`vaultScripts`, `initMeterParts`, `exitParts`, `deliverParts`), MeshJS
  transaction parts that compose with `@contracts-library/meshjs`
- End-to-end devnet test: `off-chain/src/vault/vault.integration.test.ts`

## Actors

| Actor    | Role |
|----------|------|
| Holder   | Holds a claim token. Can exit its payout at any time by burning the claim. |
| Governor | Proposes and applies registry changes on the settings instance (timelocked by `apply_delay`). |
| Keeper   | Anyone. Settles matured payouts into the vault and, once delivery is registered, delivers them. |

## Assets

- **Settlement outputs**: lovelace at the vault address with an inline
  `SettlementDatum { policy, claim }`, written by the receivable.
- **Meter token**: one token named `meter` under the one-shot `vault_meter`
  policy, on a UTxO at the vault with an inline `Meter { window_start, spent }`.
- **Settings NFT and registry**: a ContractsLibrary settings instance whose
  `current` value is the upgradeability registry
  (`Pairs<ScriptHash, ScriptHash>`).

## Validators

### `claim_vault(settings_policy, settings_token_name, limit)`

`limit = Limit { meter_policy, cap, window }`: the meter's policy, the most
lovelace the forward path may move out per window, and the window length in
POSIX ms. One handler for every purpose; only spending succeeds.

A spent vault input is accepted if either holds:

1. **Exit**: its datum is a `SettlementDatum` and `releases` holds for it: the
   transaction burns at least one `(policy, claim)` token for every vault
   input that carries that same datum.
2. **Forward**: ContractsLibrary's `validate_forward` admits the transaction
   (the delegate the registry names for the vault runs as a withdraw-0) **and**
   `metered` holds:
   - Outflow is counted per bucket: each settlement datum is its own bucket,
     everything else (the meter included) shares one. A bucket's outflow is
     the lovelace its vault inputs hold less what its vault outputs return,
     floored at zero, and the outflow is the sum over buckets.
   - Without a meter input, the outflow must be zero.
   - With exactly one (more than one fails), the transaction has a finite lower validity bound `now` and
     exactly one output carrying the meter token, at the vault, with
     `Meter { window_start', spent' }` where: if `now >= window_start + window`
     the window restarts (`window_start' = now`, base 0), otherwise
     `window_start' = window_start` and base = `spent`; and
     `spent' = base + outflow <= cap`.

### `vault_meter(seed)`

Mints exactly one `meter` token, once, in the transaction that spends `seed`.
It never burns.

### `vault_delivery(settings_policy, settings_token_name, limit)`

The registered logic, run as a withdraw-0 (its `publish` handler accepts its
stake registration). It holds when the registry delegates the vault to it and:

- the transaction mints nothing and has no other withdrawals, certificates
  or votes;
- every delegated input is either the meter or **delivered**: a reference
  input at a key address holds its claim, and an output to that same address
  carries the input's `OutputReference` as inline datum and at least the
  input's value.

## Transactions

| Transaction | Inputs | Outputs | Other |
|-------------|--------|---------|-------|
| Launch settings | governor seed | settings NFT + empty registry | mint settings NFT |
| Init meter | keeper seed | meter at the vault, `Meter { 0, 0 }` | mint meter |
| Register delivery | | | stake registration of `vault_delivery` |
| Settle | vendor contract | settlement outputs at the vault | receivable guard withdraw-0 |
| Exit | settlement outputs, holder's claim | holder (change) | burn one claim per output |
| Propose / apply | settings UTxO | settings UTxO | timelocked registry change |
| Deliver | settlement output, meter | holder's address, meter | reference: holder's claim UTxO, settings; delivery withdraw-0; lower bound |

## Invariants

1. A settlement output leaves the vault by exit only if its claim is burned,
   one token per output.
2. Exit never depends on the settings instance: an empty, changed or closed
   registry leaves it open.
3. The forward path moves at most `cap` lovelace out of the vault per
   `window`, whatever logic the registry names.
4. The forward path runs only the logic the registry names, behind the
   settings timelock.
5. Delivery pays a settlement output only to the wallet that holds its claim,
   and one output cannot pay for two inputs.

## Limits

- The cap counts **lovelace only**. Settlement outputs hold only lovelace, but
  native tokens sent to the vault by mistake are not capped on the forward
  path.
- A **delivered claim is a receipt**: delivery cannot burn the token because
  the holder does not sign, so the token stays in their wallet with nothing
  behind it. Anyone buying a claim must check that its settlement output (or
  its unsettled payout) still exists. The offer script does not check this.
- The meter is a single UTxO, so forward-path transactions are sequential.
- Closing the settings instance locks the forward path for good; exit stays
  open.
- `cap` and `window` in the tests (150 ada per hour) are example values for
  the devnet run only.

## Use it in your project

1. Launch a ContractsLibrary settings instance (`launchParts`) and compute the
   vault with `vaultScripts({ settingsPolicy, settingsTokenName, meterSeed, limit })`.
2. Mint the meter with `initMeterParts`, then set the receivable's
   `settlement` to `vault.address(networkId)`.
3. Holders exit with `exitParts`. To add logic, register its stake credential
   and point the registry at it with `registryProposeParts` /
   `registryApplyParts`; `deliverParts` shows how a forward transaction
   invokes the delegate and moves the meter.
