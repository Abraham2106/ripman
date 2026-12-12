// `just -f frontend/Justfile smoke`: run the browser build of the app code on
// a running local devnet with only browser globals (no Buffer, process or
// require), and make it open an advance and list a claim. A stand-in for the
// browser: React and the CIP-30 wallet are not exercised; a throwaway devnet
// wallet funded by the devnet faucet signs instead.

import { readFileSync } from "node:fs";
import vm from "node:vm";

import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { build, loadEnv } from "vite";

const env = loadEnv("production", "..", ["INDEXER_URL", "YACI_ADMIN_URL"]);
if (!env.INDEXER_URL || !env.YACI_ADMIN_URL) {
  console.error("✗ No devnet is running: start one with `just -f devnet/Justfile dev`, then run `just demo`.");
  process.exit(1);
}

await build({
  configFile: "vite.config.ts",
  logLevel: "error",
  build: {
    minify: false,
    outDir: "smoke/dist",
    emptyOutDir: true,
    lib: { entry: "smoke/entry.ts", name: "RipmanSmoke", formats: ["iife"], fileName: () => "smoke.js" },
  },
});

const g = {
  console, fetch, Headers, Request, Response, FormData, Blob, URL, URLSearchParams, TextEncoder, TextDecoder,
  crypto: globalThis.crypto, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
  structuredClone, AbortController, AbortSignal, performance, WebAssembly, Event, EventTarget,
  navigator: { userAgent: "ripman-smoke" },
};
g.globalThis = g.self = g.window = g;
const ctx = vm.createContext(g);
vm.runInContext(readFileSync("smoke/dist/smoke.js", "utf8"), ctx, { filename: "smoke.js" });
const { openSession } = ctx.RipmanSmoke;

const ok = (s) => console.log(`✓ ${s}`);
process.on("unhandledRejection", (e) => {
  console.error(`✗ ${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 400)}`);
  console.error(String(e?.stack ?? "").split("\n").slice(1, 4).map((l) => l.slice(0, 200)).join("\n"));
  process.exit(1);
});
const { ripman, live } = await openSession("");
ok(`browser build opened the devnet deployment (treasury ${ripman.deployment.scripts.treasury.treasuryAddress.slice(0, 20)}…)`);
const tip = await live.tip();
const meter = await live.meter();
const events = await live.activity(10);
ok(`browser build read the live desk: block ${tip.height}, ${Number(meter.spent) / 1e6} of ${Number(meter.cap) / 1e6} ada out this window, ${events.length} recent action(s)`);
const before = await ripman.advances();
ok(`read ${before.length} advance(s), ${(await ripman.listings()).length} listing(s), ${(await ripman.settlements()).length} settlement(s)`);

const provider = new YaciProvider(env.INDEXER_URL, env.YACI_ADMIN_URL);
const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: MeshWallet.brew() } });
await wallet.init();
const address = await wallet.getChangeAddress();
// Two UTxOs, as a real wallet usually has: one for collateral, one for fees.
// The faucet spends its own UTxO on each top-up, so wait for each to land.
for (const n of [1, 2]) {
  for (let i = 0; (await provider.fetchAddressUTxOs(address)).length < n; i++) {
    if (i > 40) throw new Error("the faucet top-up never landed");
    if (i % 10 === 0) await provider.addressTopup(address, "100").catch(() => {});
    await new Promise((r) => setTimeout(r, 1000));
  }
}
ok("throwaway vendor wallet funded by the devnet faucet (FAKE)");

const day = 24 * 3600 * 1000;
const a = await ripman.openAdvance(wallet, [{ maturation: Date.now() + day, lovelace: 10_000_000n }], (s) => console.log(`  ${s}`));
ok(`browser build opened an advance: ${a.milestones.length} claim, ${Number(a.held) / 1e6} ada held`);
const [unit] = await ripman.claimsIn(wallet);
await ripman.list(wallet, unit, 9_000_000n);
const listed = (await ripman.listings()).some((l) => l.unit === unit && l.seller === address);
if (!listed) throw new Error("the listing is not on chain");
ok("browser build listed the claim for 9 ada");
