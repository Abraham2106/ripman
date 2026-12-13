# Ripman verification record

[Judge route](../JUDGE.md) · [Preprod evidence](EVIDENCE.md) · [Security matrix](../SECURITY.md)

## Review by revision

- [CI on b985ac5](https://github.com/Abraham2106/ripman/actions/runs/49078328914) passed required Yaci integration, Preprod manifest, isolated SDK and public bundle checks. Its local unit run passed 61 tests. These scopes overlap.
- On 13 December, read-only Preprod checks returned the eight recorded blocks, an investor delta of 98,427,343 lovelace and a confirmed burn. Six deployment transactions were also resolved. Lace opened a separate advance. See [the two records](EVIDENCE.md).
- For the judge package, [example checks](../off-chain/examples/devx/check.mjs) cover eight inputs across three programs. The [public build check](../frontend/smoke/public-build.mjs) compares 18 distinct links and both claim units. Chromium at 390 and 1440 px opened the recorded steps without a provider or wallet. This checks navigation, not signatures.
- Match the final revision against [Actions](https://github.com/Abraham2106/ripman/actions). No independent security audit has been completed.

## Earlier local checks

| Check | Result | Scope |
|---|---|---|
| `just verify` in an isolated WSL checkout with working changes | 73 Aiken checks and 70 TypeScript tests passed | Includes 30 tests requiring ephemeral Yaci, including the buyer's second review before signing |
| Later unit run after the submission and trade changes | 52 tests passed across 7 files | Includes previously executed unit tests. Do not add 52 to 70 |
| `sh scripts/check-package.sh --isolated` in off-chain | Passed | npm installed the tarball outside the repo. Both public entry points loaded, example usage checked, quote arithmetic and network mismatch checked |
| Vite build and `frontend/smoke/amounts.mjs` | Passed | Exact decimal input, per-payment rounding and values beyond safe JS integer precision |
| `frontend/smoke/market.mjs` in Chrome with sample data | Passed | Buyer and seller views, 390 and 1400 px, expired review, blocked listing, outage and recovery |

The full suite ran before the last submission error handling and UI changes.
The later unit and browser runs cover those changes separately. See
[the developer guide](DEVX.md) for reproduction.

## What the tests establish

- A purchase built by the SDK references the reviewed backing output.
  A simulated cancellation between building and signing stops the client
  before the wallet signs. The real local purchase then completes.
- The observation window is 60 seconds on the client clock. A wallet can
  remain open longer. Inclusion still depends on the referenced UTxOs.
- A receipt on the second page is found. A repeated page and four full
  pages without a match both yield a pending decision. A spend without
  the meter is insufficient to prove delivery.
- A treasury seed reached in 16 reads is supported. A longer path stays
  pending. This bounded lookup can make valid older claims unavailable.
- The submission layer makes one attempt. A failure before submission,
  an unknown submission outcome, an unconfirmed transaction and a wallet
  that has not synced have separate error codes.

## Final local demo

After the submission changes, a fresh ephemeral Yaci network ran the narrated
demo. The seller received 94 test ADA and the investor received the claim.
The SDK refused an early settlement. At maturity the vault received 99 and
59.4 test ADA, with 1.6 in the configured fee output. The investor's balance
increased by approximately 98.43 on exit after the transaction fee. The
vendor received 59.4 on delivery. The third milestone retained 50.

A separate wallet-free SDK process looked up the second claim and returned
`delivered`, `indexed-fund`, and the delivery hash below. These references
belong only to the disposable local run. They cannot be resolved on Preprod.

```text
claim: 83bd4c9b22debc1526e1f47e5a0fb03f1bda789b017c6a97e3d6d002000001a26d527838 · Fund: 81ade5bc1b193550c0893708c890975fe4909f75c0f4ef8851e8f6778d623c10
   list: 944009468fe55b5f878a36b2b2084c69e189e4ffc48845af2cf72f8f1b227831
   buy: 6f162901ad101621012113a62689a1231e71c24c5784c6dc450d1d348d96a791
   settle: a3d274d3fe361a79d3ef7e6a010485734461f425d9fce7985aca6e3023b693c7
   verified 1.6 ada at the configured fee address
   exit: 4c89dbe9c2909877a91f6dd82a8f902c06b95bcac660cb9b612e1eb46c9b18b7
   deliver: 7b63c21c742d5fd63121a1ac16a5409f248fd732f40f9715c332357a58cce0cd
```

## Remaining evidence for release

| Question | Required evidence |
|---|---|
| Do the public provider and two browser wallets agree? | Execute the walkthrough on Preprod. Compare recorded transaction hashes, output references, redeemer hashes, fees and wallet balances. |
| Can the protocol handle competing candidate outputs? | Test duplicate and unrelated vendor and vault outputs. Keep purchases blocked whenever provenance is ambiguous. |
| Can a holder reliably exit after changes to treasury oversight? | Exercise real pause, resume, sweep and Modify histories on a disposable network. The current direct Fund policy does not certify these transitions. |
| Can an interrupted multi-step advance resume safely? | Record each submitted step and check recovery between funding and issuance without repeating a payment. |
| Is the submission reproducible? | Run required CI against a clean checkout of the submitted commit. Review dependencies and obtain independent contract and wallet-flow review before production. |
