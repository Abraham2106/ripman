// `just deploy <devnet|preview|preprod> [--dry-run] [--cap-ada N] [--window-min N] [--apply-delay-s N] [--treasury-ada N] [--fee-bps N]`
//
// Checks the configuration and the wallet first, then runs (or with
// --dry-run, only builds) the deployment steps in ./deploy.ts, saving
// progress to deployments/<network>.json after each one. Re-run it to resume.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { MeshWallet } from "@meshsdk/core";

import { connect } from "../chain.js";
import { loadEnv, topupOnDevnet } from "../node.js";
import { DEPLOY_NEEDS_LOVELACE, type Deployment, deploy, newDeployment } from "./deploy.js";
import { allOk, checkChain, checkEnv, formatChecks } from "./preflight.js";
import { README_NETWORKS, renderTable, updateReadme } from "./table.js";

const TARGETS = ["devnet", "preview", "preprod"];

function arg(flag: string, fallback: number): number {
  const i = process.argv.indexOf(flag);
  if (i < 0) return fallback;
  const n = Number(process.argv[i + 1]);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} needs a positive number`);
  return n;
}

async function main() {
  const target = process.argv[2] ?? "";
  if (!TARGETS.includes(target)) {
    console.error(`usage: just deploy <${TARGETS.join("|")}> [--dry-run] [--cap-ada N] [--window-min N] [--apply-delay-s N] [--treasury-ada N] [--fee-bps N]`);
    process.exit(2);
  }
  const dryRun = process.argv.includes("--dry-run");
  // Example limits, not a recommendation: the owner of a deployment sets them.
  const config = {
    cap: BigInt(Math.round(arg("--cap-ada", 150) * 1e6)),
    window: arg("--window-min", 60) * 60_000,
    applyDelay: arg("--apply-delay-s", target === "devnet" ? 4 : 60) * 1000,
    proposeTtl: target === "devnet" ? 10_000 : 120_000,
    // Test ada for the demo treasury (FAKE: on mainnet the treasury is Intersect's).
    treasuryLovelace: BigInt(Math.round(arg("--treasury-ada", target === "devnet" ? 500 : 200) * 1e6)),
    // A placeholder rate until the business decides it.
    feeBps: arg("--fee-bps", 100),
  };
  const needs = DEPLOY_NEEDS_LOVELACE + config.treasuryLovelace;

  console.log(`Preflight for ${target}:`);
  const env = loadEnv();
  const envChecks = checkEnv(target, env);
  console.log(formatChecks(envChecks));
  if (!env.ok || !allOk(envChecks)) process.exit(1);

  const chain = await connect(env.env);
  const wallet = new MeshWallet({
    networkId: env.env.networkId,
    fetcher: chain.provider,
    submitter: chain.provider,
    key: { type: "mnemonic", words: env.env.mnemonic },
  });
  await wallet.init();
  const deployer = await wallet.getChangeAddress();
  console.log(`  deployer wallet: ${deployer}`);

  let chainChecks = await checkChain(target, chain, deployer, needs);
  if (target === "devnet" && !allOk(chainChecks) && !dryRun) {
    console.log("  topping the deployer up from the devnet faucet");
    await topupOnDevnet(chain.provider, deployer, "1000");
    await new Promise((r) => setTimeout(r, 3_000));
    chainChecks = await checkChain(target, chain, deployer, needs);
  }
  console.log(formatChecks(chainChecks));
  if (!allOk(chainChecks)) process.exit(1);

  const path = resolve(process.cwd(), "..", "deployments", `${target}.json`);
  let state: Deployment;
  if (existsSync(path)) {
    state = JSON.parse(readFileSync(path, "utf8")) as Deployment;
    console.log(`Resuming the deployment in deployments/${target}.json`);
    // State files from before the demo treasury step lack its settings.
    state.config.treasuryLovelace ??= config.treasuryLovelace.toString();
    state.config.feeBps ??= config.feeBps;
  } else {
    state = newDeployment(target, deployer, config);
  }
  const save = (d: Deployment) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(d, null, 2)}\n`);
  };

  console.log(dryRun ? "\nDry run: building every pending step, submitting nothing" : "\nDeploying");
  const result = await deploy(chain, wallet, state, { dryRun, save, log: console.log });
  console.log(`\n${renderTable(result)}`);
  if (dryRun) {
    console.log("\nDry run only: nothing was submitted and no file was written.");
    return;
  }
  console.log(`\nSaved deployments/${target}.json`);
  if ((README_NETWORKS as readonly string[]).includes(target)) {
    updateReadme(resolve(process.cwd(), "..", "README.md"), result);
    console.log("Updated the deployment table in README.md");
  }
}

main().catch((e) => {
  console.error(`\nDeploy stopped: ${(e as Error).message ?? e}`);
  process.exit(1);
});
