import assert from "node:assert/strict";
import test from "node:test";
import {init,handle,mailReply} from "../bot.mjs";

function harness(t,{timeout=false}={}){
  const state=init(["1","2"],"test_bot");
  let update_id=0;
  const input=(id,text)=>handle(state,{update_id:++update_id,message:{from:{id},chat:{id,type:"private"},text}},update_id*30000);
  const api=[];
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    assert.equal(opts.redirect,"manual");
    const path=new URL(url).pathname;
    api.push(path);
    if(path==="/domains")return Response.json({"hydra:member":[{domain:"mail.test",isActive:true}]});
    if(path==="/accounts" && timeout)throw Error("Timed out after creating mailbox");
    if(path==="/token")return Response.json({token:"example"});
    return Response.json({});
  });
  return {state,api,input,run:job=>mailReply(job,async fn=>fn(state).value)};
}

test("all button names use the same address after a lost creation response",async t=>{
  const {state,api,input,run}=harness(t,{timeout:true});
  const first=await run(input(2,"Получить VPN"));
  assert.match(first.text,/недоступна/);
  const address=state.users[2].box.address;
  const second=await run(input(2,"/mail"));
  assert.ok(second.text.includes(address));
  for (const key of ["/mail","Временная почта","Получить VPN","/new","🔑 Моя ссылка"]) {
    assert.ok(input(2,key).text.includes(address));
  }
  assert.deepEqual(api,["/domains","/accounts","/token"]);
});

test("removing, re-inviting, forgetting or saving a URL never resets mailbox eligibility",async t=>{
  const {input,run,api,state}=harness(t);
  await run(input(2,"/mail"));
  input(2,"https://s.powerhost.pro/testTest1234");
  input(2,"/forget");
  assert.equal(state.users[2].box,undefined);
  assert.match(input(2,"/mail").text,/второй нельзя/);
  input(1,"/remove 2");
  input(2,"/start "+input(1,"/invite").text.split("?start=")[1]);
  assert.match(input(2,"/mail").text,/второй нельзя/);
  input(1,"/remove 2");
  input(1,"/add 2");
  assert.match(input(2,"/new").text,/второй нельзя/);
  assert.equal(api.filter(x=>x==="/accounts").length,1);
});

test("old state is migrated before removal, and cancelled jobs cannot disclose a box",async t=>{
  const {state,api,input,run}=harness(t);
  state.users[2].box={local:"previous",address:"previous@mail.test"};
  input(1,"/remove 2");
  input(1,"/add 2");
  assert.match(input(2,"/mail").text,/второй нельзя/);
  const job=input(1,"/mail");
  input(1,"/forget");
  assert.equal(await run(job),undefined);
  assert.ok(!api.includes("/accounts"));
});
