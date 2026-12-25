import {announcement, init, SITE} from "./bot.mjs";
import {createHash} from "node:crypto";
const host = SITE;
const {TG_BOT_TOKEN:token, VPN_CONTROL:key, MODE:mode} = process.env;
const api = async (route,body={})=>{
  const tg = !route.startsWith("/");
  const res = await fetch(tg ? "https://api.telegram.org/bot"+token+"/"+route : host+route, {
    method:"POST",headers:{"User-Agent":"VPNFreeForMe/1.0","Content-Type":"application/json",...(!tg && {Authorization:"Bearer "+key})},
    body:JSON.stringify(body),signal:AbortSignal.timeout(12000),redirect:"error"
  });
  if (!res.ok) throw Error(route+" HTTP "+res.status);
  const json = await res.json();
  if (tg && !json.ok) throw Error(route);
  return tg ? json.result : json;
};
async function main(){
  if (!key || !token || !process.env.CHAT_ID_1?.trim()) throw Error("Missing secrets");
  const ids=[...new Set([1,2,3,4,5].map(i=>process.env["CHAT_ID_"+i]?.trim()).filter(Boolean))];
  const {username}=await api("getMe");
  const state=init(ids,username);
  const info=await api("getWebhookInfo");
  const url=host+"/telegram";
  if (info.url && info.url!==url) throw Error("Unexpected existing webhook");
  if(mode==="activate"){
    await api("/setup",{ids,username});
    await api("setWebhook",{url,secret_token:createHash("sha256").update("telegram:"+key).digest("hex"),
      allowed_updates:["message","callback_query"],max_connections:1,drop_pending_updates:!info.url});
  }
  if(mode==="activate" || mode==="menu"){
    await api("setMyCommands",{commands:[
      {command:"getvpn",description:"Начать новую заявку VPN с новой почтой"},
      {command:"newmail",description:"Создать новый почтовый ящик"},
      {command:"boxes",description:"Мои ящики"},
      {command:"mail",description:"Текущий ящик"},
      {command:"check",description:"Проверить письмо POWER.VPN"},
      {command:"status",description:"Проверить состояние запроса"},
      {command:"new",description:"Моя ссылка VPN"},
      {command:"setup",description:"Как подключить VPN"},
      {command:"password",description:"Создать случайный пароль"},
      {command:"forget",description:"Удалить из бота все ящики и ссылку"},
      {command:"start",description:"Открыть меню"}
    ]});
  }
  const health=await api("/health");
  const actual=await api("getWebhookInfo");
  console.log("Configured:",health.ready,"Users:",health.count,"Webhook:",actual.url===url,"Pending:",actual.pending_update_count,"Last delivery error time:",actual.last_error_date || "none");
  if(mode==="check") return;
  if(!health.ready || actual.url!==url) throw Error("Not active");
  if(mode!=="announce") return;
  let sent=0, skipped=0, failed=0;
  for(const id of ids){
    if(!(await api("/claim",{id})).send){skipped++;continue;}
    const {method,...payload}=announcement(state,id);
    try {await api(method,payload);sent++;}catch{failed++;}
  }
  console.log({sent,skipped,failed});
  if(failed) throw Error("Unconfirmed deliveries");
}
main().catch(e=>{console.error(/^[\w/ ]+$/.test(e.message)?e.message:"Request failed");process.exitCode=1});
