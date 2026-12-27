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
  assert.deepEqual(input("/new"),delivery[0]);
  assert.equal(control("/mail/finish",{...identity,success:true,url:saved}).ok,false);
  assert.equal(user.url,nord);
  assert.equal(pull(),null);
});

test("a new request keeps the saved URL and only the current job can report once",async t=>{
  const {user,control,send,delivery,input,pull,now,state}=fixture(t);
  const first=reserve(pull(),control);
  assert.ok(control("/mail/start",first).ok);
  assert.ok(control("/mail/finish",{...first,success:true,url:saved}).ok);
  const original=user.box;
  const request=input("⚡ Получить VPN");
  assert.notEqual(request.mail.local,original.local);
  assert.equal(request.mail.address,undefined);
  assert.equal(request.resume,false);
  assert.equal(user.history[0],original);
  enqueue(state,request,now);
  const next=pull();
  const current=reserve(next,control);
  const report={outcome:"rejected",http:422,notices:["Форма отклонена"]};
  const write=id=>control("/mail/report",{...id,...report});
  assert.equal(write(current).ok,false);
  assert.ok(control("/mail/start",current).ok);
  assert.equal(write(first).ok,false);
  assert.ok(write(current).ok);
  assert.equal(write(current).ok,false);
  assert.match(input("/status").text,/HTTP 422/);
  assert.ok(!JSON.stringify(state).includes("Форма отклонена"));
  await processMail(next,control,send,async(job,call,{onForm})=>{
    Object.assign(job.mail,{address:user.box.address,vpnRequested:true});
    await onForm(report);
    throw Object.assign(Error(),{stage:"form response",reason:"rejected"});
  });
  assert.match(delivery[0].text,/HTTP 422/);
  assert.match(delivery[0].text,/Форма отклонена/);
  assert.equal(delivery[0].chat_id,"2");
  assert.equal(user.url,saved);
  assert.ok(JSON.stringify(input("/new")).includes(saved));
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
  const freshRequest=input("/getvpn");
  assert.notEqual(freshRequest.mail.local,next.mail.local);
  assert.equal(freshRequest.mail.address,undefined);
  assert.equal(user.history[0].address,next.mail.address);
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
  const previous=user.box;
  assert.notEqual(input("/getvpn").mail.local,previous.local);
  assert.equal(user.history[0].address,previous.address);
});

test("a legacy submitted trial resumes by mail only, with a fresh password and one result",async t=>{
  const {state,user,pull,control,input,delivery,send,now}=fixture(t);
  const initial=reserve(pull(),control);
  assert.ok(control("/mail/start",initial).ok);
  assert.ok(control("/mail/finish",{...initial,success:false}).accepted);
  const {address,sitePassword}=user.box;
  const request=handle(state,{update_id:999,callback_query:{from:{id:2},message:{chat:{id:2,type:"private"}},data:"resume:"+user.box.local}},now);
  assert.equal(request.mail.address,address);
  assert.equal(request.mail.vpnRequested,true);
  assert.match(enqueue(state,request,now).text,/Форму повторно не отправляю/);
  assert.equal(input("/getvpn"),undefined);
  assert.ok(control("/mail/pull",{}).vpnPending);
  const resumed=pull();
  assert.ok(resumed.resume);
  const id={id:"2",lease:resumed.mail.lease};
  assert.equal(control("/mail/start",id).ok,false);
  assert.equal(control("/mail/current",id).ok,true);
  assert.equal(control("/mail/password",initial).ok,false);
  const secret=control("/mail/password",id);
  assert.ok(secret.ok);
  assert.notEqual(secret.sitePassword,sitePassword);
  assert.equal(user.box.sitePassword,secret.sitePassword);
  assert.equal(control("/mail/password",id).ok,false);
  await processMail(resumed,control,send,async()=>nord);
  assert.equal(user.url,nord);
  assert.equal(delivery.length,1);
  assert.ok(!JSON.stringify(delivery).includes(secret.sitePassword));
});

test("a recovery button is scoped to the original mailbox, even after changing boxes",async t=>{
  const {state,user,pull,control,delivery,send,input,now}=fixture(t);
  const first=pull();
  const initial=reserve(first,control);
  assert.ok(control("/mail/start",initial).ok);
  first.mail.address=user.box.address;
  first.mail.vpnRequested=true;
  await processMail(first,control,send,async()=>{throw Object.assign(Error(),{stage:"confirmation mail",reason:"missing"})});
  const response=delivery[0];
  assert.ok(response.protect_content);
  assert.ok(!JSON.stringify(response).includes(user.box.sitePassword));
  const resume=response.reply_markup.inline_keyboard.flat().find(b=>b.callback_data?.startsWith("resume:"));
  const click=(id,update_id)=>handle(state,{update_id,callback_query:{from:{id},message:{chat:{id,type:"private"}},data:resume.callback_data}},now);
  assert.equal(click(1,41).mail,undefined);
  const original=user.box;
  user.history=[original];
  user.box={local:"123456789012345678",address:"other@mail.test",ready:true};
  const request=click(2,42);
  assert.equal(request.mail.address,original.address);
  assert.equal(user.history[0].address,"other@mail.test");
  enqueue(state,request,now);
  const job=pull();
  assert.ok(job.resume);
  input("/forget");
  assert.equal(click(2,43).mail,undefined);
  assert.equal(control("/mail/password",{id:"2",lease:job.mail.lease}).ok,false);
});

test("an unsubmitted trial preserves the verified inbox for explicit manual recovery",async t=>{
  const {state,pull,control,user,delivery,send,now}=fixture(t);
  const job=pull();
  reserve(job,control);
  await processMail(job,control,send,async()=>{
    Object.assign(job.mail,{address:user.box.address,ready:true});
    throw Object.assign(Error("do not print"),{stage:"trial form",preflight:{step:"dialog",http:200,timeout:true}});
  });
  assert.match(delivery[0].text,/форма пробного доступа не появилась/);
  assert.match(delivery[0].text,/Загрузка страницы — HTTP 200/);
  assert.ok(!delivery[0].text.includes("do not print"));
  assert.equal(user.box.ready,true);
  assert.equal(user.box.vpnRequested,undefined);
  const data=delivery[0].reply_markup.inline_keyboard.flat().find(b=>b.callback_data?.startsWith("resume:")).callback_data;
  const request=handle(state,{update_id:99,callback_query:{from:{id:2},message:{chat:{id:2,type:"private"}},data}},now);
  enqueue(state,request,now);
  assert.equal(pull().resume,true);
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
  assert.notEqual(input("/getvpn").mail.local,job.mail.local);
});
