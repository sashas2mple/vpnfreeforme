import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import test from "node:test";
import {TRIAL} from "../bot.mjs";
import {formMessage,formResult,isTrialRequest,responseFields,safeNotice,submitAndObserve} from "../trial-report.mjs";

const address="example@mail.test";
const frame={};
const page={mainFrame:()=>frame};
const req={url:()=>TRIAL,method:()=>"POST",frame:()=>frame,postData:()=>"email=example%40mail.test"};

test("only observe the provider's main-frame request with this mailbox",()=>{
  assert.ok(isTrialRequest(req,page,address));
  assert.ok(isTrialRequest({...req,postData:()=>JSON.stringify({email:address})},page,address));
  assert.equal(isTrialRequest(req,page,"someone@mail.test"),false);
  assert.equal(isTrialRequest({...req,frame:()=>({})},page,address),false);
  assert.equal(isTrialRequest({...req,url:()=>"https://other.test/"},page,address),false);
});

test("HTTP success alone and a non-specific JSON flag never claim delivery",()=>{
  const from=data=>formResult({requested:true,http:200,reply:responseFields(data)});
  assert.equal(from({success:true}).outcome,"unknown");
  assert.equal(from({ok:false}).outcome,"rejected");
  assert.equal(from({errors:{email:["Недоступно"]}}).outcome,"rejected");
  assert.equal(from({sent:true}).outcome,"sent");
  assert.equal(from({success:false,code:"captcha_required"}).outcome,"challenge");
  assert.equal(formResult({requested:true,failed:true}).outcome,"network");
  assert.equal(formResult({requested:true}).outcome,"no_response");
  assert.equal(formResult({requested:false}).outcome,"no_request");
  const sent=formResult({sent:true,sentText:"Проверьте почту "+address});
  assert.equal(sent.outcome,"sent");
  assert.deepEqual(sent.notices,["Проверьте почту [почта]"]);
});

test("only safe public fields of a response reach the private report",()=>{
  for (const secret of ["password=bad","Authorization: Bearer secret","<script>alert(1)</script>","пароль 123"]) {
    assert.equal(safeNotice(secret),"");
  }
  const reply=responseFields({message:"Ошибка "+address+" https://example.test/?token=bad",code:"invalid_mail",token:"sensitive"});
  const report=formResult({requested:true,http:422,reply,alert:"Недопустимый адрес"});
  const msg=formMessage("2",report);
  assert.equal(msg.protect_content,true);
  assert.equal(msg.link_preview_options.is_disabled,true);
  assert.match(msg.text,/HTTP 422/);
  assert.match(msg.text,/invalid_mail/);
  assert.match(msg.text,/Недопустимый адрес/);
  assert.match(msg.text,/Ошибка/);
  assert.doesNotMatch(msg.text,/sensitive|example|token|bad/);
});

test("observe a synchronous reply during click once, then detach listeners",async()=>{
  const stub={isVisible:async()=>false,count:async()=>0,first(){return this}};
  const tab=Object.assign(new EventEmitter(),page,{isClosed:()=>false,locator:()=>stub,getByText:()=>stub});
  const error={...stub,isVisible:async()=>true,innerText:async()=>"Попробуйте позже"};
  const form={locator:selector=>selector.includes("data-error") ? error : stub};
  let clicks=0;
  const result=await submitAndObserve(tab,form,{click:async()=>{
    clicks++;
    tab.emit("request",req);
    tab.emit("response",{request:()=>req,headers:()=>({"content-type":"application/json"}),
      status:()=>429,text:async()=>JSON.stringify({success:false,message:"Попробуйте позже"})});
  }},address,new AbortController().signal);
  assert.equal(clicks,1);
  assert.equal(result.http,429);
  assert.equal(result.outcome,"rejected");
  assert.deepEqual(result.notices,["Попробуйте позже"]);
  assert.deepEqual(tab.eventNames(),[]);
});
