export const SITE = "https://vpnfreeforme-bot.botanicalbracelet8.chatgpt.site";
export const TRIAL = "https://power-vp.pro/free-trial/";
export const ACCOUNT = "https://power-vp.pro/my/";
const GET = "🔑 Моя ссылка";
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
  // Rejection sampling over 64 symbols. No Math.random and no stored passwords.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  while (true) {
    const s = Array.from(bytes(24), x => alphabet[x % 64]).join("");
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /[0-9]/.test(s) && /[-_]/.test(s)) return s;
  }
}

export function init(ids, username) {
  const [admin] = ids;
  if (!admin || !ids.every(x => idPattern.test(x)) || !/^\w+$/.test(username)) throw Error("Invalid configuration");
  return {admin, username, users: Object.fromEntries(ids.map(id => [id, {}])), invites: {}, seen: [], notices: {}};
}

export function subscription(text) {
  // Never treat a confirmation URL or an account sign-in link as a subscription.
  const raw = text.replace(/^happ:\/\/add\//i, "");
  if (!/^https:\/\/s\.powerhost\.pro\/[A-Za-z0-9_-]{8,128}\/?$/.test(raw)) return null;
  return raw;
}

export function message(state, id, text, extra = {}) {
  const keyboard = [[{text: CREATE},{text: BOXES}],[{text: GENERATE}]];
  if (state.users[id]?.url) keyboard.push([{text:GET}]);

  return {
    method: "sendMessage", chat_id: id, text, link_preview_options: {is_disabled: true},
    reply_markup: {keyboard, resize_keyboard: true, is_persistent: true}, ...extra
  };
}

const how = "«Новая почта» создаёт отдельный временный ящик и предлагает пароль для сайта. «Мои ящики» открывает твои адреса.\n\n«Случайный пароль» сразу выдаёт новый пароль. Он не меняет данные ящиков.";
const links = {reply_markup: {inline_keyboard: [
  [{text:"Открыть POWER.VPN", url: TRIAL}, {text:"Личный кабинет", url: ACCOUNT}]
]}};
export function announcement(state, id) {
  return message(state, id, "Рассылки по таймеру отключены. Отправь /start, чтобы открыть меню.");
}

function showMailbox(state,id,box) {
  return message(state,id,
    "Твоя временная почта\n<code>"+box.address+"</code>\n\n"+
    "Случайный пароль для сайта\n<code>"+box.sitePassword+"</code>\n\n"+
    "Для важных аккаунтов используй постоянную почту. Сервис временной почты — https://mail.tm/",
    {protect_content:true,parse_mode:"HTML",reply_markup:{inline_keyboard:[
      [{text:"Скопировать адрес",copy_text:{text:box.address}}],
      [{text:"Скопировать пароль",copy_text:{text:box.sitePassword}}],
      [{text:CHECK,callback_data:"check:"+box.local}]
    ]}});
}

function listMailboxes(state,id,page) {
  const user=state.users[id];
  const boxes=[user.box,...(user.history || [])].filter(box=>box?.address && box.ready);
  if(!boxes.length) return message(state,id,user.box?.pending
    ? "Создание ящика ещё в очереди." : "Пока нет готовых ящиков. Нажми «Новая почта».");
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

// A single private update produces at most one response. Only the sender can read or change a link.
export function handle(state, update, now = Date.now(), issuer = null) {
  const cb = update.callback_query;
  const msg = cb ? cb.message : update.message;
  const id = String(msg?.chat?.id);
  if (!Number.isSafeInteger(update.update_id) || msg?.chat?.type !== "private" ||
      !idPattern.test(id) || String((cb || msg)?.from?.id) !== id ||
      state.seen.includes(update.update_id)) return;
  const action=cb?.data || "";
  const selected=action.match(/^(box|check):([a-f0-9]{18})$/);
  const page=action.match(/^boxes:(\d{1,8})$/);
  if (cb && !selected && !page && !["reissue", "reissue_" + id, "mine", "check_mail"].includes(action)) return;
  const text = cb ? (selected?.[1]==="check" || action==="check_mail" ? CHECK : GET) : (msg.text || "").trim();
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
    if (text === "/users") {
      const list = Object.entries(state.users).map(([uid, u]) => uid + (u.label ? " · " + u.label : "") + (uid === id ? " (ты)" : ""));
      return reply("Доступ к боту\n" + list.join("\n").slice(0,3400) + "\n\n/invite — пригласить\n/add ID — добавить\n/remove ID — отключить и удалить ссылку");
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
  user.label = ((cb || msg).from.username ? "@" + (cb || msg).from.username : (cb || msg).from.first_name || "").slice(0,64);
  if (issuer) {
    if (text === "/start" || invite || text === "/help" || text === "/status") {
      return reply("Нажми «Получить VPN», чтобы запустить тест. Ссылка на результат придёт в этот чат. Тест не подключает VPN." +
        (admin ? "\n\n/invite — пригласить участника\n/users — управление доступом" : ""), {
        reply_markup: {keyboard: [[{text: "Получить VPN"}]], resize_keyboard: true, is_persistent: true}
      });
    }
    if (["Получить VPN", "/test"].includes(text) || (!user.url && [GET, "/new"].includes(text))) {
      return issuer.request(state, id, now);
    }
  }
  const mine=[GET,"Получить VPN","/new","новая"].includes(text);
  // State from the first release stored an address only after successful login.
  if (user.box?.address && user.box.ready===undefined) user.box.ready=true;
  if (page || [BOXES,"/boxes"].includes(text)) return listMailboxes(state,id,Number(page?.[1] || 0));
  if (selected?.[1]==="box") {
    const box=[user.box,...(user.history || [])].find(b=>b?.local===selected[2]);
    return box?.ready ? showMailbox(state,id,box) : reply("Этот адрес больше недоступен.");
  }
  if (action==="check_mail" && user.history?.length) return listMailboxes(state,id,0);
  const create=[CREATE,"/newmail"].includes(text);
  const check=[CHECK,"/check"].includes(text);
  if (create || check || [MAIL,"/mail"].includes(text)) {
    const active=user.box;
    const busy=active?.pending?.expires>now || active?.leaseUntil>now;
    if (!create && !check && active?.ready) return showMailbox(state,id,active);
    if (busy) {
      if (now-user.mailTime<3000) return;
      user.mailTime=now;
      return reply("Почтовый запрос уже в очереди. Дождись ответа, затем можно создать ещё один ящик.");
    }
    if (check && selected && selected[2]!==active?.local) {
      const index=user.history?.findIndex(b=>b.local===selected[2]) ?? -1;
      if (index<0) return reply("Этот адрес больше недоступен.");
      // Keep the queue's active box consistent with the button on the original message.
      const [requested]=user.history.splice(index,1);
      if(active?.ready) user.history.unshift(active);
      user.box=requested;
    }
    if (check && !user.box?.ready) return reply("Сначала создай ящик или открой один из «Моих ящиков».");
    if (create || !user.box) {
      if (active?.ready) (user.history ??= []).unshift(active);
      user.box={local:randomToken().slice(0,18),password:password(),sitePassword:password()};
    }
    user.mailTime=now;
    user.box.leaseUntil=now+20000;
    user.box.lease=randomToken();
    return {mail:structuredClone(user.box),check,id};
  }
  if (text === "/forget") {
    delete user.box;
    delete user.history;
    delete user.mailTime;
    delete user.demo;
    delete user.url;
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
    const status=user.box?.problem ? "Почта не ответила. Повтори /mail для создания или /check для проверки письма.\n\n" :
      user.box?.pending?.expires>now ? "Почтовый запрос ещё в очереди.\n\n" : "";
    return reply(status+how+(admin ? "\n\n/invite — пригласить участника\n/users — управление доступом" : ""));
  }
  const url = subscription(text);
  if (url) {
    user.url = url;
    delete user.last;
    return reply("Сохранил твою ссылку. Нажми «🔑 Моя ссылка», чтобы получить её.", {protect_content:true});
  }
  if (mine && user.url) {
    if (user.last && now - user.last < 5000) return;
    user.last = now;
    return reply("Твоя ссылка подписки\n<code>" + user.url + "</code>\n\nНажми «Добавить в Happ» или скопируй ссылку в приложение.", {
      parse_mode:"HTML", protect_content:true, reply_markup:{inline_keyboard:[
        [{text:"Добавить в Happ",url:SITE+"/happ/#"+user.url.split("/")[3]}],
        [{text:"Скопировать ссылку",copy_text:{text:user.url}}],
        [{text:"Страница подписки",url:user.url}]
      ]}
    });
  }
  if (mine || [HELP, "/setup"].includes(text)) return reply("Пришли свою ссылку подписки, чтобы сохранить её и открыть в Happ.",links);
  if (/^(https?:|happ:)/i.test(text)) return reply("Нужна ссылка подписки вида https://s.powerhost.pro/… из кабинета. Ссылку из письма открывай самостоятельно.", links);
}

export function confirmation(msg) {
  const sender = msg.from?.address || "";
  if (!/@(?:[a-z0-9-]+\.)*(?:power-vp\.pro|power-vps\.pro|power-vpn\.ru|powerhost\.pro)$/i.test(sender)) return;
  const body = [msg.text,...[msg.html].flat()].join("\n").replaceAll("&amp;","&");
  if (!/подтверд|активир|verify|confirm/i.test(body)) return;
  const candidates = new Set();
  for (const item of body.match(/https:\/\/[^\s"'<>]+/g) || []) {
    try {
      const u = new URL(item.replace(/[.,);]+$/,""));
      if (u.username || u.password || u.port || u.hash || u.href.length>1000) continue;
      if (!["power-vp.pro","power-vps.pro","power-vpn.ru","lk.power-vp.pro","lk.power-vps.pro"].includes(u.hostname)) continue;
      if (!/confirm|verify|activate|token=|magic|\/trial\//i.test(u.pathname + u.search)) continue;
      if (/redirect|return_url|unsubscribe|\.png|\.jpg|\.svg/i.test(u.href)) continue;
      candidates.add(u.href);
    } catch {}
  }
  if (candidates.size === 1) return [...candidates][0];
}

const mailAPI = async (path, body, token) => {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),6000);
  let res;
  try {
    res = await fetch("https://api.mail.tm/"+path, {
      method:body?"POST":"GET",
      headers:{"User-Agent":"vpnfreeforme/1.0 (+https://github.com/sashas2mple/vpnfreeforme)",Accept:["domains","messages"].includes(path) ? "application/ld+json" : "application/json",...(body && {"Content-Type":"application/json"}),...(token && {Authorization:"Bearer "+token})},
      ...(body && {body:JSON.stringify(body)}),redirect:"manual",signal:controller.signal
    });
  } finally { clearTimeout(timer) }
  if(!res.ok && !(path==="accounts" && res.status===422)) {
    throw Object.assign(Error("Mail unavailable"),{status:res.status});
  }
  return res.json();
};
export async function mailDomain() {
  const data=await mailAPI("domains");
  const domains=data["hydra:member"] ?? data.member ?? data;
  if (!Array.isArray(domains)) throw Error("Unexpected mail response");
  const domain=domains.find(x=>x.isActive && !x.isPrivate)?.domain;
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) throw Error("No mail domain");
  return domain;
}

export async function mailReply({mail,check,id},store) {
  // Only the holder of the current lease can publish a result or write credentials.
  const commit = (render,release=true)=>store(state=>{
    const box=state.users[id]?.box;
    if (!box || box.local!==mail.local || !mail.lease || box.lease!==mail.lease) return {};
    if (release) {
      delete box.lease;
      delete box.leaseUntil;
    }
    return {value:render(state,box)};
  });
  try {
    let fresh = false;
    if (!mail.address) {
      const domain=await mailDomain();
      // Persist the exact address before the first external write. A retry never rotates domains.
      mail.address=await commit((state,box)=>{
        box.ready=false;
        box.address ??= box.local+"@"+domain;
        return box.address;
      },false);
      if (!mail.address) return;
      fresh = true;
    }
    const credentials={address:mail.address,password:mail.password};
    const login=async()=> (await mailAPI("token",credentials)).token;
    let token;
    if (!fresh) {
      try { token=await login() }
      catch (err) {
        // An ambiguous failure may have occurred before or after POST /accounts.
        // Re-submit only if an unconfirmed account fails authentication and only for the same address.
        if (mail.ready || err.status!==401) throw err;
      }
    }
    if (!token && !mail.ready) {
      await mailAPI("accounts",credentials);
      token=await login();
    }
    if (!token) throw Error("Login failed");
    if (!check) return commit((state,box)=>{
      box.ready=true;
      box.lastShown=state.users[id].mailTime;
      return showMailbox(state,id,box);
    });
    const inbox=(await mailAPI("messages",null,token))["hydra:member"];
    for(const item of inbox.slice(0,3)){
      if (!/^[a-z0-9-]+$/i.test(item.id)) continue;
      const link=confirmation(await mailAPI("messages/"+item.id,null,token));
      if(link) return commit((state,box)=>{
        box.ready=true;
        return message(state,id,
          "Письмо пришло. Открой подтверждение, затем скопируй из кабинета ссылку подписки и отправь сюда. Пароль присылать не нужно.",
          {protect_content:true,reply_markup:{inline_keyboard:[[{text:"Подтвердить и получить тест",url:link}]]}});
      });
    }
    return commit((state,box)=>{
      box.ready=true;
      return message(state,id,"Письма с подтверждением пока нет. Повтори /check через минуту.");
    });
  } catch {
    return commit((state,box)=>{ box.problem=true; return null; });
  }
}
