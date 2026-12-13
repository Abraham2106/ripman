import {readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";

const root=fileURLToPath(new URL("../../",import.meta.url));
const dist=join(root,"frontend","dist");
const manifest=name=>JSON.parse(readFileSync(join(root,"deployments",name+".json"),"utf8"));
const forbidden=[manifest("preview").txs.launch,manifest("preview").scripts.treasury.treasuryAddress,
  manifest("intersect-mainnet").indexer, "VITE_DEMETER_API_KEY", "RIPMAN_SECRET_CANARY_92741"];
for(const name of ["frontend/.env","frontend/.env.local","off-chain/.env.local"]){
  let values;
  try { values=readFileSync(join(root,name),"utf8"); } catch(e){if(e.code==="ENOENT")continue; throw e;}
  for(const row of values.split(/\r?\n/)){
    const m=row.match(/^(?:VITE_)?(?:DEMETER_API_KEY\w*|MNEMONIC|BLOCKFROST_PROJECT_ID\w*)\s*=\s*(.+)$/);
    if(m && m[1].trim().length>10)forbidden.push(m[1].trim().replace(/^["']|["']$/g,""));
  }
}
let found=false;
for(const path of readdirSync(dist,{recursive:true})){
  if(!statSync(join(dist,path)).isFile())continue;
  assert(!/(^|[\\/])\.|\.(map|local|dpapi|pem)$/i.test(path),"Unexpected private file in dist");
  const bytes=readFileSync(join(dist,path));
  if(bytes.includes(manifest("preprod").scripts.treasury.treasuryAddress))found=true;
  if(forbidden.some(s=>typeof s==="string" && s.length>8 && bytes.includes(s)))throw Error("Public build contains a disallowed deployment or private value in "+path);
}
assert(found,"Missing Preprod deployment");
console.log("Public bundle contains Preprod and passed the private-value checks.");

// The offline judge page must retain one explorer link per recorded receipt.
const page = readFileSync(join(dist,"preprod.html"),"utf8");
const run = manifest("preprod-run");
const lace = readFileSync(join(root,"docs","HANDOFF.md"),"utf8").split("## Prueba con una wallet real")[1].split("## Punto de partida")[0];
const links = [...page.matchAll(/href="https:\/\/preprod\.cardanoscan\.io\/transaction\/([a-f0-9]{64})"/g)].map(m=>m[1]);
const signatures = [...lace.matchAll(/transaction\/([a-f0-9]{64})/g)].map(m=>m[1]);
assert.equal(signatures.length,4);
const laceUnit = lace.match(/[a-f0-9]{72}/)?.[0];
assert(laceUnit && laceUnit !== run.unit && page.includes(laceUnit) && page.includes(run.unit));
assert.deepEqual(links,[...Object.values(run.transactions),...signatures,...Object.values(manifest("preprod").txs)]);
assert.equal(new Set(links).size,18);
console.log("Verified both claim IDs and 18 distinct Preprod links.");

// The public balance panel must use the same Preprod treasury as the SDK.
const { rewrites } = JSON.parse(readFileSync(join(dist, "vercel.json"), "utf8"));
const address = manifest("preprod").scripts.treasury.treasuryAddress;
assert.deepEqual(rewrites, [
  { source: "/ledger/tip", destination: "https://preprod.koios.rest/api/v1/tip" },
  { source: "/ledger/treasury", destination: "https://preprod.koios.rest/api/v1/address_utxos?_addresses=%7B" + address + "%7D&select=address,value" },
]);
console.log("Koios display routes match the Preprod deployment.");
