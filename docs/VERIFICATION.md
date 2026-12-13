# Ripman verification record

[Judge route](../JUDGE.md) · [Preprod evidence](EVIDENCE.md) · [Security matrix](../SECURITY.md)

## Preprod release checks · 13 December 2026

| Environment | What ran | Result |
|---|---|---|
| Preprod reads | [Live verifier](../off-chain/scripts/live-preprod.mjs) checked six deployment transactions and the eight-step flow. | At tip 5524998 the treasury held 90 tADA. Collection changed the investor balance by 98,427,343 lovelace and supply reached zero. |
| Google Chrome | The public route at 390, 1280 and 1440 px opened the burn receipt and matched all 18 link targets against the recorded hashes. [Console checks](../frontend/smoke/preprod.mjs) read Preprod through a local test bridge. | Each simulated Lace and Eternl connection opened Sell payouts, Buy claims and Settle. No extension signed in this test. The [real Lace run](EVIDENCE.md) covered a separate opening. |
| SDK | Vitest unit suite with integration files excluded | 64 tests passed across eight files, including an empty receipt, a late submission acknowledgement and a failing progress observer. |
| Yaci | Three consecutive local demos on the deployed protocol revision [89b4624](https://github.com/Abraham2106/ripman/actions/runs/49082451938) | Three distinct claims completed the seven-step flow, including exit and keeper delivery. |
| Static build | [Public artifact checks](../frontend/smoke/public-build.mjs) | Two claim units, 18 distinct explorer references and the Preprod deployment. CI builds with a synthetic key and checks that it stays out of the output. |

[GitHub Actions](https://github.com/Abraham2106/ripman/actions) reports integration and package checks by revision. Unit tests overlap with the full suite. Do not sum the counts.

### Reproduce the Chrome checks

Use Google Chrome and Playwright on a workstation with the project dependencies installed. Set `DEMETER_API_KEY_PREPROD` for the local process. The browser receives a test identifier. Only read requests are forwarded to Preprod.

```js
import { chromium } from "playwright";
import { verifyPreprod } from "./frontend/smoke/preprod.mjs";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await verifyPreprod(browser);
} finally {
  await browser.close();
}
```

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

## Scope of evidence

These checks cover Preprod and disposable local networks. They do not certify Mainnet, real Eternl signing, automatic recovery across reloads or a payout after treasury oversight changes. See [the security matrix](../SECURITY.md) for the specific guarantees and limits.
