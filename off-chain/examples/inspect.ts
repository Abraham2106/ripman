// Public SDK only. Run from off-chain/ after building, without a wallet.
import { readFileSync } from "node:fs";
import { app } from "ripman-off-chain";

async function main() {
  const unit = process.argv[2];
  if (!unit || !/^[0-9a-f]{72}$/.test(unit)) {
    throw new Error("Usage: npm run inspect -- <policy-id-and-claim-name>");
  }
  const local = process.env.INDEXER_URL?.trim();
  const network = local ? "devnet" : "preprod";
  const key = process.env.DEMETER_API_KEY_PREPROD || process.env.DEMETER_API_KEY;
  if (!local && !key?.trim()) throw new Error("Set DEMETER_API_KEY_PREPROD for this process.");
  const file = new URL(`../../deployments/${network}.json`, import.meta.url);
  const deployment: app.Deployment = JSON.parse(readFileSync(file, "utf8"));
  if (deployment.network !== network) throw new Error("Deployment network mismatch.");
  const net = await app.openNet(
    local
      ? { kind: "yaci", url: local }
      : { kind: "blockfrost", network: "preprod", url: app.demeterUrl("preprod", key!) },
  );
  const client = new app.Ripman(net, deployment);
  const result = await client.claims.inspect(unit);
  console.log(JSON.stringify(result, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2));
  if (result.state === "pending") process.exitCode = 2;
}

main().catch((error) => {
  // Provider exceptions may contain a keyed URL.
  console.error(
    error instanceof Error && /^(Usage:|Set |Deployment network)/.test(error.message)
      ? error.message
      : "Could not inspect the claim. Check the build, network and deployment.",
  );
  process.exitCode = 1;
});
