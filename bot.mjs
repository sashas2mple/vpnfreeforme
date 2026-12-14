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
  const keyboard = [[{text: "Получить VPN"}]];

  return {
    method: "sendMessage", chat_id: id, text, link_preview_options: {is_disabled: true},
    reply_markup: {keyboard, resize_keyboard: true, is_persistent: true}, ...extra
  };
}

const how = "1. Открой POWER.VPN, нажми «Получить тест бесплатно» и укажи свой e-mail. Чтобы получить временный адрес, нажми «Временная почта» в боте. Тест выдают один раз на человека.\n" +
  "2. Нажми «Подтвердить и получить тест» в письме. Для временного адреса нажми «Проверить письмо». Если кабинет попросит придумать пароль, команда /password создаст случайный.\n" +
  "3. В кабинете скопируй ссылку подписки и отправь её сюда отдельным сообщением. Я сохраню её для кнопки «Моя ссылка».\n\n" +
  "Если подписка уже есть, начни с шага 3. Не пересылай письмо, код входа или пароль.";
const links = {reply_markup: {inline_keyboard: [
  [{text:"Получить тест", url: TRIAL}, {text:"Личный кабинет", url: ACCOUNT}]
]}};
export function announcement(state, id) {
  return message(state, id, "VPN теперь по кнопке. Автоматической рассылки каждые три дня больше нет.\n\n" +
    "Нажми «🔑 Моя ссылка» или отправь /new. В первый раз пришли боту ссылку подписки из кабинета POWER.VPN. " +
    "Если подписки ещё нет, нажми «Как подключить VPN». Для первого теста доступна временная почта. Повторное нажатие вернёт твою ссылку без продления подписки.");
}

// A single private update produces at most one response. Only the sender can read or change a link.
export function handle(state, update, now = Date.now(), issuer = null) {
  const cb = update.callback_query;
  const msg = cb ? cb.message : update.message;
  const id = String(msg?.chat?.id);
  if (!Number.isSafeInteger(update.update_id) || msg?.chat?.type !== "private" ||
      !idPattern.test(id) || String((cb || msg)?.from?.id) !== id ||
      state.seen.includes(update.update_id)) return;
  if (cb && !["reissue", "reissue_" + id, "mine"].includes(cb.data)) return;
  const text = cb ? GET : (msg.text || "").trim();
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
  if (text === MAIL || text === CHECK || text === "/mail") {
    if (user.url) return reply("Ссылка уже сохранена. Нажми «🔑 Моя ссылка».");
    if (text === CHECK && !user.box?.address) return reply("Сначала нажми «Временная почта».");
    if (user.mailTime && now - user.mailTime < 5000) return;
    user.mailTime = now;
    if (!user.box) user.box = {local: randomToken().slice(0,18), password:password(), sitePassword:password()};
    return {mail:structuredClone(user.box), check:text === CHECK, id};
  }
  if (text === "/forget") {
    delete user.box;
    delete user.demo;
    delete user.url;
    return reply("Ссылка удалена из бота. Чтобы убрать её из переписки, удали сообщения с ней.");
  }
  if (text === "/password") return reply("Случайный пароль для сайта. Сохрани его в менеджере паролей и удали сообщение.\n\n<code>" + password() + "</code>", {parse_mode:"HTML", protect_content:true});
  if (text === "/start" || invite || text === "/status" || text === "/help") {
    return reply("Нажми «🔑 Моя ссылка» или отправь /new. " + (user.url ? "Ссылка сохранена." : "При первом нажатии покажу, где взять ссылку.") +
      "\n\nЧтобы заменить ссылку, пришли новую из личного кабинета. /forget удалит её из бота." + (admin ? "\n/invite — одноразовое приглашение\n/users — управление доступом" : ""));
  }
  const url = subscription(text);
  if (url) {
    user.url = url;
    delete user.box;
    delete user.last;
    return reply("Сохранил твою ссылку. Нажми «🔑 Моя ссылка», чтобы получить её.", {protect_content:true});
  }
  if ([GET, "/new", "новая"].includes(text) && user.url) {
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
  if ([GET, "/new", "новая", HELP, "/setup"].includes(text)) return reply(how, links);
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
  const res = await fetch("https://api.mail.tm/"+path, {
    method:body?"POST":"GET", headers:{"Content-Type":"application/json",...(token && {Authorization:"Bearer "+token})},
    body:body && JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(3500)
  });
  if(!res.ok && !(path==="accounts" && res.status===422)) throw Error("Mail unavailable");
  return res.json();
};
export async function mailReply({mail,check,id},store) {
  const commit = (render)=>store(state=>{
    const box=state.users[id]?.box;
    if (!box || box.local!==mail.local) return {};
    return {value:render(state,box)};
  });
  try {
    if(!mail.address){
      const domain=(await mailAPI("domains"))["hydra:member"].find(x=>x.isActive && !x.isPrivate)?.domain;
      if(!domain || !/^[a-z0-9.-]+$/i.test(domain)) throw Error();
      mail.address=mail.local+"@"+domain;
      await mailAPI("accounts",{address:mail.address,password:mail.password});
    }
    const {token}=await mailAPI("token",{address:mail.address,password:mail.password});
    if(!token) throw Error();
    if (!check) return commit((state,box)=>{
      box.address=mail.address;
      return message(state,id,
        "Скопируй адрес и введи его в форме «Получить тест бесплатно» на POWER.VPN. Затем нажми «Проверить письмо» в боте.\n\n"+
        "<code>"+mail.address+"</code>\n\nЕсли кабинет предложит задать пароль, используй этот и сохрани его у себя.\n<code>"+box.sitePassword+
        "</code>\n\nДля первого теста. Временная почта от https://mail.tm не подходит для платного аккаунта.",
        {protect_content:true,parse_mode:"HTML",reply_markup:{inline_keyboard:[
          [{text:"Скопировать адрес",copy_text:{text:mail.address}}],[{text:"Открыть POWER.VPN",url:TRIAL}]]}});
    });
    const inbox=(await mailAPI("messages",null,token))["hydra:member"];
    for(const item of inbox.slice(0,3)){
      if (!/^[a-z0-9-]+$/i.test(item.id)) continue;
      const link=confirmation(await mailAPI("messages/"+item.id,null,token));
      if(link) return commit(state=>message(state,id,
        "Письмо пришло. Подтверди адрес, затем скопируй из кабинета ссылку подписки и отправь сюда. Пароль присылать не нужно.",
        {protect_content:true,reply_markup:{inline_keyboard:[[{text:"Подтвердить и получить тест",url:link}]]}}));
    }
    return commit(state=>message(state,id,"Письма с подтверждением пока не вижу. Проверь адрес на сайте и нажми «Проверить письмо» через минуту."));
  } catch {
    return commit(state=>message(state,id,"Временная почта пока недоступна. Попробуй позже или укажи свою почту на сайте.",links));
  }
}
