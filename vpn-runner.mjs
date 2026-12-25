import {setTimeout as sleep} from "node:timers/promises";
import {findConfirmation,openMailbox,providerPage,subscription,TRIAL} from "./bot.mjs";

async function waitForMail(inbox,signal) {
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(90000)]);
  const seen=new Set();
  for (;;) {
    deadline.throwIfAborted();
    const link=await findConfirmation(inbox,deadline,seen);
    if (link) return link;
    await sleep(4000,null,{signal:deadline});
  }
}

function checkPage(page) {
  if (!providerPage(new URL(page.url()))) throw Error("Unexpected page");
}

async function requestTrial(page,address,start) {
  await page.goto(TRIAL,{waitUntil:"domcontentloaded"});
  checkPage(page);
  const reject=page.getByRole("button",{name:/^Отклонить$/i}).first();
  // A cookie banner can appear after DOMContentLoaded and obscure the signup form.
  await page.addLocatorHandler(reject,()=>reject.click(),{times:1});
  const offer=/Получить тест бесплатно/i;
  const open=page.getByRole("button",{name:offer}).or(page.getByRole("link",{name:offer}));
  const email=page.locator('input[type="email"]:visible, input[placeholder="name@mail.ru"]:visible').first();
  if (!await email.isVisible()) await open.first().click();
  await email.waitFor();
  checkPage(page);
  await email.fill(address);
  const form=email.locator("xpath=ancestor::form[1]");
  const submit=await form.count() ? form.getByRole("button",{name:offer}) : page.getByRole("button",{name:offer}).last();
  await submit.click({trial:true});
  await start();
  checkPage(page);
  await submit.click();
  await page.getByText(/Проверьте почту/i).first().waitFor();
}

async function setPassword(page,link,password,current) {
  await page.goto(link,{waitUntil:"domcontentloaded"});
  const fields=page.locator('input[type="password"]:visible');
  await fields.nth(1).waitFor();
  await current();
  checkPage(page);
  if (await fields.count()!==2) throw Error("Unexpected password form");
  await fields.nth(0).fill(password);
  await fields.nth(1).fill(password);
  checkPage(page);
  await page.getByRole("button",{name:/Сохранить и перейти в кабинет/i}).click();
}

async function subscriptionPage(page) {
  const card=page.getByText(/Тестовый доступ/i).first();
  await card.waitFor();
  checkPage(page);
  // Choose the nearest container with a single matching action. Never guess among subscriptions.
  const container=card.locator("xpath=ancestor-or-self::*[.//a[contains(., 'Перейти')] or .//button[contains(., 'Перейти')]][1]");
  const scope=await container.count() ? container : page;
  const name=/^Перейти(?:\s|→|$)/i;
  const action=scope.getByRole("link",{name}).or(scope.getByRole("button",{name}));
  await action.click();
  const tab=page.getByText("Подключение",{exact:true}).first();
  const heading=page.getByText(/Как подключить это устройство|Вручную в VPN-приложении/i).first();
  await tab.or(heading).first().waitFor();
  checkPage(page);
  if (!await heading.isVisible()) await tab.click();
  await heading.waitFor();
  checkPage(page);
}

async function extractSubscription(page,signal) {
  // Collect whole values only. Never truncate a longer token or discard a query/hash.
  for (let attempt=0;attempt<8;attempt++) {
    signal.throwIfAborted();
    checkPage(page);
    const candidates=await page.evaluate(()=>{
      const values=new Set();
      const add=value=>{
        if (typeof value==="string" && value.length<256 && /https:\/\/s\./.test(value)) values.add(value.trim());
      };
      for (const el of document.querySelectorAll("input, textarea, code, a, [data-clipboard-text]")) {
        add(el.value);
        add(el.getAttribute("href"));
        add(el.getAttribute("data-clipboard-text"));
        add(el.textContent);
      }
      document.body.innerText.split(/\s+/).forEach(add);
      return [...values];
    });
    const valid=new Set(candidates.map(subscription).filter(Boolean));
    if (valid.size>1) throw Error("Ambiguous subscription");
    if (valid.size===1) return [...valid][0];
    await sleep(500,null,{signal});
  }
  // Some accounts display only a shortened token. Accept only a newly copied value.
  const origin=new URL(page.url()).origin;
  checkPage(page);
  await page.context().grantPermissions(["clipboard-read","clipboard-write"],{origin});
  const read=()=>page.evaluate(()=>navigator.clipboard.readText());
  const previous=await read();
  await page.getByRole("button",{name:/Скопировать ссылку/i}).click();
  for (let attempt=0;attempt<8;attempt++) {
    await sleep(500,null,{signal});
    checkPage(page);
    const value=await read();
    const url=subscription(value.trim());
    if (value!==previous && url) return url;
  }
  throw Error("Subscription unavailable");
}

async function diagnostic(page) {
  // Probe only. Preserve layout, hide text, form values, QR codes, images and embedded content.
  await page.screenshot({
    path:"vpn-error.png",timeout:3000,animations:"disabled",
    mask:[page.locator("input, textarea, [contenteditable], a, img, canvas, svg, video, iframe, object, embed, code, pre")],
    style:"*,*::before,*::after { color:transparent!important; -webkit-text-fill-color:transparent!important; text-shadow:none!important; background-image:none!important; }"
  });
}

// 35 seconds of the three-minute lease remain for control requests and cleanup.
export async function runAutoVpn(job,control,{probe=false}={}) {
  const signal=AbortSignal.timeout(145000);
  const {id,mail}=job;
  const claim=async (path,extra={})=>{
    signal.throwIfAborted();
    const result=await control(path,{id,lease:mail.lease,...extra});
    if (!result.ok) throw Error("Request no longer active");
    if (path==="/mail/reserve" && (result.provider ?? "mail.tm")!==extra.provider) throw Error("Mailbox provider not saved");
    signal.throwIfAborted();
  };
  let browser,page;
  const stop=()=>browser?.close().catch(()=>{});
  let stage="browser";
  try {
    const {chromium}=await import("playwright");
    browser=await chromium.launch({headless:true,timeout:15000});
    signal.addEventListener("abort",stop,{once:true});
    const context=await browser.newContext({locale:"ru-RU",viewport:{width:390,height:844},serviceWorkers:"block"});
    await context.route("**/*",route=>{
      const req=route.request();
      if (req.isNavigationRequest() && !providerPage(new URL(req.url()))) return route.abort();
      return route.continue();
    });
    page=await context.newPage();
    page.setDefaultTimeout(15000);
    stage="mailbox";
    const inbox=await openMailbox(mail,async (address,provider)=>{
      await claim("/mail/reserve",{address,provider});
      return address;
    },signal);
    stage="trial form";
    await requestTrial(page,inbox.address,()=>claim("/mail/start"));
    stage="confirmation mail";
    const link=await waitForMail(inbox,signal);
    stage="confirmation page";
    await claim("/mail/current");
    await setPassword(page,link,mail.sitePassword,()=>claim("/mail/current"));
    stage="account";
    await subscriptionPage(page);
    stage="subscription";
    return await extractSubscription(page,signal);
  } catch (err) {
    if (probe && page && !page.isClosed()) await diagnostic(page).catch(()=>{});
    // Playwright exceptions can include credentials, mail addresses and URLs.
    throw Object.assign(Error("VPN request failed"),{stage,mailFailure:err?.mailFailure});
  } finally {
    signal.removeEventListener("abort",stop);
    await stop();
  }
}
