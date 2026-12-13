import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function check(name, args, code, expected) {
  const path = fileURLToPath(new URL(name + ".mjs", import.meta.url));
  const run = spawnSync(process.execPath, [path, ...args], { encoding: "utf8" });
  assert.equal(run.status, code, run.stderr);
  assert.equal((run.stdout || run.stderr).trim(), expected);
}
check("quote", [], 0, "fee=1000000 net=99000000 margin=5000000");
check("quote", ["0"], 1, "Use a positive integer price in lovelace.");
check("market", [], 0, "available=1 blocked=1 asked=94000000 net=99000000");
check("market", ["eligible"], 0, "available=2 blocked=0 asked=139000000 net=148500000");
check("market", ["unknown"], 1, "Expected blocked or eligible.");
check("maturity", [], 0, "name=000001a26d630298 match=true");
check("maturity", ["0".repeat(72)], 2, "name=000001a26d630298 match=false");
check("maturity", ["x"], 1, "Supply a lowercase claim unit and a valid UTC timestamp.");
console.log("Three public SDK examples passed eight checks.");
