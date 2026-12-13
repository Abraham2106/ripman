import { app } from "ripman-off-chain";

// Integer lovelace, as used by the SDK. Prices exclude network fees.
try {
  const price = BigInt(process.argv[2] ?? "94000000");
  const { fee, net, margin } = app.quoteClaim(100_000_000n, 100, price);
  console.log(`fee=${fee} net=${net} margin=${margin}`);
} catch {
  console.error("Use a positive integer price in lovelace.");
  process.exitCode = 1;
}
