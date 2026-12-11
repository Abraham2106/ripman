// Devnet plumbing shared by the end-to-end tests: a Yaci provider with the
// same patches as the ContractsLibrary e2e harness, a local script evaluator,
// faucet-funded throwaway accounts and submit helpers for both Mesh builders
// (the chained MeshTxBuilder and the parts-based TxBuilder that ContractsLibrary
// builders return parts for). Test code only: not exported from the package.

import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  customNetwork,
  deserializeAddress,
  type IEvaluator,
  MeshTxBuilder,
  MeshWallet,
  type PartsInput,
  TxBuilder,
  type UTxO,
  YaciProvider,
} from "@meshsdk/core";
import { OfflineEvaluatorScalus } from "@meshsdk/core-cst";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
export const STORE = (process.env.INDEXER_URL ?? "").trim();
const ADMIN = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
export const NET = 0 as const;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const provider = new YaciProvider(STORE || "http://localhost:8080/api/v1/", ADMIN);
let costModels: Promise<number[][]> | undefined;
const fetchCostModels = () =>
  (costModels ??= fetch(`${STORE}epochs/latest/parameters`)
    .then((r) => r.json() as Promise<{ cost_models_raw: Record<string, number[]> }>)
    .then((d) => {
      const m = d.cost_models_raw;
      return [m.PlutusV1, m.PlutusV2, m.PlutusV3];
    }));
// Yaci's provider lacks cost models and expects HTTP 202 on submit; Yaci Store answers 200.
Object.assign(provider, {
  fetchCostModels,
  submitTx: async (hex: string) => {
    const res = await fetch(`${STORE}tx/submit`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: hex });
    const body = await res.text();
    if (!res.ok) throw new Error(`node rejected the transaction (HTTP ${res.status}): ${body}`);
    return body.replace(/"/g, "");
  },
});

type Tip = { time: number; slot: number };
export const tip = async (): Promise<Tip> => (await fetch(`${STORE}blocks/latest`)).json() as Promise<Tip>;
let zeroTime = 0;
/** Read the devnet's slot zero time. Call once before using `slotAt`. */
export async function syncClock(): Promise<void> {
  const t = await tip();
  zeroTime = t.time * 1000 - t.slot * 1000;
}
export const slotAt = (ms: number) => Math.floor((ms - zeroTime) / 1000);
/** Chain time of the latest block, POSIX ms (a slot start). */
export const chainNow = async () => (await tip()).time * 1000;

let scalus: Promise<OfflineEvaluatorScalus> | undefined;
const evaluator: IEvaluator = {
  evaluateTx: async (tx, a, b) => {
    scalus ??= fetchCostModels().then(
      (cm) => new OfflineEvaluatorScalus(provider, "testnet", { zeroTime, zeroSlot: 0, slotLength: 1000 }, cm),
    );
    return (await scalus).evaluateTx(tx, a, b);
  },
};

/** The chained builder, evaluating scripts locally. */
export const builder = () => new MeshTxBuilder({ fetcher: provider, submitter: provider, evaluator });

/** The parts-based builder, evaluating scripts locally. */
export const partsBuilder = () =>
  new TxBuilder({
    network: customNetwork({ networkId: NET, systemStart: zeroTime, slotLengthMs: 1000, epochLength: 432000 }),
    provider,
    evaluator,
  });

export type Account = { name: string; wallet: MeshWallet; address: string; keyHash: string };

/** A throwaway wallet with two 1000 ada UTxOs from the devnet faucet. */
export async function account(name: string): Promise<Account> {
  const wallet = new MeshWallet({ networkId: NET, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: MeshWallet.brew() as string[] } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  // The faucet spends its own UTxO on every top-up, so wait for each one to
  // land before asking for the next; a top-up sent too soon fails with
  // "All inputs are spent".
  for (const [n, ada] of [[1, "1000"], [2, "1000"]] as const) {
    for (let i = 1; (await provider.fetchAddressUTxOs(address)).length < n; i++) {
      if (i > 8) throw new Error(`faucet top-up ${n} for ${name} never landed`);
      try {
        await provider.addressTopup(address, ada);
      } catch {
        // Retried once the faucet's previous top-up has settled.
      }
      for (let w = 0; w < 10 && (await provider.fetchAddressUTxOs(address)).length < n; w++) await sleep(1000);
    }
  }
  return { name, wallet, address, keyHash: deserializeAddress(address).pubKeyHash };
}

// MeshWallet caches its UTxOs, so always read them through the provider.
export const utxosOf = (a: Account): Promise<UTxO[]> => provider.fetchAddressUTxOs(a.address);

async function collateral(a: Account): Promise<UTxO> {
  const c = (await utxosOf(a)).find((u) => u.output.amount.length === 1 && BigInt(u.output.amount[0].quantity) >= 5_000_000n);
  if (!c) throw new Error(`${a.name} has no collateral`);
  return c;
}

async function signSubmitWait(tx: string, payer: Account, signers: Account[]): Promise<string> {
  for (const s of signers) tx = await s.wallet.signTx(tx, true);
  const hash = await provider.submitTx(tx);
  for (let i = 0; i < 90; i++) {
    if ((await utxosOf(payer)).some((u) => u.input.txHash === hash)) return hash;
    await sleep(1000);
  }
  throw new Error(`transaction ${hash} never showed up`);
}

/** Add collateral and change, complete (this runs the scripts), sign by `signers`, submit, wait. */
export async function submit(tb: MeshTxBuilder, payer: Account, signers: Account[] = [payer]): Promise<string> {
  const c = await collateral(payer);
  tb.txInCollateral(c.input.txHash, c.input.outputIndex, c.output.amount, c.output.address)
    .changeAddress(payer.address)
    .selectUtxosFrom(await utxosOf(payer));
  return signSubmitWait(await tb.complete(), payer, signers);
}

/** Build `parts` with `payer` paying (this runs the scripts), sign by `signers`, submit, wait. */
export async function submitParts(parts: PartsInput, payer: Account, signers: Account[] = [payer]): Promise<string> {
  const { tx } = await partsBuilder().build(parts, {
    payer: { changeAddress: payer.address, utxos: await utxosOf(payer) },
  });
  return signSubmitWait(tx, payer, signers);
}

/** Run a submission that must fail; returns the error text. */
export async function rejected(attempt: () => Promise<unknown>): Promise<string> {
  try {
    await attempt();
  } catch (e) {
    const why = String((e as Error).message ?? e);
    console.info(`rejected as expected: ${why.slice(0, 300)}`);
    return why;
  }
  throw new Error("expected the transaction to be rejected, but it was accepted");
}

export const outputAt = async (txHash: string, address: string): Promise<UTxO> => {
  const u = (await provider.fetchUTxOs(txHash)).find((x) => x.output.address === address);
  if (!u) throw new Error(`no output at ${address} in ${txHash}`);
  return u;
};
export const lovelaceOf = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")!.quantity);
export const balanceOf = async (a: Account) => (await utxosOf(a)).reduce((s, u) => s + lovelaceOf(u), 0n);
