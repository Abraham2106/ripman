import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";

const require = createRequire(new URL("../../off-chain/package.json",import.meta.url));
const {bech32} = require("bech32");
const {parse} = require("dotenv");
const read = path => readFileSync(new URL("../../"+path,import.meta.url),"utf8");
const {deployer} = JSON.parse(read("deployments/preprod.json"));
const {transactions} = JSON.parse(read("deployments/preprod-run.json"));

// Mock only the extension boundary. The page never receives a working key.
// Route read-only requests from a test hostname to our Preprod indexer.
export async function verifyPreprod(browser, url="https://ripman.vercel.app/") {
  const key = process.env.DEMETER_API_KEY_PREPROD || parse(read("off-chain/.env.local")).DEMETER_API_KEY_PREPROD;
  assert(/^[a-z0-9-]+$/i.test(key || ""));
  const raw = Buffer.from(bech32.fromWords(bech32.decode(deployer,120).words)).toString("hex");
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror",error=>errors.push(error.name));
  try {
    await page.goto(new URL("/preprod.html",url).href);
    for (const hash of Object.values(transactions)) {
      assert.equal(await page.locator('a[href="https://preprod.cardanoscan.io/transaction/'+hash+'"]').count(),1);
    }
    await page.route("https://test-provider.cardano-preprod.blockfrost-m1.dmtr.host/**",async route=>{
      const path = new URL(route.request().url()).pathname;
      const headers = {"access-control-allow-origin":"*","access-control-allow-headers":"*"};
      if(route.request().method()==="OPTIONS") return route.fulfill({status:204,headers});
      assert.equal(route.request().method(),"GET");
      assert.match(path,/^\/api\/v0\/(genesis|blocks|addresses|assets|txs|epochs)(\/|$)/);
      try {
        const target = new URL(route.request().url());
        target.hostname = key+".cardano-preprod.blockfrost-m1.dmtr.host";
        const r=await fetch(target,{redirect:"error",signal:AbortSignal.timeout(15000)});
        await route.fulfill({status:r.status,headers,contentType:"application/json",body:await r.text()});
      } catch { await route.abort().catch(()=>{}); }
    });
    await page.addInitScript(({raw})=>{
      window.cardano={};
      for (const id of ["lace","eternl"]) {
        window.cardano[id]={name:id==="lace"?"Lace":"Eternl",apiVersion:"1.0.0",icon:"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
          enable:async()=>({getNetworkId:async()=>0,getChangeAddress:async()=>raw,getUsedAddresses:async()=>[raw],getUnusedAddresses:async()=>[],getUtxos:async()=>[],getExtensions:async()=>[]})};
      }
    },{raw});
    for(const name of ["Lace","Eternl"]){
      await page.goto(url);
      await page.getByLabel("Demeter API key").fill("test-provider");
      await page.getByRole("button",{name:"Connect",exact:true}).click();
      await page.getByRole("button",{name,exact:true}).click();
      await page.locator('.who[title="'+deployer+'"]').waitFor();
      await page.getByText(/Read from the chain at/).first().waitFor();
      for (const title of ["Sell payouts", "Buy claims", "Settle"]) {
        const tab = page.getByRole("tab", { name: title, exact: true });
        await tab.click();
        assert.equal(await tab.getAttribute("aria-selected"), "true");
      }
      console.log(name,"simulated CIP-30 connection, Preprod snapshot and three console tabs OK");
      await page.goto("about:blank");
    }
    assert.deepEqual(errors,[]);
  } catch(error) {
    console.error((await page.locator("body").innerText()).split("\n").filter(s=>/unavailable|failed|permissions|cannot|chain at|wallet|reading the chain/i.test(s)).slice(0,8));
    throw error;
  } finally {await page.close();}
}
