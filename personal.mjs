import {password,subscription,releaseTask} from "./bot.mjs";
import {mailControl} from "./mail-queue.mjs";

// A single private Apps Script client. This module gets a store bound to row 2.
// It cannot select Telegram users or read credentials from row 1.
const webErrors=new Set(["mailbox","form","challenge","rejected","missing","confirmation","account","browser","failed","dispatch","expired"]);
function webView(user,now) {
  const box=user?.box,task=box?.pending;
  const url=subscription(user?.url);
  if (url) return {stage:"ready",url};
  if (!box) return {stage:"idle"};
  if (task && (task.expires<=now || (task.runningUntil && task.runningUntil<=now))) {
    releaseTask(box);
    user.error="expired";
  }
  if (!box.pending) return {stage:"error",error:user.error||"failed",
    resume:!!(box.ready && box.vpnRequested && !box.vpnPasswordStarted && !["rejected","challenge"].includes(user.error))};
  const stage=!task.runningUntil ? "queued" : box.vpnPasswordStarted ? "account" :
    task.resume || box.formState ? "letter" : box.vpnRequested ? "form" : "mailbox";
  return {stage,startedAt:task.queuedAt};
}
export async function personalRequest(req,env,action,{write,dispatch,digest,matches}) {
  const fail=status=>new Response(null,{status});
  const reply=data=>Response.json(data,{headers:{"Cache-Control":"private, no-store"}});
  if (req.method!=="POST") return fail(405);
  const runner=action.startsWith("mail/");
  const auth=req.headers.get("Authorization")||"";
  if (runner) {
    if (!env.CONTROL || !await matches(auth,"Bearer "+env.CONTROL)) return fail(403);
  } else {
    if (!["status","start","resume"].includes(action)) return fail(404);
    if (!env.PERSONAL_HASH || !/^Bearer [a-f0-9]{64}$/.test(auth)) return fail(403);
    const fingerprint=Array.from(await digest(auth.slice(7)),n=>n.toString(16).padStart(2,"0")).join("");
    if (!await matches(fingerprint,env.PERSONAL_HASH)) return fail(403);
  }
  const body=await req.json().catch(()=>null);
  if (!body || typeof body!=="object" || Array.isArray(body)) return fail(400);
  const result=await write(state=>{
    const data=state || {users:{web:{}}};
    const user=data.users.web,now=Date.now();
    const view=webView(user,now);
    if (runner) {
      if (!state) return {value:action==="mail/pull" ? {job:null} : {ok:false}};
      const value=mailControl(data,"/"+action,{...body,id:"web"},now);
      if (action==="mail/finish" && value.accepted && !value.ok) user.error=webErrors.has(body.error) ? body.error : "failed";
      return {value};
    }
    if (action==="status" || !["idle","error"].includes(view.stage)) return {value:view};
    const resume=action==="resume";
    if (resume!==!!view.resume || (!resume && user.box?.vpnRequested)) return {value:view};
    if (!resume) user.box={local:crypto.randomUUID().replaceAll("-","").slice(0,18),password:password(),sitePassword:password()};
    const box=user.box;
    delete user.error;
    delete box.problem;
    box.lease=crypto.randomUUID();
    box.pending={check:false,autoVpn:true,resume,queuedAt:now,expires:now+600000};
    return {create:data,value:{launch:box.lease}};
  });
  if (!result.launch) return reply(result);
  const status=await dispatch();
  return reply(await write(state=>{
    const user=state.users.web;
    if (!["accepted","network"].includes(status) && user.box?.lease===result.launch) {
      releaseTask(user.box);
      user.error="dispatch";
    }
    return {value:webView(user,Date.now())};
  }));
}
