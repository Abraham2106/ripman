import { defineConfig } from "vitest/config";

// The devnet integration tests share one faucet. Run test files one at a time
// so two files never top up from the same faucet UTxO at once.
export default defineConfig({
  test: { fileParallelism: false },
});
