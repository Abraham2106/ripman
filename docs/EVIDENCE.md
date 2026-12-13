# Preprod receipts · 13 December 2026 UTC

[Judge route](../JUDGE.md) · [Interactive log](https://ripman.vercel.app/preprod.html) · [Test scope](VERIFICATION.md) · [Operator notes](HANDOFF.md)

## A · Completed sale and collection

[Machine-readable record](../deployments/preprod-run.json) for the four roles using MeshJS. Claim unit

`eff7ba03ef9e5dd399fccdbf3d6bf9864c4b99cf621949f7751dab52000001a26d630298`

| Step | Block | Cardanoscan | What to check |
|---|---:|---|---|
| Fund the wallets | 5522819 | [352c08a9f2f5…](https://preprod.cardanoscan.io/transaction/352c08a9f2f5e79e72e9f379cdba39f0e3810f94f03cae1827e87721e23767c2) | The administrator distributes 35 tADA to the vendor, 120 to the investor and 20 to the keeper. These funds cover separate roles. |
| Register the guard | 5522824 | [abec15f5a667…](https://preprod.cardanoscan.io/transaction/abec15f5a667cd45d2d95f78355725bcdede08eb85f1f53768b2b8bc86598602) | The vendor registers the script that controls the receivable before requesting a treasury payout. |
| Fund the milestone | 5522825 | [c6078767e9b1…](https://preprod.cardanoscan.io/transaction/c6078767e9b194f6dc48501e8664e5d27fc679c905f22527b5faab1e7ed7516b) | Follow the treasury input to the vendor contract. This Fund transaction anchors the claim’s provenance. Oversight can still pause or reclaim unpaid funds. |
| Issue the claim | 5522828 | [ca1aab58e7c2…](https://preprod.cardanoscan.io/transaction/ca1aab58e7c25cf2106e218050498e4aa01b600d22dcce4b868bacde4f076267) | The vendor mints one claim. Match the mint policy and the maturity encoded in the token name to the claim unit below. |
| List the claim | 5522830 | [1fcc3f7c91b8…](https://preprod.cardanoscan.io/transaction/1fcc3f7c91b8f16b834a2d050116ec53ce93337a689c7c0457750e2457f891d5) | The vendor locks the token in the offer script and sets an asking price of 94 tADA. |
| Buy the claim | 5522831 | [89b10a53ab6e…](https://preprod.cardanoscan.io/transaction/89b10a53ab6e8ccbf5a9f95a3da0afca2708a80a3d09149ff47ce9002bb1f28e) | The investor spends the offer, pays the vendor and receives the token. The network charges an additional 0.223076 tADA. |
| Settle the payout | 5522835 | [ec821a387c32…](https://preprod.cardanoscan.io/transaction/ec821a387c32d18805e5b8e981b260fd5ffa1b1f27fdb95ac0697281dc818ce1) | Output 0 holds 99 tADA in the vault. A separate output pays the 1 tADA platform fee. The investor still holds the claim. |
| Collect and burn | 5522845 | [67ee6f34cf4b…](https://preprod.cardanoscan.io/transaction/67ee6f34cf4bba4f80b2d62e2fb16161b1fdaab27796778c0b69aa1af00a6ab0) | The investor spends settlement output 0 and burns the claim. The wallet gains 98.427343 tADA after the 0.572657 tADA exit fee. Final token supply is zero. |

The quoted spread was 5 tADA before network costs. The buyer paid 94 plus 0.223076 and collected 98.427343 after exit costs. The difference was **4.204267 tADA** in this test. The platform fee is already deducted from the 99 tADA vault payout.

**SDK observation.** After settlement, one read returned `unverified`. The client withheld the action until a fresh session returned `settled` with `indexed-fund`. This is a historical observation, not a current quote or a rejection from a node. The claim was subsequently burned.

## B · Separate Lace opening in Chrome

Claim unit `f901e041008e7a56db695682a5a5d3b26cc3a10826f452a4ff238bae000001a26e05bec0`. A new wallet with a single faucet output signed four times in about 12 minutes. This run covers opening through issuance only. The later progress and timeout changes have separate simulated tests.

| Step | Block | Cardanoscan | What to check |
|---|---:|---|---|
| Split a wallet output | 5523297 | [36a66716c1c4…](https://preprod.cardanoscan.io/transaction/36a66716c1c42e22e7d317672e7f3b2948b41f87cc1d1356e570a681614f40ad) | A newly funded wallet creates a second output so it can reserve collateral. |
| Register the guard | 5523304 | [96fe108c5aec…](https://preprod.cardanoscan.io/transaction/96fe108c5aec95d2667e0fc2e0bf16309a86544a69c028649ed3ea356b4f895b) | The wallet authorizes registration for this separate receivable. |
| Fund the contract | 5523306 | [d8f7495fbb82…](https://preprod.cardanoscan.io/transaction/d8f7495fbb824a17fa631238218bd2b9bdc6279105a6d838e6b5405bea01a47f) | The vendor opens the milestone contract against the demo treasury. |
| Issue a new claim | 5523318 | [5b44f2f6e986…](https://preprod.cardanoscan.io/transaction/5b44f2f6e9860d648e2ee3379a800845d1a88121b7c42d596fa44d7db227ff8f) | Lace receives a different claim. This record ends at issuance. |

[Operator record of the four signature prompts](HANDOFF.md#prueba-con-una-wallet-real-lace)

## C · Deployment

[Contract addresses, policies and parameters](../deployments/preprod.json) · [README table](../README.md#deployments)

- [launch · 6c9c3c98b67e…](https://preprod.cardanoscan.io/transaction/6c9c3c98b67e8847541d9e12c2fd2192df7ef5be01cd69e85805f34720e057a2)
- [meter · f1f0de2465ec…](https://preprod.cardanoscan.io/transaction/f1f0de2465ec47752ec3d0a695352297fe7f71763f9b07055bedd8f49b910a90)
- [register · 1408838b1e4d…](https://preprod.cardanoscan.io/transaction/1408838b1e4d1973d6a9e59263ec2361de70217c7c99030ebea5902facc81dbd)
- [propose · 35a170b7afc8…](https://preprod.cardanoscan.io/transaction/35a170b7afc84952c245fd4479cb73f4e13b63090b6e3e4b8255dcfb59dbe482)
- [apply · e897a83f2e5d…](https://preprod.cardanoscan.io/transaction/e897a83f2e5d1f7f6ea2838b4565ed56423968a085cb3441c1cc3cae585dbd87)
- [treasury · 872810ce5809…](https://preprod.cardanoscan.io/transaction/872810ce5809dd8beba5005e87625322fcb5e1aad31328985c9026d60d43ff94)

## Recheck A and C without signing

From the repo root after [setup](DEVX.md), configure a Preprod read provider as described in [LAUNCH](LAUNCH.md). No seed is needed.

```sh
just build
node off-chain/scripts/check-preprod.mjs
node off-chain/scripts/live-preprod.mjs
node off-chain/scripts/live-preprod.mjs flow
```

Expect six deployment references and eight flow blocks, investor delta `98427343` lovelace and `Confirmed claim burn`. Current balances change. Compare B manually using its four explorer links. A chain record cannot identify the browser extension that presented a signature prompt.
