export const SITE = "https://vpnfreeforme-bot.botanicalbracelet8.chatgpt.site";
export const TRIAL = "https://power-vp.pro/free-trial/";
export const ACCOUNT = "https://power-vp.pro/my/";
const GET = "🔑 Моя ссылка";
const GET_VPN = "⚡ Получить VPN";
const MAIL = "Временная почта";
const CREATE = "Новая почта";
const BOXES = "Мои ящики";
const GENERATE = "Случайный пароль";
const CHECK = "Проверить письмо";
const HELP = "Как подключить VPN";
const INVITE = "Пригласить";
const idPattern = /^[1-9]\d{0,15}$/;
const bytes = n => crypto.getRandomValues(new Uint8Array(n));
const randomToken = () => Array.from(bytes(16), x => x.toString(16).padStart(2, "0")).join("");

export function password() {
  // Each byte maps evenly onto 64 symbols. Require every character class.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  while (true) {
    const s = Array.from(bytes(24), x => alphabet[x % 64]).join("");
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s) && /[-_]/.test(s)) return s;
  }
}

export function init(ids, username) {
  const [admin] = ids;
  if (!admin || !ids.every(x => typeof x === "string" && idPattern.test(x)) ||
      typeof username !== "string" || !/^\w+$/.test(username)) throw Error("Invalid configuration");
  return {admin, username, users: Object.fromEntries(ids.map(id => [id, {}])), invites: {}, seen: [], notices: {}};
}

export function subscription(text) {
  // Never treat a confirmation URL or an account sign-in link as a subscription.
  if (typeof text !== "string") return null;
  const raw = text.replace(/^happ:\/\/add\//i, "");
  if (!/^https:\/\/s\.(?:powerhost|powernord)\.pro\/[A-Za-z0-9_-]{8,128}\/?$/.test(raw)) return null;
  return raw;
}

function sendMessage(id, text, extra) {
  return {
    method: "sendMessage", chat_id: id, text, link_preview_options: {is_disabled: true},
    ...extra
  };
}

export function message(state, id, text, extra = {}) {
  const keyboard = [[{text: GET_VPN}]];
  return sendMessage(id, text, {reply_markup: {keyboard, resize_keyboard: true, is_persistent: true}, ...extra});
}

export function subscriptionMessage(id, url) {
  const ref = url.slice("https://".length).replace(/\/$/, "");
  return sendMessage(id,"Твоя ссылка подписки\n<code>" + url + "</code>\n\nНажми «Добавить в Happ» или скопируй ссылку в приложение.", {
    parse_mode:"HTML", protect_content:true, reply_markup:{inline_keyboard:[
      [{text:"Добавить в Happ",url:SITE+"/happ/#"+ref}],
      [{text:"Скопировать ссылку",copy_text:{text:url}}],
      [{text:"Страница подписки",url}]
    ]}
  });
}

const how = "Нажми «⚡ Получить VPN», чтобы начать новую заявку, если тебе доступен пробный период.\n\n/new — моя ссылка\n/status — статус заявки\n/help — все команды";
const help = "/getvpn — новая заявка VPN\n/new — моя ссылка\n/status — статус заявки\n/setup — подключение VPN\n\n/boxes — мои ящики\n/mail — текущий ящик\n/newmail — новая почта\n/check — проверить письмо\n/password — случайный пароль\n/forget — удалить все ящики и ссылку из бота\n\nЧтобы продолжить прежнюю заявку, выбери ящик в /boxes и нажми «Продолжить по письму».";
const links = {reply_markup: {inline_keyboard: [
  [{text:"Открыть POWER.VPN", url: TRIAL}, {text:"Личный кабинет", url: ACCOUNT}]
]}};
export function announcement(state, id) {
  return message(state, id, "Рассылки по таймеру отключены. Отправь /start, чтобы открыть меню.");
}

function showMailbox(state,id,box,note="") {
  const service=box.provider==="duckmail.sbs" ? "DuckMail. Ящик временный и может исчезнуть через сутки." : "https://mail.tm/";
  return message(state,id,
    note+"Твоя временная почта\n<code>"+box.address+"</code>\n\n"+
    (box.vpnRequested && !box.vpnPasswordStarted ? "Пароль для ручной регистрации" : "Случайный пароль для сайта")+"\n<code>"+box.sitePassword+"</code>\n\n"+
    "Для важных аккаунтов используй постоянную почту. Сервис временной почты — "+service,
    {protect_content:true,parse_mode:"HTML",reply_markup:{inline_keyboard:[
      [{text:"Скопировать адрес",copy_text:{text:box.address}}],
      [{text:"Скопировать пароль",copy_text:{text:box.sitePassword}}],
      ...((box.vpnRequested || box.manualTrial) && !box.vpnPasswordStarted && !box.vpnIssued
        ? [[{text:"Продолжить по письму",callback_data:"resume:"+box.local}]] : []),
      [{text:CHECK,callback_data:"check:"+box.local}]
    ]}});
}

// Recovery messages never repeat the password or include a token from an email.
export function vpnRecovery(id,box,reason) {
  const actions=[];
  const manual=box.vpnPasswordStarted || reason==="account";
  let text;
  if (manual) {
    text="Пароль уже мог быть сохранён. Открой карточку ящика и войди в кабинет. Скопируй ссылку подписки и пришли её сюда.";
    actions.push([{text:"Личный кабинет",url:ACCOUNT}]);
  } else {
    const notices={
      challenge:"Сайт запросил проверку, которую нужно пройти самостоятельно.",
      rejected:"Форма вернула ошибку. Проверь ответ выше и условия пробного доступа.",
      unreported:"Не удалось получить результат первой формы. Неизвестно, принял ли сайт заявку. Проверь письмо в этом ящике.",
      confirmation:"Не удалось открыть подтверждение. Нажми «Проверить письмо», чтобы открыть его самостоятельно.",
      mailbox:"Не удалось прочитать этот ящик. Он мог истечь. Повтори проверку позже.",
      missing:"В этом ящике пока нет письма с подтверждением."
    };
    text=mailIssue(reason) || notices[reason] || notices.missing;
    if (["challenge","missing"].includes(reason)) {
      text+="\nЕсли заявка не отправлена, скопируй адрес и заверши форму на сайте. Когда письмо придёт, нажми «Продолжить по письму».";
    }
    actions.push([{text:"Скопировать адрес",copy_text:{text:box.address}}],
      [{text:"Открыть форму VPN",url:TRIAL}],
      [{text:"Продолжить по письму",callback_data:"resume:"+box.local}],
      [{text:CHECK,callback_data:"check:"+box.local}]);
  }
  actions.push([{text:"Открыть ящик",callback_data:"box:"+box.local}]);
  return sendMessage(id,text+"\n\n"+box.address,{
    protect_content:true,reply_markup:{inline_keyboard:actions}
  });
}

function listMailboxes(state,id,page,now) {
  const user=state.users[id];
  const boxes=[user.box,...(user.history || [])].filter(box=>box?.address && box.ready);
  if(!boxes.length) return message(state,id,user.box?.pending?.expires>now
    ? "Создание ящика ещё в очереди." : "Пока нет готовых ящиков. Создать ящик — /newmail.");
  const size=6;
  const last=Math.ceil(boxes.length/size)-1;
  page=Math.min(page,last);
  const rows=boxes.slice(page*size,(page+1)*size).map(box=>[
    {text:box.address,callback_data:"box:"+box.local}
  ]);
  const nav=[];
  if(page>0) nav.push({text:"Назад",callback_data:"boxes:"+(page-1)});
  if(page<last) nav.push({text:"Дальше",callback_data:"boxes:"+(page+1)});
  if(nav.length) rows.push(nav);
  return message(state,id,"Мои ящики · "+boxes.length+"\nВыбери адрес, чтобы открыть его.",{
    protect_content:true,reply_markup:{inline_keyboard:rows}
  });
}

function requestStatus(user,now,admin) {
  const box=user.box;
  const task=box?.pending;
  if (task?.expires>now) {
    if (task.runningUntil>now) {
      if (!task.autoVpn) return "Обрабатываю почтовый запрос.";
      if (box.vpnPasswordStarted) return "Получаю ссылку в кабинете VPN.";
      if (box.vpnRequested && !task.resume && !box.formState) return "Отправляю первую форму VPN. Жду ответ сайта.";
      return box.vpnRequested ? "Проверяю письмо для этой заявки." : "Готовлю почту и форму VPN.";
    }
    const minutes=Math.max(0,Math.floor((now-(task.queuedAt ?? task.expires-86400000))/60000));
    const wait=minutes ? minutes+" мин." : "меньше минуты.";
    const hint=admin && minutes>=2 ? "\nЧтобы обработать очередь сейчас, выбери Run workflow → requests в https://github.com/sashas2mple/vpnfreeforme/actions/workflows/mail.yml" : "";
    const issue=task.dispatchProblem ? "\nАвтозапуск не подтверждён ("+task.dispatchProblem+")." : "";
    return (task.autoVpn ? "Запрос VPN" : "Почтовый запрос")+" ждёт запуска GitHub Actions "+wait+issue+hint;
  }
  if (box?.problem==="vpn") return box.vpnPasswordStarted
    ? "Проверь личный кабинет. Открой данные ящика через /mail."
    : "Ссылка не получена. Продолжить по письму можно из карточки в /boxes. Новая заявка — /getvpn.";
  if (box?.problem===true) return "Почта не ответила. Повтори /mail для создания или /check для проверки письма.";
  if (user.url) return "Подписка сохранена. Открыть — /new.";
  return "";
}

// A single private update produces at most one response. Only the sender can read or change a link.
export function handle(state, update, now = Date.now(), issuer = null) {
  if (!update || typeof update !== "object") return;
  const cb = update.callback_query;
  const msg = cb ? cb.message : update.message;
  const id = String(msg?.chat?.id);
  if (!Number.isSafeInteger(update.update_id) || msg?.chat?.type !== "private" ||
      !idPattern.test(id) || String((cb || msg)?.from?.id) !== id ||
      state.seen.includes(update.update_id)) return;
  const action=typeof cb?.data==="string" ? cb.data : "";
  const selected=action.match(/^(box|check|resume):([a-f0-9]{18})$/);
  const page=action.match(/^boxes:(\d{1,8})$/);
  if (cb && !selected && !page && !["reissue", "reissue_" + id, "mine", "check_mail"].includes(action)) return;
  const text = cb ? (selected?.[1]==="check" || action==="check_mail" ? CHECK : GET)
    : typeof msg.text==="string" ? msg.text.trim() : "";
  if (!text) return;
  const admin = id === state.admin;
  const reply = (s, extra) => message(state, id, s, extra);
  const remember = () => { state.seen = [...state.seen.slice(-511), update.update_id]; };
  const invite = text.match(/^\/start ([a-f0-9]{32})$/)?.[1];
  if (!state.users[id]) {
    if (invite && state.invites[invite] > now) {
      delete state.invites[invite];
      state.users[id] = {};
    } else {
      if (text === "/start" || invite || text === "/id") {
        remember();
        return reply("Попроси у администратора приглашение. Твой Telegram ID — " + id, {reply_markup:{remove_keyboard:true}});
      }
      return;
    }
  }
  remember();
  const user = state.users[id];
  delete state.mailUsed; // Retire the old lifetime limit, including on previously cleared accounts.
  if (admin) {
    if (text === "/invite" || text === INVITE) {
      for (const [key, expiry] of Object.entries(state.invites)) if (expiry <= now) delete state.invites[key];
      const key = randomToken();
      state.invites[key] = now + 86400000;
      return reply("Одно приглашение на 24 часа. Перешли его одному человеку.\nhttps://t.me/" + state.username + "?start=" + key);
    }
    const usersPage=text.match(/^\/users(?: ([1-9]\d{0,7}))?$/);
    if (usersPage) {
      const entries=Object.entries(state.users);
      const size=36;
      const pages=Math.ceil(entries.length/size);
      const current=Math.min(Number(usersPage[1] || 1),pages);
      const list=entries.slice((current-1)*size,current*size).map(([uid,u])=>{
        const label=(u.label || "").replace(/[\r\n]+/g," ").slice(0,64);
        return uid+(label ? " · "+label : "")+(uid===id ? " (ты)" : "");
      });
      const next=current<pages ? "\n\nСледующая страница — /users "+(current+1) : "";
      return reply("Доступ к боту · "+current+"/"+pages+"\n"+list.join("\n")+next+
        "\n\n/invite — пригласить\n/add ID — добавить\n/remove ID — отключить и удалить данные",{protect_content:true});
    }
    const match = text.match(/^\/(add|remove) ([1-9]\d{0,15})$/);
    if (match) {
      const [, command, target] = match;
      if (target === id) return reply("У тебя уже есть права администратора.");
      if (command === "add") {
        state.users[target] ??= {};
        return reply("Доступ открыт для " + target + ". Попроси отправить /start.");
      }
      delete state.users[target];
      return reply("Доступ закрыт для " + target + ".");
    }
  }
  const sender=(cb || msg).from;
  user.label = String(sender.username ? "@"+sender.username : sender.first_name || "").slice(0,64);
  if (issuer) {
    if (text === "/start" || invite || text === "/help" || text === "/status") {
      return reply("Нажми «Получить VPN», чтобы запустить тест. Ссылка на результат придёт в этот чат. Тест не подключает VPN." +
        (admin ? "\n\n/invite — пригласить участника\n/users — управление доступом" : ""), {
        reply_markup: {keyboard: [[{text: "Получить VPN"}]], resize_keyboard: true, is_persistent: true}
      });
    }
    if (["Получить VPN", GET_VPN, "/getvpn", "/test"].includes(text) || (!user.url && [GET, "/new"].includes(text))) {
      return issuer.request(state, id, now);
    }
  }
  const resumeButton=selected?.[1]==="resume";
  const getVpn=[GET_VPN,"Получить VPN","/getvpn"].includes(text);
  const mine=[GET,"/new","новая"].includes(text);
  // State from the first release stored an address only after successful login.
  if (user.box?.address && user.box.ready===undefined) user.box.ready=true;
  if (page || [BOXES,"/boxes"].includes(text)) return listMailboxes(state,id,Number(page?.[1] || 0),now);
  if (selected?.[1]==="box") {
    const box=[user.box,...(user.history || [])].find(b=>b?.local===selected[2]);
    return box?.ready ? showMailbox(state,id,box) : reply("Этот адрес больше недоступен.");
  }
  if (action==="check_mail" && user.history?.length) return listMailboxes(state,id,0,now);
  const autoVpn=getVpn || resumeButton;
  const create=getVpn || [CREATE,"/newmail"].includes(text);
  const check=[CHECK,"/check"].includes(text);
  if (create || resumeButton || check || [MAIL,"/mail"].includes(text)) {
    let active=user.box;
    const busy=active?.pending?.expires>now || active?.leaseUntil>now;
    if (!create && !resumeButton && !check && active?.ready) return showMailbox(state,id,active);
    if (busy) {
      if (now-user.mailTime<3000) return;
      user.mailTime=now;
      return reply(active.pending?.autoVpn ? "Запрос VPN уже в очереди. Дождись ответа в этом чате." :
        "Почтовый запрос уже в очереди. Дождись ответа, затем можно создать ещё один ящик.");
    }
    // A fresh request never selects a previous mailbox, even after an interrupted trial.
    const target=(resumeButton || check) && selected?.[2];
    if (resumeButton) {
      const previous=[active,...(user.history || [])].find(box=>box?.local===target);
      if ((!previous?.vpnRequested && !previous?.manualTrial) || !previous.ready || previous.vpnIssued) return reply("Эта заявка больше недоступна.");
      if (previous.vpnPasswordStarted) return vpnRecovery(id,previous,"account");
      if (previous.manualTrial) {
        previous.vpnRequested=true;
        delete previous.manualTrial;
      }
    }
    if (target && target!==active?.local) {
      const index=user.history?.findIndex(b=>b.local===target) ?? -1;
      if (index<0) return reply("Этот адрес больше недоступен.");
      // Keep the queue's active box consistent with the button on the original message.
      const [requested]=user.history.splice(index,1);
      if(active?.ready) user.history.unshift(active);
      active=user.box=requested;
    }
    if (check && !user.box?.ready) return reply("Создай ящик через /newmail или открой сохранённый в /boxes.");
    if (create || !user.box) {
      if (active?.ready) (user.history ??= []).unshift(active);
      user.box={local:randomToken().slice(0,18),password:password(),sitePassword:password()};
    }
    user.mailTime=now;
    user.box.leaseUntil=now+20000;
    user.box.lease=randomToken();
    return {mail:structuredClone(user.box),check,autoVpn,resume:resumeButton,id};
  }
  if (text === "/forget") {
    delete user.box;
    delete user.history;
    delete user.mailTime;
    delete user.demo;
    delete user.url;
    delete user.last;
    return reply("Ссылку и данные всех ящиков удалил из бота. Сообщения в Telegram можно удалить отдельно.");
  }
  if (text===GENERATE || text==="/password") {
    const value=password();
    return reply("Случайный пароль\n<code>"+value+"</code>\n\nСохрани его в менеджере паролей и удали сообщение.",{
      parse_mode:"HTML",protect_content:true,
      reply_markup:{inline_keyboard:[[{text:"Скопировать пароль",copy_text:{text:value}}]]}
    });
  }
  if (["/start","/help","/status","/test"].includes(text) || invite) {
    const status=requestStatus(user,now,admin);
    if (text==="/status") {
      const form=user.box?.formState;
      const labels={sent:"письмо отправлено по сообщению сайта",challenge:"нужна ручная проверка",
        rejected:"ошибка формы",no_request:"запрос не обнаружен",no_response:"нет ответа",
        unknown:"отправка письма не подтверждена",network:"соединение прервано"};
      const http=user.box?.formHTTP ? " · HTTP "+user.box.formHTTP : "";
      return reply((status || "Активных запросов нет.")+(form ? "\nПервая форма"+http+" — "+labels[form]+"." : ""));
    }
    if (text==="/help") return reply(help+(admin ? "\n\n/invite — пригласить участника\n/users — управление доступом" : ""));
    return reply((status ? status+"\n\n" : "")+how);
  }
  const url = subscription(text);
  if (url) {
    // A link sent by the user takes precedence over any unfinished background request.
    if (user.box?.pending?.autoVpn) releaseTask(user.box);
    user.url = url;
    delete user.last;
    return reply("Сохранил твою ссылку. Открыть её можно через /new.", {protect_content:true});
  }
  if (mine && subscription(user.url)) {
    if (user.last && now - user.last < 5000) return;
    user.last = now;
    return subscriptionMessage(id,user.url);
  }
  if (mine || [HELP, "/setup"].includes(text)) return reply("Пришли свою ссылку подписки, чтобы сохранить её и открыть в Happ.",links);
  if (/^(https?:|happ:)/i.test(text)) return reply("Пришли ссылку подписки из кабинета на https://s.powernord.pro/… или https://s.powerhost.pro/… Ссылку из письма открывай самостоятельно.", links);
}

export function releaseTask(box) {
  delete box.pending;
  delete box.lease;
  delete box.leaseUntil;
}

const providerHosts = new Set(["power-vp.pro","power-vps.pro","power-vpn.ru","lk.power-vp.pro",
  "lk.power-vps.pro","power-app.io","lk.power-app.io"]);
export function providerPage(u) {
  return u.protocol==="https:" && !u.username && !u.password && !u.port && providerHosts.has(u.hostname);
}

const mailIssues={
  sender:"Адрес отправителя не входит в список разрешённых отправителей VPN.",
  empty:"Почтовый сервис пока не отдал текст письма. Повтори проверку позже.",
  unrecognized:"В письме не нашёл кнопку или ссылку подтверждения.",
  host:"Кнопка подтверждения ведёт на домен вне списка VPN. Ссылку не открывал.",
  scheme:"В кнопке письма нет полного адреса с HTTPS. Переход не выполнялся.",
  malformed:"Не удалось прочитать адрес кнопки из-за его формата или кодировки.",
  length:"Адрес подтверждения длиннее 2048 символов. Переход не выполнялся.",
  destination:"В ссылке указан переход за пределы разрешённых страниц VPN или вложенный адрес. Переход не выполнялся.",
  unrelated:"Ссылка ведёт на оплату, выход, отписку или файл. Она не подходит для подтверждения.",
  ambiguous:"В письме несколько разных ссылок подтверждения. Не могу безопасно выбрать одну."
};
export function mailIssue(reason) {
  return Object.hasOwn(mailIssues,reason) ? mailIssues[reason] : "";
}

function decodeMailEntities(text) {
  const codes={amp:"&",quot:'"',apos:"'",lt:"<",gt:">",nbsp:" ",colon:":",sol:"/",equals:"="};
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|colon|sol|equals|#\d{1,7}|#x[\da-f]{1,6});/gi,(all,key)=>{
    if (key[0]!=="#") return codes[key.toLowerCase()];
    const n=Number(key.slice(1).replace(/^x/i,"0x"));
    return n>0 && n<=0x10ffff ? String.fromCodePoint(n) : all;
  });
}

function mailBody(value) {
  if (typeof value!=="string") return "";
  // Handle providers passing through quoted-printable HTML without decoding.
  if (/\bhref=3D/i.test(value)) {
    value=value.replace(/=\r?\n/g,"").replace(/(?:=[0-9a-f]{2})+/gi,chunk=>{
      try {return decodeURIComponent(chunk.replaceAll("=","%"))} catch {return chunk}
    });
  }
  return value;
}

const actionLabel=/подтверд|активир|получить\s+(?:тест|доступ)|задать\s+пароль|verify|confirm|activate/i;
const actionPath=/confirm|verify|activate|magic|\/trial\/|set[-_]?password/i;
const returnParam=/^(?:redirect(?:[-_]?(?:to|ur[li]))?|return(?:[-_]?(?:to|ur[li]))?|next|continue|backurl)$/i;

// Validate a return destination separately. Never change a signed confirmation URL
// and never follow the return parameter as the confirmation itself.
function allowedReturn(value,origin) {
  if (!/^(?:\/(?!\/)|https:\/\/)/i.test(value) || /[%\\\s?#@]/.test(value)) return false;
  const target=new URL(value,origin);
  return providerPage(target) && /^\/(?:(?:my|account|cabinet|dashboard)\/?)?$/i.test(target.pathname);
}

function confirmationProblem(u) {
  if (!providerPage(u)) return "host";
  // The provider's browser app owns the fragment. Keep it intact, including
  // opaque tokens, encoded characters and client-side routes.
  const requestURL=u.href.split("#",1)[0];
  if (requestURL.length>2048) return "length";
  const path=decodeURIComponent(u.pathname);
  if (/[\u0000-\u001f\u007f\\]/.test(decodeURIComponent(requestURL))) return "malformed";
  if (/unsubscribe|logout|\/(?:pay|order|delete)(?:\/|$)|\.(?:png|jpg|svg|gif)$/i.test(path)) return "unrelated";
  if (/redirect|return[_-]?url|\/\/|%2f|%5c/i.test(path)) return "destination";
  let hasReturn=false;
  for (const [name,value] of u.searchParams) {
    if (returnParam.test(name)) {
      if (hasReturn || !allowedReturn(value,u.origin)) return "destination";
      hasReturn=true;
      continue;
    }
    if (/unsubscribe|logout/i.test(name)) return "unrelated";
    if (/redirect|return[_-]?url|\/\/|%(?:25|2f|5c)/i.test(name) ||
        /\/\/|%(?:25|2f|5c)|^(?:[a-z][\w+.-]*):|(?:^|[?&])(?:redirect|return[_-]?url)=/i.test(value)) return "destination";
    if (/^(?:action|mode)$/i.test(name) && /unsubscribe|logout|delete|order|pay/i.test(value)) return "unrelated";
  }
}

export function inspectConfirmation(msg) {
  const from=typeof msg?.from==="string" ? msg.from : msg?.from?.address;
  const rawSender=typeof from==="string" ? from.trim() : "";
  const sender=rawSender.match(/^[^<>,@]*<([^<>]+)>$/)?.[1] ?? rawSender;
  if (!/^[^\s@<>]+@(?:[a-z0-9-]+\.)*(?:power-vp\.pro|power-vps\.pro|power-vpn\.ru|powerhost\.pro|power-app\.io|powernord\.pro)$/i.test(sender)) return {reason:"sender"};
  const html=[msg.html].flat().map(mailBody).join("\n");
  const text=mailBody(msg.text);
  if (!html.trim() && !text.trim()) return {reason:"empty"};
  const visible=html.replace(/<[^>]*>/g," ");
  const context=decodeMailEntities([msg.subject,text,visible].join(" "));
  const candidates=new Set();
  const buttonBases=new Set();
  let reason="unrecognized",buttonIssue=false;
  function consider(raw,button=false,plain=false) {
    function reject(issue) {
      if (!buttonIssue) reason=issue;
      if (button) buttonIssue=true;
    }
    const value=decodeMailEntities(raw).trim();
    if (!/^https:\/\//i.test(value)) return button && reject("scheme");
    if (/[\s\\\u0000-\u001f]/.test(value)) return reject("malformed");
    try {
      const u=new URL(value);
      const action=actionPath.test(u.pathname+u.hash) ||
        [...u.searchParams].some(([name,v])=>actionPath.test(name) || (/^(action|mode)$/i.test(name) && actionPath.test(v)));
      const key=[...u.searchParams].some(([k,v])=>/^(?:token|confirm_code|verify_code|activation_key|code|key)$/i.test(k) && v);
      const hashCopy=plain && u.hash && (!buttonBases.size || buttonBases.has(u.href.split("#",1)[0]));
      if (!button && !action && !((key || hashCopy) && actionLabel.test(context))) return;
      if (!button && !actionLabel.test(context) && !/confirm|verify|activate/i.test(u.pathname+u.search)) return;
      const issue=confirmationProblem(u);
      if (issue) return reject(issue);
      if (!action && !key && !u.hash && (!button || (u.pathname==="/" && !u.search))) return;
      if (button && u.hash) buttonBases.add(u.href.split("#",1)[0]);
      candidates.add(u.href);
    } catch {if (button) reject("malformed")}
  }
  // Match a button to its own href. Keep distinct URLs ambiguous even across text and HTML.
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href=match[1].match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!href) continue;
    const label=decodeMailEntities(match[2].replace(/<[^>]*>/g," ")).replace(/\s+/g," ").trim();
    consider(href[1]??href[2]??href[3],actionLabel.test(label));
  }
  for (const item of (text+"\n"+visible).match(/https:\/\/[^\s"'<>]+/gi) || []) {
    consider(item.replace(/[.,);»\]]+$/,""),false,true);
  }
  if (buttonIssue) return {reason};
  // A plain-text copy can omit the fragment from the HTML button.
  // Never choose between two different complete confirmation links.
  for (const base of buttonBases) candidates.delete(base);
  if (candidates.size===1) return {link:[...candidates][0]};
  return {reason:candidates.size>1 ? "ambiguous" : reason};
}

export function confirmation(msg) {
  return inspectConfirmation(msg).link;
}

// Saved mailboxes from before provider selection always belong to Mail.tm.
export const mailProviders = Object.freeze(["mail.tm","duckmail.sbs"]);
export function mailOrigin(provider="mail.tm") {
  if (!mailProviders.includes(provider)) throw Error("Unknown mailbox provider");
  return "https://api."+provider;
}

const mailAPI = async (provider,path,body,token,signal) => {
  const origin=mailOrigin(provider);
  const timeout=AbortSignal.timeout(6000);
  const collection=provider==="mail.tm" && ["domains","messages"].includes(path);
  let res;
  try {
    res=await fetch(origin+"/"+path, {
      method:body?"POST":"GET",
      headers:{"User-Agent":"vpnfreeforme/1.0 (+https://github.com/sashas2mple/vpnfreeforme)",
        Accept:collection ? "application/ld+json" : "application/json",
        ...(body && {"Content-Type":"application/json"}),...(token && {Authorization:"Bearer "+token})},
      ...(body && {body:JSON.stringify(body)}),redirect:"manual",
      signal:signal ? AbortSignal.any([signal,timeout]) : timeout
    });
    if(path==="accounts" && res.status===422) return; // Only successful login proves ownership.
    if(!res.ok) throw Error("Mail unavailable");
    return await res.json();
  } catch (err) {
    const status=res?.status;
    const reason=timeout.aborted ? "timeout" : res?.ok ? "invalid response" : status ? "HTTP "+status : "network";
    // Never include a message ID, credentials, response body, or raw fetch error.
    throw Object.assign(Error("Mail unavailable"),{status,mailFailure:provider+" "+path.split("/")[0]+" "+reason});
  }
};
function mailItems(data) {
  const items=data?.["hydra:member"] ?? data?.member ?? data;
  if (!Array.isArray(items)) throw Error("Unexpected mail response");
  return items;
}
export async function availableDomains(provider,signal) {
  const domains=mailItems(await mailAPI(provider,"domains",null,null,signal));
  return domains.filter(d=>d && !d.isPrivate && typeof d.domain==="string" &&
    /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(d.domain) &&
    (provider==="mail.tm" ? d.isActive===true : d.isVerified===true && d.ownerId==null && d.isActive!==false)
  ).map(d=>d.domain);
}

async function chooseMailbox(signal) {
  // Only public metadata is queried before selecting a provider. Never switch after reservation.
  for (const provider of mailProviders) {
    signal?.throwIfAborted();
    try {
      const [domain]=await availableDomains(provider,signal);
      if (domain) return {provider,domain};
      console.warn(provider+" domains: no public domains");
    } catch(err) {
      signal?.throwIfAborted();
      console.warn(err.mailFailure || provider+" domains: invalid response");
    }
  }
  throw Object.assign(Error("Mail unavailable"),{mailFailure:"no available domains"});
}

// Both flows persist the address before POST /accounts and retry only that address.
export async function openMailbox(mail,reserve,signal) {
  let address=mail.address;
  let provider=mail.provider ?? "mail.tm";
  if (!address) {
    const choice=await chooseMailbox(signal);
    provider=choice.provider;
    address=await reserve(mail.local+"@"+choice.domain,provider);
    if (!address) return;
  }
  const credentials={address,password:mail.password};
  const login=async()=> (await mailAPI(provider,"token",credentials,null,signal)).token;
  let token;
  if (mail.address) {
    try { token=await login() }
    catch (err) {
      if (mail.ready || err.status!==401) throw err;
    }
  }
  if (!token && !mail.ready) {
    await mailAPI(provider,"accounts",credentials,null,signal);
    token=await login();
  }
  if (typeof token!=="string" || !token) throw Error("Login failed");
  return {token,address,provider};
}

export async function findConfirmation({provider,token},signal,seen=new Set(),report={}) {
  const inbox=mailItems(await mailAPI(provider,"messages",null,token,signal));
  for(const item of inbox.slice(0,10)){
    if (typeof item?.id!=="string" || !/^[a-z0-9_-]{1,150}$/i.test(item.id) || seen.has(item.id)) continue;
    const detail=await mailAPI(provider,"messages/"+item.id,null,token,signal);
    const {link,reason}=inspectConfirmation({...detail,from:detail?.from ?? item.from,subject:detail?.subject ?? item.subject});
    if(link) return link;
    // A mailbox can expose the envelope before the body is available.
    if (reason!=="empty") seen.add(item.id);
    if (!report.reason || report.reason==="sender" || report.reason==="empty") report.reason=reason;
  }
}

export async function mailReply({mail,check,id},store) {
  // Only the holder of the current lease can publish a result or write credentials.
  const commit = (render,release=true)=>store(state=>{
    const box=state.users[id]?.box;
    if (!box || box.local!==mail.local || !mail.lease || box.lease!==mail.lease) return {};
    if (release) releaseTask(box);
    return {value:render(state,box)};
  });
  try {
    const opened=await openMailbox(mail,(address,provider)=>commit((state,box)=>{
      if (box.address && (box.address!==address || (box.provider ?? "mail.tm")!==provider)) return;
      box.ready=false;
      box.address=address;
      box.provider=provider;
      return box.address;
    },false));
    if (!opened) return;
    if (!check) return commit((state,box)=>{
      box.ready=true;
      box.lastShown=state.users[id].mailTime;
      return showMailbox(state,id,box);
    });
    const report={};
    const link=await findConfirmation(opened,undefined,new Set(),report);
    return commit((state,box)=>{
      box.ready=true;
      if(link) return message(state,id,
        "Письмо пришло. Открой подтверждение, затем скопируй из кабинета ссылку подписки и отправь сюда. Пароль присылать не нужно.",
        {protect_content:true,reply_markup:{inline_keyboard:[[{text:"Подтвердить и получить тест",url:link}]]}});
      return message(state,id,mailIssue(report.reason) || "Письма с подтверждением пока нет. Повтори /check через минуту.");
    });
  } catch (err) {
    if (err.mailFailure) console.warn(err.mailFailure);
    return commit((state,box)=>{ box.problem=true; return null; });
  }
}
