import {lookupDemo} from "./demo.mjs";
import {init, handle, mailReply, mailDomain} from "./bot.mjs";
const enc = new TextEncoder();
async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}
async function matches(value, expected) {
  if (!value || !expected) return false;
  const a = await digest(value), b = await digest(expected);
  return a.reduce((n, v, i) => n | (v ^ b[i]), 0) === 0;
}

async function store(env, action) {
  const key = await crypto.subtle.importKey("raw",await digest(env.DATA_KEY),"AES-GCM",false,["encrypt","decrypt"]);
  for (let i=0;i<5;i++) {
    const row = await env.DB.prepare("SELECT revision,payload FROM bot_state WHERE id=1").first();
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
    const stmt = row ? env.DB.prepare("UPDATE bot_state SET payload=?,revision=revision+1 WHERE id=1 AND revision=?").bind(payload,row.revision)
      : env.DB.prepare("INSERT OR IGNORE INTO bot_state VALUES (1,1,?)").bind(payload);
    if ((await stmt.run()).meta.changes === 1) return result.value;
  }
  throw Error("Write contention");
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (req.method === "GET" && path === "/") return new Response("VPN • Telegram bot");
    if (req.method === "GET" && path === "/happ/") return new Response(HAPP_PAGE, {headers:{
      "Content-Type":"text/html; charset=utf-8", "Referrer-Policy":"no-referrer",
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
    if (req.method !== "POST" || (!webhook && !["/setup","/claim","/health"].includes(path))) return new Response(null,{status:404});
    try {
      if (!env.CONTROL || !env.DATA_KEY) throw Error("Configuration");
      const secret = Array.from(await digest("telegram:" + env.CONTROL), b=>b.toString(16).padStart(2,"0")).join("");
      const valid = webhook ? await matches(req.headers.get("X-Telegram-Bot-Api-Secret-Token"),secret)
        : await matches(req.headers.get("Authorization"), "Bearer " + env.CONTROL);
      if (!valid) return new Response(null,{status:403});
      const body = await req.json();
      if (path === "/health" && body.checkMail === true) {
        try {return Response.json({mail:!!(await mailDomain())})}
        catch (err) {return Response.json({mail:false,status:err.status||0,type:err.name})}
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
        return {value:handle(state,body)};
      });
      if (result?.mail) result = await mailReply(result, (fn)=>store(env, fn));
      if (!result) return new Response("OK");
      return Response.json(result,{headers:{"Cache-Control":"no-store"}});
    } catch {
      return new Response("Unavailable",{status:503});
    }
  }
};
