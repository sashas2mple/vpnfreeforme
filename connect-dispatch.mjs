import {SITE} from "./bot.mjs";

// Only from main. The receiver is the same authenticated Worker used for the mail queue.
const {GH_DISPATCH_TOKEN,VPN_CONTROL,GITHUB_REPOSITORY,GITHUB_REF,CONNECT_NOW}=process.env;
const connect=CONNECT_NOW==="true";
async function sync() {
  if (!GH_DISPATCH_TOKEN && !connect) return;
  if (GITHUB_REPOSITORY!=="sashas2mple/vpnfreeforme" || GITHUB_REF!=="refs/heads/main" ||
      !VPN_CONTROL || !GH_DISPATCH_TOKEN) throw Error();
  const response=await fetch(SITE+"/dispatch/setup",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+VPN_CONTROL},
    body:JSON.stringify({repo:GITHUB_REPOSITORY,token:GH_DISPATCH_TOKEN,connect})
  });
  if (!response.ok) {
    console.error("Dispatch configuration HTTP",response.status);
    throw Error();
  }
  const {status}=await response.json();
  if (status!==(connect ? "accepted" : "saved")) {
    if (/^HTTP [0-9]{3}$/.test(status)) console.error("GitHub dispatch",status);
    throw Error();
  }
  console.log(connect ? "Queue dispatch accepted" : "Dispatch configuration synchronized");
}
sync().catch(()=>{
  console.error("Could not configure button dispatch. Check the repository secret and Worker configuration.");
  process.exitCode=1;
});
