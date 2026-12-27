import {mailProviders,message,password,releaseTask,subscription} from "./bot.mjs";

// The webhook persists a user action. Only a private button press can create work.
export function enqueue(state,job,now) {
  const box=state.users[job.id].box;
  const resume=!!(job.autoVpn && job.resume && box.vpnRequested);
  box.pending={check:job.check,autoVpn:!!job.autoVpn,resume,queuedAt:now,expires:now+86400000};
  box.leaseUntil=box.pending.expires;
  delete box.problem;
  if (resume) return message(state,job.id,"Проверю письмо в том же ящике и продолжу по ссылке подтверждения. Форму повторно не отправляю. Статус — /status.");
  if (job.autoVpn) return message(state,job.id,
    "Новая заявка принята. Создам новый ящик и покажу ответ сайта после отправки формы. Статус — /status.");
  return message(state,job.id,job.check
    ? "Проверю письмо и отвечу в этом чате. Время ожидания зависит от очереди GitHub."
    : "Запрос принят. Пришлю адрес в этот чат после обработки в GitHub. Повторно нажимать кнопку не нужно.");
}

function pull(state,canRunVpn,now) {
  let vpnPending=false;
  for (const [id,user] of Object.entries(state.users)) {
    const box=user.box;
    const task=box?.pending;
    if (!task) continue;
    if (task.runningUntil>now && task.expires>now) continue;
    // If a runner died after requesting a trial, preserve the mailbox for manual recovery.
    if (task.expires<=now || (task.autoVpn && box.vpnRequested &&
        (!task.resume || task.runningUntil || box.vpnPasswordStarted))) {
      releaseTask(box);
      box.problem=task.autoVpn ? "vpn" : true;
      continue;
    }
    // Legacy and mail-only runners must never consume a browser job.
    if (task.autoVpn && !canRunVpn) {
      vpnPending=true;
      continue;
    }
    task.runningUntil=Math.min(task.expires,now+(task.autoVpn ? 180000 : 120000));
    box.lease=crypto.randomUUID();
    return {job:{id,check:task.check,autoVpn:!!task.autoVpn,resume:!!task.resume,mail:structuredClone(box)},vpnPending};
  }
  return {job:null,vpnPending};
}

export function mailControl(state,path,body,now) {
  if (path==="/mail/pull") return pull(state,body.autoVpn===true,now);
  const user=state.users[body.id];
  const box=user?.box;
  const task=box?.pending;
  if (!task || !box.lease || box.lease!==body.lease || !(task.runningUntil>now) ||
      !(task.expires>now)) return {ok:false};
  if (path==="/mail/reserve") {
    const provider=body.provider ?? "mail.tm";
    if (!mailProviders.includes(provider) || (box.address && (box.provider ?? "mail.tm")!==provider)) return {ok:false};
    if(typeof body.address!=="string" || !body.address.startsWith(box.local+"@") ||
       !/^[a-z0-9]+@[a-z0-9.-]+$/i.test(body.address) || (box.address && box.address!==body.address)) return {ok:false};
    if (!box.address) {
      box.address=body.address;
      box.provider=provider;
      box.ready=false;
    }
    return {ok:true,provider};
  }
  if (path==="/mail/start") {
    // Commit before the form submission, so an ambiguous response never causes a second trial.
    if (!task.autoVpn || task.resume || !box.address || box.vpnRequested) return {ok:false};
    box.ready=true;
    box.vpnRequested=true;
    return {ok:true};
  }
  // A manual link cancels the lease in handle(). A pre-existing saved URL stays
  // readable until this lease successfully finishes.
  if (path==="/mail/current") return {ok:!!(task.autoVpn && box.vpnRequested)};
  if (path==="/mail/report") {
    if (!task.autoVpn || task.resume || !box.vpnRequested || box.formState ||
        !["sent","challenge","rejected","unknown","no_request","no_response","network"].includes(body.outcome)) return {ok:false};
    box.formState=body.outcome;
    if (Number.isInteger(body.http) && body.http>=100 && body.http<=599) box.formHTTP=body.http;
    return {ok:true};
  }
  if (path==="/mail/password") {
    if (!task.autoVpn || !box.vpnRequested || box.vpnPasswordStarted) return {ok:false};
    // Generate the actual password only after the verified link opened the setup form.
    box.sitePassword=password();
    box.vpnPasswordStarted=true;
    return {ok:true,sitePassword:box.sitePassword};
  }
  if (path!=="/mail/finish") return {ok:false};
  // A verified inbox can still receive manual confirmation if the page never opened.
  const prepared=task.autoVpn && !task.resume && !!box.address && !box.vpnRequested &&
    body.prepared===true && body.success===false;
  if (prepared) {
    box.ready=true;
    box.manualTrial=true;
  }
  const url=task.autoVpn && box.vpnRequested ? subscription(body.url) : null;
  const ok=body.success===true && !!box.address && (task.autoVpn ? !!url : body.url===undefined);
  releaseTask(box);
  if(ok) {
    box.ready=true;
    box.lastShown=now;
    delete box.problem;
    if (url) {
      box.vpnIssued=true;
      user.url=url;
      delete user.last;
    }
  } else box.problem=task.autoVpn ? "vpn" : true;
  // Only the current, consumed lease may send a failure notice.
  return {ok,accepted:true,...(prepared ? {prepared:true} : {})};
}
