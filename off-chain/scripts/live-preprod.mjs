import {readFileSync,existsSync} from "node:fs";
import {parse} from "dotenv";
import assert from "node:assert/strict";

const manifest=JSON.parse(readFileSync(new URL("../../deployments/preprod.json",import.meta.url)));
const local=new URL("../.env.local",import.meta.url);
const env=existsSync(local)?parse(readFileSync(local)):{};
const key=(process.env.DEMETER_API_KEY_PREPROD || env.DEMETER_API_KEY_PREPROD || "").trim();
const blockfrost=process.env.BLOCKFROST_PROJECT_ID_PREPROD || env.BLOCKFROST_PROJECT_ID_PREPROD;
async function get(path){
  if(!blockfrost && !/^[a-zA-Z0-9-]+$/.test(key)) throw Error("missing provider");
  const url=blockfrost?"https://cardano-preprod.blockfrost.io/api/v0/":"https://"+key+".cardano-preprod.blockfrost-m1.dmtr.host/api/v0/";
  const response=await fetch(url+path,{headers:blockfrost?{project_id:blockfrost}:{},redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!response.ok) throw Error("HTTP "+response.status);
  return response.json();
}
let stage="network";
try{
  assert.equal(manifest.network,"preprod");
  const genesis=await get("genesis");
  assert.equal(Number(genesis.network_magic),1);
  console.log("Preprod magic 1, tip", (await get("blocks/latest")).height);
  if(process.argv[2]==="flow"){
    const run=JSON.parse(readFileSync(new URL("../../deployments/preprod-run.json",import.meta.url)));
    for(const [label,h] of Object.entries(run.transactions)){
      stage=label;
      assert.match(h,/^[0-9a-f]{64}$/);
      const tx=await get("txs/"+h);
      assert.equal(tx.hash,h);
      assert.equal(tx.valid_contract,true);
      console.log(label,tx.block_height,tx.fees,"https://preprod.cardanoscan.io/transaction/"+h);
    }
    const unit=run.unit;
    const io=async label=>get("txs/"+run.transactions[label]+"/utxos");
    const settle=await io("settle");
    const amount=(row,u="lovelace")=>BigInt(row.amount.find(a=>a.unit===u)?.quantity??0);
    const real=row=>!row.collateral && !row.reference;
    const payment=settle.outputs.find(o=>real(o)&&o.address===manifest.scripts.claimVault.address && o.output_index===0);
    assert.equal(amount(payment),99000000n);
    assert(settle.outputs.some(o=>real(o)&&o.address===manifest.fee.address&&amount(o)===1000000n));
    assert(settle.inputs.some(i=>real(i)&&i.tx_hash===run.transactions.fund));
    const list=await io("list"), buy=await io("buy"), exit=await io("exit");
    const seller=list.inputs.find(i=>real(i)&&amount(i,unit)===1n).address;
    const investor=buy.outputs.find(o=>real(o)&&amount(o,unit)===1n).address;
    assert.notEqual(investor,seller);
    assert(buy.inputs.some(i=>real(i)&&i.tx_hash===run.transactions.list && amount(i,unit)===1n));
    assert(buy.outputs.some(o=>real(o)&&o.address===seller&&amount(o)===94000000n));
    assert(exit.inputs.some(i=>real(i)&&i.tx_hash===run.transactions.settle && i.output_index===0));
    assert(exit.inputs.some(i=>real(i)&&i.address===investor&&amount(i,unit)===1n));
    assert(!exit.outputs.some(o=>real(o)&&amount(o,unit)>0n));
    const total=rows=>rows.filter(o=>real(o)&&o.address===investor).reduce((v,o)=>v+amount(o),0n);
    const delta=total(exit.outputs)-total(exit.inputs);
    console.log("Investor delta",String(delta),"lovelace");
    assert.equal(delta,98427343n);
    assert.equal(String((await get("assets/"+unit)).quantity),"0");
    console.log("Confirmed claim burn");
    process.exit(0);
  }
  for(const step of ["launch","meter","register","propose","apply","treasury"]){
    stage=step;
    const hash=manifest.txs[step];
    assert.match(hash,/^[a-f0-9]{64}$/);
    const tx=await get("txs/"+hash);
    assert.equal(tx.hash,hash);
    assert.equal(tx.valid_contract,true);
    console.log(step, tx.block_height,"https://preprod.cardanoscan.io/transaction/"+hash);
  }
  for(const [label,address] of Object.entries({treasury:manifest.scripts.treasury.treasuryAddress,registry:manifest.scripts.treasury.registryAddress,settings:manifest.scripts.settings.address,vault:manifest.scripts.claimVault.address,admin:manifest.deployer})){
    stage=label+" balances";
    assert.match(address,/^addr_test1[a-z0-9]+$/);
    const rows=await get("addresses/"+address+"/utxos?count=100");
    const ada=rows.map(r=>BigInt(r.amount.find(a=>a.unit==="lovelace")?.quantity || 0));
    console.log(label,rows.length,"UTxOs, lovelace",ada.reduce((a,b)=>a+b,0n).toString());
    if(label==="treasury" && !ada.some(n=>n>=100000000n)) console.warn("Insufficient capacity for another 100 tADA advance");
    if(label==="vault") assert(rows.some(r=>r.amount.some(a=>a.unit===manifest.scripts.vaultMeter.unit && a.quantity==="1")));
  }
}catch(e){
  console.error("Preprod failed at",stage,/^HTTP \d+$/.test(e.message)?e.message:e.cause?.code || e.code || "check provider and manifest");
  process.exitCode=1;
}
