import {SITE,subscription} from "./bot.mjs";
import {runAutoVpn} from "./vpn-runner.mjs";

async function control(path,body={}) {
  const queue=process.env.WEB_GUEST==="true" ? "/guest" : "/personal";
  const response=await fetch(SITE+queue+path,{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+process.env.VPN_CONTROL},
    body:JSON.stringify(body)
  });
  if (!response.ok) throw Error("Control failure");
  return response.json();
}
async function main() {
  if (!process.env.VPN_CONTROL) throw Error();
  const {job}=await control("/mail/pull",{autoVpn:true});
  if (!job) return;
  if (job.id!=="web" || !job.autoVpn) throw Error();
  let url,error;
  try {
    url=subscription(await runAutoVpn(job,control));
  } catch(err) {
    error=["challenge","rejected","missing"].includes(err.reason) ? err.reason :
      ({"trial form":"form","form submission":"form","confirmation mail":"missing","confirmation page":"confirmation",
       "password":"account","account":"account","subscription":"account","mailbox":"mailbox","browser":"browser"})[err.stage] || "failed";
  }
  const done=await control("/mail/finish",{id:job.id,lease:job.mail.lease,success:!!url,url,error});
  if (!done.accepted) throw Error();
  console.log(done.ok ? "Private result saved" : "Private user action required");
}
main().catch(()=>{console.error("Private queue unavailable");process.exitCode=1});
