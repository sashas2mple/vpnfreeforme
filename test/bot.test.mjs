import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {handle,init,confirmation,password,mailReply,subscription} from "../bot.mjs";
import {processMail} from "../mail-runner.mjs";
import worker from "../worker.mjs";
const setup=()=>init(["1","2"],"example_bot");
let seq=0;
const msg=(id,text)=>({update_id:++seq,message:{from:{id},chat:{type:"private",id},text}});
const url="https://s.powerhost.pro/0123456789abcdef";
test("private, authorized, own chat only",()=>{
  const s=setup();
  handle(s,msg(1,url));
  assert.equal(handle(s,msg(99,"/new")),undefined);
  assert.equal(handle(s,msg(2,"/add 3")),undefined);
  assert.ok(!s.users["3"]);
  const group=msg(1,"/new"); group.message.chat.type="group";
  assert.equal(handle(s,group),undefined);
  assert.ok(!JSON.stringify(handle(s,msg(2,"/new"))).includes(url));
  const q={update_id:701,callback_query:{from:{id:2},message:msg(1,"").message,data:"reissue_1"}};
  assert.equal(handle(s,q),undefined);
  q.callback_query.from.id=1;
  assert.ok(handle(s,q).text.includes(url));
  assert.equal(handle(s,q),undefined);
  assert.equal(handle(s,msg(1,"/new")),undefined);
});
test("single-use invites, expiry and removal",()=>{
  const s=setup(), invite=()=>"/start "+handle(s,msg(1,"/invite"),100).text.split("?start=")[1];
  const a=invite();
  handle(s,msg(3,a),200);handle(s,msg(4,a),201);
  assert.ok(s.users["3"]&&!s.users["4"]);
  handle(s,msg(5,invite()),90000000);
  assert.ok(!s.users["5"]);
  handle(s,msg(1,"/remove 3"));
  assert.ok(!s.users["3"]);
});
test("the admin can reach every user without a truncated list",()=>{
  const s=init(Array.from({length:40},(_,i)=>String(i+1)),"example_bot");
  const first=handle(s,msg(1,"/users"));
  assert.match(first.text,/\/users 2/);
  assert.equal(first.protect_content,true);
  assert.match(handle(s,msg(1,"/users 2")).text,/\n40\n/);
  assert.equal(handle(s,msg(2,"/users 2")),undefined);
});
test("confirmation never becomes subscription",()=>{
  const link="https://power-vp.pro/free-trial/confirm/?token=abcdef";
  const mail={from:{address:"no-reply@power-vp.pro"},html:['<a href="'+link+'">Подтвердить</a>']};
  assert.equal(confirmation(mail),link);
  assert.equal(subscription(link),null);
  assert.equal(subscription("happ://add/"+url),url);
  assert.equal(subscription(url+"?redirect=x"),null);
  assert.equal(confirmation({...mail,html:[link.replace("power-vp.pro","power-vp.pro.evil.test")]}),undefined);
  assert.equal(confirmation({...mail,from:{address:"who@evil.test"}}),undefined);
});
test("new provider domains, unique confirmation and exact subscription hosts",()=>{
  const link="https://power-app.io/trial/confirm?token=xyz123";
  const mail={from:{address:"no-reply@power-app.io"},html:['<a href="'+link+'">Подтвердить</a>']};
  assert.equal(confirmation(mail),link);
  assert.equal(confirmation({...mail,from:{address:"robot@notify.powernord.pro"}}),link);
  assert.equal(confirmation({...mail,from:{address:"a@b@power-app.io"}}),undefined);
  assert.equal(confirmation({...mail,text:link+"2"}),undefined);
  for(const bad of [link.replace("app.io","app.io.invalid"),link.replace("app.io","app.io@other.invalid"),
    link+"&%72edirect=https%3A%2F%2Fother.invalid",link+"#wrong"]) {
    assert.equal(confirmation({...mail,html:[bad]}),undefined);
  }
  const nord="https://s.powernord.pro/padBJV123456";
  assert.equal(subscription(nord),nord);
  assert.equal(subscription("happ://add/"+nord),nord);
  for(const bad of [null,{},link,nord.replace(".pro/",".pro.invalid/"),nord+"?x",nord+"#x",nord+"a".repeat(128)]) {
    assert.equal(subscription(bad),null);
  }
});
test("mailbox is personal and reusable, no calls to live services",async t=>{
  const s=setup();
  const saved={};
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    const key=url.split("api.mail.tm/")[1];
    if(key==="accounts") saved.address=JSON.parse(opts.body).address;
    return Response.json(({domains:{"hydra:member":[{domain:"mail.test",isActive:true}]},accounts:{},token:{token:"test"},messages:{"hydra:member":[{id:"ok"}]},"messages/ok":{from:{address:"robot@power-vp.pro"},text:"Подтвердить https://power-vp.pro/verify/ok"}})[key]);
  });
  const store=async fn=>fn(s).value;
  const start=handle(s,msg(1,"/mail"),10000);
  const other=handle(s,msg(2,"/mail"),10000);
  assert.notEqual(start.mail.local,other.mail.local);
  assert.ok((await mailReply(start,store)).text.includes(saved.address));
  const check=handle(s,msg(1,"Проверить письмо"),20000);
  const confirm=await mailReply(check,store);
  assert.equal(confirm.chat_id,"1");
  assert.equal(confirm.reply_markup.inline_keyboard[0][0].url,"https://power-vp.pro/verify/ok");
  assert.ok(!s.users[1].url);
  assert.equal(new Set(Array.from({length:100},password)).size,100);
});
test("webhook authentication, encryption, replays and idempotent notice",async t=>{
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync("drizzle/0000_state.sql","utf8"));
  const env={DATA_KEY:"data",CONTROL:"sample",DB:{prepare(sql){
    let args=[];const q=db.prepare(sql);return {bind(...params){args=params;return this},first:()=>q.get(...args),run:()=>({meta:q.run(...args)})};
  }}};
  const secret=createHash("sha256").update("telegram:sample").digest("hex");
  const call=(path,data,auth=true)=>worker.fetch(new Request("https://example.org/"+path,{method:"POST",headers:auth?(path==="telegram"?{"X-Telegram-Bot-Api-Secret-Token":secret}:{Authorization:"Bearer sample"}):{},body:JSON.stringify(data)}),env);
  assert.equal((await call("telegram",{},false)).status,403);
  assert.equal((await call("claim",{},false)).status,403);
  const config={ids:["1","2"],username:"example_bot"};
  assert.ok((await call("setup",config)).ok);
  assert.ok((await (await call("claim",{id:"1"})).json()).send);
  await call("setup",config);
  assert.equal((await (await call("claim",{id:"1"})).json()).send,false);
  const update=msg(2,url);
  assert.equal((await (await call("telegram",update)).json()).chat_id,"2");
  assert.equal(await (await call("telegram",update)).text(),"OK");
  assert.ok(!db.prepare("SELECT payload FROM bot_state").get().payload.includes(url));
  assert.ok((await (await call("telegram",msg(2,"/new"))).json()).text.includes(url));
  const start=await (await call("telegram",msg(2,"/start"))).json();
  assert.ok(start.reply_markup.keyboard.flat().some(b=>b.text==="🔑 Моя ссылка"));
  let count=0;
  const dispatches=[];
  env.GH_REPO="example/project";
  env.GH_DISPATCH_TOKEN="local-stub";
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(url.startsWith("https://api.github.com/")) {
      dispatches.push({url,body:JSON.parse(options.body)});
      return new Response(null,{status:204});
    }
    if(url.endsWith("/accounts")) count++;
    if(url.endsWith("/domains")) return Response.json({"hydra:member":[{domain:"mail.test",isActive:true}]});
    return Response.json({token:"sample"});
  });
  const menu=await (await call("telegram",msg(1,"/start"))).json();
  assert.equal(menu.reply_markup.keyboard[0][0].text,"⚡ Получить VPN");
  const key=menu.reply_markup.keyboard[1][0].text;
  assert.equal(key,"Новая почта");
  const request=msg(1,key);
  const results=await Promise.all([call("telegram",request),call("telegram",msg(1,"/mail"))]);
  const responses=await Promise.all(results.map(r=>r.text()));
  assert.equal(responses.filter(r=>r==="OK").length,1);
  assert.deepEqual(dispatches,[{url:"https://api.github.com/repos/example/project/dispatches",body:{event_type:"run-vpn"}}]);
  const reply=JSON.parse(responses.find(r=>r!=="OK"));
  assert.equal(reply.chat_id,"1");
  assert.match(reply.text,/Запрос принят/);
  assert.equal((await call("mail/pull",{},false)).status,403);
  const control=async (path,body={})=>(await call(path.slice(1),body)).json();
  const {job}=await control("/mail/pull");
  assert.equal(job.id,"1");
  assert.equal((await control("/mail/pull")).job,null);
  const delivered=[];
  await processMail(job,control,async response=>delivered.push(response));
  assert.equal(delivered.length,1);
  assert.equal(delivered[0].chat_id,"1");
  assert.match(delivered[0].text,/@mail.test/);
  assert.equal((await control("/mail/finish",{id:"1",lease:job.mail.lease,success:true})).ok,false);
  assert.equal(reply.method,"sendMessage");
  assert.equal(count,1);
  assert.equal(await (await call("telegram",request)).text(),"OK");
  assert.equal(dispatches.length,1);
  await call("telegram",msg(1,"/forget"));
  await call("setup",config);
  assert.match((await (await call("telegram",msg(1,"/newmail"))).json()).text,/Запрос принят/);
  const second=(await control("/mail/pull")).job;
  assert.notEqual(second.mail.local,job.mail.local);
  assert.equal(count,1);
  db.close();
});
test("Happ receives the subscription only in the fragment",async()=>{
  const state=setup();
  handle(state,msg(1,url));
  const result=handle(state,msg(1,"/new"));
  const link=new URL(result.reply_markup.inline_keyboard[0][0].url);
  assert.equal(link.pathname,"/happ/");
  assert.equal(link.search,"");
  assert.equal(link.hash,"#s.powerhost.pro/0123456789abcdef");
  const script=readFileSync("index.html","utf8").split("<script>")[1].split("</script>")[0];
  const {runInNewContext}=await import("node:vm");
  const render=hash=>{
    const element={hidden:true};
    runInNewContext(script,{location:{hash},history:{replaceState(){}},document:{getElementById:()=>element}});
    return element;
  };
  assert.equal(render(link.hash).href,"happ://add/"+url);
  assert.equal(render("#0123456789abcdef").href,"happ://add/"+url);
  const nord="https://s.powernord.pro/padBJV123456";
  handle(state,msg(1,nord+"/"));
  const next=new URL(handle(state,msg(1,"/new")).reply_markup.inline_keyboard[0][0].url);
  assert.equal(next.hash,"#s.powernord.pro/padBJV123456");
  assert.equal(render(next.hash).href,"happ://add/"+nord);
  assert.equal(render(next.hash+"?redirect").hidden,true);
  assert.equal(render("#s.powernord.pro.evil.test/padBJV123456").hidden,true);
  assert.equal(render("#https://other.test").hidden,true);
});
