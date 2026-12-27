import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {chromium} from "playwright";
import {init,handle,message,password} from "../bot.mjs";
import {fixture,origin} from "./inbox.mjs";
import {requestTrial} from "../vpn-runner.mjs";

// No network. The page and its reply are generated entirely in memory.
async function isolatedDialog(browser) {
  const context=await browser.newContext({offline:true,serviceWorkers:"block",viewport:{width:390,height:844}});
  try {
    await context.route("**/*",route=>route.abort());
    const page=await context.newPage();
    const html='<button data-open-trial>Header duplicate</button>'+
      '<main><button data-open-trial onclick="document.querySelector(\'dialog\').showModal()">3 дня бесплатно</button></main>'+
      '<form data-guest-form="order"><input type="email"><button>Оплатить</button></form>'+
      '<dialog id="trial-dialog"><form data-guest-form="trial" onsubmit="event.preventDefault();this.hidden=true;document.querySelector(\'h2\').hidden=false">'+
      '<input type="email" name="email"><button type="submit">Получить на почту</button></form>'+
      '<h2 data-sent-title hidden>Проверьте почту</h2></dialog>';
    // Replace navigation before calling the form code. No live origin is contacted.
    page.goto=async()=>{await page.setContent(html);return {status:()=>200,ok:()=>true}};
    page.url=()=>"https://power-vp.pro/";
    let starts=0;
    const report=await requestTrial(page,"user@inbox.invalid",async()=>{starts++},AbortSignal.timeout(10000),{});
    assert.equal(report.outcome,"sent");
    assert.equal(starts,1);
    assert.equal(await page.locator('form[data-guest-form="order"] input').inputValue(),"");
  } finally {await context.close()}
}

// Test-only adapter. Each job uses its own memory-only inbox and isolated browser.
async function exercise(browser, box) {
  const context=await browser.newContext({serviceWorkers:"block"});
  try {
    await context.route("**/*", route=>box.routes(route));
    const page=await context.newPage();
    page.setDefaultTimeout(4000);
    await page.goto(origin+"/");
    await page.getByLabel("Почта").fill(box.address);
    await page.getByRole("button",{name:"Получить тест"}).click();
    await page.getByText("Проверьте почту").waitFor();
    const mail=box.messages.find(item=>item.to===box.address);
    if (!mail || new URL(mail.confirm).origin!==origin) return null;
    await page.goto(mail.confirm);
    const value=password();
    await page.getByLabel("Пароль",{exact:true}).fill(value);
    await page.getByLabel("Повторите пароль",{exact:true}).fill(value);
    await page.getByRole("button",{name:"Сохранить"}).click();
    const url=await page.getByRole("link",{name:"Моя подписка"}).getAttribute("href");
    assert.equal(url,box.link);
    assert.ok(box.issued);
    return url;
  } finally {
    await context.close();
  }
}

const state=init(["100","200","300","400"],"fixture_bot");
const queue=[], outbox=[];
const issuer={
  request(s,id){
    const user=s.users[id];
    if (user.pending) return;
    if (user.fixtureLink) return message(s,id,user.fixtureLink);
    user.pending=randomUUID();
    queue.push({id,job:user.pending});
  }
};
let sequence=0;
function input(id,text,update=++sequence) {
  return handle(state,{update_id:update,message:{chat:{id,type:"private"},from:{id},text}},Date.now(),issuer);
}
async function processJob(browser,{id,job},box) {
  const link=await exercise(browser,box);
  const user=state.users[id];
  if (!user || user.pending!==job) return;
  delete user.pending;
  if (!link) return;
  user.fixtureLink=link;
  outbox.push(message(state,id,link,{protect_content:true}));
}

const main=async()=>{
  const buttons=input(100,"/start").reply_markup.keyboard.flat();
  assert.deepEqual(buttons,[{text:"Получить VPN"}]);
  const click=buttons[0].text;
  input(999,click);
  input(100,click);
  input(100,click,sequence);
  input(100,click);
  input(200,click);
  assert.deepEqual(queue.map(x=>x.id),["100","200"]);
  console.log("PASS  One private button, blocked stranger and duplicate clicks");
  const browser=await chromium.launch({headless:true});
  try {
    await isolatedDialog(browser);
    console.log("PASS  Isolated trial dialog and separate order form");
    const boxes=[fixture(),fixture()];
    assert.notEqual(boxes[0].address,boxes[1].address);
    await Promise.all(queue.splice(0).map((job,i)=>processJob(browser,job,boxes[i])));
    assert.equal(outbox.length,2);
    for (const [i,id] of ["100","200"].entries()) {
      assert.equal(outbox.find(x=>x.chat_id===id)?.text,boxes[i].link);
    }
    assert.notEqual(boxes[0].link,boxes[1].link);
    assert.equal(input(100,click).text,boxes[0].link);
    assert.equal(queue.length,0);
    console.log("PASS  Isolated signups, inbox confirmations, matching passwords and private results");
    input(300,click);
    await processJob(browser,queue.shift(),fixture({dropMail:true}));
    assert.equal(outbox.length,2);
    assert.ok(!state.users["300"].pending);
    input(400,click);
    const job=queue.shift();
    input(100,"/remove 400");
    await processJob(browser,job,fixture());
    assert.equal(outbox.length,2);
    console.log("PASS  No delivery after missing mail or access revocation");
  } finally {await browser.close()}
};
main().catch(err=>{
  // Do not print form values, mailbox addresses, message bodies or links to public logs.
  console.error("Isolated test failed:",err.name,err.stack?.split("\n").find(x=>x.includes("at ") && x.includes("signup.mjs"))?.trim()||"browser startup");
  process.exitCode=1;
});
