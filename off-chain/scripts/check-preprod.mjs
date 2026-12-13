// Offline consistency check. Does not submit transactions or require a provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { settingsScript, settingsScriptAddress, SETTINGS_TOKEN_NAME } from "@contracts-library/meshjs";
import { deserializeAddress, resolveScriptHash } from "@meshsdk/core";
import { app } from "ripman-off-chain";
import { renderTable } from "../dist/deploy/table.js";

const root = new URL("../../", import.meta.url);
const d = JSON.parse(readFileSync(new URL("deployments/preprod.json", root), "utf8"));
assert.equal(d.network, "preprod");
assert.match(d.deployer, /^addr_test1[a-z0-9]+$/);
assert.equal(d.fee.address, d.deployer);
for (const step of ["launch", "meter", "register", "propose", "apply", "treasury"]) {
  assert.match(d.txs[step], /^[0-9a-f]{64}$/);
}
const key = { kind: "key", hash: deserializeAddress(d.deployer).pubKeyHash };
const script = settingsScript({
  seedUtxo: d.seeds.settings,
  proposeAuth: key,
  applyAuth: key,
  applyDelay: d.config.applyDelay,
  settingsTokenName: SETTINGS_TOKEN_NAME,
});
const { vault, offer, treasury } = new app.Ripman({ networkId: 0 }, d);
assert.deepEqual(d.scripts, {
  settings: { policyId: resolveScriptHash(script.code, "V3"), address: settingsScriptAddress(script, 0) },
  claimVault: { scriptHash: vault.vault.hash, address: vault.address(0) },
  vaultMeter: { policyId: vault.meter.hash, unit: vault.meterUnit },
  vaultDelivery: { scriptHash: vault.delivery.hash, rewardAddress: vault.deliveryRewardAddress(0) },
  claimOffer: { scriptHash: offer.hash, address: offer.address(0) },
  treasury: {
    registryPolicy: treasury.registry.hash,
    registryAddress: treasury.registryAddress(0),
    treasuryHash: treasury.treasury.hash,
    treasuryAddress: treasury.treasuryAddress(0),
    vendorHash: treasury.vendor.hash,
    vendorAddress: treasury.vendorAddress(0),
  },
});
assert.equal(d.fee.bps, d.config.feeBps);
const readme = readFileSync(new URL("README.md", root), "utf8").replaceAll("\r\n", "\n");
assert.equal(readme.split("<!-- deployments:preprod:start -->")[1]?.split("<!-- deployments:preprod:end -->")[0].trim(), renderTable(d));
console.log("Preprod: compiled scripts, deployment manifest and README agree (offline).");
