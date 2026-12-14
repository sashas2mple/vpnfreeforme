import {message} from "./bot.mjs";

// The webhook persists a user action. Only a private button press can create work.
export function enqueue(state,job,now) {
  const box=state.users[job.id].box;
  box.pending={check:job.check,expires:now+86400000};
  box.leaseUntil=box.pending.expires;
  delete box.problem;
  return message(state,job.id,job.check
    ? "Проверю письмо и отвечу в этом чате. Время ожидания зависит от очереди GitHub."
    : "Запрос принят. Пришлю адрес в этот чат после обработки в GitHub. Повторно нажимать кнопку не нужно.");
}

export function mailControl(state,path,body,now) {
  if (path==="/mail/pull") {
    for(const [id,user] of Object.entries(state.users)) {
      const box=user.box;
      if (!box?.pending) continue;
      const task=box.pending;
      if(task.expires<=now){
        delete box.pending;
        delete box.leaseUntil;
        delete box.lease;
        continue;
      }
      if(task.runningUntil>now) continue;
      task.runningUntil=now+120000;
      box.lease=crypto.randomUUID();
      return {job:{id,check:task.check,mail:structuredClone(box)}};
    }
    return {job:null};
  }
  const box=state.users[body.id]?.box;
  if(!box?.pending || box.lease!==body.lease || box.pending.runningUntil<=now || !box.pending.runningUntil ||
     box.pending.expires<=now) return {ok:false};
  if(path==="/mail/reserve"){
    if(typeof body.address!=="string" || !body.address.startsWith(box.local+"@") ||
       !/^[a-z0-9]+@[a-z0-9.-]+$/i.test(body.address) || (box.address && box.address!==body.address)) return {ok:false};
    box.address=body.address;
    box.ready=false;
    return {ok:true};
  }
  if(path!=="/mail/finish") return {ok:false};
  const ok=!!body.success && !!box.address;
  delete box.pending;
  delete box.lease;
  delete box.leaseUntil;
  if(ok) {
    box.ready=true;
    box.lastShown=now;
    delete box.problem;
  } else box.problem=true;
  return {ok};
}
