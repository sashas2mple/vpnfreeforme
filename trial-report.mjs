import {providerPage} from "./bot.mjs";
import {setTimeout as sleep} from "node:timers/promises";

// Observe only the main-frame submission containing this job's mailbox.
// Ignore analytics, verification widgets and unrelated POSTs.
export function isTrialRequest(req,page,address) {
  if (!address || !["POST","PUT","PATCH","GET"].includes(req.method())) return false;
  const url=new URL(req.url());
  if (!providerPage(url) || req.frame()!==page.mainFrame()) return false;
  const payload=(url.search+"\n"+(req.postData() || "")).toLowerCase();
  const email=address.toLowerCase();
  return payload.includes(email) || payload.includes(encodeURIComponent(email).toLowerCase());
}

// Never relay a raw response, URL, technical trace, token or payload to a chat.
export function safeNotice(value) {
  if (typeof value!=="string" || !value.trim() || value.length>2000) return "";
  if (/<!doctype|<script|<html|[{}]/i.test(value)) return "";
  const cleaned=value.replace(/<[^>]+>/g," ")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g," ")
    .replace(/(?:[a-z]+:\/\/|www\.|\/\S+\?|\b[\w.-]+\.[a-z]{2,}\/)\S*/gi,"[ссылка]")
    .replace(/\S+(?:@|%40)\S+/gi,"[почта]")
    .replace(/[A-Za-z0-9_-]{22,}|\b\d{4,}\b/g,"[…]")
    .replace(/\s+/g," ").trim().slice(0,300);
  return /authorization|cookie|bearer\s+|password|парол|secret|token|токен|stack trace|traceback|api[_-]?key|session[_-]?id/i.test(cleaned) ? "" : cleaned;
}

export function responseFields(data) {
  if (!data || typeof data!=="object" || Array.isArray(data)) return {};
  const notices=[data.message,data.detail,data.error?.message,data.error,data.data,data.errors,
    data.data?.message,data.data?.error,data.errors?.email,data.errors?.[0]?.message,
    data.data?.[0]?.message,data.description,data.reason];
  const message=notices.flat().map(safeNotice).find(Boolean) || "";
  const code=data.code ?? data.error?.code ?? data.data?.code;
  const codeText=typeof code==="string" && /^[A-Za-z][A-Za-z_-]{1,39}$/.test(code)
    ? safeNotice(code) : "";
  const rejected=data.success===false || data.ok===false || !!data.error ||
    !!data.errors?.email || !!data.errors?.length || data.status==="error";
  const flag=["success","ok","sent"].find(key=>typeof data[key]==="boolean");
  return {message,code:codeText,rejected:rejected || data.sent===false,
    sent:data.sent===true,flag:flag ? flag+"="+data[flag] : ""};
}

async function readReply(response) {
  if (!response) return {};
  const headers=response.headers();
  if (Number(headers["content-length"])>65536) return {};
  const type=headers["content-type"] || "";
  if (!/json|text\/plain/i.test(type)) return {};
  const body=await response.text();
  if (body.length>65536) return {};
  try { return responseFields(JSON.parse(body)); }
  catch { return /text\/plain/i.test(type) ? {message:safeNotice(body)} : {}; }
}

export function formResult({requested,failed,http,reply={},sent,sentText="",alert="",challenge}) {
  const site=safeNotice(sent ? sentText : alert);
  const notices=[...new Set([reply.message,site].filter(Boolean))];
  const verification=/captcha|капч|пройдите проверку|подтвердите,? что вы|не робот/i.test(notices.join(" ")+" "+(reply.code||""));
  let outcome;
  if (verification && !sent && !reply.sent) outcome="challenge";
  else if (http>=400 || reply.rejected || (!sent && alert.trim())) outcome="rejected";
  else if (sent || reply.sent) outcome="sent";
  else if (challenge) outcome="challenge";
  else if (failed) outcome="network";
  else if (!requested) outcome="no_request";
  else if (!http) outcome="no_response";
  else outcome="unknown";
  return {outcome,http,notices,code:reply.code,flag:reply.flag};
}

export function formMessage(id,report) {
  const labels={
    sent:"Сайт подтвердил отправку письма. Проверяю почту.",
    rejected:"Сайт отклонил запрос или вернул ошибку.",
    challenge:"Сайт запросил ручную проверку.",
    network:"Не удалось завершить сетевой запрос.",
    no_request:"Не удалось обнаружить запрос формы с этим адресом.",
    no_response:"Запрос обнаружен, но ответа пока нет.",
    unknown:"Ответ получен. Отправка письма не подтверждена."
  };
  const lines=["Первая форма VPN"+(report.http ? " · HTTP "+report.http : " · HTTP-ответ не получен"),
    labels[report.outcome]];
  if (report.code) lines.push("Код сайта — "+report.code);
  if (report.flag) lines.push("Ответ сервера — "+report.flag);
  for (const note of report.notices) lines.push("«"+note+"»");
  return {method:"sendMessage",chat_id:id,protect_content:true,
    link_preview_options:{is_disabled:true},text:lines.join("\n")};
}

export async function submitAndObserve(page,form,submit,address,signal) {
  let request,response,failed=false;
  const onRequest=req=>{
    if (request) return;
    try { if (isTrialRequest(req,page,address)) request=req; } catch {}
  };
  const onResponse=res=>{ if (request && res.request()===request) response=res; };
  const onFailure=req=>{ if (req===request) failed=true; };
  page.on("request",onRequest);
  page.on("response",onResponse);
  page.on("requestfailed",onFailure);
  try {
    const deadline=Date.now()+12000;
    try { await submit.click({timeout:8000}); }
    catch (err) {
      if (err.name!=="TimeoutError" && !request) throw err;
    }
    let sent=false,sentText="",alert="",challenge=false,receivedAt;
    const errorBox=form.locator('[data-error]:visible,[role="alert"]:visible').first();
    while (!page.isClosed() && Date.now()<deadline) {
      signal.throwIfAborted();
      if (response || failed) receivedAt ??= Date.now();
      sent=await page.locator("[data-trial-sent]:visible,[data-sent-title]:visible").count()>0 ||
        await page.getByText(/Проверьте почту/i).first().isVisible();
      if (!sent && await errorBox.isVisible()) alert=await errorBox.innerText({timeout:500}).catch(()=>"");
      if ((sent || alert) && (response || failed || !request)) break;
      if (receivedAt && Date.now()-receivedAt>1800) break;
      await sleep(200,null,{signal});
    }
    if (sent && !page.isClosed()) {
      const heading=page.locator("[data-sent-title]:visible,[data-sent-lead]:visible");
      sentText=(await heading.allInnerTexts().catch(()=>[])).join(" ");
      if (!sentText) sentText=await page.getByText(/Проверьте почту/i).first().innerText({timeout:500}).catch(()=>"");
    } else if (!page.isClosed()) {
      challenge=await form.locator("[data-captcha] iframe:visible").count()>0;
    }
    const reply=await Promise.race([readReply(response).catch(()=>({})),sleep(1800,{}, {ref:false})]);
    return formResult({requested:!!request,failed,http:response?.status(),reply,sent,sentText,alert,challenge});
  } finally {
    page.off("request",onRequest);
    page.off("response",onResponse);
    page.off("requestfailed",onFailure);
  }
}
