// The README's deployment table, rendered from a deployments/<network>.json.

import { readFileSync, writeFileSync } from "node:fs";

import type { Deployment } from "./deploy.js";

/** Public networks that get a section in the README, one marker pair each. */
export const README_NETWORKS = ["preprod", "preview"] as const;

const markers = (network: string) => [`<!-- deployments:${network}:start -->`, `<!-- deployments:${network}:end -->`] as const;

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
    ...(s.treasury
      ? [
          ["Demo treasury registry (FAKE treasury, see below)", "policy ID", s.treasury.registryPolicy],
          ["Demo treasury", "script hash", s.treasury.treasuryHash],
          ["", "address", s.treasury.treasuryAddress],
          ["Demo vendor contracts", "script hash", s.treasury.vendorHash],
          ["", "address", s.treasury.vendorAddress],
        ]
      : []),
  ];
  const notes = [
    `Network: ${d.network}. Cap: ${Number(BigInt(d.config.cap)) / 1e6} ada per ${d.config.window / 60_000} min (example values).`,
  ];
  if (s.treasury) {
    notes.push(
      "FAKE: the demo treasury is our own instance of Intersect's treasury validators, holding test ada, with Fund open to anyone. On mainnet the treasury is Intersect's.",
    );
  }
  if (d.fee) notes.push(`Platform fee at settlement: ${d.fee.bps / 100}% (a placeholder).`);
  return [
    ...notes,
    "",
    "| Script | | Value |",
    "|---|---|---|",
    ...rows.map(([a, b, c]) => `| ${a} | ${b} | \`${c}\` |`),
  ].join("\n");
}

/** Replace the table between the README's markers for the deployment's network. */
export function updateReadme(readmePath: string, d: Deployment): void {
  const [start, end] = markers(d.network);
  const text = readFileSync(readmePath, "utf8");
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i < 0 || j < i) throw new Error(`README.md has no ${start} ... ${end} section`);
  writeFileSync(readmePath, `${text.slice(0, i + start.length)}\n${renderTable(d)}\n${text.slice(j)}`);
}
