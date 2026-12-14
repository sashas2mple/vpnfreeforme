// Standalone test fixture. No DNS, mailbox provider, Telegram credentials or VPN accounts.
import {randomUUID} from "node:crypto";
export const origin = "https://signup.invalid";
const html = body => ({status:200,contentType:"text/html",body:'<!doctype html><meta charset="utf-8">'+body});
export function fixture({dropMail=false}={}) {
  const address = randomUUID()+"@inbox.invalid";
  const nonce = randomUUID();
  const messages = [];
  const link = "https://subscription.invalid/"+randomUUID();
  let active=false, confirmed=false, issued=false;
  return {
    address, messages, link,
    get issued(){return issued},
    async routes(route) {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const values = new URLSearchParams(req.postData() || "");
      const submit = req.method() === "POST";
      if (!submit && url.pathname === "/") {
        return route.fulfill(html('<form action="/signup" method="post"><label>Почта<input type="email" name="email" required></label><button>Получить тест</button></form>'));
      }
      if (submit && url.pathname === "/signup" && values.get("email")===address && !active) {
        active=true;
        if (!dropMail) messages.push({to:address,confirm:origin+"/verify/"+nonce});
        return route.fulfill(html("<p>Проверьте почту</p>"));
      }
      if (active && !confirmed && !submit && url.pathname==="/verify/"+nonce) {
        confirmed=true;
        return route.fulfill(html('<form action="/account" method="post">'+
          '<label>Пароль<input type="password" name="first" required></label>'+
          '<label>Повторите пароль<input type="password" name="second" required></label>'+
          '<button>Сохранить</button></form>'));
      }
      if (confirmed && !issued && submit && url.pathname==="/account") {
        const pass=values.get("first");
        if (pass && pass===values.get("second") && pass.length>=16 && /[A-Z]/.test(pass)
            && /[a-z]/.test(pass) && /[0-9]/.test(pass) && /[-_]/.test(pass)) {
          issued=true;
          return route.fulfill(html('<a href="'+link+'">Моя подписка</a>'));
        }
      }
      return route.fulfill({status:400,body:"Invalid test step"});
    }
  };
}
