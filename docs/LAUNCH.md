# Launch checklist

What is left before the demo, in order. Each step names who does it and how
to tell it worked. Nothing here needs a code change.

## 1. Provider keys on the hosted page (abe)

The page reads one Demeter key per network at build time. In the Vercel
project, under Settings → Environment Variables, add the ones you have:

| Variable | Network |
|---|---|
| `VITE_DEMETER_API_KEY_PREVIEW` | preview (deployed, see the README) |
| `VITE_DEMETER_API_KEY_PREPROD` | preprod (after step 2) |
| `VITE_DEMETER_API_KEY_MAINNET` | mainnet reads only; nothing is deployed there |

`CARDANO_NETWORK` picks the network the page runs on (`preview` or
`preprod`); set it there too to override the repo's `.env`. Redeploy. Any key
set this way is built into the public page, so use a free key you can rotate.

**Worked when:** the page opens with no key prompt, the ticker under "Live"
shows a block number that climbs, and the activity feed lists transactions.

## 2. Deploy to preprod (abe)

The hackathon asks for validators on preprod. In `off-chain/.env.local` put
`DEMETER_API_KEY_PREPROD` (or `DEMETER_API_KEY`) and the `MNEMONIC` of a throwaway wallet funded
with test ada from the preprod faucet. In `.env`, set `CARDANO_NETWORK=preprod`
and leave `INDEXER_URL` empty. Then:

```
just deploy preprod --dry-run   # builds every step, submits nothing
just deploy preprod             # submits and writes deployments/preprod.json
```

Commit `deployments/preprod.json` and the README table the command fills in.

**Worked when:** the README's Preprod section lists the script addresses and
the page on preprod shows the demo treasury's balance.

## 3. Intersect's mainnet treasury panel (abe or a session with access)

```
just intersect
```

reads Intersect's real treasury contracts on mainnet and writes
`deployments/intersect-mainnet.json`; the page shows its panel only once that
file exists. It needs `DEMETER_API_KEY_MAINNET` in `off-chain/.env.local` and
network access to `*.blockfrost-m1.dmtr.host`. Commit the file.

## 4. One real wallet run (abe)

With Eternl or Lace on the same network, open an advance on one milestone,
list its claim, buy it from a second wallet, and after it matures settle and
collect. The devnet tests and `just -f frontend/Justfile smoke` cover the
same steps without React or a browser wallet; this run covers those two.

## 5. Before the deadline (abe)

- Submit the hackathon form.
- Rotate any key that was built into a public page.
