# Vendored: Intersect / SundaeSwap treasury contracts (compiled)

`plutus.json` is copied unchanged from
[SundaeSwap-finance/treasury-contracts](https://github.com/SundaeSwap-finance/treasury-contracts)
at commit `21276ebbdb799aef72c723ec11fed0b23732d1d8` (Dec 9, 2026). It is the
compiled blueprint of the treasury, vendor and registry (one-shot) validators
that hold Cardano treasury withdrawals for Intersect.

- sha256: `27f12fffcef47027d6f590024797ec079c411c7fef26757e556f1db3724b55a6`
- License: Apache-2.0, as declared in that repository's `aiken.toml`.

The milestone receivable tests run against these exact validators, so the
devnet suite exercises the real treasury and vendor logic, not a mock. To check
the copy: `curl -sL https://raw.githubusercontent.com/SundaeSwap-finance/treasury-contracts/21276ebbdb799aef72c723ec11fed0b23732d1d8/plutus.json | sha256sum`.
