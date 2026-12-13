// Operator tool for the Ripman test deployment. No public-network selector.
import {MeshWallet, MeshTxBuilder} from "@meshsdk/core";
import {app} from "ripman-off-chain";
import {parse} from "dotenv";
import {readFileSync,writeFileSync,existsSync,mkdirSync,appendFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {homedir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
const dir=join(homedir(),".ripman","preprod");
const file=name=>join(dir,name);
const read=p=>JSON.parse(readFileSync(p,"utf8"));
const d=read(new URL("../../deployments/preprod.json",import.meta.url));
const env=parse(readFileSync(new URL("../.env.local",import.meta.url)));
const action=process.argv[2] || "status";
let stage="configuration";
function dpapi(data,encrypt){
  const op=encrypt
    ? '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($data),$null,"CurrentUser"))'
    : '[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($data),$null,"CurrentUser"))';
  const result=spawnSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",'$ErrorActionPreference="Stop"; [void][Reflection.Assembly]::LoadWithPartialName("System.Security"); $data=[Console]::In.ReadToEnd(); '+op],{input:data,encoding:"utf8",windowsHide:true});
  assert.equal(result.status,0);
  return result.stdout.trim();
}
const log=record=>appendFileSync(file("events.jsonl"),JSON.stringify({time:new Date(),...record})+"\n");
const ada=u=>BigInt(u.output.amount.find(a=>a.unit==="lovelace")?.quantity??0);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
  assert.equal(d.network,"preprod");
  assert.equal(d.fee.address,d.deployer);
  assert.equal(d.fee.bps,100);
  const key=env.DEMETER_API_KEY_PREPROD?.trim();
  assert(key && /^[a-z0-9-]+$/i.test(key));
  const net=await app.openNet({kind:"blockfrost",network:"preprod",url:app.demeterUrl("preprod",key)});
  const provider=net.provider;
  stage="preprod genesis";
  assert.equal(Number((await provider.get("genesis")).network_magic),1);
  const client=new app.Ripman(net,d);
  const wallets={}, addresses={}, balances={};
  stage="admin match";
  mkdirSync(dir,{recursive:true,mode:0o700});
  for(const role of ["admin","vendor","investor","keeper"]){
    let words;
    if(role==="admin") words=env.MNEMONIC.trim().split(/\s+/);
    else {
      stage=role+" DPAPI";
      const path=file(role+".dpapi");
      if(!existsSync(path)){
        assert.equal(action,"init");
        writeFileSync(path,dpapi(MeshWallet.brew().join(" "),true),{flag:"wx",mode:0o600});
      }
      words=dpapi(readFileSync(path,"utf8"),false).split(/\s+/);
    }
    const w=new MeshWallet({networkId:0,fetcher:provider,submitter:provider,key:{type:"mnemonic",words}});
    await w.init();
    const address=await w.getChangeAddress();
    assert(address.startsWith("addr_test1"));
    if(role==="admin")assert.equal(address,d.deployer);
    stage=role+" balance";
    const rows=await w.getUtxos();
    wallets[role]=w; addresses[role]=address;
    balances[role]=rows.reduce((s,u)=>s+ada(u),0n);
    console.log(role,address,balances[role].toString(),"lovelace",rows.length,"UTxOs");
  }
  assert.equal(new Set(Object.values(addresses)).size,4);
  if(existsSync(file("addresses.json")))assert.deepEqual(read(file("addresses.json")),addresses);
  else writeFileSync(file("addresses.json"),JSON.stringify(addresses,null,2),{flag:"wx"});
  if(action==="init"||action==="status")return;
  const original=provider.submitTx.bind(provider);
  provider.submitTx=async signed=>{
    log({action,stage,status:"submitting"});
    const hash=await original(signed);
    assert.match(hash,/^[0-9a-f]{64}$/);
    log({action,stage,hash});
    console.log(stage,"https://preprod.cardanoscan.io/transaction/"+hash);
    return hash;
  };
  if(action==="fund-roles"){
    stage="fund roles";
    for(const role of ["vendor","investor","keeper"])assert.equal(balances[role],0n);
    assert(balances.admin>200000000n);
    const tb=new MeshTxBuilder({fetcher:provider,submitter:provider});
    for(const [role,amounts] of Object.entries({vendor:[5,10,20],investor:[5,115],keeper:[5,15]})){
      for(const n of amounts)tb.txOut(addresses[role],[{unit:"lovelace",quantity:String(n*1000000)}]);
    }
    const unsigned=await tb.changeAddress(addresses.admin).selectUtxosFrom(await wallets.admin.getUtxos()).complete();
    writeFileSync(file("fund-roles.lock"),"Verify journal before any retry",{flag:"wx"});
    const hash=await provider.submitTx(await wallets.admin.signTx(unsigned,true));
    await client.waitFor(hash);
    console.log("Funding confirmed");
    return;
  }
  const stateFile=file("claim.json");
  const {vendor,investor,keeper}=wallets;
  const guard=label=>{
    stage=label;
    writeFileSync(file(label+".lock"),"Check events and chain before retry",{flag:"wx"});
  };
  if(action==="issue"){
    stage="recover funded output";
    const entries=readFileSync(file("events.jsonl"),"utf8").trim().split("\n").map(s=>JSON.parse(s));
    const found=entries.filter(e=>e.stage==="opening the vendor contract" && e.hash);
    assert.equal(found.length,1);
    const a=(await client.advances()).find(a=>a.utxo.input.txHash===found[0].hash);
    assert(a && a.milestones.length===1 && a.held===100000000n);
    const {claimUnit:unit,maturation}=a.milestones[0];
    const proof=await client.claims.inspect(unit);
    console.log("Fund proof",proof.state,proof.proof);
    assert.equal(proof.proof,"indexed-fund");
    const utxos=await vendor.getUtxos();
    console.log("vendor outputs",utxos.map(u=>[u.input.outputIndex,String(ada(u))]));
    const seed=utxos.find(u=>u.input.txHash===a.record.seed.txHash && u.input.outputIndex===a.record.seed.outputIndex);
    assert(seed);
    const collateral=utxos.find(u=>u!==seed && ada(u)>=5000000n);
    assert(collateral);
    const tb=new MeshTxBuilder({fetcher:provider,submitter:provider,evaluator:provider});
    const {receivable}=await import("ripman-off-chain");
    receivable.issue(tb,{receivable:a.receivable,seed,vendorUtxo:a.utxo,payouts:a.milestones,to:addresses.vendor});
    tb.txInCollateral(collateral.input.txHash,collateral.input.outputIndex,collateral.output.amount,collateral.output.address)
      .changeAddress(addresses.vendor).selectUtxosFrom(utxos.filter(u=>u!==seed));
    const unsigned=await tb.complete();
    guard("issue");
    writeFileSync(stateFile,JSON.stringify({unit,maturation,funding:a.utxo.input}),{flag:"wx"});
    const hash=await provider.submitTx(await vendor.signTx(unsigned,true));
    await client.waitFor(hash,vendor);
  }
  if(action==="open"){
    assert(!existsSync(stateFile));
    assert(balances.vendor>=30000000n && balances.investor>=115000000n && balances.keeper>=15000000n);
    const maturation=(await net.now())+300000;
    guard("open");
    const a=await client.openAdvance(vendor,[{maturation,lovelace:100000000n}],s=>{stage=s;console.log(s)});
    writeFileSync(stateFile,JSON.stringify({unit:a.milestones[0].claimUnit,maturation,funding:a.utxo.input}),{flag:"wx"});
  }
  const {unit,maturation,funding}=read(stateFile);
  const inspect=async()=>{
    const x=await client.claims.inspect(unit);
    console.log("inspection",unit,x.state,x.proof,x.net?.toString(),x.reason);
    log({action,stage,inspection:JSON.parse(JSON.stringify(x,(_,v)=>typeof v==="bigint"?String(v):v))});
    return x;
  };
  if(action==="exit-only"){
    stage="verify confirmed settlement";
    const tx=process.argv[3];
    assert.match(tx??"",/^[a-f0-9]{64}$/);
    const proof=await inspect();
    assert.equal(proof.state,"settled");
    assert.equal(proof.proof,"indexed-fund");
    assert.equal(proof.net,99000000n);
    assert.equal(proof.backing.txHash,tx);
    assert.equal(proof.backing.outputIndex,0);
    assert.equal(proof.funding.txHash,funding.txHash);
    assert.equal(proof.treasuryRoot.txHash,d.txs.treasury);
    assert((await investor.getUtxos()).some(u=>u.output.amount.some(a=>a.unit===unit && a.quantity==="1")));
    const settlements=(await client.settlements()).filter(s=>s.unit===unit);
    assert.equal(settlements.length,1);
    assert.equal(settlements[0].utxo.input.txHash,tx);
    assert.equal(settlements[0].lovelace,proof.net);
    guard("exit");
    const hash=await client.exit(investor,unit);
    const outputs=await provider.get("txs/"+hash+"/utxos");
    const value=rows=>rows.filter(r=>r.address===addresses.investor && !r.collateral && !r.reference)
      .reduce((sum,r)=>sum+BigInt(r.amount.find(a=>a.unit==="lovelace")?.quantity??0),0n);
    const delta=value(outputs.outputs)-value(outputs.inputs);
    console.log("exit confirmed",hash,"investor delta",String(delta));
    assert(delta>0n);
    log({action,exit:hash,delta:String(delta)});
    return;
  }
  if(action==="inspect"){await inspect();return;}
  if(!["open","issue","trade","settle"].includes(action))throw Error("unknown action");
  let x=await inspect();
  assert.equal(x.funding?.txHash,funding.txHash);
  assert.equal(x.treasuryRoot?.txHash,d.txs.treasury);
  assert.equal(x.net,99000000n);
  if(action!=="settle"){
    if(x.reason==="notListed"){
      assert((await client.claimsIn(vendor)).includes(unit));
      guard("list");
      await client.list(vendor,unit,94000000n);
    }
    const offer=(await client.claims.market()).listings.find(l=>l.unit===unit);
    assert(offer && offer.seller===addresses.vendor && offer.price===94000000n);
    assert.equal(offer.inspection.net,99000000n);
    const before=(await vendor.getUtxos()).reduce((n,u)=>n+ada(u),0n);
    guard("buy");
    await client.buy(investor,offer);
    assert((await client.claimsIn(investor)).includes(unit));
    const after=(await provider.fetchAddressUTxOs(addresses.vendor)).reduce((n,u)=>n+ada(u),0n);
    assert.equal(after-before,94000000n);
    console.log("Confirmed seller payment and investor ownership");
  }
  assert((await client.claimsIn(investor)).includes(unit));
  if(action==="settle" && existsSync(file("settle.lock")))throw Error("Check existing settlement with inspect and use exit-only");
  if(x.state!=="settled"){
    stage="maturity";
    const deadline=Date.now()+600000;
    while(await net.now()<maturation+3000){assert(Date.now()<deadline);await sleep(12000)}
    const a=(await client.advances()).find(a=>a.utxo.input.txHash===funding.txHash && a.utxo.input.outputIndex===funding.outputIndex);
    assert(a);
    guard("settle");
    await client.settle(keeper,a);
  }
  x=await inspect();
  assert.equal(x.state,"settled");
  assert.equal(x.net,99000000n);
  guard("exit");
  const before=(await investor.getUtxos()).reduce((n,u)=>n+ada(u),0n);
  const exit=await client.exit(investor,unit);
  const after=(await provider.fetchAddressUTxOs(addresses.investor)).reduce((n,u)=>n+ada(u),0n);
  const asset=await provider.get("assets/"+unit);
  console.log("exit",exit,"investor delta",String(after-before),"claim supply",asset.quantity);
  assert.equal(String(asset.quantity),"0");
  assert(after>before);
  log({action,exit,delta:String(after-before),supply:asset.quantity});
}
main().catch(error => {
  const code = error?.code ?? error?.name;
  console.error("Stopped at", stage, typeof code === "string" && /^[A-Za-z_]+$/.test(code) ? code : "provider or wallet error");
  process.exitCode = 1;
});
