"use strict";
(async () => {
  // Fragments are not sent in GET/HEAD, server/edge logs or HTTP referrers.
  // Never write this credential to browser storage. Clear the current entry.
  const match = /^#([bx])=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  history.replaceState(null, "", "/web-studio/cabinet");
  const status = document.getElementById("status");
  const stale = "Ссылка истекла или уже использована. Открой «Баланс» в боте заново.";
  const fail = text => {status.textContent = text; document.getElementById("retry").hidden = false;};
  if (!match) {fail(stale); return;}
  if (match[1] === "x" && (window.TelegramWebviewProxy || typeof window.external?.notify === "function" || window.Telegram?.WebApp?.initData)) {
    // A transfer accidentally reopened inside Telegram must remain usable in
    // a separate browser. Do not redeem it, authorize a payment or log in again.
    const link = document.getElementById("browser");
    link.href = "/web-studio/cabinet#x=" + match[2];
    link.hidden = false;
    status.textContent = "Нажми и удерживай кнопку, затем выбери открытие во внешнем браузере.";
    return;
  }
  if (document.prerendering) await new Promise(resolve => document.addEventListener("prerenderingchange", resolve, {once:true}));
  if (document.visibilityState !== "visible") await new Promise(resolve => {
    const visible = () => {if(document.visibilityState === "visible"){document.removeEventListener("visibilitychange", visible);resolve();}};
    document.addEventListener("visibilitychange", visible); visible();
  });
  try {
    const r = await fetch("/web-studio/auth/cabinet/redeem", {method:"POST", credentials:"same-origin", cache:"no-store",
      referrerPolicy:"no-referrer", headers:{"Content-Type":"application/json"}, body: JSON.stringify({token:match[2]})});
    if (r.status === 409) {
      document.getElementById("profile").hidden = false;
      fail("В этом браузере уже открыт другой кабинет. Выйди из него и снова нажми «Баланс» в своём боте.");
      return;
    }
    if (!r.ok) {fail(r.status === 410 ? stale : "Не удалось открыть кабинет. Получи новую ссылку в боте.");return;}
    const {path} = await r.json();
    if (!/^\/web-studio\/sbp(?:\?package=(?:v1-(?:250|600|1250)|monthly-[1-9][0-9]{0,6}|generation-140))?$/.test(path)) {fail(stale); return;}
    location.replace(path);
  } catch {fail("Не удалось связаться с ReelseeX. Получи новую ссылку в боте.");}
})();
