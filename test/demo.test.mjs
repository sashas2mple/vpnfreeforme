import test from "node:test";
import assert from "node:assert/strict";
import {fixture} from "../qa/inbox.mjs";
import {init,handle,SITE} from "../bot.mjs";
import {issueDemo,lookupDemo} from "../demo.mjs";
const issuer={request:issueDemo};
let seq=0;
function input(state,id,text,now=10000,update=++seq){
  return handle(state,{update_id:update,message:{chat:{id,type:"private"},from:{id},text}},now,issuer);
}
test("Each permitted Telegram click completes the fixture without external requests",t=>{
  t.mock.method(globalThis,"fetch",()=>{throw Error("Unexpected network")});
  const s=init(["1","2"],"bot");
  const board=input(s,1,"/start").reply_markup.keyboard.flat();
  assert.deepEqual(board,[{text:"Получить VPN"}]);
  assert.equal(input(s,9,"/test"),undefined);
  const a=input(s,1,board[0].text);
  assert.equal(input(s,1,board[0].text,20000,seq),undefined);
  assert.equal(input(s,1,"/test",10010),undefined);
  const b=input(s,2,"/test");
  const address=r=>r.reply_markup.inline_keyboard[0][0].url;
  assert.equal(a.chat_id,"1");
  assert.equal(b.chat_id,"2");
  assert.notEqual(address(a),address(b));
  assert.equal(address(a),SITE+"/test/#"+s.users[1].demo.ticket);
  const token=s.users[1].demo.ticket;
  assert.deepEqual(lookupDemo(s,token,20000),{at:10000,expires:86410000});
  assert.equal(lookupDemo(s,token,86410000),null);
  assert.equal(lookupDemo(s,null),null);
  assert.doesNotMatch(JSON.stringify(s),/inbox\.invalid|password|verify\//);
  input(s,1,"/test",22000);
  assert.equal(lookupDemo(s,token,23000),null);
  const id2=s.users[2].demo.ticket;
  input(s,1,"/remove 2");
  assert.equal(lookupDemo(s,id2,20000),null);
});
test("Missing mail and password mismatch cannot produce tickets",()=>{
  const s=init(["1"],"bot");
  assert.equal(issueDemo(s,"1",10000,fixture({dropMail:true})),undefined);
  assert.equal(s.users[1].demo,undefined);
  const box=fixture();
  assert.ok(box.register(box.address));
  assert.ok(box.verify(box.messages[0].confirm));
  assert.equal(box.finish("Abcd1234_xyzAbcd","wrong"),false);
  assert.equal(box.ticket,null);
});
