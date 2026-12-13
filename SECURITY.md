# Security boundaries and evidence

Ripman is a Preprod demonstration with test funds and an open demo treasury. No independent audit has been completed. [Judge route](JUDGE.md) · [Architecture](docs/ARCHITECTURE.md) · [Verification](docs/VERIFICATION.md)

## What each check establishes

From a clean checkout with [the required tools](docs/DEVX.md), run `just verify` with Yaci available. Match the test names below to their source. For public history, follow [the read-only verification steps](docs/EVIDENCE.md). [Protocol CI at 89b4624](https://github.com/Abraham2106/ripman/actions/runs/49082451938) covers the deployed baseline. [Actions](https://github.com/Abraham2106/ripman/actions) tracks checks by revision.

| Guarantee | Layer and reproduction | Observed result | Boundary |
|---|---|---|---|
| Claim provenance | [Preprod A](docs/EVIDENCE.md) and [inspection tests](off-chain/src/app/claims.test.ts) | A fresh read traced the direct Fund after an unverified result. The flow check links settlement to the Fund input. | The SDK depends on the indexer. A matching token name cannot establish backing. |
| Wallet synchronization | [Lace B](docs/EVIDENCE.md) and [progress tests](off-chain/src/app/progress.test.ts) | Four actual signatures opened an advance. The simulated delayed wallet waits for matching outputs. | The timed cases use mocks. Real Eternl signing remains unverified. |
| Single submission attempt | [Submission tests](off-chain/src/app/submission.test.ts) | One signature request and at most one send per invocation. An empty receipt or late acknowledgement cannot start confirmation. | A new session or manual retry is a new invocation. |
| Reference consistency | [Progress tests](off-chain/src/app/progress.test.ts) and [Yaci purchase](off-chain/src/app/app.integration.test.ts) | An inconsistent output delays continuation. A purchase references the reviewed backing output. | Matching reads cannot guarantee future inclusion or finality. |
| Contract restrictions | Aiken [exit_requires_a_burn](on-chain/lib/claim_vault/vault.test.ak), Yaci [advance, settlement and exit](off-chain/src/app/app.integration.test.ts) | The vault test requires a burn. The local app refuses early settlement and completes after maturity. | Local checks do not establish a Preprod node rejection. |
| Interrupted requests | [Stalled RPC tests](off-chain/src/app/progress.test.ts) | Submission becomes uncertain at 60 seconds. The five-minute confirmation budget includes stalled reads. A failing progress observer does not interrupt confirmation. | Pending requests can still complete. There is no durable multi-step resume. |

## Public build

CI supplies a synthetic provider value only during the public build. The [artifact test](frontend/smoke/public-build.mjs) checks the output for that value, private file types and unintended network data. It also compares the recorded claim IDs and explorer links. These checks cover the generated bundle, not external browser extensions.

## Recovery and limits

Keep the transaction hashes. Check the wallet and Preprod explorer before starting another operation. Confirm which steps completed. If visibility is inconsistent, stop and refresh the evidence. A closed tab loses its in-memory receipts and action lock. The time budgets do not cancel a signature or reverse a payment.

Oversight can pause or reclaim unpaid funds. A delivered token can remain as a receipt without a collectible payout. The current marketplace verifies direct Fund history within bounded reads. Modified or ambiguous histories require further review. See [client policy](spec/app.md) and [operator notes](docs/HANDOFF.md).

Use a dedicated test wallet. Keep credentials and recovery phrases out of commits, screenshots, issue reports and public builds. Report concerns privately to the repository owner with the affected revision and public transaction references only.
