import { bundledBlueprint } from "./contract.js";
import { loadEnv } from "./node.js";

if (process.argv.length > 2) {
  console.error("Use just demo for the local Ripman flow or npm run inspect -- CLAIM_UNIT for reads.");
  process.exitCode = 1;
} else if (!bundledBlueprint) {
  console.log("No blueprint bundled. Run just build from the repository root.");
} else {
  console.log("Bundled Ripman validators:");
  for (const validator of bundledBlueprint.validators) console.log("  " + validator.title);
  const env = loadEnv();
  console.log(env.ok ? "Environment ready." : "Missing transaction settings: " + env.missing.join(", "));
}
