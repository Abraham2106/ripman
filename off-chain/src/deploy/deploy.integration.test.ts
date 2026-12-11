import { readRegistry, SETTINGS_TOKEN_NAME } from "@contracts-library/meshjs";
import { beforeAll, describe, expect, it } from "vitest";

import type { Chain } from "../chain.js";
import { hasBundledBlueprint } from "../contract.js";
import { type Account, account, chainNow, lovelaceOf, NET, partsBuilder, provider, STORE, syncClock, utxosOf } from "../devnet/harness.js";
import { REGISTRY_NAME } from "../receivable/index.js";
import { type Deployment, deploy, newDeployment, STEPS } from "./deploy.js";

// The deploy command's own code path, on an ephemeral devnet: a dry run
// submits nothing, a real run lands every step, and a second run is a no-op.

const canRun = STORE !== "" && hasBundledBlueprint();

describe.skipIf(!canRun)("deploy (devnet)", () => {
  let deployer: Account;
  let chain: Chain;
  let state: Deployment;
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);

  beforeAll(async () => {
    await syncClock();
    deployer = await account("deployer");
    chain = {
      name: "devnet", networkId: NET, provider, builder: partsBuilder(),
      now: chainNow, magic: async () => undefined,
    };
    // Example limits for the devnet run only.
    state = newDeployment("devnet", deployer.address, { cap: 150_000_000n, window: 3_600_000, applyDelay: 4_000, proposeTtl: 10_000, treasuryLovelace: 300_000_000n, feeBps: 100 });
  }, 300_000);

  it("builds every step in a dry run and submits nothing", async () => {
    const before = (await utxosOf(deployer)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`).sort();
    const planned = await deploy(chain, deployer.wallet, state, { dryRun: true, log });
    for (const step of STEPS) expect(lines.some((l) => l.startsWith(`  ${step}: built`))).toBe(true);
    expect(planned.txs).toEqual({});
    expect(planned.scripts?.settings.policyId).toMatch(/^[0-9a-f]{56}$/);
    const after = (await utxosOf(deployer)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`).sort();
    expect(after).toEqual(before);
  }, 180_000);

  it("lands every step and points the vault at the delivery logic", async () => {
    const saved: Deployment[] = [];
    state = await deploy(chain, deployer.wallet, state, { save: (d) => void saved.push(structuredClone(d)), log });
    expect(Object.keys(state.txs).sort()).toEqual([...STEPS].sort());
    expect(saved.length).toBeGreaterThanOrEqual(STEPS.length);
    const s = state.scripts!;
    const settingsUtxo = (await provider.fetchAddressUTxOs(s.settings.address)).find((u) =>
      u.output.amount.some((a) => a.unit === s.settings.policyId + SETTINGS_TOKEN_NAME),
    )!;
    expect(readRegistry(settingsUtxo).get(s.claimVault.scriptHash)).toBe(s.vaultDelivery.scriptHash);
    const vault = await provider.fetchAddressUTxOs(s.claimVault.address);
    expect(vault.some((u) => u.output.amount.some((a) => a.unit === s.vaultMeter.unit))).toBe(true);
    // The demo treasury: its registry NFT, and the test ada it holds.
    const t = s.treasury!;
    const registry = await provider.fetchAddressUTxOs(t.registryAddress);
    expect(registry.some((u) => u.output.amount.some((a) => a.unit === t.registryPolicy + REGISTRY_NAME))).toBe(true);
    const held = (await provider.fetchAddressUTxOs(t.treasuryAddress)).reduce((sum, u) => sum + lovelaceOf(u), 0n);
    expect(held).toBe(300_000_000n);
  }, 240_000);

  it("does nothing on a second run", async () => {
    lines.length = 0;
    const again = await deploy(chain, deployer.wallet, state, { log });
    expect(again.txs).toEqual(state.txs);
    for (const step of STEPS) expect(lines.some((l) => l.startsWith(`  ${step}: already on chain`))).toBe(true);
  }, 120_000);
});
