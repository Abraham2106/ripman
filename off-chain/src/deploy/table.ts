// The README's deployment table, rendered from a deployments/<network>.json.

import { readFileSync, writeFileSync } from "node:fs";

import type { Deployment } from "./deploy.js";

const START = "<!-- deployments:start -->";
const END = "<!-- deployments:end -->";

export function renderTable(d: Deployment): string {
  const s = d.scripts;
  if (!s) return "No scripts yet.";
  const rows = [
    ["Settings instance (ContractsLibrary)", "policy ID", s.settings.policyId],
    ["", "address", s.settings.address],
    ["Claim vault", "script hash", s.claimVault.scriptHash],
    ["", "address", s.claimVault.address],
    ["Vault meter", "policy ID", s.vaultMeter.policyId],
    ["Vault delivery logic", "script hash", s.vaultDelivery.scriptHash],
    ["", "reward address", s.vaultDelivery.rewardAddress],
    ["Claim offer", "script hash", s.claimOffer.scriptHash],
    ["", "address", s.claimOffer.address],
  ];
  return [
    `Network: ${d.network}. Cap: ${Number(BigInt(d.config.cap)) / 1e6} ada per ${d.config.window / 60_000} min (example values).`,
    "",
    "| Script | | Value |",
    "|---|---|---|",
    ...rows.map(([a, b, c]) => `| ${a} | ${b} | \`${c}\` |`),
  ].join("\n");
}

/** Replace the table between the README's deployment markers. */
export function updateReadme(readmePath: string, d: Deployment): void {
  const text = readFileSync(readmePath, "utf8");
  const i = text.indexOf(START);
  const j = text.indexOf(END);
  if (i < 0 || j < i) throw new Error(`README.md has no ${START} ... ${END} section`);
  writeFileSync(readmePath, `${text.slice(0, i + START.length)}\n${renderTable(d)}\n${text.slice(j)}`);
}
