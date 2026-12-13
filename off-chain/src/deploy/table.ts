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
          ["Demo treasury registry", "policy ID", s.treasury.registryPolicy],
          ["Demo treasury", "script hash", s.treasury.treasuryHash],
          ["", "address", s.treasury.treasuryAddress],
          ["Demo vendor contracts", "script hash", s.treasury.vendorHash],
          ["", "address", s.treasury.vendorAddress],
        ]
      : []),
  ];
  const notes = [
    `The ${d.network} vault limits metered delivery to ${Number(BigInt(d.config.cap)) / 1e6} tADA per ${d.config.window / 60_000} minutes.`,
  ];
  if (s.treasury) {
    notes.push(
      "Ripman operates a test treasury using the Intersect validators. Anyone can fund a vendor contract from this treasury.",
    );
  }
  if (d.fee) notes.push(`The configured settlement fee is ${d.fee.bps / 100}%.`);
  return [
    ...notes,
    "",
    "| Script | Identifier | Value |",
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
