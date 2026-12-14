export const SITE = "https://vpnfreeforme-bot.botanicalbracelet8.chatgpt.site";
export const TRIAL = "https://power-vp.pro/free-trial/";
export const ACCOUNT = "https://power-vp.pro/my/";
const GET = "🔑 Моя ссылка";
const MAIL = "Временная почта";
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
  const keyboard = [[{text: state.users[id]?.url ? GET : MAIL}]];

  return {
    method: "sendMessage", chat_id: id, text, link_preview_options: {is_disabled: true},
    reply_markup: {keyboard, resize_keyboard: true, is_persistent: true}, ...extra
  };
}

const how = "Нажми «Временная почта». Я создам один ящик для твоего Telegram ID и сгенерирую пароль. Повторное нажатие покажет тот же адрес.\n\nДля оформления VPN открой POWER.VPN, укажи этот адрес и нажми «Проверить письмо» здесь. Если подписка уже есть, пришли её ссылку в этот чат.";
const links = {reply_markup: {inline_keyboard: [
  [{text:"Открыть POWER.VPN", url: TRIAL}, {text:"Личный кабинет", url: ACCOUNT}]
]}};
const spent = "Ящик для этого Telegram ID уже выдавался. Создать второй нельзя.";
export function announcement(state, id) {
  return message(state, id, "Автоматическая рассылка отключена. Через /start можно получить один временный почтовый ящик или открыть сохранённую подписку.");
}

function rememberMailbox(state,id) {
  if (state.users[id]?.box) (state.mailUsed ??= {})[id] = true;
}

function showMailbox(state,id,box) {
  return message(state,id,
    "Твой временный адрес Mail.tm\n<code>"+box.address+"</code>\n\n"+
    "Пароль для сайта, если понадобится\n<code>"+box.sitePassword+"</code>\n\n"+
    "Открой POWER.VPN, укажи адрес и вернись сюда за письмом. Повторно получить другой ящик нельзя. Для платной подписки используй постоянную почту.\nhttps://mail.tm/",
    {protect_content:true,parse_mode:"HTML",reply_markup:{inline_keyboard:[
      [{text:"Скопировать адрес",copy_text:{text:box.address}}],
      [{text:"Открыть POWER.VPN",url:TRIAL}],
      [{text:CHECK,callback_data:"check_mail"}]
    ]}});
}

// A single private update produces at most one response. Only the sender can read or change a link.
export function handle(state, update, now = Date.now(), issuer = null) {
  const cb = update.callback_query;
  const msg = cb ? cb.message : update.message;
  const id = String(msg?.chat?.id);
  if (!Number.isSafeInteger(update.update_id) || msg?.chat?.type !== "private" ||
      !idPattern.test(id) || String((cb || msg)?.from?.id) !== id ||
      state.seen.includes(update.update_id)) return;
  if (cb && !["reissue", "reissue_" + id, "mine", "check_mail"].includes(cb.data)) return;
  const text = cb ? (cb.data==="check_mail" ? CHECK : GET) : (msg.text || "").trim();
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
  rememberMailbox(state,id);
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
      rememberMailbox(state,target);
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
  const mine = [GET,"Получить VPN","/new","новая"].includes(text);
  if (text === MAIL || text === "/mail" || text === CHECK || text === "/check" || (mine && !user.url)) {
    const check = text === CHECK || text === "/check";
    if (!user.box) {
      if (state.mailUsed?.[id]) return reply(spent);
      if (check) return reply("Сначала нажми «Временная почта».");
      if (user.url) return reply("Ссылка уже сохранена. Нажми «🔑 Моя ссылка».");
      user.box = {local: randomToken().slice(0,18), password:password(), sitePassword:password()};
      rememberMailbox(state,id);
    }
    const box = user.box;
    // Legacy records stored the address only after successful authentication.
    if (box.address && box.ready === undefined) box.ready=true;
    if (box.ready && !check) {
      if (box.lastShown && now-box.lastShown < 3000) return;
      box.lastShown = now;
      return showMailbox(state,id,box);
    }
    if (box.pending?.expires>now && now-user.mailTime>10000) {
      user.mailTime=now;
      return reply("Запрос уже в очереди. Когда он будет обработан, я отвечу здесь.");
    }
    if (box.leaseUntil > now || (user.mailTime && now-user.mailTime < 3000)) return;
    user.mailTime = now;
    box.leaseUntil = now+20000;
    box.lease = randomToken();
    return {mail:structuredClone(box),check,id};
  }
  if (text === "/forget") {
    delete user.box;
    delete user.demo;
    delete user.url;
    return reply("Данные удалены из бота. Лимит одного ящика сохраняется. Сообщения в чате можно удалить отдельно.");
  }
  if (text === "/password") return reply("Случайный пароль для сайта. Сохрани его в менеджере паролей и удали сообщение.\n\n<code>" + password() + "</code>", {parse_mode:"HTML", protect_content:true});
  if (["/start","/help","/status","/test"].includes(text) || invite) {
    const prompt = user.box?.problem ? "Сервис почты не ответил. Повтори запрос, адрес останется прежним." :
      user.box?.pending?.expires>now ? "Запрос ожидает обработки. Я отвечу в этом чате." :
      user.url ? "Нажми «🔑 Моя ссылка», чтобы получить сохранённую подписку." :
      user.box ? "Нажми «Временная почта», чтобы открыть свой ящик. Проверить письмо можно командой /check." :
      state.mailUsed?.[id] ? spent : how;
    return reply(prompt + (admin ? "\n\n/invite — пригласить участника\n/users — управление доступом" : ""));
  }
  const url = subscription(text);
  if (url) {
    user.url = url;
    delete user.box;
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
  if ([HELP, "/setup"].includes(text)) return reply(how, links);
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
