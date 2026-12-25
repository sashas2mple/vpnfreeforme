// Read-only diagnosis. No bot, private mailbox, Worker or credentials are involved.
let usable=false;
for (const provider of ["mail.tm","duckmail.sbs"]) {
  const accept=provider==="mail.tm" ? "application/ld+json" : "application/json";
  const result={provider};
  try {
    const response=await fetch("https://api."+provider+"/domains"+(provider==="mail.tm" ? "?page=1" : ""),{
      headers:{Accept:accept,"User-Agent":"vpnfreeforme/1.0 (+https://github.com/sashas2mple/vpnfreeforme)"},
      signal:AbortSignal.timeout(8000),redirect:"manual"
    });
    result.status=response.status;
    result.type=response.headers.get("content-type")?.split(";")[0];
    result.retryAfter=response.headers.get("retry-after");
    if (response.ok) {
      const data=await response.json();
      const list=data?.["hydra:member"] ?? data?.member ?? data;
      result.format=Array.isArray(data) ? "array" : Object.keys(data).slice(0,10);
      if (Array.isArray(list)) {
        result.fields=Object.keys(list[0] || {});
        result.total=list.length;
        result.public=list.filter(d=>d && !d.isPrivate && /^[a-z0-9.-]+$/i.test(d.domain)).length;
        result.active=list.filter(d=>d && d.isActive!==false && !d.isPrivate && /^[a-z0-9.-]+$/i.test(d.domain)).length;
        usable ||= result.active>0;
      }
    }
  } catch(err) {
    result.error=err.cause?.code || err.name;
  }
  console.log("Mail domain status",JSON.stringify(result));
}
if (!usable) process.exitCode=1;
