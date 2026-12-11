#!/bin/sh
# Fail if a tracked file looks like it holds a secret: signing keys, wallet
# mnemonics, provider API keys, or a committed secrets file. Runs on what git
# tracks plus what is staged, so it also catches a secret before the commit.
set -eu
cd "$(dirname "$0")/.."

status=0

# Secrets files that must never be tracked (values live only on the machine).
for f in off-chain/.env off-chain/.env.local .env.local frontend/.env frontend/.env.local; do
  if git ls-files --error-unmatch "$f" >/dev/null 2>&1; then
    echo "✗ secrets file is tracked: $f"
    status=1
  fi
done

# Patterns for key material and filled-in secret variables. A variable with an
# empty value (as in .env.example) passes; one with a value fails.
patterns='ed25519e?_sk1[0-9a-z]{20,}
(root|acct|addr)_x?sk1[0-9a-z]{20,}
xprv1[0-9a-z]{20,}
-----BEGIN [A-Z ]*PRIVATE KEY-----
(mainnet|preprod|preview)[A-Za-z0-9]{32}
(MNEMONIC|SEED_PHRASE|DEMETER_API_KEY|BLOCKFROST_[A-Z_]*KEY|BLOCKFROST_PROJECT_ID|PRIVATE_KEY|API_KEY)[ \t]*=[ \t]*[^ \t#"'"'"']'

files=$(git ls-files --cached --others --exclude-standard | grep -v -e '^scripts/secret-scan.sh$' -e 'package-lock.json$' -e '^on-chain/aiken.lock$' || true)
if [ -n "$files" ]; then
  # shellcheck disable=SC2086
  hits=$(printf '%s\n' "$files" | while IFS= read -r f; do
    [ -f "$f" ] && grep -nIE "$(printf '%s' "$patterns" | paste -sd'|' -)" "$f" /dev/null 2>/dev/null || true
  done)
  if [ -n "$hits" ]; then
    echo "✗ possible secrets found (file:line, values hidden):"
    printf '%s\n' "$hits" | cut -d: -f1,2
    status=1
  fi
fi

if [ "$status" -eq 0 ]; then
  echo "✓ secret scan: no secrets in tracked or staged files"
fi
exit "$status"
