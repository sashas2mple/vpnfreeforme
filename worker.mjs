import {lookupDemo} from "./demo.mjs";
import {init, handle} from "./bot.mjs";
import {enqueue,mailControl} from "./mail-queue.mjs";
import {personalRequest} from "./personal.mjs";
const enc = new TextEncoder();
async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}
async function matches(value, expected) {
  if (!value || !expected) return false;
  const a = await digest(value), b = await digest(expected);
  return a.reduce((n, v, i) => n | (v ^ b[i]), 0) === 0;
}

async function store(env, action, slot=1) {
  if (!env.DATA_KEY) throw Error("Missing data key");
  const key = await crypto.subtle.importKey("raw",await digest(env.DATA_KEY),"AES-GCM",false,["encrypt","decrypt"]);
  for (let i=0;i<5;i++) {
    const row = await env.DB.prepare("SELECT revision,payload FROM bot_state WHERE id=?").bind(slot).first();
    let state;
    if (row) {
      const raw = Uint8Array.from(atob(row.payload), c => c.charCodeAt(0));
      const data = await crypto.subtle.decrypt({name:"AES-GCM",iv:raw.slice(0,12)},key,raw.slice(12));
      state = JSON.parse(new TextDecoder().decode(data));
    }
    const before = JSON.stringify(state);
    const result = action(state);
    const after = JSON.stringify(result.create || state);
    if (before === after) return result.value;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},key,enc.encode(after)));
    let binary = String.fromCharCode(...iv);
    for (let j=0;j<data.length;j+=8192) binary += String.fromCharCode(...data.subarray(j,j+8192));
    const payload = btoa(binary);
    const stmt = row ? env.DB.prepare("UPDATE bot_state SET payload=?,revision=revision+1 WHERE id=? AND revision=?").bind(payload,slot,row.revision)
      : env.DB.prepare("INSERT OR IGNORE INTO bot_state VALUES (?,1,?)").bind(slot,payload);
    if ((await stmt.run()).meta.changes === 1) return result.value;
  }
  throw Error("Write contention");
}

// Dispatch exactly the production queue workflow. Never send chat/job data to GitHub.
async function dispatchMail(env,token,personal=false,guest=false) {
  if (!token || !/^[\w-]+\/[\w.-]+$/.test(env.GH_REPO)) return "unconfigured";
  try {
    const workflow=personal ? "personal.yml" : "mail.yml";
    const response=await fetch("https://api.github.com/repos/"+env.GH_REPO+"/actions/workflows/"+workflow+"/dispatches",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
      headers:{"User-Agent":"VPNFreeForMe/1.0",Accept:"application/vnd.github+json",
        Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify(personal ? (guest ? {ref:"main",inputs:{guest:true}} : {ref:"main"}) : {ref:"main",inputs:{mode:"requests"}})
    });
    if (response.ok) return "accepted";
    console.warn("Queue dispatch HTTP",response.status);
    return "HTTP "+response.status;
  } catch {
    console.warn("Queue dispatch failed, scheduled pickup remains enabled");
    return "network";
  }
}

export default {
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    const guest=path.startsWith("/guest/");
    if (guest || path.startsWith("/personal/")) {
      try {
        const access={CONTROL:env.CONTROL,PERSONAL_HASH:guest ? env.GUEST_HASH : env.PERSONAL_HASH};
        return await personalRequest(req,access,path.slice(guest ? 7 : 10),{
          write:action=>store(env,action,guest ? 3 : 2),
          dispatch:async()=>dispatchMail(env,env.GH_DISPATCH_TOKEN || await store(env,s=>({value:s?.dispatchToken})),true,guest),
          digest,matches
        });
      } catch { return new Response(null,{status:503}); }
    }
    if (req.method === "GET" && path === "/") return new Response("VPN • Telegram bot");
    if (req.method === "GET" && path === "/happ/") return new Response(HAPP_PAGE, {headers:{
      "Content-Type":"text/html; charset=utf-8", "Referrer-Policy":"no-referrer","Cache-Control":"no-store",
      "Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
    }});
    if (req.method==="GET" && path==="/test/") return new Response(TEST_PAGE,{headers:{
      "Content-Type":"text/html; charset=utf-8","Referrer-Policy":"no-referrer","Cache-Control":"no-store",
      "X-Robots-Tag":"noindex, nofollow",
      "Content-Security-Policy":"default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
    }});
    if (req.method==="POST" && path==="/test/result") {
      const ticket=req.headers.get("X-Test-Ticket");
      if (!ticket || !/^[a-f0-9-]{36}$/.test(ticket)) return new Response(null,{status:404});
      try {
        const demo=await store(env,state=>({value:lookupDemo(state,ticket)}));
        return Response.json(demo,{status:demo?200:404,headers:{"Cache-Control":"no-store"}});
      } catch {return new Response(null,{status:503})}
    }
    const webhook = path === "/telegram";
    const controls=["/setup","/claim","/health","/mail/pull","/mail/reserve","/mail/start","/mail/report","/mail/current","/mail/password","/mail/finish"];
    if (req.method !== "POST" || (!webhook && path!=="/dispatch/setup" && !controls.includes(path))) return new Response(null,{status:404});
    try {
      if (!env.CONTROL || !env.DATA_KEY) throw Error("Configuration");
      const secret = Array.from(await digest("telegram:" + env.CONTROL), b=>b.toString(16).padStart(2,"0")).join("");
      const valid = webhook ? await matches(req.headers.get("X-Telegram-Bot-Api-Secret-Token"),secret)
        : await matches(req.headers.get("Authorization"), "Bearer " + env.CONTROL);
      if (!valid) return new Response(null,{status:403});
      const body = await req.json().catch(()=>null);
      if (!body || typeof body!=="object" || Array.isArray(body)) return new Response(null,{status:400});
      // Only the existing authenticated control channel can install a repository secret.
      // The key is encrypted alongside bot state, never placed on mailboxes or leases.
      if (path==="/dispatch/setup") {
        if (!env.GH_REPO || body.repo!==env.GH_REPO || typeof body.token!=="string" ||
            !/^github_pat_[A-Za-z0-9_]{32,255}$/.test(body.token)) return new Response(null,{status:400});
        const changed=await store(env,state=>{
          if (!state) throw Error("Setup required");
          const changed=state.dispatchToken!==body.token;
          state.dispatchToken=body.token;
          return {value:changed};
        });
        const status=body.connect===true ? await dispatchMail(env,env.GH_DISPATCH_TOKEN || body.token) : "saved";
        return Response.json({changed,status},{headers:{"Cache-Control":"no-store"}});
      }
      let result = await store(env, state => {
        if (path === "/health") return {value:{ready:!!state,count:state ? Object.keys(state.users).length : 0}};
        if (path === "/setup") {
          if (state && (state.admin !== body.ids[0] || state.username !== body.username)) throw Error("Different bot");
          return {create:state || init(body.ids,body.username),value:{ok:true}};
        }
        if (!state) throw Error("Setup required");
        if (path === "/claim") {
          const id = body.id;
          if (!Object.hasOwn(state.users,id) || state.notices[id]) return {value:{send:false}};
          state.notices[id] = true;
          return {value:{send:true}};
        }
        const now=Date.now();
        if(path.startsWith("/mail/")) return {value:mailControl(state,path,body,now)};
        const reply=handle(state,body,now);
        if (!reply?.mail) return {value:reply};
        return {value:{dispatch:true,id:reply.id,lease:reply.mail.lease,
          token:env.GH_DISPATCH_TOKEN || state.dispatchToken,reply:enqueue(state,reply,now)}};
      });
      // store() may retry the action. Dispatch only for the winning DB revision.
      if (webhook && result?.dispatch) {
        const status=await dispatchMail(env,result.token);
        if (status==="accepted") {
          result.reply.text+="\nGitHub принял запуск обработчика.";
        } else {
          const detail=status==="unconfigured" ? "нет настройки" : status==="network" ? "нет ответа" : status;
          result.reply.text+="\nGitHub не подтвердил запуск ("+detail+"). Заявка сохранена, обработка по расписанию может занять несколько часов.";
          await store(env,state=>{
            const box=state.users[result.id]?.box;
            if (box?.pending && box.lease===result.lease) box.pending.dispatchProblem=detail;
            return {value:true};
          }).catch(()=>{});
        }
        result=result.reply;
      }
      if (!result) return new Response("OK");
      return Response.json(result,{headers:{"Cache-Control":"no-store"}});
    } catch {
      return new Response("Unavailable",{status:503});
    }
  }
};
