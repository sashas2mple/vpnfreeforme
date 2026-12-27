import {setTimeout as sleep} from "node:timers/promises";
import {findConfirmation,mailIssue,openMailbox,providerPage,subscription,TRIAL} from "./bot.mjs";
import {submitAndObserve} from "./trial-report.mjs";

// A rendered success heading is optional. The trusted confirmation email is authoritative.
async function waitForMail(inbox,signal,form) {
  const timeout=AbortSignal.timeout(form ? 90000 : 20000);
  const deadline=AbortSignal.any([signal,timeout]);
  const seen=new Set();
  const report={};
  try {
    for (;;) {
      deadline.throwIfAborted();
      const link=await findConfirmation(inbox,deadline,seen,report);
      if (link) return link;
      await sleep(4000,null,{signal:deadline});
    }
  } catch(err) {
    if (!timeout.aborted) throw err;
    throw Object.assign(Error("No confirmation"),{reason:report.reason || "missing"});
  }
}

function checkPage(page) {
  if (!providerPage(new URL(page.url()))) throw Error("Unexpected page");
}

// Only pre-submit steps are retriable. Never click a submit button to open a dialog.
export async function requestTrial(page,address,start,signal,info) {
  info.step="page";
  const response=await page.goto(TRIAL,{waitUntil:"domcontentloaded",timeout:22000});
  info.http=response?.status();
  checkPage(page);
  if (!response?.ok()) throw Error("Trial page unavailable");
  const reject=page.locator("[data-cookie-reject]:visible").or(page.getByRole("button",{name:/^Отклонить$/i})).first();
  await page.addLocatorHandler(reject,()=>reject.click({timeout:2500}),{times:1});
  // Avoid the mobile header, the sticky duplicate and all order/payment forms.
  const trial=page.locator('form[data-guest-form="trial"]:visible, #trial-dialog form:visible, form[data-trial-form]:visible');
  const alternative=page.locator('form:visible:not([data-guest-form="order"]):not([action*="order"]):not([action*="pay"])')
    .filter({has:page.locator('input[type="email"]:visible, input[name="email"]:visible')})
    .filter({has:page.getByRole("button",{name:/получить (?:тест|на почту|ссылку на почту)|отправить (?:на почту|ссылку)/i})});
  const current=async()=>await trial.count() ? trial : alternative;
  const main=page.locator('main [data-open-trial]:visible, .landing-hero [data-open-trial]:visible');
  const triggers=page.locator('[data-open-trial]:visible:not([tabindex="-1"]), [aria-controls="trial-dialog"]:visible');
  const named=page.locator('button[type="button"]:visible, a[href="#trial-dialog"]:visible')
    .filter({hasText:/получить тест|3 дня бесплатно|пробный доступ/i});
  const ready=trial.or(alternative).first();
  if (!await ready.isVisible()) {
    info.step="open";
    const launcher=await main.count() ? main : await triggers.count() ? triggers : named;
    await launcher.first().or(ready).first().waitFor({timeout:8000});
    if (!await ready.isVisible()) {
      checkPage(page);
      await launcher.first().click({timeout:6000});
    }
    info.step="dialog";
    await ready.waitFor({timeout:8000});
  }
  info.step="email";
  const form=await current();
  if (await form.count()!==1) throw Error("Ambiguous trial form");
  const email=form.locator('input[name="email"]:visible, input[type="email"]:visible, input[placeholder="name@mail.ru"]:visible');
  await email.waitFor({timeout:5000});
  checkPage(page);
  info.step="fill";
  await email.fill(address,{timeout:5000});
  if (await email.inputValue({timeout:1500})!==address) throw Error("Email not retained");
  info.step="submit";
  const explicit=form.locator('button[type="submit"]:visible,input[type="submit"]:visible');
  const submit=await explicit.count() ? explicit : form.getByRole("button",{
    name:/получить (?:тест|на почту|ссылку на почту)|отправить (?:на почту|ссылку)/i
  });
  await submit.waitFor({timeout:5000});
  try {
    await submit.click({trial:true,timeout:6000});
  } catch(err) {
    if (await form.locator("[data-captcha] iframe:visible").count()) info.step="challenge";
    else if (await submit.isDisabled({timeout:1000}).catch(()=>false)) info.step="disabled";
    throw err;
  }
  checkPage(page);
  info.step="lease";
  await start();
  checkPage(page);
  return submitAndObserve(page,form,submit,address,signal);
}

async function setPassword(page,link,prepare) {
  await page.goto(link,{waitUntil:"domcontentloaded"});
  const fields=page.locator('input[type="password"]:visible');
  await fields.nth(1).waitFor();
  checkPage(page);
  if (await fields.count()!==2) throw Error("Unexpected password form");
  const password=await prepare();
  checkPage(page);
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
export async function runAutoVpn(job,control,{probe=false,onForm}={}) {
  const signal=AbortSignal.timeout(145000);
  const {id,mail}=job;
  const claim=async (path,extra={})=>{
    signal.throwIfAborted();
    const result=await control(path,{id,lease:mail.lease,...extra});
    if (!result.ok) throw Error("Request no longer active");
    if (path==="/mail/reserve" && (result.provider ?? "mail.tm")!==extra.provider) throw Error("Mailbox provider not saved");
    signal.throwIfAborted();
    return result;
  };
  let browser,page;
  const stop=()=>browser?.close().catch(()=>{});
  let stage="browser";
  const info={};
  try {
    const {chromium}=await import("playwright");
    browser=await chromium.launch({headless:true,timeout:15000});
    signal.addEventListener("abort",stop,{once:true});
    const context=await browser.newContext({locale:"ru-RU",viewport:{width:390,height:844},serviceWorkers:"block"});
    await context.route("**/*",route=>{
      const req=route.request();
      if (req.isNavigationRequest()) {
        const url=new URL(req.url());
        // Third-party verification frames may render normally. The automation only
        // enters data on permitted top-level pages and leaves challenges to the user.
        if (!providerPage(url)) {
          let embedded=false;
          try { embedded=!!req.frame().parentFrame(); } catch {}
          if (!embedded || url.protocol!=="https:") return route.abort();
        }
      }
      return route.continue();
    });
    page=await context.newPage();
    page.setDefaultTimeout(15000);
    const resume=!!job.resume;
    stage="mailbox";
    if (!resume && mail.vpnRequested) throw Error("Uncertain prior submission");
    if (resume) {
      if (!mail.ready || !mail.address || !mail.vpnRequested || mail.vpnPasswordStarted) throw Error("Not resumable");
      await claim("/mail/current");
    }
    const inbox=await openMailbox(mail,async (address,provider)=>{
      await claim("/mail/reserve",{address,provider});
      return address;
    },signal);
    let form;
    if (!resume) {
      mail.address=inbox.address;
      mail.ready=true;
      stage="trial form";
      form=await requestTrial(page,inbox.address,async()=>{
        await claim("/mail/start");
        mail.vpnRequested=true;
        stage="form submission";
      },signal,info);
      stage="form response";
      // Report only after the Worker rechecks ownership and consumes this reporting slot.
      await claim("/mail/report",{outcome:form.outcome,http:form.http});
      console.log("Trial form result",form.outcome,form.http || "no HTTP status");
      await onForm?.(form);
      if (["rejected","challenge"].includes(form.outcome)) {
        throw Object.assign(Error("Form needs attention"),{reason:form.outcome});
      }
    }
    stage="confirmation mail";
    const link=await waitForMail(inbox,signal,form);
    stage="confirmation page";
    await claim("/mail/current");
    await setPassword(page,link,async()=>{
      const {sitePassword}=await claim("/mail/password");
      if (!sitePassword) throw Error("Missing password");
      mail.vpnPasswordStarted=true;
      stage="password";
      return sitePassword;
    });
    stage="account";
    await subscriptionPage(page);
    stage="subscription";
    return await extractSubscription(page,signal);
  } catch (err) {
    if (probe && page && !page.isClosed()) await diagnostic(page).catch(()=>{});
    // Playwright exceptions can include credentials, mail addresses and URLs.
    const reason=mailIssue(err?.reason) || ["missing","rejected","challenge"].includes(err?.reason) ? err.reason : undefined;
    const preflight=stage==="trial form" ? {
      step:info.step,http:info.http,timeout:err?.name==="TimeoutError",
      network:err?.message?.match(/net::(ERR_[A-Z_]+)/)?.[1]
    } : undefined;
    throw Object.assign(Error("VPN request failed"),{stage,reason,preflight,mailFailure:err?.mailFailure});
  } finally {
    signal.removeEventListener("abort",stop);
    await stop();
  }
}
