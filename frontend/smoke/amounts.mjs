import assert from "node:assert/strict";
import { discountedPrice, netPayout, ada, toLovelace } from "../src/format.ts";

assert.equal(ada(-1n), "-0.000001 ada");
assert.equal(ada(1234567890000n), "1,234,567.89 ada");
assert.equal(toLovelace("9007199254.740993"), 9007199254740993n);
assert.equal(toLovelace(".5"), 500000n);
assert.equal(toLovelace(" 1.0000000 "), 1000000n);
for (const input of ["", ".", "0", "-1", "1e3", "0x10", "0.0000001", "1.0000001"]) {
  assert.throws(() => toLovelace(input));
}

assert.equal(discountedPrice(100_000_001n, 1000), "90.000001");
assert.equal(discountedPrice(9_007_199_254_740_993n, 0), "9007199254.740993");
assert.equal(netPayout(99n, 100) + netPayout(99n, 100), 198n);
