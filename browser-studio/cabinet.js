"use strict";
const cabinetText = value => globalThis.ReelseexLocale?.t(value) ?? value;
(async () => {
  // Fragments are not sent in GET/HEAD, server/edge logs or HTTP referrers.
  // Never write this credential to browser storage. Clear the current entry.
  const match = /^#([bx])=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  const strip = () => history.replaceState(null, "", "/web-studio/cabinet");
  const status = document.getElementById("status");
  const stale = cabinetText("Ссылка истекла или уже использована. Открой «Баланс» в боте заново.");
  const fail = text => {status.hidden = false;status.textContent = text;document.getElementById("retry").hidden = false;};
  if (!match) {fail(stale); return;}
  if (window.TelegramWebviewProxy || typeof window.external?.notify === "function" || window.Telegram?.WebApp?.initData) {
    // Open the normal browser BEFORE showing packages. The native Telegram
    // toolbar opens the current URL. The original, unspent fragment remains
    // here (never in HTTP or the referrer) until an external browser can redeem.
    const dest = location.href;
    const panel = document.getElementById("external");
    const banner = document.getElementById("title");
    const copy = document.getElementById("copy");
    const manual = document.getElementById("manual-link");
    const copyStatus = document.getElementById("copy-status");
    banner.textContent = cabinetText("Открой кабинет в браузере");
    status.hidden = true;
    panel.hidden = false;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(dest);
        if (!panel.hidden) copyStatus.textContent = cabinetText("Скопировано. Вставь ссылку в Safari или Chrome.");
      } catch {
        if (panel.hidden) return;
        manual.value = dest;
        manual.hidden = false;
        manual.focus();manual.select();
        copyStatus.textContent = cabinetText("Выделили ссылку. Скопируй её вручную.");
      }
    };
    setTimeout(() => {
      strip();
      manual.value = "";
      copy.onclick = null;
      panel.hidden = true;
      fail(stale);
    }, match[1] === "b" ? 300000 : 120000);
    return;
  }
  strip();
  if (document.prerendering) await new Promise(resolve => document.addEventListener("prerenderingchange", resolve, {once:true}));
  if (document.visibilityState !== "visible") await new Promise(resolve => {
    const visible = () => {if(document.visibilityState === "visible"){document.removeEventListener("visibilitychange", visible);resolve();}};
    document.addEventListener("visibilitychange", visible); visible();
  });
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(),12000);
  try {
    const r = await fetch("/web-studio/auth/cabinet/redeem", {method:"POST", credentials:"same-origin", cache:"no-store",
      referrerPolicy:"no-referrer", signal:abort.signal, headers:{"Content-Type":"application/json"}, body: JSON.stringify({token:match[2]})});
    if (r.status === 409) {
      document.getElementById("profile").hidden = false;
      fail(cabinetText("В этом браузере уже открыт другой кабинет. Выйди из него и снова нажми «Баланс» в своём боте."));
      return;
    }
    if (!r.ok) {fail(r.status === 410 ? stale : cabinetText("Не удалось открыть кабинет. Получи новую ссылку в боте."));return;}
    const {path} = await r.json();
    if (!/^\/web-studio\/sbp(?:\?package=(?:v1-(?:250|600|1250)|monthly-[1-9][0-9]{0,6}|generation-140))?$/.test(path)) {fail(stale); return;}
    location.replace(path);
  } catch {fail(cabinetText("Не удалось связаться с ReelseeX. Получи новую ссылку в боте."));}
  finally {clearTimeout(timeout);}
})();
