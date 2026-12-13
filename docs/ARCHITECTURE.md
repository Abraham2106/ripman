# How a treasury milestone becomes a claim

[Judge route](../JUDGE.md) · [SDK integration](DEVX.md) · [Receipts](EVIDENCE.md) · [Trust boundaries](../SECURITY.md)

```mermaid
flowchart LR
  T[Demo treasury] -->|Fund| V[Vendor contract]
  V -->|Issue| C[Claim token]
  C -->|List| O[Offer]
  O -->|Buy| I[Investor]
  V -->|Settle| B[Claim vault]
  V -->|Fee| F[Fee address]
  B -->|Exit| P[Holder payout]
  I -->|Burn claim| P
```

The investor trades a token while the treasury payment remains under oversight. The vault receives the net payment only at settlement. A keeper can alternatively deliver the payment to the holder. That path can leave a receipt token behind. See the [receivable](../spec/milestone-receivable.md) and [client policy](../spec/app.md).

## Integration contracts

| Component | Owns | Interface |
|---|---|---|
| [Aiken](../on-chain) | Validation and minting rules | Build produces CIP-57 at `blueprint/plutus.json`. Consumers never load validator source. |
| [MeshJS SDK](../off-chain/src/index.ts) | Transaction builders, claim inspection, pricing | The package exports `receivable`, `offer`, `vault` and `app`. Node-only helpers have a separate entry point. |
| [Deployment](../deployments/preprod.json) | Network parameters, addresses, policy IDs and receipts | Recompute from the compiled blueprint with `node off-chain/scripts/check-preprod.mjs`. |
| [Console](../frontend/src/App.tsx) | Read provider, wallet consent, progress and receipts | The browser uses the SDK and CIP-30. A key is optional for the static evidence route. |
| [Yaci](../devnet) | Disposable integration ledger | Local connection through the root environment. Its transactions have no public explorer links. |

## From review to collection

1. The SDK resolves the claim and follows backing history to Fund. A missing proof keeps it out of purchasable totals.
2. The buyer reviews price and net payout. The SDK checks the listing again before signing and references its backing output in the purchase.
3. Each submitted step waits for the wallet and provider to agree on an output reference before continuing. Inspect [progress semantics](../spec/app.md#submission-progress-and-wallet-synchronization).
4. Settlement and exit are distinct. In [record A](EVIDENCE.md), settlement output 0 holds 99 tADA. The exit consumes it and burns the token.

## Reuse

The project began with [cardano-init](https://github.com/Abraham2106/ripman/commit/59f763f). ContractsLibrary and the upstream treasury contracts supply shared infrastructure. Ripman adds milestone receivables, the marketplace, vault flow, client and application. See [third-party code](../README.md#third-party-code) and [the operating guide](LAUNCH.md).
