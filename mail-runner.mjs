import {mailReply,subscription,subscriptionMessage,vpnRecovery,SITE} from "./bot.mjs";
import {runAutoVpn} from "./vpn-runner.mjs";
import {formMessage} from "./trial-report.mjs";
import {appendFileSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {pathToFileURL} from "node:url";

const formSteps={
  page:"Не удалось загрузить страницу пробного доступа.",
  open:"Не удалось найти или нажать кнопку открытия формы.",
  dialog:"После нажатия кнопки форма пробного доступа не появилась.",
  email:"Не удалось однозначно определить поле почты в форме пробного доступа.",
  fill:"Поле почты не приняло адрес.",
  submit:"Не удалось найти доступную кнопку отправки формы.",
  disabled:"Кнопка отправки осталась неактивной.",
  challenge:"Для отправки сайт запросил ручную проверку.",
  lease:"Не удалось подтвердить готовность заявки перед отправкой."
};
function preparationNotice(id,mail,info,prepared) {
  const lines=["Первая форма VPN не отправлена.",formSteps[info.step] || "Не удалось подготовить форму."];
  if (Number.isInteger(info.http)) lines.push("Загрузка страницы — HTTP "+info.http+".");
  if (/^ERR_[A-Z_]+$/.test(info.network)) lines.push("Ошибка сети — "+info.network+".");
  else if (info.timeout) lines.push("Истекло время ожидания на этом шаге.");
  const result=prepared ? vpnRecovery(id,mail,"missing") : {method:"sendMessage",chat_id:id,protect_content:true};
  if (prepared) lines.push("\nЯщик готов. Можно открыть форму вручную и затем нажать «Продолжить по письму».",mail.address);
  result.text=lines.join("\n");
  return result;
}

export async function processMail(job,control,send,issue=runAutoVpn) {
  const {id,mail}=job;
  const identity={id,lease:mail.lease};
  if (job.autoVpn) {
    let url=null;
    let failedStage,reason,undelivered,preflight;
    try {
      url=subscription(await issue(job,control,{onForm:async report=>{
        const notice=formMessage(id,report);
        try { await send(notice); }
        catch { undelivered=notice.text; }
      }}));
    } catch (err) {
      failedStage=err?.stage;
      if (failedStage==="trial form") preflight=err.preflight;
      reason=err?.reason || (["form submission","form response"].includes(failedStage) ? "unreported" :
        failedStage==="confirmation page" ? "confirmation" :
        failedStage==="mailbox" || err?.mailFailure ? "mailbox" : "missing");
      console.warn("VPN step failed:",failedStage || "unknown",err?.reason || "",err?.mailFailure || "",
        preflight?.step || "",preflight?.http || "",preflight?.network || "",preflight?.timeout ? "timeout" : "");
    }
    const claim=await control("/mail/finish",{...identity,success:!!url,url,prepared:!!(preflight && mail.ready)});
    if (!claim.accepted && !claim.ok) return;
    if (undelivered) {
      // Plain text only. Never interpolate a provider's text into HTML.
      try { await send({method:"sendMessage",chat_id:id,protect_content:true,
        link_preview_options:{is_disabled:true},text:undelivered}); } catch {}
    }
    if (url && claim.ok) await send(subscriptionMessage(id,url));
    else if (preflight) await send(preparationNotice(id,mail,preflight,claim.prepared));
    else if (mail.vpnRequested && mail.address) await send(vpnRecovery(id,mail,reason));
    else await send({
      method:"sendMessage",chat_id:id,protect_content:true,
      text:failedStage==="browser" ? "Браузер на GitHub не запустился. Форма VPN не отправлялась." :
        failedStage==="mailbox" ? "Не удалось подготовить почту. Форма VPN не отправлялась. Повтори /getvpn позже." :
        "Не удалось открыть или заполнить первую форму VPN. Запрос не отправлен. Новая заявка — /getvpn."
    });
    return !claim.accepted || claim.ok;
  }
  const mirror={users:{[id]:{box:structuredClone(mail)}}};
  let complete=false;
  const result=await mailReply(job,async apply=>{
    const {value}=apply(mirror);
    const box=mirror.users[id].box;
    if (box.lease && typeof value==="string") {
      const saved=await control("/mail/reserve",{...identity,address:value,provider:box.provider});
      if (!saved.ok || (saved.provider ?? "mail.tm")!==box.provider) return;
    }
    if (!box.lease) complete=true;
    return value;
  });
  if(!complete) return;
  const success=!!result && result.chat_id===id && !!mirror.users[id].box.ready && !mirror.users[id].box.problem;
  // Atomically recheck access and consume before delivery. Never replay uncertain sends.
  const claim=await control("/mail/finish",{...identity,success});
  if(success && claim.ok) await send(result);
}

async function run(){
  const {TG_BOT_TOKEN,VPN_CONTROL}=process.env;
  if(!TG_BOT_TOKEN || !VPN_CONTROL) throw Error();
  async function call(url,body,auth={}){
    const res=await fetch(url,{method:"POST",headers:{"User-Agent":"VPNFreeForMe/1.0","Content-Type":"application/json",...auth},
      body:JSON.stringify(body),signal:AbortSignal.timeout(12000),redirect:"error"});
    if(!res.ok) throw Error();
    return res.json();
  }
  const control=(path,body={})=>call(SITE+path,body,{Authorization:"Bearer "+VPN_CONTROL});
  const send=async({method,...payload})=>{
    if(method!=="sendMessage") throw Error();
    const response=await call("https://api.telegram.org/bot"+TG_BOT_TOKEN+"/sendMessage",payload);
    if(!response.ok) throw Error();
  };
  const autoVpn=!process.argv.includes("--mail-only");
  // Only an explicit manual listen run waits, never scheduled or dispatched runs.
  const waitForVpn=!autoVpn && process.env.WAIT_FOR_VPN==="true";
  // Share the original manual listen window across the mail and browser steps.
  const followUntil=autoVpn ? Number(process.env.LISTEN_UNTIL || 0) : 0;
  const waitMinutes=process.env.STANDBY==="true" ? 30 : 10;
  const deadline=Math.max(Date.now()+(waitForVpn ? waitMinutes*60000 : autoVpn ? 120000 : 60000),followUntil);
  let needsBrowser=false;
  let handled=0;
  const failed=new Set();
  if (waitForVpn) console.log("Waiting up to",waitMinutes,"minutes for queued VPN work");
  while(handled<20 && Date.now()<deadline){
    const {job,vpnPending}=await control("/mail/pull",{autoVpn});
    if (vpnPending) needsBrowser=true;
    if(job) {
      const delivered=await processMail(job,control,send);
      if (delivered===false) failed.add(job.id);
      if (delivered===true) failed.delete(job.id);
      handled++;
    } else if((waitForVpn && !needsBrowser) || (failed.size && Date.now()<followUntil)) {
      await sleep(5000);
    } else break;
    if (waitForVpn && needsBrowser) break;
  }
  if (!autoVpn && needsBrowser && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT,"vpn=true\n"+(waitForVpn ? "until="+deadline+"\n" : ""));
  }
  if (failed.size) process.exitCode=1;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  run().catch(()=>{console.error("Mail runner could not complete a request");process.exitCode=1});
}
