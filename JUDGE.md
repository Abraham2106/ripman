# Ripman in 90 seconds

[Follow a real claim](https://ripman.vercel.app/preprod.html) · [Receipts in this checkout](docs/EVIDENCE.md) · [Investment memorandum (PDF)](docs/pitch.pdf) · [Pitch slides](https://github.com/Abraham2106/ripman/blob/7c5323f82fb183dc35db2c7a3895b4645cddbcb9/docs/pitch.pdf)

The walkthrough uses a recorded Cardano Preprod run. No wallet, key or signatures. To see the exact version in this checkout, open [the HTML file](frontend/public/preprod.html) locally or serve it with `just frontend` and visit `/preprod.html`.

| Time | What to do | What to look for |
|---|---|---|
| 0–15 s | Open **Fund the milestone** | The demo treasury funds a 100 tADA vendor contract. Oversight can still pause or reclaim unpaid funds. |
| 15–40 s | Compare issuance, listing and purchase | A claim moves from the vendor through the offer to a different holder. The vendor receives 94 tADA now. |
| 40–60 s | Compare settlement output 0 and the burn | The keeper sends 99 tADA to the vault and 1 to the fee address. The investor consumes output 0 and burns the token. |
| 60–75 s | Read **SDK result** | A stale read blocked action. A fresh inspection established Fund provenance and a settled payout. Token ownership alone is insufficient. |
| 75–90 s | Open **Lace run** | A separate wallet opened another advance in Chrome. Compare the four signatures with the different claim ID. |

## What another team can reuse

[Run the SDK examples](docs/DEVX.md) to price an advance, exclude blocked listings and match a maturity. The [architecture](docs/ARCHITECTURE.md) shows which checks belong to the client and which belong to the ledger. [Security matrix](SECURITY.md) · [CI and test scope](docs/VERIFICATION.md) · [Operator handoff in Spanish](docs/HANDOFF.md).

![Recorded transaction log](docs/screenshots/claim.png)

## Live mode

[Launch Preprod](https://ripman.vercel.app/#console) with an external provider key. Signing requires a funded Preprod wallet. The recorded token is burned. A [3,000 tADA treasury deposit](https://preprod.cardanoscan.io/transaction/7f6441e6f4ed160c0bfe4615c38b382c7519e69e8721d76b5918b61633440705) followed the recorded run. Check the [live treasury balance](https://ripman.vercel.app/#live) before opening another advance.
