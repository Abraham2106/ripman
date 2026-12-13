// Read Intersect's real treasury contracts on mainnet and save what they hold
// and when their milestone payouts fall due, for the frontend to show.
//
//   just intersect            (needs DEMETER_API_KEY_MAINNET in .env.local)
//
// Nothing here signs or submits. It starts from the stake addresses of
// Intersect's treasury reserve contracts, as given in the enacted treasury
// withdrawal governance actions, finds every vendor (project-specific)
// contract those reserves funded by reading their transactions, and decodes
// each vendor datum with the same parser the receivable module uses. The
// output names the indexer and the time it was read.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { deserializeDatum } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";

import { demeterUrl } from "../app/net.js";
import { parseVendorDatum } from "../receivable/data.js";

/** Treasury reserve contracts (TRSC) by stake address, with where each came from. */
export const RESERVES = [
  {
    stake: "stake1784sdxt6jjennmstphgdu7l7c2scf5d02a6cve2dgn5s2kq5u3j9v",
    source: "Governance action 'Withdraw 25,400,000 ada for Intersect: Governance coordination and technical ...' (gov_action1k02990lhw6wh74t7c6ufw3mqaek9ujtvyan99dj5qv5kvcs7pn8sgx6wlxf)",
  },
  {
    stake: "stake17xzc8pt7fgf0lc0x7eq6z7z6puhsxmzktna7dluahrj6g6ghh5qjr",
    source: "Intersect's 2025 treasury reserve contract, named in enacted actions such as 'IO: Cardano Upgrades' (gov_action1w0shrfxqwv95kk0v4cn34wylz25a2cmqkq5jpc0e2yrahhqava3qz6es0cp)",
  },
];

/** Vendor contracts named directly in a governance action, read even if no reserve transaction shows them. */
export const KNOWN_VENDORS = [
  "addr1x9d6k9z6t6fvsetj2djmerargk475lef9gfvshy4rwh4h7jm4v295h5jepjhy5m9hj86x3dtafljj2sjepwf2xa0t0aq048cay",
];

type Amount = { unit: string; quantity: string };
type Utxo = { address: string; amount: Amount[]; inline_datum: string | null; tx_hash: string; output_index: number };

export type IntersectSnapshot = {
  readAt: string;
  indexer: string;
  reserves: { stake: string; source: string; addresses: string[]; lovelace: string }[];
  vendors: {
    address: string;
    utxo: string;
    lovelace: string;
    payouts: { maturation: number; lovelace: string; status: "active" | "paused" }[];
  }[];
  skipped: { address: string; utxo: string; reason: string }[];
};

const lovelaceOf = (a: Amount[]) => BigInt(a.find((x) => x.unit === "lovelace")?.quantity ?? "0");

function client(base: string) {
  return async function get<T>(path: string): Promise<T | undefined> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${base}/${path}`);
      if (res.status === 404) return undefined; // Blockfrost's answer for an address with no history.
      if (res.status === 429 && attempt < 5) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
      return (await res.json()) as T;
    }
  };
}

async function pages<T>(get: ReturnType<typeof client>, path: string, max = 20): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= max; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = (await get<T[]>(`${path}${sep}page=${page}&count=100`)) ?? [];
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

function vendorPayouts(cbor: string | null) {
  if (!cbor) throw new Error("no inline datum");
  return parseVendorDatum(deserializeDatum(cbor)).payouts;
}

export async function snapshot(apiKey: string): Promise<IntersectSnapshot> {
  const get = client(demeterUrl("mainnet", apiKey));
  const reserves: IntersectSnapshot["reserves"] = [];
  const vendorAddresses = new Set(KNOWN_VENDORS);

  for (const r of RESERVES) {
    const addresses = (await pages<{ address: string }>(get, `accounts/${r.stake}/addresses`)).map((a) => a.address);
    let lovelace = 0n;
    for (const address of addresses) {
      for (const u of await pages<Utxo>(get, `addresses/${address}/utxos`)) lovelace += lovelaceOf(u.amount);
      // Every output of a reserve's transactions that carries a vendor datum is a vendor contract it funded.
      for (const t of await pages<{ tx_hash: string }>(get, `addresses/${address}/transactions?order=desc`)) {
        const tx = await get<{ outputs: Utxo[] }>(`txs/${t.tx_hash}/utxos`);
        for (const o of tx?.outputs ?? []) {
          if (addresses.includes(o.address) || !o.inline_datum) continue;
          try {
            vendorPayouts(o.inline_datum);
            vendorAddresses.add(o.address);
          } catch {
            // Not a vendor datum: change, a registry output or a payout already withdrawn.
          }
        }
      }
    }
    reserves.push({ stake: r.stake, source: r.source, addresses, lovelace: lovelace.toString() });
  }

  const vendors: IntersectSnapshot["vendors"] = [];
  const skipped: IntersectSnapshot["skipped"] = [];
  for (const address of vendorAddresses) {
    for (const u of await pages<Utxo>(get, `addresses/${address}/utxos`)) {
      const utxo = `${u.tx_hash}#${u.output_index}`;
      try {
        const payouts = vendorPayouts(u.inline_datum).map((p) => ({
          maturation: p.maturation,
          lovelace: p.lovelace.toString(),
          status: p.status ?? "active",
        }));
        vendors.push({ address, utxo, lovelace: lovelaceOf(u.amount).toString(), payouts });
      } catch (e) {
        skipped.push({ address, utxo, reason: (e as Error).message });
      }
    }
  }

  return {
    readAt: new Date().toISOString(),
    indexer: "Demeter (Blockfrost API), Cardano mainnet",
    reserves,
    vendors,
    skipped,
  };
}

async function main() {
  for (const path of [".env.local", "../.env"]) if (existsSync(path)) loadDotenv({ path, override: false, quiet: true });
  const key = (process.env.DEMETER_API_KEY_MAINNET ?? "").trim();
  if (!key) throw new Error("Put DEMETER_API_KEY_MAINNET in off-chain/.env.local first.");
  const s = await snapshot(key);
  const out = resolve(process.cwd(), "..", "deployments", "intersect-mainnet.json");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(s, null, 2)}\n`);
  const held = s.vendors.reduce((n, v) => n + BigInt(v.lovelace), 0n);
  const payouts = s.vendors.flatMap((v) => v.payouts);
  console.log(`Read at ${s.readAt} from ${s.indexer}`);
  for (const r of s.reserves) console.log(`Reserve ${r.stake}: ${Number(BigInt(r.lovelace)) / 1e6} ada at ${r.addresses.length} address(es)`);
  console.log(`${s.vendors.length} vendor contract output(s), ${Number(held) / 1e6} ada, ${payouts.length} payout(s)`);
  if (s.skipped.length) console.log(`${s.skipped.length} output(s) at vendor addresses had no vendor datum and were skipped`);
  console.log(`Saved deployments/intersect-mainnet.json`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
