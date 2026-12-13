# Ripman

**Turn Cardano treasury milestones into tradable claims.**

A vendor can sell a scheduled treasury payment before it matures. A buyer can inspect the funding transaction, the settlement fee and the claim’s status with the same TypeScript SDK the marketplace uses.

[Explore a real transaction](https://ripman.vercel.app/preprod.html) · [Build with the SDK](docs/DEVX.md) · [Launch Preprod](https://ripman.vercel.app/#console)

## Judge Ripman in 90 seconds

[Walkthrough](JUDGE.md) · [Investment memorandum (PDF)](docs/pitch.pdf) · [Pitch slides](https://github.com/Abraham2106/ripman/blob/7c5323f82fb183dc35db2c7a3895b4645cddbcb9/docs/pitch.pdf) · [Receipts](docs/EVIDENCE.md) · [Security checks](SECURITY.md) · [GitHub Actions](https://github.com/Abraham2106/ripman/actions)

The [activity panel](https://ripman.vercel.app/#live) reads the Preprod treasury balance and chain tip through Koios. If a read fails, the panel labels the recorded balance with its block number. Select a payout stage to inspect the corresponding receipt.

The [public record](https://ripman.vercel.app/preprod.html) opens without a wallet or API key. It follows one claim across eight Cardano Preprod transactions. All amounts below are test ADA.

| Step | What happened | Explorer |
|---|---|---|
| Fund | The demo treasury funded a 100 tADA milestone. | [Block 5522825](https://preprod.cardanoscan.io/transaction/c6078767e9b194f6dc48501e8664e5d27fc679c905f22527b5faab1e7ed7516b) |
| Purchase | The investor bought the claim for 94 tADA. | [Block 5522831](https://preprod.cardanoscan.io/transaction/89b10a53ab6e8ccbf5a9f95a3da0afca2708a80a3d09149ff47ce9002bb1f28e) |
| Settlement | The keeper sent 99 tADA to the vault and 1 tADA to the fee address. | [Block 5522835](https://preprod.cardanoscan.io/transaction/ec821a387c32d18805e5b8e981b260fd5ffa1b1f27fdb95ac0697281dc818ce1) |
| Collection | The investor burned the token and received 98.427343 tADA after the exit fee. The final token supply was zero. | [Block 5522845](https://preprod.cardanoscan.io/transaction/67ee6f34cf4bba4f80b2d62e2fb16161b1fdaab27796778c0b69aa1af00a6ab0) |

In a [separate Chrome run](docs/HANDOFF.md#prueba-con-una-wallet-real-lace), a new Lace wallet signed four transactions to open another advance. The first signature split a faucet output. The other three registered the guard, funded the contract and issued a claim.

## Business case

The [investment memorandum](docs/pitch.pdf) examines how much settlement volume Ripman would need to cover operating costs. Its market analysis starts with the [13 December 2026 Intersect snapshot](deployments/intersect-mainnet.json). The one-year screen identifies 25 scheduled payments totaling 7.87 million ADA across 12 contract outputs.

At a 1% settlement fee, 0.2% variable cost and 60,000 ADA in annual fixed costs, break-even requires 7.5 million ADA in yearly settlements. The proposed 90-day pilot tests whether buyers and vendors can agree on pricing and whether treasury administrators can integrate the SDK. Pages 7–9 compare three five-year scenarios.

## Run it

Use Node.js 22.18+ or 24, [just](https://just.systems) and [Aiken](https://aiken-lang.org) 1.1.24. Run these commands in Linux or WSL.

```sh
git clone https://github.com/Abraham2106/ripman.git
cd ripman
just frontend
```

Open the URL printed by Vite, normally `http://localhost:5173`. Choose **Explore a real transaction** for the recorded flow or **Launch Preprod** for live data. Enter a Demeter Preprod key in the console. The page keeps it in memory. [Local configuration](frontend/.env.example) is optional. Use a dedicated Preprod wallet to sign.

At Preprod tip **5524998** on 13 December 2026, the treasury held **90 tADA** in one output. Check current capacity before opening an advance. Replaying the historical 100 tADA example requires more liquidity than that snapshot showed.

## Build with the SDK

After `just build`, run the [three examples](docs/DEVX.md) without a provider. They use the public exports of `ripman-off-chain`.

```sh
node off-chain/examples/devx/quote.mjs 94000000
node off-chain/examples/devx/market.mjs blocked
node off-chain/examples/devx/maturity.mjs
```

For a live read, set `DEMETER_API_KEY_PREPROD` in the process environment. From `off-chain/`, run `npm run --silent inspect -- CLAIM_UNIT` with the full hex unit from a listing. [Inspection source](off-chain/examples/inspect.ts) · [Architecture](docs/ARCHITECTURE.md) · [Client policy](spec/app.md)

## Security and verification

- **Funding.** The SDK checks direct Fund provenance and excludes unverified listings from purchasable totals. Oversight can pause or reclaim unpaid funds.
- **Signing.** The app checks the reviewed backing before purchase. It waits for the wallet and provider to agree on an output before advancing. An uncertain submission requires an activity check before retrying.
- **Collection.** The vault supports holder exit by burning the claim and a separate metered delivery path. A token retained after delivery no longer represents a collectible payment.
- **Scope.** This release targets Cardano Preprod. The demo treasury has open funding permissions. The project has not undergone an independent security audit.

Install Yaci DevKit 0.12 for local integration. Run the following from the root. `just verify` requires the devnet tests that plain `just test` can skip when Yaci is missing.

```sh
just build
just test
just verify
node off-chain/scripts/check-preprod.mjs
node frontend/smoke/public-build.mjs
```

For a narrated local cycle, run `just -f devnet/Justfile dev` in a separate checkout and `just demo` in a second terminal there. The local devnet writes its connection settings to that checkout. Keep it separate from the Preprod build.

[Verification record](docs/VERIFICATION.md) · [Read-only Preprod checks](docs/EVIDENCE.md) · [Deployment guide](docs/LAUNCH.md) · [Operator handoff in Spanish](docs/HANDOFF.md)

## Team

Abraham ([@Abraham2106](https://github.com/Abraham2106)) built Ripman for the Cardano DevX Hackathon 2026.

## Third-party code

The [first commit](https://github.com/Abraham2106/ripman/commit/59f763f) used [cardano-init](https://github.com/input-output-hk/cardano-init). Ripman uses [ContractsLibrary](https://github.com/input-output-hk/contracts-library) v0.2.0 and the [vendored Intersect / SundaeSwap treasury contracts](vendor/treasury-contracts/). Ripman adds [milestone receivables](spec/milestone-receivable.md), [offers](spec/claim-offer.md), the [claim vault](spec/claim-vault.md), the MeshJS SDK and the web app.

## Deployments

The [Preprod manifest](deployments/preprod.json) records addresses, parameters and deployment transactions. Each funded vendor contract defines its own receivable policy. [View the issued unit and deployment receipts](docs/EVIDENCE.md).

### Preprod

<!-- deployments:preprod:start -->
The preprod vault limits metered delivery to 150 tADA per 60 minutes.
Ripman operates a test treasury using the Intersect validators. Anyone can fund a vendor contract from this treasury.
The configured settlement fee is 1%.

| Script | Identifier | Value |
|---|---|---|
| Settings instance (ContractsLibrary) | policy ID | `b107ccd112c7489590f4b2b2dcb0734df260788c68ec802d01563f39` |
|  | address | `addr_test1wzcs0nx3ztr539vs7jet9h9swdxlycrc335weqpdq9tr7wgth2gj5` |
| Claim vault | script hash | `bb2c862fb6082299dba0f82397bf95e92141e25d8506df5174ed6494` |
|  | address | `addr_test1wzajep30kcyz9xwm5ruz89aljh5jzs0ztkzsdh63wnkkf9qgamn57` |
| Vault meter | policy ID | `07ece88a91be55072361ae96ee0a634c3f2933d524661e922c74c8aa` |
| Vault delivery logic | script hash | `8fa7bbe8f6f0062e6d1e44cf40ea7203d875370b066176f2af962843` |
|  | reward address | `stake_test17z860wlg7mcqvtndrezv7s82wgpasafhpvrxzahj47tzssc3vzhee` |
| Claim offer | script hash | `6fab4460e5d2eb1ef83c3cb36965a2fb7a794a6df42bcc5e641fd7da` |
|  | address | `addr_test1wph6k3rquhfwk8hc8s7tx6t95tah5722dh6zhnz7vs0a0ksr646jx` |
| Demo treasury registry | policy ID | `ca08a324b21e9ddd13d1bceb0929cbdb3ed1f8a40920fca3ce21f7e1` |
| Demo treasury | script hash | `f5343eb020b6a33f6448e501cb5fa9ec50c7bd09be36e01f7222a744` |
|  | address | `addr_test1xr6ng04syzm2x0myfrjsrj6l48k9p3aapxlrdcqlwg32w384xsltqg9k5vlkgj89q894l20v2rrm6zd7xmsp7u3z5azqp2vvpw` |
| Demo vendor contracts | script hash | `684ca60391fb99c6d75623838ee735e5c7e4e12ab04f109385f6c336` |
|  | address | `addr_test1xp5yefsrj8aen3kh2c3c8rh8xhju0e8p92cy7yynshmvxdngfjnq8y0mn8rdw43rsw8wwd09cljwz24sfugf8p0kcvmq7z7syw` |
<!-- deployments:preprod:end -->

<details>
<summary>Preview deployment archive</summary>

<!-- deployments:preview:start -->
The preview vault limits metered delivery to 150 tADA per 60 minutes.
Ripman operates a test treasury using the Intersect validators. Anyone can fund a vendor contract from this treasury.
The configured settlement fee is 1%.

| Script | Identifier | Value |
|---|---|---|
| Settings instance (ContractsLibrary) | policy ID | `d3357eecdf72a0d356099365316a074ba91b0bd05a6933cebb71bf0f` |
|  | address | `addr_test1wrfn2lhvmae2p56kpxfk2vt2qa96jxct6pdxjv7whdcm7rc2452r9` |
| Claim vault | script hash | `baeca4c2edec3f18bcb9cdac2f050ba681457dedb054e3f9619d79f3` |
|  | address | `addr_test1wzawefxzahkr7x9uh8x6ctc9pwngz3taakc9fclevxwhnucw6xe4j` |
| Vault meter | policy ID | `3053c9706ea1654cc8edad95fca8eccaeddb70306753464107671e89` |
| Vault delivery logic | script hash | `56b85300460e99a366d40993a993ef7a0d8ca449fe341532b63033c2` |
|  | reward address | `stake_test17ptts5cqgc8fngmx6sye82vnaaaqmr9yf8lrg9fjkccr8ssu9rcak` |
| Claim offer | script hash | `6fab4460e5d2eb1ef83c3cb36965a2fb7a794a6df42bcc5e641fd7da` |
|  | address | `addr_test1wph6k3rquhfwk8hc8s7tx6t95tah5722dh6zhnz7vs0a0ksr646jx` |
| Demo treasury registry | policy ID | `5634af55b0bcac399756a4d44d254c0bc392ee3e1746ba7aecf18689` |
| Demo treasury | script hash | `aa80048c9b211353dd21e2a938665e117c05ef51e7748f9dae35dc86` |
|  | address | `addr_test1xz4gqpyvnvs3x57ay832jwrxtcghcp0028nhfrua4c6aep42sqzgexepzdfa6g0z4yuxvhs30sz77508wj8emt34mjrq8pvrj2` |
| Demo vendor contracts | script hash | `f65c0195220fa2183b9e31a99946445b8117b6e33e66dab632bd9b3d` |
|  | address | `addr_test1xrm9cqv4yg86yxpmncc6nx2xg3dcz9akuvlxdk4kx27ek00ktsqe2gs05gvrh8334xv5v3zmsytmdce7vmdtvv4anv7sykcw20` |
<!-- deployments:preview:end -->

</details>
