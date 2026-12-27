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

test("retry reuses the reserved address after a lost response",async t=>{
  const {state,api,input,run}=harness(t,{timeout:true});
  const first=await run(input(2,"Новая почта"));
  assert.equal(first,null);
  const address=state.users[2].box.address;
  const second=await run(input(2,"/mail"));
  assert.ok(second.text.includes(address));
  for (const key of ["/mail","Временная почта"]) {
    assert.ok(input(2,key).text.includes(address));
  }
  assert.deepEqual(api,["/domains","/accounts","/token"]);
});

function cb(state,id,data,n) {
  return handle(state,{update_id:90000+n,callback_query:{from:{id},message:{chat:{type:"private",id}},data}},9000000+n*30000);
}
test("new button makes independent boxes, retains previous mail and binds checks to the right address",async t=>{
  const {input,run,api,state}=harness(t);
  state.mailUsed={"2":true};
  const a=await run(input(2,"Новая почта"));
  const one=state.users[2].box;
  input(2,"https://s.powerhost.pro/testTest1234");
  await run(input(2,"/newmail"));
  const two=state.users[2].box;
  assert.notEqual(one.address,two.address);
  assert.notEqual(one.password,two.password);
  assert.notEqual(one.sitePassword,two.sitePassword);
  assert.equal(api.filter(x=>x==="/accounts").length,2);
  const list=input(2,"Мои ящики").reply_markup.inline_keyboard;
  assert.deepEqual(list.map(r=>r[0].text),[two.address,one.address]);
  const select=list[1][0].callback_data;
  assert.equal(cb(state,2,select,1).text,a.text);
  assert.ok(!cb(state,1,select,2).text.includes(one.address));
  const check=a.reply_markup.inline_keyboard.at(-1)[0].callback_data;
  assert.equal(cb(state,1,check,3).mail,undefined);
  assert.equal(cb(state,2,check,4).mail.address,one.address);
  input(2,"/forget");
  assert.ok(!state.users[2].box && !state.users[2].history);
  assert.ok(!JSON.stringify(state).includes(one.address));
  assert.ok(input(2,"Новая почта").mail);
});
test("mailbox pages and passwords stay private",async t=>{
  const {state,input,run,api}=harness(t);
  const board=input(2,"/start").reply_markup.keyboard.flat().map(b=>b.text);
  assert.deepEqual(board,["⚡ Получить VPN"]);
  const help=input(2,"/help");
  assert.match(help.text,/\/newmail/);
  assert.doesNotMatch(help.text,/\/users/);
  assert.deepEqual(help.reply_markup.keyboard,[[{text:"⚡ Получить VPN"}]]);
  const pw=input(2,"Случайный пароль");
  const value=pw.reply_markup.inline_keyboard[0][0].copy_text.text;
  assert.equal(value.length,24);
  for(const pattern of [/[a-z]/,/[A-Z]/,/\d/,/[-_]/])assert.match(value,pattern);
  assert.ok(!input(2,"/password").text.includes(value));
  assert.ok(!JSON.stringify(state).includes(value));
  assert.equal(api.length,0);
  for(let i=0;i<8;i++)await run(input(2,"Новая почта"));
  const first=input(2,"/boxes").reply_markup.inline_keyboard;
  assert.equal(first.length,7);
  const second=cb(state,2,first.at(-1)[0].callback_data,1).reply_markup.inline_keyboard;
  assert.equal(second.length,3);
  assert.equal(second[1][0].text,state.users[2].history.at(-1).address);
});
test("old mailbox remains usable until removal, cancelled jobs cannot disclose a box",async t=>{
  const {state,api,input,run}=harness(t);
  state.users[2].box={local:"1234567890abcdef12",address:"previous@mail.test",sitePassword:"valid"};
  state.mailUsed={"1":true,"2":true};
  assert.ok(input(2,"/mail").text.includes("previous@mail.test"));
  input(1,"/remove 2");
  input(1,"/add 2");
  assert.ok(!JSON.stringify(input(2,"/boxes")).includes("previous@mail.test"));
  const job=input(1,"/mail");
  input(1,"/forget");
  assert.equal(await run(job),undefined);
  assert.ok(!api.includes("/accounts"));
});

import {enqueue,mailControl} from "../mail-queue.mjs";
import {processMail} from "../mail-runner.mjs";

test("no jobs on idle, revocation between reservation and delivery suppresses the result",async t=>{
  const {state,input,api}=harness(t);
  const pull=()=>mailControl(state,"/mail/pull",{},30001);
  assert.equal(pull().job,null);
  enqueue(state,input(2,"/mail"),30000);
  const {job}=pull();
  assert.equal(pull().job,null);
  const control=async(path,body)=>{
    if(path==="/mail/finish")input(1,"/remove 2");
    return mailControl(state,path,body,30002);
  };
  await processMail(job,control,async()=>assert.fail("revoked"));
  assert.equal(api.filter(x=>x==="/accounts").length,1);
  assert.equal(pull().job,null);
});

test("timeout leaves the same address available to the next explicit request, no failure messages",async t=>{
  const {state,input,api}=harness(t,{timeout:true});
  let now=30000;
  const control=async(path,body={})=>mailControl(state,path,body,now);
  const request=async()=>{
    enqueue(state,input(2,"/mail"),now);
    return (await control("/mail/pull")).job;
  };
  const delivered=[];
  const send=async value=>delivered.push(value);
  await processMail(await request(),control,send);
  const address=state.users["2"].box.address;
  assert.equal(delivered.length,0);
  assert.equal((await control("/mail/pull")).job,null);
  now+=30000;
  await processMail(await request(),control,send);
  assert.equal(delivered.length,1);
  assert.ok(delivered[0].text.includes(address));
  assert.equal(api.filter(x=>x==="/accounts").length,1);
});
