import test from "node:test";
import assert from "node:assert/strict";
import {confirmation,inspectConfirmation,findConfirmation} from "../bot.mjs";

const from={address:"robot@power-vp.pro"};
const action="Подтвердить и получить тест";
const anchor=url=>'<a class="cta" href="'+url+'"><b>'+action+'</b></a>';
const button="https://power-app.io/start?ticket=xyz&lang=ru";

test("read the actual confirmation button with an opaque URL and HTML entities",()=>{
  const html=['<a href="https://power-vp.pro/">Главная</a>',anchor(button.replace("&","&#38;"))];
  assert.equal(confirmation({from,html}),button);
  assert.equal(confirmation({from,html:anchor(button.replace("&","&amp;")),text:action+" "+button}),button);
  assert.equal(confirmation({from,html:'<a href=3D"https://power-app.io/sta=\r\nrt?ticket=3Dxyz&amp;lang=3Dru">'+action+"</a>"}),button);
  assert.equal(confirmation({from,html:anchor("https://power-app.io/#/confirm?code=test")}),"https://power-app.io/#/confirm?code=test");
  assert.equal(confirmation({from,subject:action,text:"https://power-app.io/start?key=test"}),"https://power-app.io/start?key=test");
});

test("reject untrusted or ambiguous buttons without publishing their contents",()=>{
  const check=(html,reason)=>assert.deepEqual(inspectConfirmation({from,html}),{reason});
  check(anchor(button)+anchor(button+"2"),"ambiguous");
  check(anchor("https://power-app.io.evil.invalid/confirm"),"host");
  check(anchor("https://power-app.io/confirm?redirect=https%3A%2F%2Fexample.org"),"destination");
  check(anchor("https://power-app.io/order/"),"unrelated");
  check(anchor("http://power-app.io/confirm"),"scheme");
  check(anchor(button+"%ZZ"),"malformed");
  check(anchor(button+"x".repeat(2048)),"length");
  assert.equal(confirmation({from:"bad@evil.test",html:anchor(button)}),undefined);
  assert.equal(confirmation({from,html:'<a href="'+button+'">Новости</a>'}),undefined);
});

test("open the full trusted button URL, leaving the provider's fragment opaque",()=>{
  const base="https://power-app.io/";
  for (const fragment of ["#short","#/signup/setup?email=a%40b.test&key=x%2Fy%3D",
    "#access_token=a.b-c_d&state=xyz","#opaque%FF","#"+"a".repeat(2100)]) {
    const url=base+fragment;
    assert.equal(confirmation({from,html:anchor(url.replaceAll("&","&amp;"))}),url);
    assert.equal(confirmation({from,text:action+" "+url}),url);
  }
  assert.equal(confirmation({from,html:anchor(button+"#short"),text:button}),button+"#short");
  assert.equal(confirmation({from,html:anchor(base+"#one")+'<a href="https://power-vp.pro/#help">FAQ</a>'}),base+"#one");
  assert.equal(confirmation({from,html:anchor(button+"#short"),text:button+"#other"}),undefined);
  assert.equal(confirmation({from,html:anchor("https://evil.invalid/#/confirm")}),undefined);
  assert.equal(confirmation({from,html:anchor(base+"#one")+anchor(base+"#two")}),undefined);
});

test("keep the original confirmation URL with a verified account return",()=>{
  const base="https://power-vp.pro/free-trial/confirm/?token=abc_redirect_xyz";
  const accept=url=>assert.equal(confirmation({from,html:anchor(url)}),url);
  accept(base);
  accept(base+"&redirect=%2Fmy%2F");
  accept(base+"&return_url=https%3A%2F%2Fpower-app.io%2Faccount");
  accept(base+"#abcdefgh12345678");
  for (const param of [
    "next=%2F%2Fother.invalid","return_url=%2Fcheckout","redirect=javascript:alert(1)",
    "redirect_to=https://power-app.io.evil.invalid/my","redirect=%252F%252Fother.invalid",
    "redirect=/my/&next=/account","redirect=/my/?target=other","redirect=https://power-app.io@other.invalid/my",
    "%72edirect=%2F%5Cevil.invalid","continue=https://power-app.io/redirect","url=https://other.invalid"
  ]) {
    assert.equal(confirmation({from,html:anchor(base+"&"+param)}),undefined);
  }
  assert.deepEqual(inspectConfirmation({from,html:anchor(base+"&redirect=https://other.invalid"),text:base}),{reason:"destination"});
});

test("retry an incomplete body within the same mailbox and use the envelope sender",async t=>{
  let reads=0;
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.endsWith("/messages")) return Response.json({"hydra:member":[{id:"abc",from}]});
    assert.equal(url,"https://api.duckmail.sbs/messages/abc");
    return Response.json({html:++reads===1 ? [] : [anchor(button)]});
  });
  const inbox={provider:"duckmail.sbs",token:"stub"},seen=new Set(),report={};
  assert.equal(await findConfirmation(inbox,undefined,seen,report),undefined);
  assert.equal(report.reason,"empty");
  assert.equal(seen.size,0);
  assert.equal(await findConfirmation(inbox,undefined,seen,report),button);
  assert.equal(reads,2);
});
