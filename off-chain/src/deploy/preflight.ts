// Checks before a deployment touches the chain, each with a plain fix. Values
// of secrets are never printed: only whether they are set.

import { type Chain, lovelaceOf } from "../chain.js";
import type { EnvResult } from "../node.js";

export type Check = { ok: boolean; what: string; fix?: string };

const PREPROD_MAGIC = 1;

/** Configuration checks, before connecting. `target` is `devnet` or a public network. */
export function checkEnv(target: string, env: EnvResult): Check[] {
  const checks: Check[] = [];
  if (!env.ok) {
    for (const m of env.missing) {
      checks.push({ ok: false, what: `${m.split(" ")[0]} is set`, fix: `set ${m} in off-chain/.env.local (see off-chain/.env.example)` });
    }
    return checks;
  }
  const e = env.env;
  if (target === "devnet") {
    checks.push(
      e.provider.kind === "yaci"
        ? { ok: true, what: "a local devnet is configured (INDEXER_URL)" }
        : { ok: false, what: "a local devnet is configured", fix: "start one with `just -f devnet/Justfile dev`, which writes INDEXER_URL to .env" },
    );
  } else {
    checks.push(
      e.provider.kind === "yaci"
        ? { ok: false, what: `INDEXER_URL is empty, so transactions go to ${target}`, fix: "clear INDEXER_URL in .env (it points at a local devnet)" }
        : { ok: true, what: "DEMETER_API_KEY is set" },
      e.network === target
        ? { ok: true, what: `CARDANO_NETWORK is ${target}` }
        : { ok: false, what: `CARDANO_NETWORK is ${target} (it is ${e.network})`, fix: `set CARDANO_NETWORK=${target} in .env` },
    );
  }
  checks.push({ ok: true, what: "MNEMONIC is set" });
  return checks;
}

/** Chain checks: reachable, the right network, a funded wallet with a usable UTxO. */
export async function checkChain(target: string, chain: Chain, deployer: string, needs: bigint): Promise<Check[]> {
  const checks: Check[] = [];
  try {
    const now = await chain.now();
    checks.push({ ok: true, what: `the chain answers (latest block at ${new Date(now).toISOString()})` });
  } catch (e) {
    checks.push({
      ok: false,
      what: "the chain answers",
      fix: target === "devnet" ? "start the devnet" : `check DEMETER_API_KEY is a ${target} key (${String((e as Error).message).slice(0, 80)})`,
    });
    return checks;
  }
  if (target === "preprod" || target === "preview") {
    const magic = await chain.magic();
    const want = target === "preprod" ? PREPROD_MAGIC : 2;
    checks.push(
      magic === want
        ? { ok: true, what: `the provider is on ${target} (network magic ${want})` }
        : { ok: false, what: `the provider is on ${target} (it reports magic ${magic ?? "unknown"})`, fix: `use a Demeter key made for ${target}` },
    );
  }
  checks.push(
    deployer.startsWith(chain.networkId === 0 ? "addr_test" : "addr1")
      ? { ok: true, what: `the wallet address is a ${chain.networkId === 0 ? "test network" : "mainnet"} address` }
      : { ok: false, what: "the wallet address matches the network", fix: "use a test network wallet" },
  );
  const utxos = await chain.provider.fetchAddressUTxOs(deployer);
  const total = utxos.reduce((s, u) => s + lovelaceOf(u), 0n);
  checks.push(
    total >= needs
      ? { ok: true, what: `the wallet holds ${Number(total) / 1e6} ada (needs about ${Number(needs) / 1e6})` }
      : {
          ok: false,
          what: `the wallet holds at least ${Number(needs) / 1e6} ada (it holds ${Number(total) / 1e6})`,
          fix: target === "devnet" ? "top it up from the devnet faucet" : `fund ${deployer} from the Cardano testnet faucet`,
        },
  );
  const collateral = utxos.some((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 5_000_000n);
  checks.push(
    collateral
      ? { ok: true, what: "the wallet has a plain-ada UTxO of 5 ada or more (seed and collateral)" }
      : { ok: false, what: "the wallet has a plain-ada UTxO of 5 ada or more", fix: `send ${deployer} a plain 5 ada payment` },
  );
  return checks;
}

export const allOk = (checks: Check[]) => checks.every((c) => c.ok);

export function formatChecks(checks: Check[]): string {
  return checks.map((c) => (c.ok ? `  ok    ${c.what}` : `  FAIL  ${c.what}\n        fix: ${c.fix}`)).join("\n");
}
