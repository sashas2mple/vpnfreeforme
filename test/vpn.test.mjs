import test from "node:test";
import assert from "node:assert/strict";
import {init,handle} from "../bot.mjs";
import {enqueue,mailControl} from "../mail-queue.mjs";
import {processMail} from "../mail-runner.mjs";

const nord="https://s.powernord.pro/abcDEF1234";
const saved="https://s.powerhost.pro/oldToken123";
function fixture(t,command="/getvpn") {
  t.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected network call"));
  const state=init(["1","2"],"demo_bot");
  let update_id=0;
  const now=10000;
  const input=(text,id=2)=>handle(state,{update_id:++update_id,message:{
    chat:{id,type:"private"},from:{id},text
  }},now);
  const control=(path,body={},time=now)=>mailControl(state,path,body,time);
  const delivery=[];
  const send=async payload=>delivery.push(payload);
  const user=state.users[2];
  enqueue(state,input(command),now);
  const pull=(time=now)=>control("/mail/pull",{autoVpn:true},time).job;
  return {state,input,user,pull,control,send,delivery,now};
}

function reserve(job,control) {
  const identity={id:job.id,lease:job.mail.lease};
  const address=job.mail.local+"@mail.test";
  assert.equal(control("/mail/reserve",{...identity,address}).ok,true);
  return identity;
}

test("private VPN job, one delivery, reusable subscription and no duplicate signup",async t=>{
  const {input,pull,control,send,delivery,user}=fixture(t,"⚡ Получить VPN");
  assert.equal(input("/getvpn",999),undefined);
  assert.equal(input("/getvpn"),undefined);
  assert.equal(control("/mail/pull",{}).vpnPending,true);
  const job=pull();
  assert.equal(job.autoVpn,true);
  assert.equal(pull(),null);
  const identity=reserve(job,control);
  assert.ok(control("/mail/start",identity).ok);
  assert.equal(control("/mail/start",identity).ok,false);
  assert.ok(control("/mail/current",identity).ok);
  await processMail(job,control,send,async()=>nord);
  assert.equal(user.url,nord);
  assert.equal(user.box.ready,true);
  assert.equal(user.box.pending,undefined);
  assert.equal(delivery.length,1);
  assert.equal(delivery[0].chat_id,"2");
  assert.equal(delivery[0].protect_content,true);
  assert.deepEqual(input("/getvpn"),delivery[0]);
  assert.equal(control("/mail/finish",{...identity,success:true,url:saved}).ok,false);
  assert.equal(user.url,nord);
  assert.equal(pull(),null);
});

test("only a current VPN lease can write a valid subscription",t=>{
  const {input,pull,control,user,now}=fixture(t);
  const first=pull();
  const identity=reserve(first,control);
  assert.equal(pull(now+179999),null);
  const later=now+180000;
  const next=pull(later);
  assert.equal(next.mail.address,user.box.address);
  assert.notEqual(next.mail.lease,identity.lease);
  assert.equal(control("/mail/start",identity,later).ok,false);
  const fresh={id:next.id,lease:next.mail.lease};
  assert.ok(control("/mail/start",fresh,later).ok);
  assert.equal(control("/mail/finish",{...fresh,success:true,url:"https://power-app.io/confirm"},later).ok,false);
  assert.equal(user.url,undefined);
  assert.ok(input("/getvpn").text.includes(next.mail.address));
  assert.equal(pull(later),null);
});

test("a mailbox-only job cannot store a subscription",t=>{
  const {pull,control,user}=fixture(t,"/mail");
  const identity=reserve(pull(),control);
  assert.equal(control("/mail/start",identity).ok,false);
  assert.equal(control("/mail/finish",{...identity,success:true,url:nord}).ok,false);
  assert.equal(user.url,undefined);
});

test("manual link, /forget and revoked membership invalidate in-flight work",async t=>{
  for (const command of [saved,"/forget","/remove 2"]) {
    const {input,pull,control,send,delivery,state}=fixture(t);
    const job=pull();
    const identity=reserve(job,control);
    assert.ok(control("/mail/start",identity).ok);
    await processMail(job,control,send,async()=>{
      input(command,command.startsWith("/remove") ? 1 : 2);
      return nord;
    });
    assert.equal(delivery.length,0);
    assert.equal(state.users[2]?.url,command===saved ? saved : undefined);
    assert.equal(control("/mail/current",identity).ok,false);
  }
});

test("no second submission after a crash, even when the lease expires",t=>{
  const {pull,control,now,input,user}=fixture(t);
  const id=reserve(pull(),control);
  assert.ok(control("/mail/start",id).ok);
  assert.equal(pull(now+180000),null);
  assert.ok(input("/getvpn").text.includes(user.box.address));
});

test("failure notice is private, consumed once and never contains exception details",async t=>{
  const {pull,control,send,delivery,user,input}=fixture(t);
  const job=pull();
  const fail=async()=>{throw Error(nord)};
  await processMail(job,control,send,fail);
  await processMail(job,control,send,fail);
  assert.equal(delivery.length,1);
  assert.equal(delivery[0].chat_id,"2");
  assert.equal(delivery[0].protect_content,true);
  assert.ok(!JSON.stringify(delivery).includes(nord));
  assert.equal(user.url,undefined);
  assert.equal(input("/getvpn").mail.local,job.mail.local);
});
