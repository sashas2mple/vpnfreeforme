import test from "node:test";
import assert from "node:assert/strict";
import {openMailbox,findConfirmation,init,handle} from "../bot.mjs";
import {enqueue,mailControl} from "../mail-queue.mjs";
import {processMail} from "../mail-runner.mjs";

const mail={local:"0123456789abcdef12",password:"fake-secret"};
const primary="https://api.mail.tm";
const fallback="https://api.duckmail.sbs";
const domains={"hydra:member":[
  {domain:"private.test",isVerified:true,ownerId:"another"},
  {domain:"unknown.test",isVerified:false},
  {domain:"public.test",isVerified:true}
]};

test("an empty HTTP 200 selects a verified public fallback before reserving",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    calls.push(url);
    if(url===primary+"/domains") return Response.json({"hydra:member":[]});
    if(url===fallback+"/domains") return Response.json(domains);
    if(url===fallback+"/accounts") return Response.json({id:"ok"});
    if(url===fallback+"/token") return Response.json({token:"test"});
    assert.equal(opts.headers.Authorization,"Bearer test");
    if(url===fallback+"/messages") return Response.json({"hydra:member":[{id:"message_1"}]});
    if(url===fallback+"/messages/message_1") return Response.json({
      from:{address:"robot@power-app.io"},text:"Confirm https://power-app.io/confirm?id=abc"
    });
    assert.fail("Unexpected API");
  });
  const inbox=await openMailbox(mail,async(address,provider)=>{
    assert.equal(provider,"duckmail.sbs");
    assert.equal(address,mail.local+"@public.test");
    assert.equal(calls.length,2);
    return address;
  });
  assert.equal(await findConfirmation(inbox),"https://power-app.io/confirm?id=abc");
  assert.deepEqual(calls,[primary+"/domains",fallback+"/domains",fallback+"/accounts",
    fallback+"/token",fallback+"/messages",fallback+"/messages/message_1"]);
});

test("remote reservation pins the fallback across processing, retries and an old mailbox",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async url=>{
    calls.push(url);
    if(url===primary+"/domains") return Response.json([]);
    if(url===fallback+"/domains") return Response.json(domains);
    if(url.endsWith("/token")) return Response.json({token:"test"});
    return Response.json({});
  });
  const state=init(["1"],"bot");
  const job=handle(state,{update_id:1,message:{from:{id:1},chat:{type:"private",id:1},text:"/newmail"}},100);
  enqueue(state,job,100);
  const control=(path,body)=>mailControl(state,path,body,101);
  const task=control("/mail/pull",{}).job;
  const sent=[];
  await processMail(task,control,async reply=>sent.push(reply));
  const box=state.users[1].box;
  assert.equal(box.provider,"duckmail.sbs");
  assert.equal(box.ready,true);
  assert.match(sent[0].text,/DuckMail/);
  await openMailbox(box,()=>assert.fail("Must not reassign"));
  await openMailbox({...mail,address:"old@legacy.test",ready:true},()=>assert.fail("Must not reassign"));
  assert.deepEqual(calls.slice(-2),[fallback+"/token",primary+"/token"]);
});

test("failed login and unknown providers cannot redirect stored credentials",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async url=>{
    calls.push(url);
    return new Response(null,{status:403});
  });
  const saved={...mail,address:"original@old.test",ready:true};
  await assert.rejects(openMailbox(saved,()=>assert.fail("unexpected reservation")));
  await assert.rejects(openMailbox({...saved,provider:"unexpected.test"},()=>assert.fail("unexpected reservation")));
  assert.deepEqual(calls,[primary+"/token"]);
});
