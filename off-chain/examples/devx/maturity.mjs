import { receivable } from "ripman-off-chain";

// Match a candidate claim name against a known milestone, without a provider.
// This alone does not prove the policy, origin, payment or current ownership.
const unit = process.argv[2] ?? "eff7ba03ef9e5dd399fccdbf3d6bf9864c4b99cf621949f7751dab52000001a26d630298";
const date = new Date(process.argv[3] ?? "2026-12-13T03:12:15.000Z");
if (!/^[a-f0-9]{72}$/.test(unit) || !(date.getTime() > 0)) {
  console.error("Supply a lowercase claim unit and a valid UTC timestamp.");
  process.exitCode = 1;
} else {
  const name = receivable.claimName(date.getTime());
  const match = unit.slice(56) === name;
  console.log(`name=${name} match=${match}`);
  if (!match) process.exitCode = 2;
}
