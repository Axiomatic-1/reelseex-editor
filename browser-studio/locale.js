/* Standalone Studio only. Boot before application scripts, never scan a live
 * user's data or send any content to an external translation service. */
(() => {
  "use strict";
  const messages = /*__EN_MESSAGES__*/{};
  const key = "reelseex-studio-language";
  const url = new URL(location.href);
  const supported = value => value === "ru" || value === "en";
  const explicit = url.searchParams.get("lang");
  let embedded = Boolean(globalThis.Telegram?.WebApp?.initData || globalThis.TelegramWebviewProxy || typeof globalThis.external?.notify==="function" ||
    /(?:^|[#&?])tgWebApp(?:Data|Platform|Version)=/.test(location.hash+location.search));
  try{embedded ||= sessionStorage.getItem("reelseex-direct-mini-app")==="1" || sessionStorage.getItem("reelseex-telegram-mini-app")==="1";}catch{}
  let stored;
  try { stored = localStorage.getItem(key); } catch { /* private browser */ }
  const lang = embedded ? "ru" : supported(explicit) ? explicit : supported(stored) ? stored : "ru";
  if (!embedded && supported(explicit)) try { localStorage.setItem(key, explicit); } catch {}
  const en = lang === "en";
  document.documentElement.lang = lang;
  const t = value => en && typeof value === "string" && Object.hasOwn(messages, value) ? messages[value] : value;
  const format = en ? "en-US" : "ru-RU";
  const error = (msg,status,code) => {
    if (!en || !msg || !/[А-Яа-яЁё]/.test(msg)) return msg;
    if (Object.hasOwn(messages,msg)) return t(msg);
    // Don't infer that a payment/debit/refund succeeded from a localized fallback.
    return ({401:"Sign in again to continue.",402:"There are not enough credits for this action.",
      403:"This action is not available for this account.",404:"This item is unavailable.",
      409:"The request conflicts with the current state. Refresh and check its status.",
      413:"This file or request is too large.",422:"Check the values and try again.",
      429:"Too many requests. Please try again later."}[status] ||
      "The request could not be completed. Check the current status before trying again.") +
      (typeof code==="string" && /^[a-z][a-z0-9_]{0,40}$/.test(code) ? " ("+code+")" : "");
  };
  const trendReason = raw => {
    if (!en || typeof raw!=="string") return raw;
    const m=/^Просмотры ×([\d.,]+) к числу подписчиков(?:(?: · |\. )×([\d.,]+) к медиане автора)?$/.exec(raw);
    return m ? "Views: "+m[1]+"× the follower count"+(m[2]?"; "+m[2]+"× the creator’s median":"") : t(raw);
  };
  // Only for the original authored document (and the empty music-form template).
  // Data from users, third-party track names, social handles, copyable prompts
  // and user-entered forms must never enter a generic translation pass.
  const excluded="script,style,pre,code,textarea,[contenteditable],[translate='no'],.reel .listen,.reel h2";
  const months="января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");
  function dateWords(s) {
    return s.replace(/(\d{1,2})\s+([а-яё]+)\s+(\d{4})/gu, (all,d,m,y)=>{
      const idx=months.indexOf(m);return idx<0?all:new Intl.DateTimeFormat("en-US",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}).format(Date.UTC(+y,idx,+d));
    });
  }
  function edition(s, el) {
    if (!location.pathname.startsWith("/web-studio/trends/")) return s;
    if (el.closest(".reason")) return trendReason(s);
    if (el.closest("time, .facts, aside, .views")) return dateWords(s)
      .replace(/^(\S+(?:[\u202f\u00a0 ]\d{3})*) подписчиков( \(близкий диапазон\))?$/,(_,n,near)=>n+" followers"+(near?" (near the target range)":""))
      .replace(/^Опубликовано /,"Published ").replace(/^Метрики проверены /,"Metrics checked ");
    return s.replace(/^Превью ролика @/,"Preview of Reel by @").replace(/^Открыть Reel @/,"Open Reel by @");
  }
  function sentence(text, el) {
    const core=text.trim();
    if(!core)return text;
    const localized=t(core);
    const out=localized===core?edition(core,el):localized;
    return text.slice(0,text.indexOf(core))+out+text.slice(text.indexOf(core)+core.length);
  }
  function localizeStatic(root) {
    if(!en || !root) return;
    const it=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    for(let n=it.nextNode();n;n=it.nextNode()){
      const el=n.parentElement;if(el&&!el.closest(excluded)) n.nodeValue=sentence(n.nodeValue,el);
    }
    for(const el of root.querySelectorAll("[title],[alt],[placeholder],[aria-label],meta[name='description']")){
      if(el.closest(excluded))continue;
      for(const attr of ["title","alt","placeholder","aria-label",...(el.matches("meta[name='description']")?["content"]:[])]){
        if(el.hasAttribute(attr)) el.setAttribute(attr,sentence(el.getAttribute(attr),el));
      }
    }
  }
  globalThis.ReelseexLocale=Object.freeze({lang,format,t,error,trendReason,localizeStatic});
  localizeStatic(document);
  for(const note of document.querySelectorAll("[data-translation-notice]")) note.hidden=!en;
  const anchor=document.querySelector("header.topbar,header.mast,header");
  // The token-consuming cabinet handoff must never reload or copy the entry URL.
  if (embedded || !anchor || /^\/web-studio\/cabinet\/?$/.test(location.pathname)) return;
  const wrap=document.createElement("label");wrap.className="studio-language-control";
  const select=document.createElement("select");select.id="studio-language";
  select.setAttribute("aria-label",en?"Interface language":"Язык интерфейса");
  select.title=en?"Interface language":"Язык интерфейса";
  select.autocomplete="off";
  select.append(new Option("RU","ru",!en,!en),new Option("EN","en",en,en));
  wrap.append(select);anchor.append(wrap);
  // A history traversal may restore a previous form value after scripts (or
  // after pageshow). The control describes *this document*, not the last tab.
  // Never reload, retranslate, or touch a draft to repair the indicator.
  window.addEventListener("pageshow",()=>setTimeout(()=>{select.value=lang;},0));
  let dirty=false;
  const protect=e=>{if(e.target instanceof Element && e.target!==select && e.target.matches("input,textarea,select")) dirty=true;};
  document.addEventListener("input",protect,true);document.addEventListener("change",protect,true);
  select.addEventListener("change",()=>{
    const chosen=select.value;if(!supported(chosen)||chosen===lang)return;
    const unsafeSearch=["auth","topup","token","code","state"].some(k=>url.searchParams.has(k));
    if(dirty || unsafeSearch || document.querySelector("dialog[open]") || [...document.querySelectorAll("textarea,input[type=file]")].some(e=>e.value)){
      // Preserve the current tab/draft, attachments and one-time auth callbacks.
      // No prompt, token, fragment or payment identifier goes in the new link.
      select.value=lang;
      if(unsafeSearch || /\/sbp\/?$/.test(location.pathname) || url.searchParams.has("payment")){
        let notice=anchor.querySelector(".studio-language-notice");
        if(!notice){notice=document.createElement("span");notice.className="studio-language-notice";notice.setAttribute("role","status");anchor.append(notice);}
        notice.textContent=en?"Finish this step before switching languages.":"Заверши этот шаг, затем переключи язык.";return;
      }
      let alt=anchor.querySelector(".studio-language-new");
      if(!alt){alt=document.createElement("a");alt.className="studio-language-new";alt.target="_blank";alt.rel="noopener noreferrer";anchor.append(alt);}
      const fresh=new URL(location.pathname,location.origin);fresh.searchParams.set("lang",chosen);
      alt.href=fresh.href;alt.textContent=chosen==="en"?"Open English in a new tab (keep this draft)":"Открыть русский в новой вкладке (сохранить черновик)";
      alt.focus();return;
    }
    try{localStorage.setItem(key,chosen);}catch{}
    const next=new URL(location.href);next.searchParams.set("lang",chosen);
    location.replace(next.href);
  });
})();
