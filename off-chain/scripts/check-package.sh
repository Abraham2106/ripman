#!/bin/sh
# Use the packed files in a separate package scope. Reuse installed dependencies.
set -eu
cd "$(dirname "$0")/.."
if [ "$*" = "--isolated" ]; then
  tmp=$(mktemp -d)
else
  tmp=$(mktemp -d "./.sdk-check.XXXXXX")
fi
trap 'rm -rf -- "$tmp"' EXIT
archive=$(npm pack --silent --ignore-scripts --pack-destination "$tmp")
printf '%s\n' '{"type":"module","private":true}' > "$tmp/package.json"
if [ "$*" = "--isolated" ]; then
  (cd "$tmp" && npm install --ignore-scripts --omit=dev --no-audit --no-fund "./$archive")
else
  mkdir -p "$tmp/node_modules/ripman-off-chain"
  tar -xzf "$tmp/$archive" -C "$tmp/node_modules/ripman-off-chain" --strip-components=1
fi
cp examples/inspect.ts "$tmp/inspect.ts"
cat > "$tmp/consumer.ts" <<'TS'
import assert from "node:assert/strict";
import { app } from "ripman-off-chain";

import { createProvider } from "ripman-off-chain/node";
assert.equal(typeof createProvider, "function");
const preview = await app.openNet({kind:"blockfrost",network:"preview",url:"https://example.invalid/api/v0"});
assert.throws(() => new app.Ripman(preview, {network:"preprod"} as app.Deployment), /network mismatch/);
const quote = app.quoteClaim(100_000_000n, 100, 94_000_000n);
assert.equal(quote.margin, 5_000_000n);
const totals = app.marketTotals([{ ...quote, purchasable: true }, { ...quote, purchasable: false }]);
assert.equal(totals.available, 1);
assert.equal(totals.expectedNet, 99_000_000n);
assert.equal(typeof app.Claims.prototype.inspectMany, "function");
assert.equal(new app.ClaimError("changed").code, "changed");
TS
node_modules/.bin/tsc --strict --typeRoots "$PWD/node_modules/@types" --types node --skipLibCheck --target es2022 --module nodenext "$tmp/consumer.ts" "$tmp/inspect.ts"
node "$tmp/consumer.js"
cp -R examples/devx "$tmp/devx"
node "$tmp/devx/check.mjs"
status=0
out=$(node "$tmp/inspect.js" 2>&1) || status=$?
test "$status" -eq 1
printf '%s\n' "$out" | grep -q '^Usage:'
echo "SDK tarball passed TypeScript and runtime checks"
