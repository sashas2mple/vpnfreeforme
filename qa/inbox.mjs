// Shared isolated service. No DNS, mailbox provider, Telegram credentials or VPN account.
export const origin = "https://signup.invalid";
const html = body => ({status:200,contentType:"text/html",body:'<!doctype html><meta charset="utf-8">'+body});
export function fixture({dropMail=false}={}) {
  const address = crypto.randomUUID()+"@inbox.invalid";
  const confirm = origin+"/verify/"+crypto.randomUUID();
  const messages = [];
  const ticket = crypto.randomUUID();
  const link = "https://subscription.invalid/"+ticket;
  let active=false, confirmed=false, issued=false;
  function register(email) {
    if (email!==address || active) return false;
    active=true;
    if (!dropMail) messages.push({to:address,confirm});
    return true;
  }
  function verify(url) {
    if (!active || confirmed || url!==confirm) return false;
    confirmed=true;
    return true;
  }
  function finish(pass,repeat) {
    if (!confirmed || issued || !pass || pass!==repeat || pass.length<16 || !/[A-Z]/.test(pass)
        || !/[a-z]/.test(pass) || !/[0-9]/.test(pass) || !/[-_]/.test(pass)) return false;
    issued=true;
    return true;
  }
  return {
    address, messages, link, register, verify, finish,
    get issued(){return issued},
    get ticket(){return issued ? ticket : null},
    async routes(route) {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const values = new URLSearchParams(req.postData() || "");
      const submit = req.method() === "POST";
      if (!submit && url.pathname === "/") {
        return route.fulfill(html('<form action="/signup" method="post"><label>Почта<input type="email" name="email" required></label><button>Получить тест</button></form>'));
      }
      if (submit && url.pathname === "/signup" && register(values.get("email"))) {
        return route.fulfill(html("<p>Проверьте почту</p>"));
      }
      if (!submit && verify(url.href)) {
        return route.fulfill(html('<form action="/account" method="post">'+
          '<label>Пароль<input type="password" name="first" required></label>'+
          '<label>Повторите пароль<input type="password" name="second" required></label>'+
          '<button>Сохранить</button></form>'));
      }
      if (submit && url.pathname==="/account" && finish(values.get("first"),values.get("second"))) {
        return route.fulfill(html('<a href="'+link+'">Моя подписка</a>'));
      }
      return route.fulfill({status:400,body:"Invalid test step"});
    }
  };
}
