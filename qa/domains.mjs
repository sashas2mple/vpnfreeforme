// Read the identical public domain lists used by the runner. No mailbox or bot action.
import {availableDomains,mailProviders} from "../bot.mjs";

let usable=false;
for (const provider of mailProviders) {
  try {
    const domains=await availableDomains(provider);
    console.log("Mail domain status",provider,"usable:",domains.length);
    usable ||= domains.length>0;
  } catch(err) {
    console.warn("Mail domain status",err.mailFailure || provider+" invalid list");
  }
}
if (!usable) process.exitCode=1;
