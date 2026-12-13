import { app } from "ripman-off-chain";

// Model two independent listings. A real UI takes eligibility from inspection.
const state = process.argv[2] ?? "blocked";
if (!["blocked", "eligible"].includes(state)) {
  console.error("Expected blocked or eligible.");
  process.exitCode = 1;
} else {
  const totals = app.marketTotals([
    { ...app.quoteClaim(100_000_000n, 100, 94_000_000n), purchasable: true },
    { ...app.quoteClaim(50_000_000n, 100, 45_000_000n), purchasable: state === "eligible" },
  ]);
  console.log(`available=${totals.available} blocked=${totals.blocked} asked=${totals.asked} net=${totals.expectedNet}`);
}
