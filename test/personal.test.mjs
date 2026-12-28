import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import worker from "../worker.mjs";

test("private web access, deduplication and isolation from the Telegram queue",async t=>{
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync("drizzle/0000_state.sql","utf8"));
  const key="a".repeat(64);
  const guestKey="b".repeat(64);
  const env={CONTROL:"sample",DATA_KEY:"stub",GH_REPO:"sandbox/project",GH_DISPATCH_TOKEN:"stub",
    GUEST_HASH:createHash("sha256").update(guestKey).digest("hex"),
    PERSONAL_HASH:createHash("sha256").update(key).digest("hex"),DB:{prepare(sql){
      let args=[];const q=db.prepare(sql);return {bind(...params){args=params;return this},
        first:()=>q.get(...args),run:()=>({meta:q.run(...args)})};
    }}};
  let calls=0;
  t.mock.method(globalThis,"fetch",async(url,o)=>{
    calls++;
    assert.ok(url.endsWith("/actions/workflows/personal.yml/dispatches"));
    assert.deepEqual(JSON.parse(o.body),calls===3 ? {ref:"main",inputs:{guest:true}} : {ref:"main"});
    return new Response(null,{status:204});
  });
  const send=(path,auth,data={})=>worker.fetch(new Request("https://site.invalid/"+path,{
    method:"POST",headers:{Authorization:"Bearer "+auth},body:JSON.stringify(data)}),env);
  const control=async(path,body)=> (await send(path,"sample",body)).json();
  const web=async action=>(await send("personal/"+action,key)).json();
  await control("setup",{ids:["123"],username:"demo_bot"});
  const primary=()=>db.prepare("SELECT payload FROM bot_state WHERE id=1").get().payload;
  const original=primary();
  assert.equal((await send("personal/start","bad")).status,403);
  assert.equal((await send("personal/mail/pull",key)).status,403);
  assert.equal((await send("mail/pull",key)).status,403);
  assert.deepEqual(await web("status"),{stage:"idle"});
  assert.equal((await web("start")).stage,"queued");
  assert.equal((await web("start")).stage,"queued");
  assert.equal(calls,1);
  assert.equal((await control("mail/pull",{autoVpn:true})).job,null);
  const {job}=await control("personal/mail/pull",{autoVpn:true});
  assert.equal(job.id,"web");
  const id={lease:job.mail.lease};
  assert.ok((await control("personal/mail/reserve",{...id,address:job.mail.local+"@demo.invalid"})).ok);
  assert.ok((await control("personal/mail/start",id)).ok);
  assert.equal((await web("status")).stage,"form");
  assert.ok((await control("personal/mail/finish",{...id,success:false,error:"missing"})).accepted);
  assert.equal((await web("status")).resume,true);
  assert.equal((await web("start")).stage,"error");
  await web("resume");
  const next=(await control("personal/mail/pull",{autoVpn:true})).job;
  assert.ok(next.resume);
  const url="https://s.powerhost.pro/Abcd012345";
  assert.ok((await control("personal/mail/finish",{lease:next.mail.lease,success:true,url})).ok);
  assert.deepEqual(await web("start"),{stage:"ready",url});
  assert.equal(calls,2);
  const guest=async action=>(await send("guest/"+action,guestKey)).json();
  assert.equal((await send("personal/status",guestKey)).status,403);
  assert.equal((await send("guest/status",key)).status,403);
  assert.equal((await send("guest/mail/pull",guestKey)).status,403);
  assert.deepEqual(await guest("status"),{stage:"idle"});
  assert.equal((await guest("start")).stage,"queued");
  assert.equal(calls,3);
  assert.equal((await control("personal/mail/pull",{autoVpn:true})).job,null);
  const other=(await control("guest/mail/pull",{autoVpn:true})).job;
  assert.notEqual(other.mail.local,job.mail.local);
  const lease=other.mail.lease;
  assert.ok((await control("guest/mail/reserve",{lease,address:other.mail.local+"@demo.invalid"})).ok);
  assert.ok((await control("guest/mail/start",{lease})).ok);
  const otherUrl="https://s.powerhost.pro/Other1234567";
  assert.ok((await control("guest/mail/finish",{lease,success:true,url:otherUrl})).ok);
  assert.deepEqual(await guest("status"),{stage:"ready",url:otherUrl});
  assert.deepEqual(await web("status"),{stage:"ready",url});
  assert.equal(primary(),original);
  db.close();
});
