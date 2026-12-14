import {fixture} from "./qa/inbox.mjs";
import {message,password,SITE} from "./bot.mjs";

const lifetime=24*3600*1000;
export function issueDemo(state,id,now,box=fixture()) {
  const user=state.users[id];
  if (!user || (user.demo && now-user.demo.at<5000)) return;
  if (!box.register(box.address)) return;
  const mail=box.messages.find(m=>m.to===box.address);
  if (!mail || !box.verify(mail.confirm)) return;
  const generated=password();
  if (!box.finish(generated,generated) || !box.ticket) return;
  user.demo={ticket:box.ticket,at:now};
  const link=SITE+"/test/#"+box.ticket;
  return message(state,id,"Тест пройден. Вот твоя ссылка на результат.\n"+link+
    "\n\nОна действует 24 часа или до следующего запуска. Тест не подключает VPN.",{
      protect_content:true,
      reply_markup:{inline_keyboard:[[{text:"Открыть результат",url:link}]]}
    });
}

// The browser submits only the random ticket. No chat IDs, credentials or personal details in the response.
export function lookupDemo(state,ticket,now=Date.now()) {
  if (typeof ticket!=="string" || !/^[a-f0-9-]{36}$/.test(ticket)) return null;
  const demo=Object.values(state?.users || {}).find(u=>u.demo?.ticket===ticket)?.demo;
  if (!demo || now<demo.at || now>=demo.at+lifetime) return null;
  return {at:demo.at,expires:demo.at+lifetime};
}
