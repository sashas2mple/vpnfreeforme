import {randomBytes,randomUUID} from "node:crypto";
import {password} from "../bot.mjs";
import {runAutoVpn} from "../vpn-runner.mjs";

// Manual live probe only. No Worker, Telegram, saved credentials or subscription in logs.
const job={id:"probe",autoVpn:true,mail:{
  local:randomBytes(9).toString("hex"),password:password(),sitePassword:password(),lease:randomUUID()
}};
try {
  await runAutoVpn(job,async(path,body)=>({ok:true,provider:body.provider,sitePassword:job.mail.sitePassword}),{probe:true});
  console.log("VPN subscription received and validated");
} catch (err) {
  console.error("VPN probe failed at",err.stage || "startup");
  process.exitCode=1;
}
