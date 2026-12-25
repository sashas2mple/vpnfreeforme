import {init,handle,mailReply,mailOrigin} from '../bot.mjs';
const state=init(["1"],"test");
const go=async(text,n)=>{
  const data=handle(state,{update_id:n,message:{from:{id:1},chat:{id:1,type:"private"},text}},10000*n);
  return data?.mail?mailReply(data,async fn=>fn(state).value):data;
}
const realFetch=globalThis.fetch
let created,token,calls=0;
globalThis.fetch=async (url,opts)=>{
 const res=await realFetch(url,opts)
 console.log(new URL(url).pathname.split("/")[1],res.status)
 if(url.endsWith('/accounts')) calls++;
 if(res.ok && url.endsWith('/accounts'))created=(await res.clone().json()).id
 if(res.ok && url.endsWith('/token'))token=(await res.clone().json()).token
 return res
}
try {
 const a=await go("/mail",1);
 const b=await go("Временная почта",2);
 const same=!!a && !!b && a.text===b.text;
 console.log("Ready:",state.users[1].box.ready,"Same address:",same,"Single creation:",calls===1)
 if(!state.users[1].box.ready || !same || calls!==1 || !(await go("/check",3))?.text.includes("пока нет"))process.exitCode=1;
}finally{
 globalThis.fetch=realFetch;
 if(created && token && /^[a-z0-9-]+$/i.test(created)){
   const removed=await realFetch(mailOrigin(state.users[1].box.provider)+"/accounts/"+created,{
     method:"DELETE",redirect:"error",signal:AbortSignal.timeout(6000),headers:{Authorization:"Bearer "+token}
   }).then(res=>res.ok,()=>false);
   console.log("Discarded test mailbox:",removed);
   if(!removed) process.exitCode=1;
 }
}
