/* Mini App Reelseex — одностраничное приложение без сборки (docs/api-contract.md §4).
   Вкладки: Монтаж · Звуки · Тренды · Радар · Профиль; замена героя в ролике — карточка на вкладке «Монтаж» (§3.7). Данные — API (§3) с заголовком Authorization: tma <initData>;
   без адреса API в config.js или вне Telegram — демо-режим на моках (demo.js). */
(function () {
  "use strict";

  // ---------- окружение ----------
  const CFG = window.REELSEEX || {};
  const tg = (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData !== undefined) ? window.Telegram.WebApp : null;
  const inTelegram = !!(tg && tg.initData);
  const actorSession = tg?.initData;
  const sameActorSession = () => !DEMO && window.Telegram?.WebApp===tg && tg.initData===actorSession;
  // Страницу открыл клиент Telegram (данные запуска в #tgWebApp… или мост WebView), но initData не получен —
  // значит, SDK не отработал. В демо в этом случае не уходим: показываем экран ошибки (boot), иначе пользователь
  // видит «готовый» ненастоящий монтаж и ждёт ролик, который никто не рендерил.
  const launchedByTelegram = (() => {
    try {
      if (/tgWebApp(Data|Platform|Version)=/.test(String(location.hash || ""))) return true;
      if (window.TelegramWebviewProxy) return true;
      if (window.external && typeof window.external.notify === "function") return true;
    } catch (e) { /* ignore */ }
    return false;
  })();
  // Несколько входов в один API (config.js: api + apiAlt): Funnel из-за VPN/провайдера может не открываться там, где
  // открывается запасной вход. Запоминаем вход после успешного запроса к API.
  const API_LIST = Array.from(new Set([CFG.api].concat(Array.isArray(CFG.apiAlt) ? CFG.apiAlt : [])
    .map((u) => String(u || "").replace(/\/+$/, "")).filter(Boolean)));
  let API = API_LIST[0] || "";
  try { const saved = sessionStorage.getItem("reelseex_api"); if (saved && API_LIST.indexOf(saved) >= 0) API = saved; } catch (e) { /* ignore */ }
  const DEMO = !API || !inTelegram;
  function setApi(base) { API = base; try { sessionStorage.setItem("reelseex_api", base); } catch (e) { /* ignore */ } }
  const BOT = String(CFG.bot || "Reelseex_bot").replace(/^@/, "");
  // Start the authenticated profile fetch before the optional panels or guest fixtures execute.
  let modulesDone=false;
  const modulesReady=new Promise(done=>document.addEventListener("DOMContentLoaded",()=>{modulesDone=true;done();},{once:true}));
  let bootRead=null, bootSlow=false, bootRecovering=false, telegramInitialized=false;
  // The trace is an ephemeral, fixed vocabulary of timings. No identity,
  // URLs, header values, prompts, storage or outbound telemetry. Until the
  // signed /me is known, retain only bounded anonymous numbers; discard for
  // successful non-admins. A failed network startup may reveal only this
  // anonymous snapshot in its existing collapsed connection disclosure.
  const startupAppAt=Math.round(performance.now());
  let startupSdkAt=null, startupSerial=0, startupTrace=[];
  const STARTUP_PHASES=new Set(["app_exec","sdk_setup","boot","profile_request","profile_headers",
    "profile_body","profile_valid","profile_invalid","profile_failed","warm_begin","warm_end",
    "profile_accepted","studio_render","authenticated_render","next_frame","startup_failed",
    "early_warm_wait_begin","early_warm_wait_end","early_warm_skipped"]);
  const STARTUP_OUTCOMES=new Set(["","ok","auth_denied","rate_limited","server","other_http",
    "timeout","cancelled","network"]);
  function startupHttpOutcome(status) {
    return status>=200&&status<300?"ok":status===401||status===403?"auth_denied":
      status===429?"rate_limited":status>=500?"server":"other_http";
  }
  function forgetStartupTrace() {startupSerial++;startupTrace=[];}
  function newStartupTrace() {
    const serial=++startupSerial;
    startupTrace=[];
    const write=(phase,round=0,entry=0,outcome="",at=performance.now())=>{
      if(serial!==startupSerial || !STARTUP_PHASES.has(phase) || !STARTUP_OUTCOMES.has(outcome))return;
      if(startupTrace.length===32)startupTrace.shift();
      startupTrace.push({phase,ms:Math.round(at),round,entry,outcome});
    };
    write("app_exec",0,0,"",startupAppAt);
    if(startupSdkAt!==null)write("sdk_setup",0,0,"",startupSdkAt);
    write("boot");
    return write;
  }
  function formatStartupTrace() {
    return startupTrace.map(e=>e.phase+" · "+e.ms+" мс"+
      (e.round?" · запрос "+e.round:"")+(e.entry?" · вход "+e.entry:"")+
      (e.outcome?" · "+e.outcome:"")).join("\n");
  }
  function startupDisclosure() {
    const pre=h("pre",{"aria-label":"Этапы запуска"},[]);
    const details=h("details",{class:"diag",ontoggle:()=>{
      if(!details.open)return;
      if(DEMO || !inTelegram || S.me?.is_admin!==true) {pre.textContent="";return;}
      pre.textContent=formatStartupTrace();
    }},[h("summary",null,["Диагностика запуска"]),pre]);
    return details;
  }

  const TABS = [["studio-home","generation","Студия"],["montage","montage","Монтаж"],["trends","trends","Тренды"],["profile","profile","Профиль"]];
  const SIMPLE_TABS=[["profile","profile","Профиль","Profile"],["studio-home","generation","Студия","Studio"],
    ["music-home","sounds","Музыка","Music"],["video-home","montage","Видео","Video"]];
  // иконки таббара — свои SVG (обводка цветом текста), а не эмодзи: одинаковы на всех телефонах и красятся под тему
  const ICONS = {
    directory: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    generation: '<path d="M12 2.5l2.5 6.8 7 2.7-7 2.7-2.5 6.8-2.5-6.8-7-2.7 7-2.7L12 2.5zM19 2v4m-2-2h4"/>',
    montage: '<rect x="3" y="5" width="18" height="14" rx="4"/><path d="M10.4 9.3v5.4l4.7-2.7z" fill="currentColor"/>',
    sounds: '<path d="M9 18V6.2l10-2.2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    trends: '<path d="M12 3c1 3.5 5 5.2 5 10a5 5 0 0 1-10 0c0-2 .8-3.2 1.8-4.2.3 1.6 1 2.4 1.9 2.8C10.5 9 10.8 5.5 12 3z"/>',
    radar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/>',
    profile: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1-3.6 4-5.5 7.5-5.5s6.5 1.9 7.5 5.5"/>'
  };
  const TAB_PARENT = {reality:"studio-home",generation:"studio-home",sounds:"trends",radar:"trends"};
  const TAB_NAMES = [...TABS.map(t => t[0]), ...SIMPLE_TABS.map(t=>t[0]), ...Object.keys(TAB_PARENT)];
  const STYLE_ORDER = ["auto", "talking", "vlog", "sport", "aesthetic", "trend", "ad"];
  const MUSIC = [["trend", "Тренд"], ["library", "Бесплатная"], ["none", "Без музыки"]];
  const PLATFORM = {yt: "▶️ Shorts", tt: "🎵 TikTok", ig: "📸 Reels", vk: "🟦 VK", file: "📎 Файл"};
  const HOURS = [7, 8, 9, 10, 12, 15, 18, 20, 22];
  const STATUS = {collecting: "собираю клипы", queued: "в очереди", running: "монтирую", done: "готов", error: "ошибка", cancelled: "отменён"};
  const REASON = {swap: "замена героя", refund_swap: "возврат за замену", montage: "монтаж", refund_montage: "возврат за монтаж", analysis: "разбор", an: "разбор", refund_an: "возврат за разбор",
    script: "сценарий", sc: "сценарий", refund_sc: "возврат за сценарий", welcome: "подарок на старт", bonus: "подарок", music: "заказ звука", refund_music: "возврат за звук", swap_release: "возврат резерва", color: "экспорт цвета", stars: "пополнение ⭐", usdt: "пополнение USDT", stars_refund: "возврат ⭐", refund: "возврат",
    grant: "начисление", admin: "начисление", project_transfer: "перевод из подарочных", project_swap: "на замену за счёт проекта"};
  const hasSecondary = !!(tg && tg.SecondaryButton && tg.isVersionAtLeast && tg.isVersionAtLeast("7.10"));
  const LIMITS = {clips: 10, total_s: 300, upload_mb: 200};   // запасные лимиты, пока сервер не прислал mo.limits
  const SWAP_STATUS = {draft: "черновик", queued: "в очереди", running: "меняю героя", done: "готово", error: "ошибка", cancelled: "отменена"};

  // ---------- состояние ----------
  const S = {
    me: null, fatal: null, tab: "trends", card: null, scroll: {},
    onb: {step: 0, slug: null, custom: "", about: "", platforms: [], saving: false},
    montage: {cur: undefined, loading: false, error: null, list: null, listLoading: false, picker: null, wishDraft: null, savingWish: false, busy: false,
      uploads: [], uploading: false},   // uploads: [{name, pct, state: wait|up|ok|err, msg}] — файлы, которые сейчас грузим в монтаж
    sounds: {items: [], page: 0, hasMore: true, loading: false, error: null},
    trends: {items: [], offset: 0, limit: 5, collecting: false, loading: false, loaded: false, hasMore: true, error: null, link: "", linkBusy: false},
    radar: {items: null, max: 30, loading: false, error: null, link: "", linkBusy: false},
    profile: {ledger: undefined, ledgerOpen: false, aboutDraft: null, savingAbout: false},
    // замена героя (§3.7): cur — черновик или идущая замена; info — {enabled, price_per_s, limits}; up — {name, pct} идущей загрузки
    swap: {cur: undefined, info: null, loading: false, error: null, list: null, text: "", link: "", busy: false, up: null, consent: false},
    cards: {}, timers: {}, renderPending: false, director: null
  };

  // ---------- мелкие помощники ----------
  const $ = (sel) => document.querySelector(sel);
  function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach((k) => {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "style") el.style.cssText = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    append(el, children);
    return el;
  }
  function append(el, children) {
    if (children === null || children === undefined || children === false) return;
    if (Array.isArray(children)) { children.forEach((c) => append(el, c)); return; }
    el.appendChild(typeof children === "string" || typeof children === "number" ? document.createTextNode(String(children)) : children);
  }
  function icon(name) {
    const span = h("span", {class: "ico", "aria-hidden": "true"});
    span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || "") + "</svg>";
    return span;
  }
  function brandMark() {
    return h("div", {class: "brand"}, [h("img", {src: "./assets/logo.svg", alt: "", width: 38, height: 38}), h("span", {class: "word"}, ["Reelsee", h("b", null, ["X"])])]);
  }
  function plural(n, a, b, c) { n = Number(n) || 0; const m = Math.abs(n) % 10, k = Math.abs(n) % 100; return n + " " + (m === 1 && k !== 11 ? a : m >= 2 && m <= 4 && (k < 10 || k >= 20) ? b : c); }
  function mmss(t) { t = Math.round(Number(t) || 0); const m = Math.floor(t / 60), s = t % 60; return m ? m + ":" + ("0" + s).slice(-2) : s + " с"; }
  function num(n) {
    if (n === null || n === undefined) return "?";
    n = Number(n);
    if (n < 1000) return String(n);
    const v = n < 1e6 ? n / 1000 : n / 1e6, unit = n < 1e6 ? "тыс." : "млн";
    return v.toFixed(1).replace(/\.0$/, "").replace(".", ",") + " " + unit;
  }
  function times(x) { if (x === null || x === undefined) return "?"; x = Number(x); return "×" + (x >= 10 ? Math.round(x) : x.toFixed(1).replace(".", ",")); }
  function ago(s) {
    if (!s) return "дата неизвестна";
    const hrs = (Date.now() - new Date(s).getTime()) / 36e5;
    if (hrs < 1) return "только что";
    if (hrs < 48) return Math.floor(hrs) + " ч назад";
    return Math.floor(hrs / 24) + " дн назад";
  }
  function fmtDate(s) {
    if (!s) return "";
    const d = new Date(s);
    const months = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
    return d.getDate() + " " + months[d.getMonth()] + ", " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }
  function haptic(kind) {
    try {
      if (!tg || !tg.HapticFeedback) return;
      if (kind === "impact") tg.HapticFeedback.impactOccurred("light");
      else if (kind === "success" || kind === "error" || kind === "warning") tg.HapticFeedback.notificationOccurred(kind);
      else tg.HapticFeedback.selectionChanged();
    } catch (e) { /* не критично */ }
  }
  function openLink(u) { if (!u) return; try { if (tg && tg.openLink) tg.openLink(u); else window.open(u, "_blank", "noopener"); } catch (e) { window.open(u, "_blank", "noopener"); } }
  function openBot(param) {
    const u = "https://t.me/" + BOT + (param ? "?start=" + encodeURIComponent(param) : "");
    try { if (tg && tg.openTelegramLink) { tg.openTelegramLink(u); return; } } catch (e) { /* ниже */ }
    window.open(u, "_blank", "noopener");
  }

  function confirmDialog(text) {
    return new Promise((resolve) => {
      try { if (tg && tg.showConfirm && tg.isVersionAtLeast && tg.isVersionAtLeast("6.2")) { tg.showConfirm(text, (ok) => resolve(!!ok)); return; } } catch (e) { /* ниже */ }
      resolve(window.confirm(text));
    });
  }
  let toastTimer = null;
  function toast(text, action) {
    const box = $("#toasts");
    box.textContent = "";
    const t = h("div", {class: "toast", role: "status"}, [h("span", null, [text])]);
    if (action) t.appendChild(h("button", {class: "toast-act", onclick: () => { t.remove(); action.fn(); }}, [action.label]));
    box.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), action ? 6500 : 3500);
  }
  function spinner(text) { return h("div", {class: "state"}, [h("div", {class: "spin", "aria-hidden": "true"}), text ? h("p", {class: "hint"}, [text]) : null]); }
  function skeleton(rows) { return h("div", {class: "skel-list", "aria-busy": "true"}, Array.from({length: rows || 4}, () => h("div", {class: "skel"}))); }
  function stateBox(icon, title, text, actions) {
    return h("div", {class: "state"}, [h("div", {class: "big"}, [icon]), title ? h("p", {class: "title"}, [title]) : null, text ? h("p", {class: "hint"}, [text]) : null,
      actions && actions.length ? h("div", {class: "acts center"}, actions) : null]);
  }
  function errorBox(e, retry, failedStartupTrace=null) {
    const net = !e || e.status === 0;
    const actions = retry ? [h("button", {class: "act", onclick: retry}, ["Повторить"])] : [];
    if ((net || failedStartupTrace) && !DEMO) {
      // A failed startup has an anonymous passive trace of the actual
      // attempt. Opening it makes no additional probe or authenticated read.
      // Other connectivity errors retain the ordinary diagnostic action.
      const pre = h("pre", failedStartupTrace?{"aria-label":"Этапы запуска"}:null, [failedStartupTrace || ""]);
      const det = h("details", {class: "diag", ontoggle: () => {
        if (!failedStartupTrace && det.open && !pre.textContent) netDiag(pre);
      }}, [h("summary", null, ["Проверить связь"]), pre]);
      actions.push(det);
    }
    return stateBox(net ? "📡" : "😕", net ? "Нет связи" : "Не получилось", (e && e.message) || "Попробуй ещё раз", actions.length ? actions : null);
  }
  // Диагностика связи: 4 пробы с таймаутом 12 с — сеть до API без CORS, CORS на /health, /me с авторизацией, сама страница.
  async function netDiag(pre) {
    const host = API.replace(/^https?:\/\//, "");
    const lines = ["API: " + host + (API_LIST.length > 1 ? " (запасные: " + API_LIST.filter((b) => b !== API).map((b) => b.replace(/^https?:\/\//, "")).join(", ") + ")" : ""),
      "сеть по данным браузера: " + (navigator.onLine ? "онлайн" : "офлайн")];
    const show = (tail) => { pre.textContent = lines.concat(tail ? [tail] : []).join("\n"); };
    const timed = (url, init) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 12000);
      return fetch(url, Object.assign({cache: "no-store", signal: ac.signal}, init || {})).finally(() => clearTimeout(timer));
    };
    const probe = async (label, fn) => {
      const t0 = Date.now();
      show(label + "…");
      try { const r = await fn(); lines.push(label + ": ок · " + r + " · " + (Date.now() - t0) + " мс"); }
      catch (err) { lines.push(label + ": СБОЙ · " + ((err && (err.name === "AbortError" ? "таймаут 12 с" : err.message)) || err) + " · " + (Date.now() - t0) + " мс"); }
      show();
    };
    await probe("1. сеть до API (без CORS)", () => timed(API + "/health", {mode: "no-cors"}).then((r) => "ответ типа " + r.type));
    await probe("2. CORS: GET /health", () => timed(API + "/health").then((r) => "HTTP " + r.status));
    await probe("3. GET /me с авторизацией", () => timed(API + "/me", {headers: {Authorization: "tma " + (tg ? tg.initData : "")}}).then((r) => "HTTP " + r.status));
    await probe("4. эта страница (GitHub Pages)", () => timed(location.pathname + "config.js?cb=" + Date.now()).then((r) => "HTTP " + r.status));
    lines.push("", "1 — сбой: телефон не достаёт до сервера (VPN, DNS, оператор). Открой https://" + host + "/health в Safari, с VPN и без: должно быть {\"ok\":true}.",
      "1 — ок, 2 — сбой: CORS/настройка API. 3 — 401: данные входа Telegram не приняты.");
    show();
  }
  function section(title, children, extraClass) { return h("div", {class: "sec" + (extraClass ? " " + extraClass : "")}, [title ? h("h2", null, [title]) : null, children]); }
  function sw(checked, label, onchange, disabled = false) { return h("button", {class: "sw", role: "switch", disabled, "aria-checked": String(!!checked), "aria-label": label, onclick: onchange}); }
  function row(label, small, control) { return h("div", {class: "row"}, [h("div", {class: "lbl"}, [label, small ? h("small", null, [small]) : null]), control]); }

  // ---------- API ----------
  function httpMessage(status) {
    return {400: "Не понял запрос", 401: "Открой приложение из Telegram", 402: "Не хватает кредитов", 403: "Нет доступа", 404: "Не найдено",
      409: "Сейчас нельзя", 413: "Файл слишком большой", 429: "Слишком часто — подожди минуту", 500: "Ошибка на сервере", 502: "Сервер не отвечает",
      503: "Сервер не отвечает"}[status] || "Что-то пошло не так";
  }
  // Тело ответа API → данные (2xx) или объект ошибки {status, error, message, need?, have?} (§2).
  function parseReply(status, txt) {
    let data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
    if (status >= 200 && status < 300) return data;
    const d = data && typeof data === "object" ? data : {};
    const e = {status, error: d.error || "error", message: d.message || httpMessage(status)};
    // Typed actor admission refusal is not an alternate-origin gateway fault.
    if (!(status === 503 && ["actor_unavailable","actor_portrait_paused","actor_director_unavailable","actor_storage_unavailable"].includes(d.error)) &&
        ([502, 503, 504].includes(status) || (status >= 500 && data === null))) e.gateway = true;
    if (d.need !== undefined) e.need = d.need;
    if (d.have !== undefined) e.have = d.have;
    throw e;
  }
  async function readApi(path, init, timeout, preferConfigured = false, startup = null) {
    const preferred = preferConfigured ? API_LIST[0] || API : API;
    const bases = [preferred].concat(API_LIST.filter((base) => base !== preferred));
    const deadline = performance.now() + timeout;
    const netError = {status: 0, error: "network", message: "Сервер не ответил. Проверь соединение и повтори."};
    for (const [index, base] of bases.entries()) {
      if(init.signal?.aborted) throw netError;
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const controller = new AbortController();
      const cancel=()=>controller.abort();
      init.signal?.addEventListener("abort",cancel,{once:true});
      // Оставляем время запасным входам, даже если первый завис на CORS, TLS или чтении тела.
      const timer = setTimeout(() => controller.abort(), remaining / (bases.length - index));
      try {
        startup?.("profile_request",index+1);
        const reply = await fetch(base + path, {...init, credentials:"omit", redirect:"error", cache: "no-store", signal: controller.signal});
        startup?.("profile_headers",index+1,startupHttpOutcome(reply.status));
        const text = await reply.text();
        startup?.("profile_body",index+1);
        // WebView can finish a request after AbortController fired. A superseded boot (or
        // exhausted per-origin budget) must never update even the cached API endpoint.
        if (init.signal?.aborted) throw netError;
        if (controller.signal.aborted) {startup?.("profile_failed",index+1,"timeout");continue;}
        const data = parseReply(reply.status, text);
        if (path === "/me" && (!data || typeof data.onboarded !== "boolean")) {
          startup?.("profile_invalid",index+1);continue;
        }
        startup?.("profile_valid",index+1,"ok");
        if (base !== API) setApi(base);
        return data;
      } catch (e) {
        startup?.("profile_failed",index+1,init.signal?.aborted?"cancelled":controller.signal.aborted?"timeout":
          e?.status>0?startupHttpOutcome(e.status):"network");
        if (e && e.status !== undefined && !e.gateway) throw e;
      } finally {
        clearTimeout(timer);
        init.signal?.removeEventListener("abort",cancel);
      }
    }
    throw netError;
  }
  function parseActorJSON(text) {
    // JSON.parse remains the grammar check. Each colon outside a string is one
    // object member. A duplicate (including an escaped key) loses at least one
    // member in the parsed tree. Ignore array indices and string contents.
    let members = 0;
    const data = JSON.parse(text, (_, value) => {
      if (value && typeof value === "object" && !Array.isArray(value)) members += Object.keys(value).length;
      return value;
    });
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      if (quoted && text[i] === "\\") i++;
      else if (text[i] === '"') quoted = !quoted;
      else if (!quoted && text[i] === ":") members--;
    }
    if (members !== 0) throw Error("ambiguous profile");
    return data;
  }
  // A private profile is a single read. Never replay at a second origin or treat
  // incomplete data as an empty slot. Only this closed trace reaches the panel.
  async function readActor(init, trace, timeout, validate) {
    const controller = new AbortController(), signal = controller.signal;
    const end = performance.now() + timeout;
    let timer;
    const check = () => {
      if (signal.aborted || performance.now() >= end) {
        trace.issue = "timeout";
        throw Error("timeout");
      }
    };
    async function read() {
      const reply = await fetch((API_LIST[0] || API) + "/actor?availability=1", {...init, signal});
      check();
      trace.status = Number.isInteger(reply.status) && reply.status>=100 && reply.status<=599 ? reply.status : null;
      if (trace.status !== 200) {
        trace.issue = "http";
        throw Error("http");
      }
      trace.stage = "body";
      // Preserve stream AbortError, which arrayBuffer() can collapse to TypeError.
      const decoder = new TextDecoder("utf-8",{fatal:true});
      const reader = reply.body?.getReader?.();
      let text = "";
      if (reader) {
        try {
          for (;;) {
            trace.stage = "body";
            const {value,done} = await reader.read();
            check();
            trace.stage = "encoding";
            if (done) { text += decoder.decode(); break; }
            text += decoder.decode(value,{stream:true});
          }
        } finally { reader.releaseLock(); }
      } else {
        const bytes = await reply.arrayBuffer();
        check();
        trace.stage = "encoding";
        text = decoder.decode(bytes);
      }
      trace.stage = "json";
      const profile = parseActorJSON(text);
      check();
      trace.stage = "shape";
      await validate(profile, trace);
      check();
      return profile;
    }
    try {
      // Some WebViews settle the body late even after abort(). Detached reads
      // cannot render, change the selected endpoint or start another request.
      return await Promise.race([read(), new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(Error("timeout")); }, timeout);
      })]);
    } catch (err) {
      if (signal.aborted || performance.now() >= end) trace.issue = "timeout";
      else if (err?.name === "AbortError") trace.issue = "abort";
      else if (trace.issue !== "http") trace.issue = trace.stage === "headers" ? "connection" :
        trace.stage === "body" ? "interrupted" : "invalid";
      throw {status:trace.status};
    } finally {
      clearTimeout(timer);
    }
  }
  async function api(path, opts) {
    opts = opts || {};
    const method = opts.method || "GET";
    if (DEMO) {
      if(!window.REELSEEX_DEMO) await modulesReady;
      const DEMO_API=window.REELSEEX_DEMO;
      if (!DEMO_API) return Promise.reject({status: 0, error: "network", message: "Демо-режим недоступен: не загрузился demo.js"});
      return DEMO_API.request(method, path, opts.body);
    }
    const headers = {Authorization: "tma " + tg.initData};
    const init = {method, headers};
    if (path === "/actor" || path.startsWith("/actor/") || path === "/mini-studio/director" || path.startsWith("/mini-studio/director/") || path === "/tester-reports" || path.startsWith("/tester-reports/")) Object.assign(init,{credentials:"omit",redirect:"error",cache:"no-store"});
    if (opts.body !== undefined) { headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
    if (opts.file) { headers["Content-Type"] = "application/octet-stream"; init.body = opts.file; }
    if (method === "GET" && path === "/actor" && opts.actorTrace)
      return readActor(init, opts.actorTrace, opts.timeout || 16000, opts.validateProfile);
    if (method === "GET") return readApi(path, {...init,signal:opts.signal}, opts.timeout || 16000,
      opts.preferConfigured === true,path==="/me"?opts.startupTrace:null);
    // При потере ответа исход операции неизвестен. Повтор может создать второй заказ или списание.
    const controller = opts.timeout ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), opts.timeout) : null;
    if (controller) init.signal = controller.signal;
    try {
      const reply = await fetch(API + path, init);
      return parseReply(reply.status, await reply.text());
    } catch (e) {
      if (e && e.status !== undefined && !e.gateway) throw e;
      throw {status: 0, error: "network", message: "Связь прервалась. Обнови экран и проверь, выполнилось ли действие."};
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  // Загрузка клипа из приложения (§3.3 POST /montage/{id}/clips): тело — сами байты файла, не multipart.
  // В демо — через api() (мок добавляет клип, прогресс рисуем сами); по-настоящему — кусками с докачкой (uploadChunked).
  function uploadClip(mid, file, onProgress) {
    const nm = encodeURIComponent(file.name || "clip.mp4");
    if (DEMO) {
      let p = 0;
      const t = setInterval(() => { p = Math.min(p + 0.3, 0.9); if (onProgress) onProgress(p); }, 120);
      return api("/montage/" + mid + "/clips?name=" + nm, {method: "POST", body: {name: file.name, size: file.size, type: file.type}}).finally(() => clearInterval(t));
    }
    return uploadChunked(mid, file, nm, onProgress);
  }
  // Файл уходит кусками по CHUNK байт: POST /montage/{id}/uploads/{upid} (тело — кусок, Upload-Offset — его начало),
  // в конце POST …/finish. Свернули Telegram или моргнула сеть — теряется один кусок, а не весь файл: спрашиваем у
  // сервера, сколько уже лежит (GET …/uploads/{upid}), и продолжаем. upid — от имени, размера и даты файла, поэтому
  // тот же файл, выбранный заново после перезапуска приложения, тоже докачивается, а не грузится сначала.
  const CHUNK = 2 * 1024 * 1024;
  async function uploadId(file) {
    const key = [file.name, file.size, file.lastModified].join("|");
    try {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
      return Array.from(new Uint8Array(buf)).slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch (e) {
      let out = "";
      for (let i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
      return out;
    }
  }
  function sendPart(url, blob, offset, onLoaded) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const fail = (msg) => reject({status: 0, error: "network", message: msg});
      xhr.open("POST", API + url);
      xhr.timeout = 180000;
      xhr.setRequestHeader("Authorization", "tma " + tg.initData);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("Upload-Offset", String(offset));
      xhr.upload.onprogress = (ev) => { if (onLoaded) onLoaded(ev.loaded); };
      xhr.onload = () => { try { resolve(parseReply(xhr.status, xhr.responseText)); } catch (e) { reject(e); } };
      xhr.onerror = () => fail("Нет связи с сервером");
      xhr.onabort = () => fail("Загрузка прервана");
      xhr.ontimeout = () => fail("Сервер долго не отвечает");
      xhr.send(blob);
    });
  }
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  // Ждём, пока приложение снова на экране и есть сеть: в фоне iOS замораживает WebView, слать куски бесполезно.
  function waitActive() {
    const ok = () => !document.hidden && navigator.onLine !== false;
    if (ok()) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (!ok()) return;
        document.removeEventListener("visibilitychange", check); window.removeEventListener("online", check);
        resolve();
      };
      document.addEventListener("visibilitychange", check); window.addEventListener("online", check);
    });
  }
  async function uploadChunked(mid, file, nm, onProgress) {
    const base = "/montage/" + mid + "/uploads/" + (await uploadId(file));
    const report = (n) => { if (onProgress) onProgress(Math.min(n / file.size, 1)); };
    let have = null, fails = 0, finishing = false;
    for (;;) {
      try {
        if (have === null) have = (await api(base)).have;
        report(have);
        if (have >= file.size) {
          finishing = true;
          return await api(base + "/finish?size=" + file.size + "&name=" + nm, {method: "POST"});
        }
        const from = have;
        const r = await sendPart(base, file.slice(from, Math.min(from + CHUNK, file.size)), from, (n) => report(from + n));
        have = r.have; fails = 0;
      } catch (e) {
        if (e && e.error === "offset" && e.have !== undefined) {   // сервер помнит другое место — продолжаем с него
          if (finishing && e.have === 0) {
            // finish дошёл, а ответ потерялся: клип уже в монтаже — не грузим файл второй раз
            const mo = await api("/montage/" + mid).catch(() => null);
            if (mo && (mo.clips || []).some((c) => c.src === "app" && c.size === file.size)) return mo;
          }
          finishing = false; have = e.have;
          if (++fails > 8) throw {status: 0, error: "network", message: "Загрузка не идёт — попробуй ещё раз"};
          continue;
        }
        if (e && e.status) throw e;                                // ответ API: 413, 409 closed, 400 «не видео»…
        if (!document.hidden && ++fails > 6) throw e;              // сеть: в фоне ждём сколько нужно, на экране — 6 попыток
        have = null; finishing = false;
        await pause(Math.min(500 * Math.pow(2, fails), 8000));
        await waitActive();
      }
    }
  }
  // Ошибки по §2: 401 — экран «открой из Telegram», 402 — экран «не хватает кредитов», сеть — тост с «Повторить», остальное — тост.
  function handleError(e, retry) {
    if (!e || typeof e !== "object") e = {status: 0, message: String(e)};
    if (e.status === 401) { showAuth(); return; }
    if (e.status === 402) { haptic("warning"); openCard({type: "nocredits", need: e.need, have: e.have, message: e.message}); return; }
    haptic("error");
    if (e.status === 0) { toast(e.message || "Нет связи", retry ? {label: "Повторить", fn: retry} : null); return; }
    toast(e.message || httpMessage(e.status));
  }
  function showAuth() {
    // A denied Telegram session is not an ordinary network failure. Revoke
    // the local view and invalidate outstanding reads; never reuse old funds.
    bootRead?.abort();bootRead=null;
    walletRead++;failedWallet=S.me;
    S.director?.module?.balanceChanged?.(null);
    S.director?.module?.close();
    S.director=null;S.me=null;S.card=null;S.profile.topupOpened=false;
    dropFocus();
    forgetStartupTrace();
    stopPolls();
    S.fatal = () => stateBox("🔒", local("Открой приложение из Telegram","Open the app from Telegram"),
      local("Сеанс Telegram не подтверждён. Полностью закрой мини-приложение и заново открой «Студия» в чате с ботом. Предыдущий баланс недействителен для оплаты. Если уже нажал „Создать“, сначала проверь историю заказов после открытия. Не повторяй запуск, пока не проверишь его статус.",
        "The Telegram session could not be verified. Fully close the Mini App and reopen Studio from the bot chat. The previous balance cannot be used for payment. If you already tapped Create, check your order history after reopening. Do not start it again until you have checked its status."),
      [typeof tg?.close==="function"?h("button",{class:"act",onclick:()=>tg.close()},[local("Закрыть мини-приложение","Close Mini App")]):null,
        h("button", {class: "act", onclick: () => openBot()}, [local("Открыть чат с ботом","Open bot chat")])]);
    render();
  }

  // ---------- кнопки Telegram (Main/Secondary/Back) ----------
  const BTN = {main: null, secondary: null, wired: false, back: null};
  function setButtons(main, secondary) { BTN.main = main || null; BTN.secondary = secondary || null; }
  function applyButtons(view) {
    const fallback = [];
    if (inTelegram && tg.MainButton) {
      try {
        if (!BTN.wired) {
          // кнопки Telegram живут вне страницы и фокус с поля не снимают, а render() при фокусе в поле откладывается:
          // без dropFocus() «Дальше» после ввода текста меняла шаг, но экран не перерисовывался — кнопка «не нажималась»
          tg.MainButton.onClick(() => { if (BTN.main && BTN.main.active !== false) { dropFocus(); BTN.main.onClick(); } });
          if (hasSecondary) tg.SecondaryButton.onClick(() => { if (BTN.secondary && BTN.secondary.active !== false) { dropFocus(); BTN.secondary.onClick(); } });
          BTN.wired = true;
        }
        if (BTN.main) tg.MainButton.setParams(Object.assign({text: BTN.main.text.slice(0, 64), is_visible: true, is_active: BTN.main.active !== false}, mainColors(BTN.main.active !== false)));
        else tg.MainButton.setParams({is_visible: false});
        if (hasSecondary) {
          if (BTN.secondary) tg.SecondaryButton.setParams({text: BTN.secondary.text.slice(0, 64), is_visible: true, is_active: BTN.secondary.active !== false, position: "left"});
          else tg.SecondaryButton.setParams({is_visible: false});
        } else if (BTN.secondary) fallback.push(BTN.secondary);
      } catch (e) {
        try { tg.MainButton.hide(); tg.SecondaryButton?.hide(); } catch {}
        if (BTN.secondary) fallback.push(BTN.secondary);
        if (BTN.main) fallback.push(BTN.main);
      }
    } else {
      if (BTN.secondary) fallback.push(BTN.secondary);
      if (BTN.main) fallback.push(BTN.main);
    }
    document.body.classList.toggle("has-bar", fallback.length > 0);
    Array.from(view.querySelectorAll(".bottombar")).forEach((b) => b.remove());
    if (fallback.length) view.appendChild(h("div", {class: "bottombar"}, fallback.map((b, i) => h("button", {
      class: "bar-btn" + (b === BTN.main ? " primary" : ""), disabled: b.active === false, onclick: () => b.onClick()}, [b.text]))));
  }
  // фирменная главная кнопка: лайм с тёмным текстом; неактивная — приглушённая под тему
  function mainColors(active) {
    const light = themeName() === "light";
    if (active) return {color: "#c8ff3d", text_color: "#0b0a14"};
    return light ? {color: "#dcd9cf", text_color: "#6e6a85"} : {color: "#2a2740", text_color: "#9e9bb5"};
  }
  function mainProgress(on) { try { if (tg) { on ? tg.MainButton.showProgress(false) : tg.MainButton.hideProgress(); } } catch (e) { /* ignore */ } }
  function applyBack(fn) {
    BTN.back = fn || null;
    if (!inTelegram || !tg.BackButton) return;
    try {
      if (!BTN.backWired) { BTN.backWired = true; tg.BackButton.onClick(() => { if (BTN.back) { dropFocus(); BTN.back(); } }); }
      fn ? tg.BackButton.show() : tg.BackButton.hide();
    } catch (e) { /* ignore */ }
  }

  // ---------- опросы ----------
  function setPoll(name, fn, ms) { clearTimeout(S.timers[name]); S.timers[name] = setTimeout(() => { delete S.timers[name]; if (document.visibilityState !== "hidden") fn(); }, ms); }
  function stopPolls() { Object.keys(S.timers).forEach((k) => clearTimeout(S.timers[k])); S.timers = {}; }
  document.addEventListener("visibilitychange", () => {
    if(document.visibilityState==="hidden"){stopPolls();return;}
    if(S.profile.topupOpened&&S.tab==="profile"&&!S.card){S.profile.topupOpened=false;S.profile.fresh=true;void reloadMe();}
    render();
  });
  function checkActorSession(){
    if(S.card?.type==="actor"&&!sameActorSession()) {
      S.card.panel?.replaceChildren();
      render();
    }
  }
  window.addEventListener("pageshow",checkActorSession);
  window.addEventListener("focus",checkActorSession);
  window.addEventListener("focus",()=>{
    if(S.profile.topupOpened&&S.tab==="profile"&&!S.card&&!document.hidden){
      S.profile.topupOpened=false;S.profile.fresh=true;void reloadMe();
    }
  });

  // ---------- навигация ----------
  function go(tab, card) {
    if (S.tab === tab && !card && !S.card) { window.scrollTo(0, 0); return; }
    S.scroll[S.tab + (S.card ? ":card" : "")] = window.scrollY;
    if (S.card?.cleanup) S.card.cleanup();
    if (tab !== S.tab) S.tabBack = TAB_PARENT[tab] ? (TAB_PARENT[S.tab] ? S.tabBack || TAB_PARENT[S.tab] : S.tab) : null;
    S.tab = tab; S.card = card || null; S.montage.picker = null;
    if (tab === "profile") S.profile.fresh = false;
    if (tab === "trends" || tab === "sounds") {
      S[tab].loaded = false;
      S[tab].error = null;
    }
    stopPolls();
    render();
    window.scrollTo(0, 0);
  }
  function openCard(card) {
    if (card.type === "niche") S.profile.nicheDraft = undefined;   // иначе невыбранный вариант с прошлого раза висит «к сохранению»
    S.scroll[S.tab] = window.scrollY; S.card = card; stopPolls(); render(); window.scrollTo(0, 0);
  }
  function closeCard() {
    const back = S.card && S.card.back;
    S.card = null; stopPolls(); render();
    if (typeof back === "function") back();
    window.scrollTo(0, S.scroll[S.tab] || 0);
  }
  function simpleNavigation(){return !DEMO&&Boolean(S.me);}
  const isEnglish=()=>/^en(?:$|[-_])/i.test(tg?.initDataUnsafe?.user?.language_code||navigator.language||"ru");
  const local=(ru,en)=>isEnglish()?en:ru;
  function cabinetLink(value){
    return value==="https://reelseex.pro/web-studio/#profile"?value:null;
  }
  function initialRoute() {
    let p = "";
    try { p = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || ""; } catch (e) { p = ""; }
    const q = new URLSearchParams(location.search);
    p = String(p || q.get("screen") || q.get("tgWebAppStartParam") || "").trim();
    if (!p) return null;
    if (p === "director" && !DEMO) return {tab:"studio-home",director:true};
    if (p === "music" && !DEMO) return {tab:"music-home"};
    if (p === "video" && !DEMO) return {tab:"video-home"};
    if (p === "promo" && !DEMO) return {tab:"profile",card:{type:"promo"}};
    if (p === "anime" || p === "color") return {tab:"montage",card:{type:p}};
    if (!DEMO && /^media-[a-z0-9.-]+$/.test(p)) return {tab:"montage",card:{type:"media", tool:p.slice(6)}};
    if (p === "audio-song" && !DEMO) return {tab:"studio-home",card:{type:"audio",tool:"audio-song"}};
    if (p === "audio" && !DEMO) return {tab:"studio-home",card:{type:"audio"}};
    if (p === "media" && !DEMO) return {tab:"montage",card:{type:"media"}};
    if (p === "keys" && !DEMO) return {tab:"profile",card:{type:"keys"}};
    if (p === "admin" && S.me && S.me.is_admin && !DEMO) return {tab:"profile",card:{type:"admin"}};
    let m;
    if ((m = /^recover_(\d+)_(cat|pug|shepherd|source|photo)$/.exec(p))) return {tab: "generation", recover: [Number(m[1]), m[2]]};
    if ((m = /^m(\d+)$/.exec(p))) return {tab: "montage", montageId: Number(m[1])};
    if ((m = /^v(\d+)$/.exec(p))) return {tab: "trends", card: {type: "video", id: Number(m[1])}};
    if ((m = /^x(\d+)$/.exec(p))) return {tab: "generation", card: {type: "swap", id: Number(m[1])}};
    if (p === "story_cafe") return {tab: "reality", card: {type: "story"}};
    if (p === "x") return {tab: "generation"};
    const short = {m: "montage", s: "sounds", t: "trends", r: "radar", p: "profile"};
    if (short[p]) return {tab: short[p]};
    if (TAB_NAMES.includes(p)) return {tab: p};
    return null;
  }

  // ---------- рендер ----------
  function render() {
    if (document.activeElement && /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName) && document.activeElement.dataset.keep === "1") {
      S.renderPending = true;        // человек печатает — перерисуем, когда отпустит поле
      return;
    }
    S.renderPending = false;
    const view = $("#view"), bar = $("#tabbar");
    if(S.card||S.tab!=="studio-home"){
      if(S.director?.mode==="loading")S.director={...S.director,mode:"unknown"};
      else S.director?.module?.pause?.();
    }
    view.textContent = "";
    setButtons(null, null);
    let back = null;
    if (S.fatal) {
      bar.hidden = true; document.body.classList.remove("tabs-on");
      view.appendChild(S.fatal());
    } else if (!S.me) {
      bar.hidden = true; document.body.classList.remove("tabs-on");
      view.appendChild(h("div", {class: "top"}, [h("div", null, [brandMark(), h("div", {class: "sub"}, ["загружаю…"])])]));
      if(bootSlow){
        view.appendChild(stateBox("⏳",bootRecovering?"Восстанавливаем связь":"Подключаемся к Студии",bootRecovering?"Пробуем получить профиль ещё раз. Можно дождаться ответа, не закрывая Telegram.":"Профиль ещё загружается. Можно подождать или попробовать снова, не закрывая Telegram.",[
          h("button",{class:"act",onclick:()=>boot()},["Попробовать снова"])]));
      }else view.appendChild(skeleton(5));
    } else if (!S.me.onboarded && !simpleNavigation() && !directorEligible() && S.card?.type !== "keys" && !(S.storyVisit && ["reality", "generation", "profile"].includes(S.tab)) && !(S.me.is_admin && S.card?.type === "admin" && !DEMO)) {
      bar.hidden = true; document.body.classList.remove("tabs-on");
      view.appendChild(renderOnboarding());
      view.appendChild(astraButton());
      if (S.onb.step > 0) back = () => { S.onb.step -= 1; haptic(); render(); };
    } else {
      const directorHome = !simpleNavigation() && !S.card && S.tab==="studio-home" && directorEligible() && S.director?.mode==="enabled";
      bar.hidden = directorHome; document.body.classList.toggle("tabs-on",!directorHome);
      document.body.classList.toggle("simple-navigation",simpleNavigation());
      renderTabbar(bar);
      view.appendChild(h("div",{class:"quick-nav"},[
        h("button",{onclick:showSections,"aria-haspopup":"dialog"},[icon("directory"), "Все разделы"]),
        simpleNavigation()&&S.tab==="profile"&&!S.card?null:h("button",{class:"wallet",onclick:openCreditProfile},[walletLabel()])
      ]));
      if (DEMO) view.appendChild(h("div", {class: "demo-note"}, [inTelegram ? "Демо-режим: адрес API не задан в config.js" : "Демо-режим: данные ненастоящие, запросов в сеть нет"]));
      if (S.card) { view.appendChild(renderCard(S.card)); back = closeCard; }
      else {
        view.appendChild(renderTab(S.tab));
        if (TAB_PARENT[S.tab]) back = () => go(S.tabBack || TAB_PARENT[S.tab]);
      }
    }
    // вне Telegram нет нативной BackButton — рисуем свою
    if (back && !(inTelegram && tg.BackButton)) view.insertBefore(h("button", {class: "back", onclick: back}, ["← Назад"]), view.firstChild);
    applyButtons(view);
    if(!document.querySelector(".directory[open]"))applyBack(back);
  }
  function astraButton(compact=false){
    const en=/^en(?:$|[-_])/i.test(tg?.initDataUnsafe?.user?.language_code || navigator.language || "ru");
    const txt=(ru,eng)=>en?eng:ru;
    // Never trust a deep link or guest mock for this flag. The bot rechecks on entering.
    const mode=DEMO?"guest":S.me?.astra_director_mode;
    const project=mode==="project" || mode==="choice";
    const privateOwner=mode==="owner_private_active" || mode==="owner_private_idle" || mode==="owner_queue";
    const ready=project || mode==="owner_demo" || privateOwner;
    const note=project
      ?txt("Из твоих кадров: раскадровка и монтаж. Цену увидишь до подтверждения.","A storyboard and edit from your footage. Review the price before confirming.")
      :mode==="owner_demo"?txt("Закрытый тест на готовом клипе. Свои видео не принимаются. Бесплатно.","Private test on a fixed clip. No personal uploads or charge.")
      :mode==="owner_queue"?txt("Личная режиссура владельца: выбери модель и опиши сцену в чате. Планирование не списывает кредиты; перед генерацией проверь стоимость.","Private owner directing: choose a model and describe the scene in chat. Planning does not charge; review the price before generation.")
      :mode==="owner_private_active"?txt("Личная проверка владельца: открой чат, чтобы продолжить или посмотреть статус. Открытие ничего не списывает.","Private owner test: open the chat to continue or view the status. Opening does not charge.")
      :mode==="owner_private_idle"?txt("Личный режим владельца. Сейчас нет активной проверки; для нового платного прогона требуется новое согласование.","Private owner mode. No active test; a new paid run requires fresh approval.")
      :mode==="guest"?txt("Это демо Студии. Режиссура здесь не запускается.","This is a Studio preview. Directing is unavailable here.")
      :mode==="unavailable"?txt("Для этого аккаунта режиссура пока недоступна. Кредиты не списаны.","Directing is not available for this account. No credits charged.")
      :txt("Не удалось подтвердить доступ. Заказ не создан, кредиты не списаны.","Access could not be verified. No order created or credits charged.");
    const title=txt("Astra Режиссёр Pro","Astra Director Pro");
    const hint=h("small",{class:"astra-command",hidden:true},[txt("Если чат открылся без ответа, отправь ","If the chat opens without a reply, send "),h("code",null,["/start astrapro"])]);
    const url="https://t.me/"+BOT+"?start=astrapro";
    const action=ready?h("a",{class:"astra-action",href:url,target:"_blank",rel:"noopener noreferrer",onclick:(e)=>{
      hint.hidden=false;
      if(typeof tg?.openTelegramLink==="function"){
        try {tg.openTelegramLink(url,{force_request:true});e.preventDefault();} catch { /* anchor retains the exact payload */ }
      }
    }},[privateOwner?txt("Открыть личный режим","Open private mode"):mode==="owner_demo"?txt("Открыть тест в чате","Open test in chat"):txt("Открыть режиссуру в чате","Open directing in chat"),h("span",{"aria-hidden":"true"},["↗"])]):null;
    return h("section",{class:"astra-feature"+(compact?" astra-compact":""),"aria-label":title},[
      h("span",{class:"astra-eyebrow"},[txt("МОНТАЖ / РЕЖИССУРА","EDITING / DIRECTION")]),
      h("strong",{class:"astra-title"},[title]),h("p",{class:"astra-description"},[note]),action,hint]);
  }
  function showSections() {
    const list=h("div",{class:"directory-groups"});
    const dialog=h("dialog",{class:"directory","aria-labelledby":"directory-title"},[
      h("div",{class:"sheet-head"},[h("h2",{id:"directory-title"},["Все разделы"]),
        h("button",{class:"sheet-close",onclick:()=>dialog.close()},["Закрыть"])]),list]);
    function group(title,open=false){
      const body=h("div",{class:"sheet-list"});
      const heading=h("summary",null,[title]);
      const details=h("details",{open,hidden:true},[heading,body]);
      list.append(details);
      return (label,action)=>{
        details.hidden=false;
        if(typeof label!=="string")body.append(label);
        else body.append(h("button",{onclick:()=>{dialog.close();action();}},[label]));
      };
    }
    const visual=group("Видео и фото",true), edit=group("Монтаж и эффекты"),
      sound=group("Музыка и речь"), ideas=group("Тренды и авторы"), work=group("Мои работы"),
      account=group("Профиль и помощь");
    const card=(add,label,tab,type,props={})=>add(label,()=>go(tab,{type,...props}));
    visual(astraButton(true)); edit(astraButton(true));
    visual("Замена героя",()=>go("generation"));
    visual("Дополнить реальность",()=>go("reality"));
    card(visual,"Аниме · галерея","generation","anime");
    edit("Монтаж",()=>go("montage"));
    card(edit,"Цвет по референсу","montage","color");
    ideas("Тренды и разбор",()=>go("trends"));
    ideas("Тренд-звуки",()=>go("sounds"));
    ideas("Радар авторов",()=>go("radar"));
    card(work,"Мои монтажи","montage","past");
    account("Профиль и баланс",openCreditProfile);
    account("История баланса",()=>{S.profile.ledgerOpen=true;go("profile");loadLedger();});
    if(!DEMO){
      card(work,"Мои видео и фото","generation","orders");
      card(account,"API-ключи","profile","keys");
      card(account,"Промокод","profile","promo");
      if(S.me.is_admin)card(account,"Управление","profile","admin");
      const loading=h("p",{class:"hint",role:"status"},["Загружаем инструменты…"]);
      dialog.appendChild(loading);
      Promise.allSettled([
        S.me.mini_studio_enabled ? api("/mini-studio/models").then(({models})=>{
          for(const model of models)if(model.modes?.length)card(visual,model.name,"generation","mini-studio",{model:model.id});
          for(const [kind,label] of [["video","Создать видео"],["image","Создать фото"]]){
            if(models.some(m=>m.modes.some(mode=>mode.id.endsWith(kind) || mode.id===kind+"-edit")))
              card(visual,label,"generation","mini-studio",{kind});
          }
        }):null,
        loadMotionCatalog().then(tools=>{for(const t of tools||[])card(edit,t.name,"montage","media",{tool:t.id});}),
        api("/music/catalog").then(data=>{
          if(window.musicSongTool?.(data))card(sound,"Песня из аудио","studio-home","audio",{tool:"audio-song"});
          if(data.available)for(const t of [...data.tools,...(data.audio_tools||[])])
            card(sound,t.name,"studio-home","audio",{tool:t.id});
        })
      ]).then(results=>{
        if(results.some(r=>r.status==="rejected"))loading.textContent="Часть инструментов не загрузилась. Открой меню ещё раз.";
        else loading.remove();
      });
    }
    card(account,"Помощь","profile","help");
    const back=BTN.back;
    dialog.addEventListener("close",()=>{dialog.remove();if(BTN.back===dismiss)applyBack(back);},{once:true});
    const dismiss=()=>dialog.close();
    document.body.appendChild(dialog);dialog.showModal();applyBack(dismiss);
  }
  function studioOrders(){
    const english=/^en(?:$|[-_])/i.test(tg?.initDataUnsafe?.user?.language_code || navigator.language || "ru");
    const panel=h("div");
    const heading=h("h1",null,[english?"My videos and photos":"Мои видео и фото"]);
    const status=h("p",{role:"status",class:"orders-status"});
    let readEpoch=0;
    function stale(historyOK,walletOK){
      const message=walletOK
        ? (english?"Order history could not be loaded. Balance was refreshed.":"История не загрузилась. Баланс обновлён.")
        : historyOK
          ? (english?"Balance is unverified. Refresh before using it.":"Баланс не проверен. Обнови его перед оплатой.")
          : (english?"Balance and history could not be refreshed.":"Баланс и история не обновились.");
      status.replaceChildren(message,h("button",{type:"button",class:"act orders-retry",onclick:load},
          [english?"Refresh balance and history":"Обновить баланс и историю"]));
    }
    async function load(){
      const epoch=++readEpoch,owner=typeof S==="undefined"?null:S.me?.id;
      const current=()=>epoch===readEpoch&&(typeof S==="undefined"||(!S.fatal&&S.me?.id===owner));
      panel.replaceChildren(heading,status);
      status.textContent=english?"Loading orders…":"Загружаем заказы…";
      let orders=null;
      try{
        const result=await api("/mini-studio/generations",{timeout:7000});
        if(Array.isArray(result?.orders)&&result.orders.every(o=>o&&typeof o==="object"&&!Array.isArray(o)))orders=result.orders;
      }catch(e){
        if(!current())return;
        if(e?.status===401){showAuth();return;}
      }
      if(!current())return;
      // Preserve the history-before-wallet ordering for committed refunds, but
      // an ordinary history error must not suppress the independent balance read.
      const fresh=typeof reloadMe!=="function"||await reloadMe();
      if(!current())return;
      if(orders===null){stale(false,fresh);return;}
      status.textContent=orders.length?"":english?"No orders yet.":"Заказов пока нет.";
      if(!fresh)stale(true,false);
      try{show(orders);}catch{stale(false,fresh);}
    }
    function historyLink(order,label){
      try{
        const url=new URL(order.history_url);
        if(url.href==="https://reelseex.pro/web-studio/#profile")
          return h("a",{href:url.href,target:"_blank",rel:"noopener noreferrer"},[label]);
      }catch{ /* No unsafe or tokenized history links. */ }
      return null;
    }
    function show(orders){
      for(const order of orders) {
        if(order.recovered_original===true) {
          const link=historyLink(order,english?"Download original (sign in if needed)":"Скачать оригинал (войти при необходимости)");
          panel.append(section("№"+order.id,[
            h("p",null,[english?"Error · Recovered at no charge. Credits refunded.":"Ошибка · Восстановлен бесплатно. Кредиты возвращены."]),link
          ]));
          continue;
        }
        if(order.checking_start===true){
          panel.append(section("№"+order.id+" · "+(english?"Checking submission":"Проверяем запуск"),[
            h("p",null,[english?"No confirmation yet. Refresh in 15–20 minutes. Don’t start another order.":
              "Подтверждения запуска пока нет. Обнови статус через 15–20 минут. Не запускай заказ повторно."]),
            h("button",{type:"button",class:"act",onclick:load},
              [english?"Check status":"Проверить статус"])
          ]));
          continue;
        }
        const refunded=["error","done"].includes(order.status)&&order.refunded===true&&order.credits===0&&
          Number.isSafeInteger(order.returned_credits)&&order.returned_credits>0;
        const done=order.delivery==="document"?(english?"Original sent to Telegram":"Исходный файл отправлен в Telegram"):
          order.delivery==="sending"?(english?"Sending the original to Telegram":"Передаём оригинал в Telegram"):
          (english?"Order completed. Telegram delivery unconfirmed.":"Заказ завершён. Отправка оригинала в Telegram не подтверждена.");
        const phases={queued:english?"Queued":"В очереди",running:english?"Working":"В работе",done,
          error:english?"Error":"Ошибка"};
        const label=phases[order.status]||(english?"Status unavailable":"Статус недоступен");
        panel.append(section("№"+order.id,[
          h("p",null,[label+(refunded?(english?" · Credits refunded · ":" · Кредиты возвращены · ")+
            order.returned_credits+(english?" credits":" кр."):"")]),
          ["queued","running"].includes(order.status)?h("button",{type:"button",class:"act",onclick:load},
            [english?"Check status":"Проверить статус"]):null,
          order.status==="done"?h("p",null,[english?"Current file availability is unverified. Check the bot chat or Studio history. This does not start a new order.":
            "Доступность файла сейчас не подтверждена. Проверь чат с ботом или историю Studio. Это не запускает новый заказ."]):null,
          order.status==="done"?historyLink(order,english?"Check original in Studio history (sign in if needed)":"Проверить оригинал в истории Studio (войти при необходимости)"):null
        ]));
      }
    }
    void load();
    return panel;
  }
  function directorEligible() {
    if(DEMO || !S.me) return false;
    return (S.me.mini_director_enabled===true || S.director?.explicit===true) && S.director?.mode!=="legacy";
  }
  function directorNavigate(kind){
    if(kind==="files"){showSections();return;}
    if(kind==="library"||kind==="status"){openCard({type:"orders"});return;}
    if(kind==="music"){openCard({type:"audio"});return;}
    if(kind==="montage"){go("montage");return;}
    if(kind==="swap"){go("generation");return;}
    if(kind==="studio"&&S.me?.mini_studio_enabled){openCard({type:"mini-studio"});return;}
    showSections();
  }
  function directorFallback(d){
    if(S.director!==d)return;
    d.module?.close();d.mode="legacy";
    if(!S.card&&S.tab==="studio-home"){
      if(!simpleNavigation()&&d.defaultEntry&&S.me.onboarded&&S.montage.cur===undefined){
        void api("/montage/current",{timeout:5000}).then(c=>{
          if(S.director!==d||S.card||S.tab!=="studio-home"||document.querySelector(".directory[open]"))return;
          S.montage.cur=c&&c.montage?c.montage:null;
          if(S.montage.cur)S.tab="montage";
          render();
        }).catch(()=>{});
      }else if(!simpleNavigation()&&d.defaultEntry&&S.montage.cur&&S.me.onboarded)S.tab="montage";
      render();
    }
  }
  function renderStudioHome(){
    if(!directorEligible())return renderLegacyStudioHome();
    if(!S.director||S.director.owner!==S.me.id){
      S.director?.module?.close();
      S.director={owner:S.me.id,mode:"unknown",explicit:false,defaultEntry:false};
    }
    const d=S.director;
    if(d.mode==="enabled"&&d.module){
      queueMicrotask(()=>{if(S.director===d&&!S.card&&S.tab==="studio-home")d.module.resume();});
      return d.module.panel;
    }
    const english=/^en(?:$|[-_])/i.test(tg?.initDataUnsafe?.user?.language_code||navigator.language||"ru");
    if(d.mode==="unknown"){
      d.mode="loading";
      void (async()=>{
        try{
          if(!window.createMiniDirector&&!modulesDone){
            const script=document.getElementById("launch-director");
            await new Promise(resolve=>{
              const timer=setTimeout(done,2500);
              function done(){clearTimeout(timer);script?.removeEventListener("load",done);script?.removeEventListener("error",done);resolve();}
              script?.addEventListener("load",done,{once:true});script?.addEventListener("error",done,{once:true});
            });
          }
          if(S.director!==d)return;
          if(!window.createMiniDirector){directorFallback(d);return;}
          const data=await api("/mini-studio/director",{timeout:4500});
          if(S.director!==d)return;
          if(data?.enabled!==true){directorFallback(d);return;}
          d.module=window.createMiniDirector({h,api,keepInput,initial:data,language:english?"en":"ru",
            profilePaid:()=>S.director===d&&S.me?.id===d.owner&&S.me!==failedWallet?S.me.paid_credits:null,
            onNavigate:directorNavigate,onUnavailable:()=>directorFallback(d),
            onPaid:async()=>S.director===d&&await reloadMe()&&S.director===d?S.me?.paid_credits:null});
          d.mode="enabled";
          if(!S.card&&S.tab==="studio-home")render();
          else d.module.pause?.();
        }catch{directorFallback(d);}
      })();
    }
    return h("div",{class:"studio-home"},[
      h("div",{class:"studio-kicker"},["ReelseeX"]),
      h("h1",null,[english?"Studio":"Студия"]),
      h("p",{role:"status"},[english?"Checking director availability…":"Проверяем доступность режиссёра…"])
    ]);
  }
  function renderLegacyStudioHome() {
    const row=(ic,label,description,onClick)=>h("button",{class:"studio-row",onclick:onClick},[
      icon(ic),h("span",{class:"row-copy"},[h("strong",null,[label]),h("small",null,[description])]),
      h("span",{class:"chevron","aria-hidden":"true"},["›"])]);
    return h("div",{class:"studio-home"},[
      h("div",{class:"studio-kicker"},["ReelseeX"]),
      h("h1",null,["Студия"]),
      astraButton(),
      h("button",{class:"feature-swap",onclick:()=>go("generation")},[
        h("img",{src:"./assets/swap-frames.svg",alt:"",width:320,height:120}),
        h("span",{class:"feature-copy"},[h("strong",null,["Заменить героя"]),
          h("small",null,["Другой персонаж в твоём видео"]),h("span",{class:"feature-arrow","aria-hidden":"true"},["↗"])])]),
      h("h2",null,["Инструменты"]),
      h("div",{class:"studio-rows"},[
        !DEMO && S.me.mini_studio_enabled ? row("generation","Студия видео и фото","Выбрать модель и формат",()=>go("generation",{type:"mini-studio"})):null,
        row("generation","Дополнить реальность","Готовые сцены для твоего героя",()=>go("reality")),
        row("montage","Аниме-стили","Посмотреть примеры",()=>go("generation",{type:"anime"})),
        !DEMO ? row("sounds","Песня из аудио","Два варианта по твоей записи",()=>go("studio-home",{type:"audio",tool:"audio-song"})):null,
        row("sounds","Найти звук","Подборка для Reels",()=>go("sounds"))
      ])
    ]);
  }
  function renderTabbar(bar) {
    bar.textContent = "";
    const simple=simpleNavigation(),tabs=simple?SIMPLE_TABS:TABS;
    let current = S.card?.type==="audio" ? (simple?"music-home":"studio-home") : TAB_PARENT[S.tab] || S.tab;
    if(simple){
      if(S.card?.type==="audio"||["music-home","sounds"].includes(S.tab))current="music-home";
      else if(["generation","montage","video-home","reality"].includes(S.tab))current="video-home";
      else if(["trends","radar"].includes(S.tab))current="studio-home";
      else current=S.tab;
    }
    tabs.forEach(([id,ic,label,en])=>bar.appendChild(h("button",{class:"tab","aria-current":current===id?"page":null,
      onclick:()=>{haptic();go(id);}},[icon(ic),h("span",{class:"lab"},[simple?local(label,en):label])])));
  }
  function bigRoute(title,subtitle,fn,primary=false){
    return h("button",{class:"simple-route"+(primary?" simple-primary":""),onclick:fn},[
      h("strong",null,[title]),subtitle?h("small",null,[subtitle]):null,h("span",{"aria-hidden":"true"},["›"])]);
  }
  function renderMusicHome(){
    return h("div",{class:"simple-home"},[
      h("h1",null,[local("Музыка","Music")]),
      bigRoute(local("Создать музыку","Create music"),local("Песня, инструментал, голос","Song, instrumental, voice"),()=>openCard({type:"audio"}),true),
      bigRoute(local("Песня из аудио","Song from audio"),local("Используй свою запись","Use your own recording"),()=>openCard({type:"audio",tool:"audio-song"})),
      bigRoute(local("Озвучка, перевод и обработка","Voice, translation and audio tools"),local("Все функции звука","All audio tools"),()=>openCard({type:"audio"})),
      bigRoute(local("Тренд-звуки","Trending sounds"),null,()=>go("sounds"))
    ]);
  }
  function renderVideoHome(){
    return h("div",{class:"simple-home"},[
      h("h1",null,[local("Видео","Video")]),
      S.me?.mini_studio_enabled?bigRoute(local("Создать видео","Create video"),local("Описание, кадры, модели","Prompt, frames and models"),()=>openCard({type:"mini-studio",kind:"video"}),true):null,
      bigRoute(local("Монтаж видео","Edit video"),local("Собрать ролик из клипов","Combine clips into a video"),()=>go("montage")),
      bigRoute(local("Замена героя","Replace a character"),null,()=>go("generation")),
      bigRoute(local("Мои видео и фото","My videos and photos"),null,()=>openCard({type:"orders"})),
      h("details",{class:"simple-secondary"},[h("summary",null,[local("Фото и другие инструменты","Photos and other tools")]),
        S.me?.mini_studio_enabled?bigRoute(local("Создать фото","Create image"),null,()=>openCard({type:"mini-studio",kind:"image"})):null,
        bigRoute(local("Аниме","Anime"),null,()=>openCard({type:"anime"})),
        bigRoute(local("Цвет по референсу","Color by reference"),null,()=>openCard({type:"color"})),
        bigRoute(local("Инструменты видео","Video tools"),null,()=>openCard({type:"media"})),
        bigRoute(local("Дополнить реальность","Complete reality"),null,()=>go("reality"))])
    ]);
  }
  function renderTab(tab) {
    switch (tab) {
      case "studio-home": return renderStudioHome();
      case "music-home": return renderMusicHome();
      case "video-home": return renderVideoHome();
      case "montage": return renderMontageTab();
      case "generation": return renderSwapCard();
      case "reality": return section("Дополнить реальность", [
        h("p", null, ["Выбери готовую сцену и замени героя. Просмотр и черновик бесплатны."]),
        h("button", {class: "act", onclick: () => openCard({type: "story"})}, ["Бегемот в кафе · 6 с"])
      ]);
      case "sounds": return renderSoundsTab();
      case "trends": return renderTrendsTab();
      case "radar": return renderRadarTab();
      case "profile": return renderProfileTab();
      default: return renderTrendsTab();
    }
  }
  const cardModule={"tester-reports":"openTesterReports",audio:"mountMusicPanel",media:"openMotionTools",keys:"openStudioKeys","mini-studio":"openMiniStudio",anime:"openAnimePanel",color:"openColorPanel",admin:"openOwnerPanel"};
  function renderCard(card) {
    const dependency=cardModule[card.type];
    if(dependency && !window[dependency]){
      if(!modulesDone && !card.modulePending){
        card.modulePending=true;
        modulesReady.then(()=>{if(S.card===card)render();});
      }
      return stateBox("⏳",modulesDone?"Инструмент не загрузился":"Загружаем инструмент…",null,[
        h("button",{class:"act",onclick:()=>location.reload()},["Обновить"])]);
    }
    switch (card.type) {
      case "actor": {
        const allowed=()=>S.card===card && !DEMO && S.me?.actor_enabled===true && S.me.id===card.owner &&
          Number.isSafeInteger(card.owner) && card.owner>0 && sameActorSession();
        if(!allowed())return stateBox("🔒",local("Профиль недоступен","Profile unavailable"));
        if(!card.panel){
          const panel=card.panel=h("div",{class:"simple-home actor-panel"},local("Загружаю профиль…","Loading profile…"));
          import("./actor-profile.7e580ffdff539cb4.js").then(({mountActor})=>{
            if(allowed())mountActor({panel,allowed,h,api,local,section,confirmDialog,keepInput,openProfile:()=>go("profile")});
          }).catch(()=>{panel.textContent=local("Не удалось открыть профиль. Открой его заново.","Could not load the profile. Reopen it to try again.");});
        }
        return card.panel;
      }
      case "tester-reports":
        return !DEMO&&S.me?.tester_reports_enabled===true ? (card.panel ||= window.openTesterReports({h,api,section,local})) : stateBox("🔒",local("Кабинет недоступен","Tester access unavailable"));
      case "profile-settings": return renderLegacyProfileTab();
      case "promo": return trialPromoEntry();
      case "help": return section("Помощь",[
        h("p",null,["Выбери инструмент во «Всех разделах». Проверь цену до запуска. Баланс и операции доступны в профиле. "+(S.me.support || "")]),
        h("a",{class:"act link",href:"https://reelseex.pro/web-studio/faq",target:"_blank",rel:"noopener noreferrer"},["Частые вопросы и выбор модели"])
      ]);
      case "past": return renderHistory();
      case "orders": return card.panel ||= studioOrders();
      case "audio": return (card.panel ||= renderAudioPanel(card));
      case "media": return card.panel ||= motionPanel(card.tool);
      case "keys": return !DEMO ? (card.panel ||= window.openStudioKeys({
        api, base: () => API, h, section, row, confirm: confirmDialog, toast,
        cleanup: fn => { card.back = fn; card.cleanup = fn; }
      })) : stateBox("🔒", "Открой из Telegram");
      case "mini-studio": return (card.panel ||= window.openMiniStudio({
        h, api, onPaid:reloadMe, confirm: confirmDialog, initialKind:card.kind, initialModel:card.model,
        demo: DEMO, identity: () => sameActorSession() ? S.me?.id : null, openOrders: () => openCard({type:"orders"}),
        draft: card.model ? ((S.modelDrafts ||= Object.create(null))[card.model] ||= {}) : (S.miniStudioDraft ||= {}),
        upload: async file => {
          const reply = await fetch(API + "/mini-studio/references", {
            method: "POST", body: file, signal: AbortSignal.timeout(90000),
            headers: {Authorization: "tma " + tg.initData, "Content-Type": file.type},
          });
          return parseReply(reply.status, await reply.text());
        },
        onClose: cleanup => { card.back = cleanup; card.cleanup = cleanup; },
      }));
      case "anime": return (card.panel ||= window.openAnimePanel({
        h, api, demo: DEMO, confirm: confirmDialog,
        draft: (S.animeDraft ||= {}),
        topUp: openCreditProfile,
        onClose: (cleanup) => { card.back = cleanup; card.cleanup = cleanup; },
      }));
      case "color": return (card.panel ||= window.openColorPanel({
        h, demo: DEMO, price: S.me?.color_export || 0, onPaid: reloadMe,
        send: (path, body, signal) => fetch(API + path, {
          method: "POST", body, signal,
          headers: {Authorization: "tma " + tg.initData, "Content-Type": "application/octet-stream"},
        }),
        onClose: (cleanup) => { card.back = cleanup; card.cleanup = cleanup; },
      }));
      case "video": return renderVideoCard(card);
      case "montage": return renderMontageCard(card);
      case "admin": return S.me.is_admin && !DEMO ? (card.panel ||= window.openOwnerPanel({api, h, actor:S.me.id})) : stateBox("🔒", "Доступ закрыт");
      case "niche": return renderNicheCard(card);
      case "nocredits": return renderNoCredits(card);
      case "story": return renderStory(card);
      case "swap": return renderSwapCard(card);
      default: return stateBox("🤷", "Такого экрана нет", null, [h("button", {class: "act", onclick: closeCard}, ["Назад"])]);
    }
  }
  // снять фокус с поля ввода перед действием человека, чтобы render() не отложился (см. начало render)
  function dropFocus(except) {
    const a = document.activeElement;
    if (a && a !== except && /^(TEXTAREA|INPUT)$/.test(a.tagName) && a.dataset.keep === "1") { try { a.blur(); } catch (e) { /* ignore */ } }
  }
  // то же для нажатий на странице: на iOS касание кнопки фокус с поля не забирает
  document.addEventListener("click", (ev) => {
    const t = ev.target && ev.target.closest ? ev.target.closest("button, a, [role=button], .chip, .tab") : null;
    if (t) dropFocus(t);
  }, true);
  function keepInput(el) {
    el.dataset.keep = "1";
    el.addEventListener("blur", () => { if (S.renderPending) setTimeout(render, 120); });
    return el;
  }

  // ---------- онбординг ----------
  function renderOnboarding() {
    const O = S.onb, me = S.me, root = h("div");
    const steps = ["Ниша", "О себе", "Площадки"];
    if (O.step === 0) root.appendChild(h("div", {class: "hero"}, [
      h("img", {src: "./assets/logo.svg", alt: "", width: 58, height: 58}),
      h("div", null, [h("h1", null, ["Reelsee", h("b", null, ["X"])]), h("p", null, ["Шаг 1 из 3 · Выбери нишу"])])
    ]));
    else root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, [steps[O.step]]),
      h("div", {class: "sub"}, ["Шаг " + (O.step + 1) + " из 3"])])]));
    root.appendChild(h("div", {class: "dots", "aria-hidden": "true"}, steps.map((_, i) => h("span", {class: i <= O.step ? "on" : ""}))));
    if (O.step === 0) {
      root.appendChild(h("p", {class: "lead"}, ["Смонтирую ролик из клипов и подберу идеи для сценариев по твоей теме. На старте у тебя ",
        h("b", null, [plural(me.credits, "кредит", "кредита", "кредитов")]), "."]));
      root.appendChild(renderNichePicker({
        selectedSlug: O.slug, custom: O.custom,
        onPick: (slug) => { O.slug = slug; O.custom = ""; haptic(); render(); },
        onCustom: (text) => { O.custom = text; O.slug = null; }
      }));
      const ready = !!(O.slug || O.custom.trim().length >= 2);
      setButtons({text: "Дальше", active: ready && !O.saving, onClick: saveNiche}, null);
    } else if (O.step === 1) {
      const ta = keepInput(h("textarea", {"aria-label":"О себе", rows: 4, maxlength: 500, placeholder: "Например: тренер, веду блог о домашних тренировках без инвентаря. Аудитория — девушки 25–35"}));
      ta.value = O.about;
      ta.addEventListener("input", () => { O.about = ta.value; });
      root.appendChild(section("О себе", [h("p", {class: "hint", style: "margin:0 0 8px"}, ["Пара фраз: кто ты, о чём снимаешь, для кого. Так я смогу писать сценарии для твоей аудитории. Можно пропустить."]), ta]));
      setButtons({text: "Дальше", active: !O.saving, onClick: () => { O.step = 2; haptic(); render(); }},
        {text: "Пропустить", onClick: () => { O.about = ""; O.step = 2; haptic(); render(); }});
    } else {
      root.appendChild(section("Где публикуешь", [
        h("p", {class: "hint", style: "margin:0 0 10px"}, ["Выбери одну или несколько площадок."]),
        renderPlatformChips(O.platforms, (codes) => { O.platforms = codes; render(); })
      ]));
      setButtons({text: O.saving ? "Сохраняю…" : "Готово", active: !O.saving, onClick: finishOnboarding}, null);
    }
    return root;
  }
  function renderNichePicker(p) {
    const presets = (S.me && S.me.presets) || [];
    const input = keepInput(h("input", {type: "text", "aria-label":"Своя ниша", maxlength: 60, placeholder: "Своя ниша — напиши пару слов", value: p.custom || ""}));
    input.addEventListener("input", () => { p.onCustom(input.value); const chips = root.querySelectorAll(".chip[aria-pressed=\"true\"]"); chips.forEach((c) => c.setAttribute("aria-pressed", "false")); syncMain(); });
    // ввод в поле снимает пресет (onCustom → slug=null), поэтому активность кнопки — только по тексту: p.selectedSlug здесь
    // устарел с прошлого рендера и держал «Дальше»/«Сохранить нишу» активной при 1 символе или пустом поле
    function syncMain() { if (BTN.main) { BTN.main.active = input.value.trim().length >= 2; applyButtons($("#view")); } }
    const root = section("Ниша", [
      h("div", {class: "chips"}, presets.map((x) => h("button", {class: "chip", "aria-pressed": String(p.selectedSlug === x.slug), onclick: () => { input.value = ""; p.onPick(x.slug); }}, [x.title]))),
      h("div", {class: "field"}, [input])
    ]);
    return root;
  }
  function renderPlatformChips(selected, onChange) {
    const choices = (S.me && S.me.platform_choices) || [];
    return h("div", {class: "chips"}, choices.map((c) => h("button", {class: "chip", "aria-pressed": String(selected.includes(c.code)), onclick: () => {
      haptic();
      onChange(selected.includes(c.code) ? selected.filter((x) => x !== c.code) : selected.concat([c.code]));
    }}, [c.title])));
  }
  async function saveNiche() {
    const O = S.onb;
    if (O.saving) return;
    const body = O.slug ? {niche_slug: O.slug} : {custom_niche: O.custom.trim()};
    O.saving = true; mainProgress(true); render();
    try { S.me = await api("/me", {method: "PATCH", body}); O.step = 1; haptic("success"); }
    catch (e) { handleError(e, saveNiche); }
    finally { O.saving = false; mainProgress(false); render(); }
  }
  async function finishOnboarding() {
    const O = S.onb;
    if (O.saving) return;
    const body = {platforms: O.platforms, onboarded: true};
    if (O.about.trim()) body.about = O.about.trim();
    O.saving = true; mainProgress(true); render();
    try {
      S.me = await api("/me", {method: "PATCH", body});
      haptic("success");
      S.trends.loaded = false;
      if(!S.card)S.tab = "studio-home";
      toast("Готово! Профиль сохранён.");
    } catch (e) { handleError(e, finishOnboarding); }
    finally { O.saving = false; mainProgress(false); render(); }
  }

  let motionCatalog;
  function loadMotionCatalog() {
    return api("/v1/media-tools/catalog").then(({tools}) => (motionCatalog = tools));
  }
  function motionPanel(tool) {
    const box = h("div", null, ["Загружаем инструменты…"]);
    const prefix = "/v1/media-tools";
    const headers = {Authorization: "tma " + tg.initData};
    const tools = () => motionCatalog ? Promise.resolve(motionCatalog) : loadMotionCatalog();
    tools().then(catalog => {
      if(tool && !catalog.some(m=>m.id===tool)){box.textContent="Выбранный инструмент сейчас недоступен. Заказ не создан.";return;}
      box.replaceChildren(window.openMotionTools({
        catalog, initialTool:tool, canOrder: () => true, onPaid: reloadMe,
        request: async (path, options = {}) => {
          if (!options.body) return api(prefix + path, {method: options.method, body: options.json});
          const response = await fetch(API + prefix + path, {...options, headers: {...headers, ...options.headers}});
          return parseReply(response.status, await response.text());
        },
        download: async id => {
          const result = await fetch(API + prefix + "/orders/" + id + "/content", {headers});
          if (!result.ok) throw new Error("Видео недоступно для скачивания.");
          const object = URL.createObjectURL(await result.blob());
          const link = h("a", {href: object, download: "reelseex-" + id + ".mp4"});
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(object), 60000);
        },
      }));
    }).catch(() => box.replaceChildren(errorBox({message: "Каталог временно недоступен."}, () => {
      if (S.card?.type === "media") { S.card.panel = null; render(); }
    })));
    return box;
  }
  function motionEntry() {
    const slot = h("div");
    if (DEMO) return slot;
    const tools = motionCatalog ? Promise.resolve(motionCatalog) : loadMotionCatalog();
    tools.then(items => {
      if (items.length) slot.appendChild(h("button", {class: "act", onclick: () => openCard({type: "media"})},
        ["Инструменты для своих файлов"]));
    }).catch(() => {});
    return slot;
  }

  // ---------- Монтаж ----------
  function renderMontageTab() {
    const M = S.montage, root = h("div");
    if (M.cur === undefined) {
      if (!M.loading && !M.error) loadCurrent(false);
      root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Монтаж"]), h("div", {class: "sub"}, ["загружаю…"])])]));
      root.appendChild(M.error ? errorBox(M.error, () => { M.error = null; loadCurrent(false); }) : skeleton(4));
      return root;
    }
    const mo = M.cur;
    if (!mo) root.appendChild(renderNoMontage());
    else if (mo.status === "collecting") root.appendChild(renderEditor(mo));
    else root.appendChild(renderMontageState(mo, false));
    root.appendChild(h("button", {class: "color-entry", onclick: () => openCard({type: "color"})}, [
      h("span", {class: "color-entry-icon", "aria-hidden": "true"}, ["◐"]),
      h("span", null, [h("strong", null, ["Цвет по референсу"]), h("small", null, ["Кинонаборы и свой кадр"])]),
      h("span", {"aria-hidden": "true"}, ["›"]),
    ]));
    root.appendChild(motionEntry());
    root.appendChild(renderHistory());
    // опросы: клипы приходят из чата — current раз в 4 с; рендер — раз в 3 с
    if (!mo || mo.status === "collecting") setPoll("current", () => loadCurrent(true), 4000);
    else if (mo.status === "queued" || mo.status === "running") setPoll("progress", () => pollMontage(mo.id), 3000);
    else setPoll("current", () => loadCurrent(true), 6000);
    return root;
  }
  async function loadCurrent(quiet) {
    const M = S.montage;
    const previous = M.cur;
    if (!quiet) { M.loading = true; M.error = null; }
    try {
      const r = await api("/montage/current");
      if (quiet && (previous !== M.cur || M.busy || M.uploading)) return;
      const was = M.cur;
      M.cur = r && r.montage ? r.montage : null;
      if (M.cur) { if (!was || was.id !== M.cur.id) M.wishDraft = null; S.me && (S.me.credits = M.cur.credits); }
      else if (was && was.status !== "collecting" && quiet) M.cur = was;   // готовый/ошибочный держим на экране до «Нового монтажа»
      M.loading = false;
      if (S.tab === "montage" && !S.card) render();
    } catch (e) {
      M.loading = false;
      if (e.status === 401) { showAuth(); return; }
      if (!quiet) { M.error = e; if (S.tab === "montage") render(); }
      else if (S.tab === "montage" && !S.card) setPoll("current", () => loadCurrent(true), 6000);
    }
  }
  async function pollMontage(id) {
    const M = S.montage;
    try {
      const mo = await api("/montage/" + id);
      if (M.cur && M.cur.id === id) {
        const wasDone = M.cur.status !== mo.status && (mo.status === "done" || mo.status === "error");
        M.cur = mo;
        if (S.me) S.me.credits = mo.credits;
        if (wasDone) haptic(mo.status === "done" ? "success" : "error");
      }
      if (S.tab === "montage" && !S.card) render();
    } catch (e) {
      if (e.status === 401) { showAuth(); return; }
      if (S.tab === "montage" && !S.card) setPoll("progress", () => pollMontage(id), 5000);
    }
  }
  function renderNoMontage() {
    const M = S.montage;
    const box = h("div");
    box.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Монтаж"]), h("div", {class: "sub"}, ["нет текущего монтажа"])]), creditsBadge()]));
    box.appendChild(stateBox("📥", "Добавь видео — смонтирую", (/^en(?:$|[-_])/i.test(tg?.initDataUnsafe?.user?.language_code || navigator.language) ? "Turn your own clips into one edit. Add up to "+LIMITS.clips+" videos, then choose a style and music." : "Собери один ролик из своих клипов. Добавь видео кнопкой или пришли в чат с ботом (до " + LIMITS.clips + "). Выбери трек из библиотеки или добавь звук в Instagram после экспорта."),
      [h("button", {class: "act primary", disabled: M.busy || M.uploading, onclick: pickFiles}, ["➕ Добавить видео"]),
        h("button", {class: "act", disabled: M.busy || M.uploading, onclick: newMontage}, ["Новый монтаж"]), h("button", {class: "act", onclick: () => openBot()}, ["Открыть чат"])]));
    if (M.uploads.length) box.appendChild(section("Загрузка", renderUploadRows()));
    return box;
  }
  // ---------- загрузка клипов из приложения ----------
  const picker = h("input", {type: "file", accept: "video/*,.mp4,.mov", multiple: true, hidden: true, tabindex: "-1", "aria-hidden": "true"});
  picker.addEventListener("change", () => { const files = Array.from(picker.files || []); picker.value = ""; addFiles(files); });
  document.body.appendChild(picker);
  function pickFiles() { if (S.montage.uploading) return; haptic("impact"); picker.value = ""; picker.click(); }
  function limitsOf(mo) { return Object.assign({}, LIMITS, (mo && mo.limits) || {}); }
  function shortName(name) { return String(name || "видео").replace(/\.[a-z0-9]{1,5}$/i, "").slice(0, 60); }
  function upLabel(u) { return u.state === "wait" ? "в очереди" : u.state === "ok" ? "готово" : u.state === "err" ? (u.msg || "не загрузился") : u.pct + "%"; }
  function renderUploadRows() {
    return h("div", {class: "ups", id: "ups", "aria-live": "polite"}, S.montage.uploads.map((u) => h("div", {class: "up " + u.state}, [
      h("div", {class: "ln"}, [h("span", {class: "nm"}, [shortName(u.name)]), h("span", {class: "pct"}, [upLabel(u)])]),
      h("div", {class: "bar", "aria-hidden": "true"}, [h("i", {style: "width:" + (u.state === "ok" ? 100 : u.pct) + "%"})])
    ])));
  }
  function renderUploads() {   // прогресс — точечно, без перерисовки экрана
    const box = $("#ups");
    if (!box) return;
    S.montage.uploads.forEach((u, i) => {
      const el = box.children[i];
      if (!el) return;
      el.className = "up " + u.state;
      el.querySelector(".pct").textContent = upLabel(u);
      el.querySelector(".bar i").style.width = (u.state === "ok" ? 100 : u.pct) + "%";
    });
  }
  // Файлы из <input type=file>: проверки по mo.limits → нет монтажа — POST /montage → по одному POST …/clips с прогрессом.
  async function addFiles(files) {
    const M = S.montage;
    files = (files || []).filter((f) => f && f.size !== undefined);
    if (!files.length || M.uploading || M.busy) return;
    let mo = M.cur || null;
    const lim = limitsOf(mo), have = mo && mo.clips ? mo.clips.length : 0;
    if (have + files.length > lim.clips) {
      haptic("warning");
      toast("Максимум " + lim.clips + " клипов" + (have && have < lim.clips ? " — можно добавить ещё " + (lim.clips - have) : ""));
      return;
    }
    const big = files.find((f) => f.size > lim.upload_mb * 1024 * 1024);
    if (big) { haptic("warning"); toast("«" + shortName(big.name) + "» больше " + lim.upload_mb + " МБ — сожми или обрежь его"); return; }
    const empty = files.find((f) => !f.size);
    if (empty) { haptic("warning"); toast("«" + shortName(empty.name) + "» пустой — это не видео"); return; }
    M.uploading = true; M.uploads = files.map((f) => ({name: f.name, pct: 0, state: "wait", msg: null}));
    render();
    try {
      if (!mo) {
        mo = await api("/montage", {method: "POST", body: {}});
        M.cur = mo; M.wishDraft = null; M.picker = null; M.list = null;
        render();
      }
      for (let i = 0; i < files.length; i++) {
        const u = M.uploads[i];
        u.state = "up"; renderUploads();
        try {
          const out = await uploadClip(mo.id, files[i], (p) => { u.pct = Math.round(p * 100); renderUploads(); });
          u.pct = 100; u.state = "ok"; renderUploads();
          if (M.cur && M.cur.id === mo.id) { M.cur = out; if (S.me) S.me.credits = out.credits; }
          const warn = (out && out.warnings) || [];
          if (warn.length) { haptic("warning"); toast(warn.join(" ")); } else haptic("success");
          if (S.tab === "montage" && !S.card) render();
        } catch (e) {
          u.state = "err"; u.msg = e && e.message; renderUploads();
          if (e && e.status === 401) { showAuth(); return; }
          if (!e || !e.status) { const rest = files.slice(i); handleError(e, () => addFiles(rest)); break; }   // нет связи — остальные не шлём, «Повторить» догрузит их
          handleError(e);
          if (e.status === 404 || e.status === 409) { M.cur = undefined; break; }   // монтаж закрыт/отменён — перечитаем
        }
      }
    } catch (e) { handleError(e, () => addFiles(files)); }
    finally { M.uploading = false; M.uploads = []; if (S.tab === "montage" && !S.card) render(); }
  }
  // Купленные за звёзды кредиты (ими оплачивается замена героя) — часть общего баланса; сервер шлёт их в /me и в замене.
  function paidCredits() { const me = S.me || {}; return walletIsFresh()?Math.max(0, Math.min(Number(me.paid_credits) || 0, Number(me.credits) || 0)):0; }
  function creditsBadge(generation = false) {
    if(!walletIsFresh())return h("div",{class:"credits"},[walletLabel()]);
    if (generation) return h("div", {class: "credits"}, [h("b", null, [paidCredits() + " кр."]), "на генерацию"]);
    const me = S.me, cost = me && me.prices ? me.prices.montage : null;
    return h("div", {class: "credits" + (cost !== null && me.credits < cost ? " low" : "")}, [h("b", null, [plural(me.credits, "кредит", "кредита", "кредитов")]), cost !== null ? "монтаж · " + cost + " кр." : ""]);
  }
  async function newMontage() {
    const M = S.montage;
    if (M.busy || M.uploading) return;
    M.busy = true; render();
    try { M.cur = await api("/montage", {method: "POST", body: {}}); M.wishDraft = null; M.picker = null; haptic("success"); if (M.list) M.list = null; }
    catch (e) { handleError(e, newMontage); }
    finally { M.busy = false; if (S.tab === "montage") render(); }
  }
  function renderEditor(mo) {
    const M = S.montage, can = mo.can || {};
    const clips = mo.clips || [], total = clips.reduce((a, c) => a + (Number(c.duration) || 0), 0);
    const low = mo.credits < mo.cost;
    const root = h("div");
    root.appendChild(h("div", {class: "top"}, [
      h("div", null, [h("h1", null, ["Монтаж"]), h("div", {class: "sub"}, [clips.length ? plural(clips.length, "клип", "клипа", "клипов") + " · " + mmss(total) : "клипов пока нет"])]),
      h("div", {class: "credits" + (low ? " low" : "")}, [h("b", null, [plural(mo.credits, "кредит", "кредита", "кредитов")]), "монтаж · " + mo.cost + " кр."])
    ]));
    // клипы: из чата (src chat) и загруженные из приложения (src app, с именем файла)
    const lim = limitsOf(mo), full = clips.length >= lim.clips;
    const addBtn = h("button", {class: "act" + (clips.length ? "" : " primary"), disabled: M.uploading || M.busy || full, onclick: pickFiles}, [M.uploading ? "Загружаю…" : "➕ Добавить видео"]);
    const hint = "Добавь видео кнопкой или пришли в чат с ботом (до " + lim.clips + ").";
    if (clips.length) {
      root.appendChild(h("div", {class: "strip", role: "img", "aria-label": "Клипы по порядку"}, clips.map((c) =>
        h("div", {class: "seg", style: "flex-grow:" + Math.max(Number(c.duration) || 2, 2)}, [c.duration ? Math.round(c.duration) + " с" : "?"]))));
      root.appendChild(section("Клипы", [
        h("div", {class: "clips"}, clips.map((c) => h("div", {class: "clipc"}, [h("span", {class: "n"}, [String(c.n)]),
          c.src === "app" && c.name ? h("span", {class: "nm", title: c.name}, [shortName(c.name)]) : null,
          h("span", {class: "d"}, [c.duration ? Math.round(c.duration) + " с" : "?"]),
          h("button", {class: "x", "aria-label": "Убрать клип " + c.n, disabled: M.busy || M.uploading, onclick: () => removeClip(mo.id, c.n)}, ["×"])]))),
        M.uploads.length ? renderUploadRows() : null,
        h("div", {class: "acts"}, [addBtn]),
        h("p", {class: "hint"}, [full ? "Это максимум — " + lim.clips + " клипов." : hint])
      ]));
    } else {
      root.appendChild(h("div", {class: "strip empty"}, [hint.replace(/\.$/, "")]));
      root.appendChild(section(null, [M.uploads.length ? renderUploadRows() : null, h("div", {class: "acts" + (M.uploads.length ? "" : " flush")}, [addBtn])]));
    }
    // пожелание
    // PATCH /montage добавляет уточнение к брифу. Старый текст повторно не отправляем.
    const ta = keepInput(h("textarea", {rows: 2, maxlength: 1000, "data-dictate": true, "data-dictate-key": "montage-wish:" + mo.id, disabled: M.busy,
      "aria-label": mo.wish ? "Уточнение к пожеланию" : "Пожелание",
      placeholder: mo.wish ? "Что изменить? Например, без титров" : "Например, чередуй зал и закаты"}));
    ta.value = M.wishDraft || "";
    const saveBtn = h("button", {class: "act", disabled: !ta.value.trim() || M.busy || M.uploading,
      onclick: () => saveWish(mo.id, ta.value)}, [M.savingWish ? "Сохраняю…" : "Сохранить"]);
    ta.addEventListener("input", () => { M.wishDraft = ta.value; saveBtn.disabled = !ta.value.trim() || M.busy || M.uploading; });
    root.appendChild(section("Пожелание", [
      mo.summary || mo.wish ? h("p", {class: "understood"}, [h("b", null, ["Учту в монтаже · "]), mo.summary || mo.wish]) : null,
      ta, h("p", {class: "hint"}, ["Сохраню перед запуском."]), h("div", {class: "acts"}, [saveBtn])
    ]));
    // музыка
    const music = section("Музыка", []);
    if (mo.music === "own" && mo.own) {
      music.appendChild(row("🎵 Свой трек: " + mo.own, "Права на трек — на тебе. Заменить — пришли другой файл в чат.",
        h("button", {class: "act", disabled: M.busy || M.uploading, onclick: () => removeOwn(mo.id)}, ["Убрать"])));
      music.appendChild(h("p", {class: "hint"}, ["Трек вшивается в файл, тренд-звук при этом не используется. Выбрать другой режим:"]));
    }
    music.appendChild(h("div", {class: "segc", role: "group", "aria-label": "Музыка"}, MUSIC.map(([k, label]) =>
      h("button", {"aria-pressed": String(mo.music === k), disabled: M.busy || M.uploading, onclick: () => { if (mo.music !== k) patchMontage(mo.id, {music: k}); }}, [label]))));
    if (mo.music === "trend") music.appendChild(renderSoundBlock());
    else if (mo.music === "library") music.appendChild(h("p", {class: "hint"}, ["Бесплатный трек по настроению, вшит в файл" + (mo.sound ? " · в темпе звука «" + mo.sound.name + "»" : "") + "."]));
    else if (mo.music === "none") music.appendChild(h("p", {class: "hint"}, ["Живой звук клипов, без музыки."]));
    root.appendChild(music);
    // стиль
    const styles = mo.styles || {};
    const keys = STYLE_ORDER.filter((k) => k in styles).concat(Object.keys(styles).filter((k) => !STYLE_ORDER.includes(k)));
    root.appendChild(section("Стиль", h("div", {class: "chips", role: "group", "aria-label": "Стиль"}, keys.map((k) =>
      h("button", {class: "chip", "aria-pressed": String(mo.style === k), disabled: M.busy || M.uploading, onclick: () => { if (mo.style !== k) patchMontage(mo.id, {style: k}); }}, [styles[k]])))));
    // текст на экране
    root.appendChild(section(null, row("Текст на экране", "Пословные субтитры и надпись", sw(mo.captions !== false, "Текст на экране", () => patchMontage(mo.id, {captions: mo.captions === false}), M.busy || M.uploading))));
    if (low && clips.length) root.appendChild(h("p", {class: "warn center"},
      ["Не хватает " + (mo.cost - mo.credits) + " кр. Черновик останется в монтаже."]));
    root.appendChild(h("p", {class: "foot"}, [clips.length ? "Ролик — 9:16, до минуты." : "Настройки сохранятся — клипы можно добавить потом."]));
    const action = low && clips.length ? "Проверить баланс" : "Смонтировать · " + mo.cost + " кр.";
    setButtons({text: M.uploading ? "⏳ Загружаю клипы…" : M.savingWish ? "Сохраняю…" : action,
      active: clips.length > 0 && (low || can.go !== false) && !M.busy && !M.uploading, onClick: low ? openCreditProfile : goMontage},
      can.cancel === false ? null : {text: "Отмена", active: !M.busy && !M.uploading, onClick: cancelMontage});
    return root;
  }
  function renderSoundBlock() {
    return h("div", {class: "sound"}, [
      h("p", {class: "hint"}, ["Звук из Reels можно прослушать в Instagram. В экспорт он не добавляется."]),
      h("button", {class: "act link", onclick: () => go("sounds")}, ["Звуки из Instagram Reels"])
    ]);
  }
  async function patchMontage(id, fields, after) {
    const M = S.montage;
    if (M.busy || M.uploading) return;
    M.busy = true; haptic();
    if (M.cur && M.cur.id === id) Object.keys(fields).forEach((k) => { if (k !== "sound_id") M.cur[k] = fields[k]; });   // оптимистично
    render();
    try {
      const mo = await api("/montage/" + id, {method: "PATCH", body: fields});
      if (M.cur && M.cur.id === id) { M.cur = mo; if (S.me) S.me.credits = mo.credits; }
      if (after) after(mo);
    } catch (e) {
      handleError(e);
      if (e.status === 409 && e.error === "closed") M.cur = undefined;   // монтаж закрыт — перечитаем
      else if (e.status !== 401) loadCurrent(true);
    } finally { M.busy = false; if (S.tab === "montage" && !S.card) render(); }
  }
  async function persistWish(id, text) {
    const M = S.montage;
    const previous = M.cur?.wish;
    const mo = await api("/montage/" + id, {method: "PATCH", body: {wish: text.trim().slice(0, 1000)}});
    if (M.cur?.id !== id || mo.id !== id || mo.status !== "collecting" || !mo.wish || mo.wish === previous) {
      throw new Error("Сохранение пожелания не подтверждено. Проверь текст и попробуй снова.");
    }
    M.cur = mo; M.wishDraft = null;
    return mo;
  }
  async function saveWish(id, text) {
    const M = S.montage;
    if (M.busy || M.uploading || M.cur?.id !== id || !text.trim()) return;
    M.busy = M.savingWish = true; render();
    try {
      const mo = await persistWish(id, text);
      haptic("success"); toast(mo.summary ? "Понял так: " + mo.summary : "Сохранил");
    } catch (e) { handleError(e); }
    finally { M.busy = M.savingWish = false; if (S.tab === "montage" && !S.card) render(); }
  }
  async function removeClip(id, n) {
    const M = S.montage;
    if (!(await confirmDialog("Убрать клип " + n + "? Вернуть его можно, прислав файл ещё раз."))) return;
    M.busy = true; render();
    try { const mo = await api("/montage/" + id + "/clips/" + n, {method: "DELETE"}); if (M.cur && M.cur.id === id) M.cur = mo; haptic("impact"); }
    catch (e) { handleError(e); if (e.status !== 401) loadCurrent(true); }
    finally { M.busy = false; if (S.tab === "montage" && !S.card) render(); }
  }
  async function removeOwn(id) {
    const M = S.montage;
    M.busy = true; render();
    try { const mo = await api("/montage/" + id + "/own-track", {method: "DELETE"}); if (M.cur && M.cur.id === id) M.cur = mo; haptic("impact"); toast("Свой трек убрал"); }
    catch (e) { handleError(e); if (e.status !== 401) loadCurrent(true); }
    finally { M.busy = false; if (S.tab === "montage" && !S.card) render(); }
  }
  async function goMontage() {
    const M = S.montage, mo = M.cur;
    if (!mo || M.busy || M.uploading || mo.status !== "collecting") return;
    const wish = M.wishDraft?.trim();
    M.savingWish = Boolean(wish);
    M.busy = true; mainProgress(true); render();
    try {
      if (wish) {
        await persistWish(mo.id, wish);
        M.savingWish = false;
        if (S.tab !== "montage" || S.card) return;
      }
      await api("/montage/" + mo.id + "/go", {method: "POST"});
      haptic("success");
      if (M.cur && M.cur.id === mo.id) { M.cur.status = "queued"; M.cur.can = {go: false, cancel: false, again: false, sound: false, track: false}; }
      M.picker = null; M.list = null;
    } catch (e) {
      if (e.status === 402) { haptic("warning"); openCard({type: "nocredits", need: e.need !== undefined ? e.need : mo.cost, have: e.have !== undefined ? e.have : mo.credits, message: e.message}); }
      else { handleError(e); if (e.status === 409 || e.status === 0) loadCurrent(true); }
    } finally { M.busy = M.savingWish = false; mainProgress(false); if (S.tab === "montage" && !S.card) render(); }
  }
  async function cancelMontage() {
    const M = S.montage, mo = M.cur;
    if (!mo || M.busy || M.uploading) return;   // во время загрузки отмена неактивна: иначе остаток файлов уйдёт в закрытый монтаж (409)
    if (!(await confirmDialog("Отменить монтаж? Клипы и настройки пропадут."))) return;
    M.busy = true; render();
    try { await api("/montage/" + mo.id + "/cancel", {method: "POST"}); haptic("impact"); M.cur = null; M.wishDraft = null; M.picker = null; M.list = null; toast("Монтаж отменён"); }
    catch (e) { handleError(e, cancelMontage); if (e.status === 409) loadCurrent(true); }
    finally { M.busy = false; if (S.tab === "montage" && !S.card) render(); }
  }
  async function rerun(mo, action) {
    const M = S.montage;
    if (M.busy) return;
    M.busy = true; render();
    try {
      await api("/montage/" + mo.id + "/" + action, {method: "POST"});
      haptic("success");
      mo.status = "queued"; mo.result = mo.result || null; mo.can = {go: false, cancel: false, again: false, sound: false, track: false};
      if (M.cur && M.cur.id === mo.id) M.cur = mo;
      else if (S.card && S.card.type === "montage" && S.card.id === mo.id) S.cards["montage:" + mo.id] = mo;
      M.list = null;
    } catch (e) {
      if (e.status === 402) { haptic("warning"); openCard({type: "nocredits", need: e.need !== undefined ? e.need : mo.cost, have: e.have !== undefined ? e.have : mo.credits, message: e.message}); }
      else handleError(e, () => rerun(mo, action));
    } finally { M.busy = false; render(); }
  }
  // Экран состояния монтажа (queued/running/done/error/cancelled): во вкладке — для текущего, в карточке — для истории.
  function renderMontageState(mo, inCard) {
    const M = S.montage, can = mo.can || {}, res = mo.result || null, box = h("div");
    const clips = mo.clips || [], total = clips.reduce((a, c) => a + (Number(c.duration) || 0), 0);
    const sub = (clips.length ? plural(clips.length, "клип", "клипа", "клипов") + " · " + mmss(total) : "без клипов") + " · " + fmtDate(mo.updated_at || mo.created_at);
    box.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, [inCard ? "Монтаж #" + mo.id : "Монтаж"]), h("div", {class: "sub"}, [sub])]), creditsBadge()]));
    if (mo.status === "queued" || mo.status === "running") {
      box.appendChild(section(null, [
        spinner(null),
        h("p", {class: "title center"}, [mo.status === "queued" ? "⏳ В очереди — скоро начну" : "⏳ Монтирую · обычно 1–3 минуты"]),
        h("p", {class: "hint center"}, [DEMO ? "Демо показывает смену статусов. Файл в чат не отправляется." : "Скачиваю клипы → расшифровываю речь → собираю монтажный лист → монтирую → проверяю. Прогресс и готовый ролик пришлю в чат, здесь обновлю статус."])
      ]));
      if (mo.sound && mo.music === "trend") box.appendChild(section("Звук", [h("div", {class: "name"}, ["🎶 " + mo.sound.name]), mo.sound.bpm ? h("div", {class: "meta"}, [mo.sound.bpm + " BPM"]) : null]));
      setPoll("progress", () => inCard ? pollCardMontage(mo.id) : pollMontage(mo.id), 3000);
    } else if (mo.status === "done" && res) {
      const head = ["✅ Готово · " + Math.round(res.duration || 0) + " с"];
      const styles = mo.styles || {};
      if (res.style && res.style !== "auto") head.push(styles[res.style] ? styles[res.style].toLowerCase() : res.style);
      box.appendChild(section(null, [
        h("p", {class: "title", style: "margin:0 0 6px"}, [head.join(" · ")]),
        DEMO ? h("p", {class: "lead"}, ["Демо завершено. В реальном заказе ролик придёт в чат с ботом."]) :
          res.delivery === "document" && res.file_id ? h("p", {class: "lead"}, ["🎥 Исходный MP4 — в чате с ботом. ",
            h("button", {class: "lnk", onclick: () => openBot()}, ["Открыть чат"])]) :
          h("div", {class: "lead"}, [
            h("p", null, ["Монтаж готов, но отправка документа MP4 не подтверждена. Не запускай новый монтаж ради выдачи."]),
            h("p", {class: "hint"}, ["В боте открой «Монтаж» → «История» → монтаж №" + mo.id + " → «Получить видео», если кнопка доступна. Это не новый рендер."]),
            h("button", {class:"lnk", onclick: () => openBot()}, ["Открыть чат"]), " · ",
            h("button", {class:"lnk", onclick: () => inCard ? pollCardMontage(mo.id) : pollMontage(mo.id)}, ["Проверить отправку"])
          ]),
        (res.notes || []).length ? h("ul", {class: "notes"}, res.notes.map((n) => h("li", null, [String(n)]))) : null
      ]));
      const mode = res.mode || mo.music;
      if (mode === "trend" && (res.sound || mo.sound)) {
        const snd = res.sound || mo.sound;
        box.appendChild(section("Звук", [
          h("div", {class: "name"}, ["🎶 " + snd.name]),
          h("p", {class: "hint", style: "margin-top:4px"}, ["Нажми — скопируется название для Instagram"]),
          h("div", {class: "acts"}, [h("button", {class: "act", onclick: () => copyText(snd.name)}, ["📋 Скопировать"]),
            snd.link_shorts ? h("button", {class: "act link", onclick: () => openLink(snd.link_shorts)}, ["▶️ Ролики под звуком"]) : null]),
          res.trend_hint ? h("p", {class: "how", style: "margin-top:10px"}, [h("b", null, ["Как поставить звук: "]), res.trend_hint]) : null
        ]));
      } else if (mode === "library" && res.track) {
        box.appendChild(section("Музыка", [h("p", {class: "lead"}, ["🎧 «" + (res.track.title || "трек") + "»" + (res.track.author ? " — " + res.track.author : "")]),
          h("p", {class: "hint"}, ["Бесплатный трек вшит в файл. Хочешь тренд — в Instagram замени звук: громкость оригинала 0."])]));
      } else if (mode === "own") box.appendChild(section("Музыка", [h("p", {class: "lead"}, ["🎵 Твой трек" + (mo.own ? " «" + mo.own + "»" : "") + " — вшит в видео."])]));
      else if (mode === "none") box.appendChild(section("Музыка", [h("p", {class: "lead"}, ["🔇 Без музыки — живой звук клипов."])]));
      const acts = h("div", {class: "acts"});
      if (can.again) acts.appendChild(h("button", {class: "act", disabled: M.busy, onclick: () => rerun(mo, "again")}, ["🔄 Другой вариант · " + mo.cost + " кр."]));
      if (can.sound) acts.appendChild(h("button", {class: "act", disabled: M.busy, onclick: () => rerun(mo, "sound")}, ["🔁 Другой звук · " + mo.cost + " кр."]));
      if (can.track) acts.appendChild(h("button", {class: "act", disabled: M.busy, onclick: () => rerun(mo, "track")}, ["🎧 Другой трек · " + mo.cost + " кр."]));
      if (acts.childNodes.length) box.appendChild(section("Ещё варианты", [acts, h("p", {class: "hint"}, ["Каждый рендер — " + mo.cost + " кр.; если не получится, кредиты вернутся."])]));
    } else if (mo.status === "error") {
      box.appendChild(stateBox("😕", "Не получилось", mo.error || "Что-то пошло не так при монтаже. Кредиты вернул.",
        can.again ? [h("button", {class: "act", disabled: M.busy, onclick: () => rerun(mo, "again")}, ["Попробовать ещё раз · " + mo.cost + " кр."])] : null));
    } else if (mo.status === "cancelled") {
      box.appendChild(stateBox("🚫", "Монтаж отменён", null, null));
    } else if (mo.status === "collecting") {
      box.appendChild(stateBox("🎬", "Этот монтаж сейчас в работе", "Открой вкладку «Монтаж» — там клипы и настройки.", [h("button", {class: "act primary", onclick: () => go("montage")}, ["К монтажу"])]));
    }
    if (!inCard && mo.status !== "queued" && mo.status !== "running") {
      setButtons({text: "🎬 Новый монтаж", active: !M.busy, onClick: newMontage}, null);
    }
    return box;
  }
  function copyText(text) {
    const done = () => { haptic("success"); toast("Скопировал: " + text); };
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, () => toast(text)); return; } } catch (e) { /* ниже */ }
    toast(text);
  }
  function renderHistory() {
    const M = S.montage;
    if (M.list === null && !M.listLoading && !M.listError) loadHistory();
    const box = section("История", []);
    if (M.list === null) { box.appendChild(M.listError ? h("p", {class: "warn"}, ["Историю не загрузил. ", h("button", {class: "lnk", onclick: loadHistory}, ["Повторить"])]) : skeleton(2)); return box; }
    if (!M.list.length) { box.appendChild(h("p", {class: "hint", style: "margin:0"}, ["Прошлых монтажей пока нет."])); return box; }
    const icons = {done: "✅", error: "⚠️", cancelled: "🚫", queued: "⏳", running: "⏳"};
    M.list.forEach((m) => {
      if (M.cur && m.id === M.cur.id) return;
      const clips = m.clips || [];
      box.appendChild(h("button", {class: "item", onclick: () => { S.cards["montage:" + m.id] = m; openCard({type: "montage", id: m.id}); }}, [
        h("div", {class: "t"}, [(icons[m.status] || "▫️") + " " + (m.status === "done" && m.result ? Math.round(m.result.duration || 0) + " с · " : "") + (STATUS[m.status] || m.status)]),
        h("div", {class: "m"}, [[plural(clips.length, "клип", "клипа", "клипов"), m.summary || (m.sound && m.sound.name) || null, fmtDate(m.updated_at || m.created_at)].filter(Boolean).join(" · ")])
      ]));
    });
    return box;
  }
  async function loadHistory() {
    const M = S.montage;
    M.listLoading = true; M.listError = null;
    try { M.list = await api("/montages?limit=20") || []; }
    catch (e) { if (e.status === 401) { showAuth(); return; } M.listError = e; }
    finally { M.listLoading = false; if (S.tab === "montage" && (!S.card || S.card.type==="past")) render(); }
  }
  function renderMontageCard(card) {
    const key = "montage:" + card.id, mo = S.cards[key];
    if (mo === undefined) { loadCardMontage(card.id); return h("div", null, [h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Монтаж #" + card.id])])]), skeleton(3)]); }
    if (mo && mo.__error) return errorBox(mo.__error, () => { delete S.cards[key]; render(); });
    const box = renderMontageState(mo, true);
    if (mo.status !== "queued" && mo.status !== "running") setButtons({text: "🎬 Новый монтаж", active: !S.montage.busy, onClick: () => { closeCard(); go("montage"); newMontage(); }}, null);
    return box;
  }
  async function loadCardMontage(id) {
    const key = "montage:" + id;
    S.cards[key] = null;
    try { S.cards[key] = await api("/montage/" + id); }
    catch (e) { if (e.status === 401) { showAuth(); return; } S.cards[key] = {__error: e}; }
    if (S.card && S.card.type === "montage" && S.card.id === id) render();
  }
  async function pollCardMontage(id) {
    try {
      const mo = await api("/montage/" + id);
      const was = S.cards["montage:" + id];
      S.cards["montage:" + id] = mo;
      if (S.me) S.me.credits = mo.credits;
      if (was && was.status !== mo.status && (mo.status === "done" || mo.status === "error")) haptic(mo.status === "done" ? "success" : "error");
      if (S.montage.cur && S.montage.cur.id === id) S.montage.cur = mo;
    } catch (e) { if (e.status === 401) { showAuth(); return; } }
    if (S.card && S.card.type === "montage" && S.card.id === id) render();
  }
  function openCreditProfile() {
    go("profile");
  }
  function renderNoCredits(card) {
    const me = S.me, need = card.need, have = card.have !== undefined ? card.have : me.credits;
    const text = card.paidOnly
      ? "Для замены героя нужно " + need + ", доступно " + have + "."
      : need !== undefined ? "Нужно " + plural(need, "кредит", "кредита", "кредитов") + ", у тебя " + have + "." : (card.message || "Не хватает кредитов.");
    const box = stateBox("💳", card.paidOnly ? "Не хватает кредитов для замены" : "Не хватает кредитов", text + " Покупки в Telegram отключены.", [
      h("button", {class: "act primary", onclick: openCreditProfile}, ["Баланс"]),
      h("button", {class: "act", onclick: closeCard}, ["Назад"])
    ]);
    return box;
  }

  // ---------- Звуки ----------
  // ---------- замена героя в ролике (§3.7) ----------
  // Сырые байты файла в ручку (ролик или фото): не multipart, прогресс — по upload.onprogress. В демо — через api().
  function sendRaw(path, file, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open("POST", API + path);
      x.setRequestHeader("Authorization", "tma " + tg.initData);
      x.setRequestHeader("Content-Type", file.type || "application/octet-stream");
      x.upload.onprogress = (ev) => { if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total); };
      x.onload = () => { try { resolve(parseReply(x.status, x.responseText)); } catch (e) { reject(e); } };
      x.onerror = () => reject({status: 0, error: "network", message: "Нет связи с сервером"});
      if (path.includes("/photo?")) x.timeout = 120000;
      x.ontimeout = () => reject({status: 0, message: "Истекло время загрузки"});
      x.send(file);
    });
  }
  const swapVideoPicker = h("input", {type: "file", accept: "video/*,.mp4,.mov", hidden: true, tabindex: "-1", "aria-hidden": "true"});
  const swapPhotoPicker = h("input", {type: "file", accept: "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif", multiple: true, hidden: true, tabindex: "-1", "aria-hidden": "true"});
  let castPhotoTarget = null;
  swapVideoPicker.addEventListener("change", () => { const f = swapVideoPicker.files && swapVideoPicker.files[0]; swapVideoPicker.value = ""; if (f) swapUpload("source", f); });
  swapPhotoPicker.addEventListener("change", () => {
    const files = Array.from(swapPhotoPicker.files || []);
    swapPhotoPicker.value = "";
    const target = castPhotoTarget;
    castPhotoTarget = null;
    if (files.length && target) uploadCastPhotos(target, files);
    else if (files.length) uploadHeroPhotos(files);
  });
  document.body.appendChild(swapVideoPicker); document.body.appendChild(swapPhotoPicker);

  const swapToggle = sw;      // переключатель из помощников: внутри функций ниже имя sw занято самой заменой
  function swapOnScreen() { return S.card ? S.card.type === "swap" : S.tab === "generation"; }
  function swapSet(sw) { S.swap.cur = sw; if (sw && S.me) { S.me.credits = sw.credits; if (sw.paid_credits !== undefined) S.me.paid_credits = sw.paid_credits; } }
  async function loadSwap(quiet) {
    const W = S.swap;
    if (!quiet) { W.loading = true; W.error = null; }
    try {
      const r = await api("/swap/current");
      W.info = {enabled: !!r.enabled, price_per_s: r.price_per_s, limits: r.limits};
      const was = W.cur;
      // готовую или упавшую замену держим на экране, пока человек сам не начнёт новую
      if (r.swap) swapSet(r.swap); else if (!(quiet && was && (was.status === "done" || was.status === "error"))) W.cur = null;
      W.loading = false;
    } catch (e) {
      W.loading = false;
      if (e.status === 401) { showAuth(); return; }
      if (!quiet) W.error = e;
    }
    if (swapOnScreen()) render();
  }
  async function loadSwapById(id) {
    const W = S.swap;
    W.loading = true; W.error = null;
    try {
      const sw = await api("/swap/" + id);
      if (W.historyId === id) {
        if (!W.info) W.info = {enabled: true, price_per_s: sw.price_per_s, limits: sw.limits};
        swapSet(sw);
      }
    } catch (e) { if (e.status === 401) { showAuth(); return; } if (W.historyId === id) W.error = e; }
    W.loading = false;
    if (swapOnScreen()) render();
  }
  async function pollSwap(id) {
    try {
      const sw = await api("/swap/" + id);
      const was = S.swap.cur;
      if (was && was.id === id) {
        if (was.status !== sw.status && (sw.status === "done" || sw.status === "error")) { haptic(sw.status === "done" ? "success" : "error"); S.swap.list = null; }
        swapSet(sw);
      }
    } catch (e) { if (e.status === 401) { showAuth(); return; } }
    if (swapOnScreen()) render();
  }
  async function loadSwapList() {
    S.swap.list = undefined;
    try { S.swap.list = await api("/swaps?limit=10"); } catch (e) { S.swap.list = []; }
    if (swapOnScreen()) render();
  }
  async function swapAct(fn) {
    const W = S.swap;
    if (W.busy) return;
    W.busy = true; haptic("impact"); render();
    try { await fn(); haptic("success"); } catch (e) { handleError(e); }
    finally { W.busy = false; if (swapOnScreen()) render(); }
  }
  function swapRecover(id, choice) {
    return swapAct(async () => {
      const draft = await api("/swap/" + id + "/recover/" + choice, {method: "POST"});
      Object.assign(S.swap, {text: "", link: "", consent: false, previewId: null, photoErrors: [], list: null});
      swapSet(draft);
      openCard({type: "swap", id: draft.id});
    });
  }
  function swapNew() { return swapAct(async () => { S.swap.text = ""; S.swap.link = ""; S.swap.consent = false; S.swap.previewId = null; S.swap.photoErrors = []; swapSet(await api("/swap", {method: "POST"})); }); }
  function sendSwapFile(path, file, extra) {
    if (DEMO) return api(path,{method:"POST",body:{name:file.name,size:file.size,type:file.type,...extra}});
    return sendRaw(path,file,swapUploadProgress);
  }
  async function swapUpload(kind, file) {
    const W = S.swap, sw = W.cur;
    if (!sw || sw.status !== "draft" || W.busy) return;
    if (file.size > (sw.limits.upload_mb || 200) * 1024 * 1024) {
      toast("«" + shortName(file.name) + "» больше " + sw.limits.upload_mb + " МБ"); return;
    }
    const nm = encodeURIComponent(file.name || "video.mp4");
    W.busy = true; W.up = {name: file.name, pct: 0}; render();
    try {
      const result = await sendSwapFile("/swap/" + sw.id + "/source?name=" + nm, file);
      swapSet(result);
      haptic("success");
    } catch (e) { handleError(e, () => swapUpload(kind, file)); }
    finally { W.busy = false; W.up = null; if (swapOnScreen()) render(); }
  }
  function swapUploadProgress(pct) {
    if (!S.swap.up) return;
    S.swap.up.pct = pct;
    const bar = document.querySelector(".up.swap .bar i");
    if (bar) bar.style.width = Math.round(pct * 100) + "%";
  }
  async function uploadHeroPhotos(files, retry) {
    const W = S.swap, sw = W.cur;
    if (!sw || sw.status !== "draft" || W.busy) return;
    const max = sw.limits.max_photos || 4;
    if (files.length > max) { toast("Выбери до " + max + " фото за раз."); return; }
    if (W.photoDraft !== sw.id) { W.photoDraft = sw.id; W.photoErrors = []; }
    W.busy = true;
    try {
      if (retry) await api("/swap/" + sw.id);
      for (const [index, file] of files.entries()) {
        const failures = W.photoErrors.filter(e => e.file !== file);
        W.photoErrors = failures;
        W.up = {name:file.name, pct:0}; if (swapOnScreen()) render();
        const validType = file.name.includes(".") ? /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name)
          : /^image\/(jpeg|png|webp|hei[cf])$/i.test(file.type);
        if (!file.size || file.size > sw.limits.photo_mb * 1024 * 1024 || !validType) {
          failures.push({file, message:"Нужен JPEG, PNG, WebP или HEIC до " + sw.limits.photo_mb + " МБ."}); continue;
        }
        const nm = encodeURIComponent(file.name);
        try {
          const digest = DEMO ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),
            n=>n.toString(16).padStart(2,"0")).join("") : null;
          const result = await sendSwapFile("/swap/" + sw.id + "/photo?append=true&name=" + nm, file, {file,digest});
          if (W.cur?.id === sw.id) { swapSet(result); W.consent = false; }
        } catch (e) {
          if (e.status === 401) { showAuth(); return; }
          const remaining = (!e.status || e.status >= 500 || e.status === 429) ? files.slice(index) : null;
          failures.push({file,message:e.message || "Ошибка загрузки",remaining});
          if (remaining) break;
        }
      }
    } catch (e) { handleError(e); }
    finally { W.busy = false; W.up = null; if (swapOnScreen()) render(); }
  }
  function removeHeroPhoto(sw, photo) {
    return swapAct(async () => {
      const id = encodeURIComponent(photo.id);
      swapSet(await api("/swap/" + sw.id + "/photo?photo_id=" + id, {method: "DELETE"}));
      S.swap.consent = false; S.swap.previewId = null;
    });
  }
  function swapLink() {
    const W = S.swap, url = (W.link || "").trim();
    if (!/^https?:\/\//i.test(url)) { toast("Нужна ссылка, начинающаяся с https://"); return; }
    return swapAct(async () => { swapSet(await api("/swap/" + W.cur.id + "/source-link", {method: "POST", body: {url}})); W.link = ""; });
  }
  function swapSubject() {
    const W = S.swap, text = (W.text || "").trim();
    if (text.length < 2) { toast("Напиши, кого вставить: например, «капибара»"); return; }
    if (/(?:^|\s)(?:замени|заменить|поменяй|всех|обоих|обеих|двух|троих|четверых|нескольких)(?=\s|$)|→|->/iu.test(text)) {
      if (!W.cur.source) { toast("Сначала добавь исходное видео"); return; }
      toast("Для нескольких героев выбери «Описать замену нескольких в чате».");
      return;
    }
    return swapAct(async () => {
      if (W.cur.subject?.mode === "photo" && !(await confirmDialog("Заменить загруженные фото подбором по названию?"))) return;
      W.photoErrors = []; W.previewId = null;
      swapSet(await api("/swap/" + W.cur.id + "/subject", {method: "POST", body: {text}})); W.consent = false; });
  }
  function swapGo() {
    const W = S.swap, sw = W.cur;
    if (sw.subject?.mode === "cast" && castDraft(sw).edits.size) {
      toast("Сначала сохрани описания героев и фона."); return;
    }
    if (sw.needs_consent && !W.consent) { haptic("warning"); toast("Подтверди, что на фото ты или у тебя есть разрешение этого человека"); return; }
    return swapAct(async () => {
      if (!(await confirmDialog("Запустить " + ({wan:"Wan 3.0", magi:"MAGI-2 · по референсам", seedance:"Seedance 2.6 Flash · Edit 720p", pro:"Kling", lite:"H3", nemesis:"Nemesis"}[sw.quality]) + " за " + sw.cost + " кр.?"))) return;
      let r;
      try { r = await api("/swap/" + sw.id + "/go", {method: "POST", body: {consent: !!W.consent, expected: sw.updated_at, price: sw.cost, model: sw.quality}}); }
      catch (e) {
        if (e && e.status === 402) { haptic("warning"); openCard({type: "nocredits", paidOnly: true, need: e.need !== undefined ? e.need : sw.cost, have: e.have !== undefined ? e.have : paidCredits()}); return; }
        throw e;
      }
      swapSet(r.swap); S.swap.list = null;
    });
  }
  async function swapCancel() {
    const sw = S.swap.cur;
    if (!(await confirmDialog("Отменить эту замену?"))) return;
    return swapAct(async () => { await api("/swap/" + sw.id + "/cancel", {method: "POST"}); S.swap.cur = null; S.swap.list = null; });
  }
  function swapWho(sub) {
    if (!sub) return "";
    if (sub.mode === "cast") return plural(sub.actors.length, "герой", "героя", "героев");
    if (sub.mode === "name") return (sub.name_ru || sub.text || "животное") + " — фото в высоком разрешении подберу сам";
    return sub.name_ru || "Герой с твоих фото";
  }
  function castDraft(sw) {
    const W = S.swap;
    if (W.cast?.id !== sw.id) W.cast = {id: sw.id, edits: new Map(), errors: new Map()};
    return W.cast;
  }
  function castResource(sw, actor) {
    return "/swap/" + sw.id + (actor ? "/actors/" + encodeURIComponent(actor.id) : "/background");
  }
  function setSwapMode(sw, mode) {
    return swapAct(async () => {
      if ((mode === "cast") !== (sw.subject?.mode === "cast")) {
        if (sw.subject && !(await confirmDialog("Сменить режим? Текущие настройки героев и фона будут удалены."))) return;
        swapSet(await api("/swap/" + sw.id + "/subject-mode", {method:"POST", body:{mode}}));
        Object.assign(S.swap, {cast:null, consent:false, text:"", previewId:null, photoErrors:[]});
      }
      if (mode === "cast" && !S.swap.cur.subject.actors.length) {
        swapSet(await api("/swap/" + sw.id + "/actors", {method:"POST", body:{}}));
      }
    });
  }
  function openCastPhotoPicker(target) {
    castPhotoTarget = target;
    swapPhotoPicker.multiple = !!target.actor;
    swapPhotoPicker.click();
  }
  async function uploadCastPhotos(target, files) {
    const W = S.swap, sw = W.cur;
    const actor = sw?.subject?.actors?.find(a => a.id === target.actor?.id);
    if (sw?.id !== target.sid || sw.status !== "draft" || sw.subject?.mode !== "cast" || W.busy || target.actor && !actor) return;
    const max = actor ? (sw.limits.max_actor_photos || 2) - actor.photos.filter(p => p.available !== false).length : 1;
    if (files.length > max) { toast(max ? "Для этого слота можно выбрать до " + max + " фото." : "Все фотослоты заняты."); return; }
    const draft = castDraft(sw), key = actor?.id || "background", path = castResource(sw, actor) + "/photo";
    W.busy = true;
    draft.errors.delete(key);
    try {
      for (const [index, file] of files.entries()) {
        W.up = {name:file.name, pct:0};
        if (swapOnScreen()) render();
        try {
          if (!file.size || file.size > sw.limits.photo_mb * 1024 * 1024) {
            throw {status:400, message:"Нужен файл изображения до " + sw.limits.photo_mb + " МБ."};
          }
          const digest = DEMO ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())),
            n => n.toString(16).padStart(2, "0")).join("") : null;
          const result = await sendSwapFile(path + "?name=" + encodeURIComponent(file.name), file, {file,digest});
          if (W.cur?.id === sw.id) { swapSet(result); W.consent = false; }
        } catch (e) {
          if (e.status === 401) { showAuth(); return; }
          draft.errors.set(key, {file:file.name, message:e.message || "Ошибка загрузки",
            retry:(!e.status || e.status >= 500 || e.status === 429) ? files.slice(index) : null});
          break;
        }
      }
    } finally { W.busy = false; W.up = null; if (swapOnScreen()) render(); }
  }
  function castEditFields(sw, item, actor) {
    const W = S.swap, draft = castDraft(sw), key = actor?.id || "background";
    const values = () => draft.edits.get(key) || {};
    const save = h("button", {type:"button", class:"act", disabled:W.busy || !draft.edits.has(key), onclick:() => swapAct(async () => {
      swapSet(await api(castResource(sw, actor), {method:"PATCH", body:values()}));
      draft.edits.delete(key);
      W.consent = false;
    })}, ["Сохранить описание"]);
    function field(name, label, placeholder, maxlength) {
      const el = keepInput(h("textarea", {rows:2, placeholder, maxlength, "data-dictate": true, disabled:W.busy}));
      const original = item[name] || "";
      el.value = values()[name] ?? original;
      el.addEventListener("input", () => {
        const edits = {...values()};
        if (el.value.trim() === original) delete edits[name];
        else edits[name] = el.value;
        if (Object.keys(edits).length) draft.edits.set(key, edits);
        else draft.edits.delete(key);
        save.disabled = W.busy || !draft.edits.has(key);
        const active = !!sw.can.go && !W.busy && !draft.edits.size;
        if (BTN.main && BTN.main.active !== active) {
          BTN.main.active = active;
          applyButtons($("#view"));
        }
      });
      return h("label", {class:"cast-field"}, [label, el]);
    }
    return [
      actor ? field("source", "Кого заменить в ролике", "Например, человек слева в зелёной куртке", 240) : null,
      actor ? field("description", "На кого заменить · описание", "Например, рыжий кот. Добавь детали внешности, одежды или другие пожелания.", 500)
        : field("description", "Описание нового фона", "Например, ночной город с тёплыми огнями", 500),
      save
    ];
  }
  function castPhotos(sw, photos, actor) {
    const W = S.swap, draft = castDraft(sw), key = actor?.id || "background";
    const target = {sid:sw.id, actor}, max = actor ? sw.limits.max_actor_photos || 2 : 1;
    const error = draft.errors.get(key);
    const restore = actor && photos.length >= max && photos.some(p => p.available === false);
    const cards = photos.map((photo, i) => {
      const label = actor ? (i === 0 ? "Основное фото" : "Дополнительное фото") : "Фото фона";
      const previewKey = key + ":" + photo.id;
      return h("div", {class:"hero-photo"}, [
        h("button", {type:"button", class:"hero-thumb", "aria-label":"Посмотреть " + label.toLowerCase(), disabled:!photo.preview,
          onclick:() => { W.previewId = W.previewId === previewKey ? null : previewKey; render(); }},
          photo.preview ? h("img", {src:photo.preview, alt:photo.name || label}) : label),
        h("small", null, photo.available === false ? "Файл устарел. Добавь заново." : label),
        h("button", {class:"act", type:"button", disabled:W.busy, "aria-label":"Удалить " + label.toLowerCase(), onclick:() => swapAct(async () => {
          swapSet(await api(castResource(sw, actor) + "/photo?photo_id=" + encodeURIComponent(photo.id), {method:"DELETE"}));
          W.consent = false; W.previewId = null;
        })}, "Удалить")
      ]);
    });
    const selected = photos.find(p => key + ":" + p.id === W.previewId);
    return [
      cards.length ? h("div", {class:"hero-photos"}, cards) : null,
      selected?.preview ? h("div", {class:"hero-detail"}, [
        h("img", {src:selected.preview, alt:selected.name || "Фото"}),
        h("button", {class:"act", onclick:() => { W.previewId = null; render(); }}, "Закрыть фото")
      ]) : null,
      (!actor || restore || photos.length < max) ? h("button", {class:"act", type:"button", disabled:W.busy, onclick:() => openCastPhotoPicker(target)},
        actor ? (restore ? "Восстановить фото" : photos.length ? "Добавить дополнительное фото" : "Добавить основное фото")
          : (photos.length ? "Заменить фото фона" : "Загрузить фото фона")) : null,
      error ? row(error.file, error.message, h("div", {class:"chips"}, [
        error.retry ? h("button", {class:"act", disabled:W.busy, onclick:() => uploadCastPhotos(target, error.retry)}, "Повторить") : null,
        h("button", {class:"act", disabled:W.busy, onclick:() => { draft.errors.delete(key); render(); }}, "Скрыть")
      ])) : null
    ];
  }
  function renderCastFields(sw) {
    const W = S.swap, {actors, background} = sw.subject;
    return [
      h("p", {class:"hint"}, "Для каждой роли укажи, кого заменить в исходном видео. Добавь описание нового героя или его фото."),
      actors.map((actor, index) => h("div", {class:"cast-slot"}, [
        h("h3", null, "Герой " + (index + 1)),
        castEditFields(sw, actor, actor),
        h("h4", null, "На кого заменить · фото"),
        castPhotos(sw, actor.photos, actor),
        h("button", {class:"act", disabled:W.busy, onclick:() => swapAct(async () => {
          if (!(await confirmDialog("Удалить героя " + (index + 1) + " и его фото?"))) return;
          swapSet(await api(castResource(sw, actor), {method:"DELETE"}));
          const draft = castDraft(sw);
          draft.edits.delete(actor.id); draft.errors.delete(actor.id);
          W.consent = false;
        })}, "Удалить героя")
      ])),
      h("div", {class:"cast-slot"}, [
        h("h3", null, "Фон · по желанию"),
        castEditFields(sw, background),
        h("h4", null, "Фото фона"),
        h("p", {class:"hint"}, "Загрузи фото от 1080 пикселей по короткой стороне. Подойдёт референс в 4K. По описанию создаётся референс в 4K. Готовое видео — 1080p."),
        castPhotos(sw, background.photo ? [background.photo] : [])
      ])
    ];
  }
  function renderSingleSwapFields(sw) {
    const W = S.swap, sub = sw.subject, lim = sw.limits || {}, subKids = [];
    if (sub) subKids.push(h("p", null, ["✅ " + swapWho(sub)]));
    const who = keepInput(h("input", {type: "text", "data-dictate": true, "aria-label":"На кого заменить", placeholder: "Например, серая крыса", value: W.text || "", maxlength: "80", autocomplete: "off"}));
    who.addEventListener("input", () => { W.text = who.value; });
    who.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); dropFocus(); swapSubject(); } });
    const photos = sub?.photos || [], max = lim.max_photos || 4;
    const failures = W.photoDraft === sw.id ? W.photoErrors || [] : [];
    subKids.push(h("button", {class:"act primary",disabled:W.busy || (photos.length >= max && photos.every(p=>p.available !== false)) || failures.some(e=>e.remaining),onclick:()=>{
      castPhotoTarget = null;
      swapPhotoPicker.multiple = true;
      swapPhotoPicker.click();
    }}, [photos.length ? "Добавить фото · " + photos.length + "/" + max : "Заменить по фото"]));
    subKids.push(h("div", {class: "field inline"}, [who, h("button", {class: "act", disabled: W.busy, onclick: swapSubject}, ["Выбрать"])]));
    if (photos.length) subKids.push(h("p", {class:"hint"}, ["До " + max + " фото одного героя. Первое — основное."]));
    if (photos.length) {
      const descriptionKey = sw.id + ":" + photos[0].id;
      if (W.descriptionDraft?.key !== descriptionKey) W.descriptionDraft = {key: descriptionKey, text: sub.description || ""};
      const description = keepInput(h("textarea", {"data-dictate": true, "aria-label":"Описание героя на фото", maxlength:500,
        placeholder:"Внешность, одежда и детали героя", disabled:W.busy}));
      description.value = W.descriptionDraft.text;
      description.addEventListener("input", () => { W.descriptionDraft.text = description.value; });
      subKids.push(h("div", {class:"field"}, [h("label", null, "Описание героя на фото"), description,
        h("button", {class:"act", disabled:W.busy, onclick:()=>{
          const text = description.value.trim();
          if (text.length < 2 || text.length > 500) { toast("Описание — от 2 до 500 символов"); return; }
          return swapAct(async () => {
            swapSet(await api("/swap/" + sw.id + "/photo-description", {method:"PATCH", body:{text}}));
            W.descriptionDraft = {key:descriptionKey, text};
          });
        }}, "Сохранить описание")
      ]));
      const grid = h("div", {class:"hero-photos"});
      photos.forEach((photo, i) => {
        const label = "Фото " + (i + 1);
        grid.appendChild(h("div", {class:"hero-photo"}, [
          h("button", {type:"button",class:"hero-thumb","aria-label":"Посмотреть " + label,disabled:!photo.preview,
            onclick:()=>{W.previewId = W.previewId === photo.id ? null : photo.id; render();}},
            photo.preview ? h("img",{src:photo.preview,alt:photo.name}) : label),
          h("small",null,photo.available === false ? "Файл устарел. Добавь заново." : i === 0 ? "Основное" : label),
          h("button",{class:"act",type:"button","aria-label":"Удалить " + label,disabled:W.busy,onclick:()=>removeHeroPhoto(sw,photo)},"Удалить")
        ]));
      });
      subKids.push(grid);
      const selected = photos.find(p => p.id === W.previewId);
      if (selected?.preview) subKids.push(h("div", {class:"hero-detail"}, [
        h("img",{src:selected.preview,alt:selected.name}),h("button",{class:"act",onclick:()=>{W.previewId=null;render();}},"Закрыть фото")
      ]));
    }
    for (const error of failures) {
      const actions = h("div",{class:"chips"});
      if (error.remaining) actions.appendChild(h("button",{class:"act",disabled:W.busy,
        onclick:()=>uploadHeroPhotos(error.remaining,true)},"Повторить"));
      actions.appendChild(h("button",{class:"act",disabled:W.busy,
        onclick:()=>{W.photoErrors=W.photoErrors.filter(e=>e!==error);render();}},error.remaining?"Отменить":"Скрыть"));
      const pending = error.remaining?.length > 1 ? " В очереди: " + error.remaining.length + "." : "";
      subKids.push(row(error.file.name,error.message + pending,actions));
    }
    return subKids;
  }
  function renderSwapDraft(sw) {
    const W = S.swap, box = h("div"), src = sw.source, sub = sw.subject, lim = sw.limits || {};
    const cast = sub?.mode === "cast";
    const paid = sw.paid_credits !== undefined ? sw.paid_credits : paidCredits();
    // 1. ролик
    const srcKids = [];
    if (src) srcKids.push(row((src.name ? shortName(src.name) : "ролик по ссылке"), mmss(src.duration) + (src.w && src.h ? " · " + src.w + "×" + src.h : ""),
      h("button", {class: "act", disabled: W.busy, onclick: () => swapVideoPicker.click()}, ["Заменить"])));
    else {
      srcKids.push(h("p", {class: "hint"}, ["Ролик от " + Math.round(lim.min_s || 3) + " до " + Math.round(lim.max_s || 30) + " секунд."]));
      srcKids.push(h("div", {class: "chips"}, [h("button", {class: "act primary", disabled: W.busy, onclick: () => swapVideoPicker.click()}, ["➕ Выбрать видео"])]));
      const input = keepInput(h("input", {type: "url", inputmode: "url", placeholder: "или ссылка на ролик", value: W.link || "", autocomplete: "off"}));
      input.addEventListener("input", () => { W.link = input.value; });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); dropFocus(); swapLink(); } });
      srcKids.push(h("div", {class: "field inline"}, [input, h("button", {class: "act", disabled: W.busy, onclick: swapLink}, [W.busy && !W.up ? "…" : "Скачать"])]));
    }
    box.appendChild(section("1. Ролик", srcKids));
    const subKids = [];
    const nemesis = sw.quality === "nemesis";
    if (nemesis) {
      const photo = sub?.photos?.[0];
      subKids.push(h("p", {class:"hint"}, [sw.preparation_hint || "Нужен один человек в первом кадре. Результат 1080p с исходным звуком."]));
      if (cast) subKids.push(h("button", {class:"act", disabled:W.busy, onclick:()=>setSwapMode(sw,"single")}, ["Перейти к одному герою"]));
      else subKids.push(h("button", {class:"act primary", disabled:W.busy, onclick:()=>{
        castPhotoTarget = null;
        swapPhotoPicker.multiple = false;
        swapPhotoPicker.click();
      }}, [photo ? "Сменить фото героя" : "Добавить фото героя"]));
    } else if (cast) subKids.push(renderCastFields(sw),
      h("button", {class:"act cast-options", disabled:W.busy, onclick:() => setSwapMode(sw, "single")}, "К простой замене"));
    else subKids.push(renderSingleSwapFields(sw));
    if (src && !DEMO && !nemesis) subKids.push(h("button", {class:"act cast-options", disabled:W.busy,
      onclick:() => openBot("swapbrief_" + sw.id)}, "Описать замену нескольких в чате"));
    if (!cast && !nemesis) subKids.push(h("button", {class:"act cast-options", disabled:W.busy,
      onclick:() => setSwapMode(sw, "cast")}, "Настроить героя и фон"));
    if (sw.needs_consent) subKids.push(row("Это я или у меня есть разрешение", nemesis ? "Подтверждаю: в первом кадре один человек." : "на фото человек — без согласия не запускаю",
      swapToggle(W.consent, "Согласие на использование внешности", () => { W.consent = !W.consent; haptic(); render(); })));
    box.appendChild(section(cast ? "2. Герои и фон" : "2. Новый герой", subKids));
    if (W.up) box.appendChild(section("Загрузка", [h("div", {class: "up swap"}, [h("div", null, [shortName(W.up.name)]), h("div", {class: "bar"}, [h("i", {style: "width:" + Math.round((W.up.pct || 0) * 100) + "%"})])])]));
    // качество: точное (покадрово) или быстрое (дешевле, движение по смыслу)
    if (sw.prices && !nemesis) {
      const q = sw.quality || "auto", qualities = sw.qualities || [];
      const titles = {wan:"Wan 3.0", pro:"Точное · Kling", lite:"Быстрое · H3", magi:"MAGI-2 · по референсам", seedance:"Seedance 2.6 Flash · Edit 720p"};
      const pick = (v) => async () => {
        if (W.busy || q === v) return;
        W.busy = true; haptic(); render();
        try { swapSet(await api("/swap/" + sw.id + "/quality", {method: "POST", body: {quality: v}})); } catch (e) { handleError(e); }
        finally { W.busy = false; if (swapOnScreen()) render(); }
      };
      box.appendChild(section("3. Качество", [
        h("div", {class: "chips"}, qualities.map(v => h("button", {class: "chip", "aria-pressed": String(q === v), disabled: W.busy, onclick: pick(v)},
          [sw.estimate ? titles[v] : titles[v] + " · " + sw.prices[v] + " кр./с"]))),
        h("p", {class:"hint"}, !qualities.includes(q) ? "Старый режим больше недоступен. Выбери один из доступных вариантов." : q === "seedance" ? "Seedance 2.6 Flash (FrameHush): редактирование планов в 720p с восстановлением исходного звука. Точность замены проверяется до выдачи." : q === "wan" ? "Wan редактирует исходное видео по референсам в 1080p. В готовом ролике останется исходная звуковая дорожка." : q === "magi"
          ? "MAGI-2 генерирует планы заново по референсам, точное сохранение движения не гарантируется. Если не получится, кредиты вернутся. MAGI не поддерживает реальные лица, публичных личностей и защищённых персонажей."
          : q === "lite"
            ? "Быстрое: герой, место и звук те же, губы идут под оригинальную речь, но движения повторяются по смыслу, а не кадр в кадр. Готово за 5–10 минут."
            : cast
              ? "Kling сохраняет исходные склейки и звук. Перед генерацией видео проверяются образы героев и их соответствие ролям."
              : "Kling редактирует исходное видео по референсу героя. Результат зависит от движения и видимости лица.")]));
    }
    // цена
    if (sw.cost !== null && sw.cost !== undefined) box.appendChild(section("Цена", [h("p", null, [plural(sw.cost, "кредит", "кредита", "кредитов") +
      (nemesis ? " — резерв за входное и выходное видео. Исходный звук сохранится." : sw.estimate ? " — максимальный резерв. Планов " + sw.estimate.shots + ", проходов на план до " + sw.estimate.passes + ". Неиспользованные кредиты вернутся." :
       " = " + Math.ceil(src.duration - 1e-6) + " с × " + sw.price_per_s + " кр. за секунду. Если не получится — кредиты вернутся.")]),
      h("p", {class: "hint"}, [DEMO ? "В демо можно проверить заказ без списания денег." : "Занимает " + (sw.quality === "lite" ? "5–10" : "10–20") + " минут. Готовый ролик придёт в чат с ботом."]),
      h("p", {class: paid < sw.cost ? "warn" : "hint"}, ["Доступно для замены " + paid + " кр." +
        (paid < sw.cost ? " Не хватает " + (sw.cost - paid) + " кр." : "")])]));
    const low = Boolean(sw.cost && paid < sw.cost);
    setButtons({text: low ? "Проверить баланс" : "Заменить" + (sw.cost ? " · " + sw.cost + " кр." : ""),
      active: (low || !!sw.can.go) && !W.busy && !(cast && castDraft(sw).edits.size), onClick: low ? openCreditProfile : swapGo},
      {text: "Отмена", active: !W.busy, onClick: swapCancel});
    return box;
  }
  function renderSwapState(sw) {
    const box = h("div");
    if (sw.status === "queued" || sw.status === "running") {
      const p = sw.progress || {}, pct = p.total ? Math.round(100 * (p.done || 0) / p.total) : 0;
      box.appendChild(stateBox("⏳", sw.status === "queued" ? "В очереди" : (p.title || "Меняю героя"),
        DEMO ? "Показываем ход тестового заказа. В чат ничего не отправится." : (p.total ? "Шаг: " + (p.done || 0) + " из " + p.total + ". " : "") + "Это занимает 10–20 минут — можно закрыть приложение, ролик придёт в чат.", null));
      if (p.total) box.appendChild(section(null, [h("div", {class: "up"}, [h("div", {class: "bar"}, [h("i", {style: "width:" + pct + "%"})])])]));
      setPoll("swap", () => pollSwap(sw.id), 4000);
    } else if (sw.status === "done") {
      const r = sw.result || {};
      box.appendChild(stateBox("✅", "Готово", DEMO ? "Тестовая замена завершена. Файл в чат не отправляется." : "Ролик" + (r.who ? " с героем «" + r.who + "»" : "") + (r.duration ? " (" + mmss(r.duration) + ")" : "") + (r.delivery === "document" ? " отправлен исходным MP4 в чат с ботом." : r.delivery === "history" ?
          " готов в истории замен Студии; отправка оригинала в Telegram не подтверждена." :
          " готов; отправка оригинала в Telegram не подтверждена. Проверь историю заказа."),
        [DEMO ? null : (r.history_url ? h("button", {class: "act primary", onclick: () => openLink(r.history_url)}, ["Открыть историю студии"]) : h("button", {class: "act primary", onclick: () => openBot()}, ["Открыть чат"])), h("button", {class: "act", disabled: S.swap.busy, onclick: swapNew}, ["Новая замена"])]));
      const redo = renderSwapRedo(sw);
      if (redo) box.appendChild(redo);
    } else if (sw.status === "error") {
      const choices = Object.entries(sw.recovery || {});
      box.appendChild(stateBox("😕", choices.length ? "Материал отклонён" : "Не получилось", sw.error || "Что-то пошло не так. Кредиты вернул.",
        choices.length ? choices.map(([key, title]) => h("button", {class: "act", disabled: S.swap.busy, onclick: () => swapRecover(sw.id, key)}, [title])) : [h("button", {class: "act primary", disabled: S.swap.busy, onclick: swapNew}, ["Попробовать ещё раз"])]));
    } else {
      box.appendChild(stateBox("🚫", "Замена отменена", null, [h("button", {class: "act primary", disabled: S.swap.busy, onclick: swapNew}, ["Новая замена"])]));
    }
    return box;
  }
  // Переделка одного куска готового ролика (§3.7a): платит только за секунды куска, остальной ролик не меняется
  function renderSwapRedo(sw) {
    const rd = sw.redo, chunks = sw.chunks || [], kids = [];
    const active = rd && (rd.status === "queued" || rd.status === "running");
    // Previously paid passes still show their progress/result, but a retired
    // Pro route must not advertise a new redo to the customer.
    const selectableChunks = sw.can?.redo ? chunks : [];
    if (!active && !selectableChunks.length && !(rd && ["error","done"].includes(rd.status))) return null;
    if (active) {
      const p = rd.progress || {};
      kids.push(h("p", null, [h("span", {class: "spin sm", "aria-hidden": "true"}), " Переделываю отрезок " + (rd.chunk + 1) + (p.title ? " · " + p.title.toLowerCase() : "") + ". Это 5–10 минут, новый ролик придёт в чат."]));
      setPoll("swap", () => pollSwap(sw.id), 4000);
    } else {
      if (rd && rd.status === "error") kids.push(h("p", {class: "warn"}, [rd.error || "Не получилось переделать отрезок. Кредиты вернул."]));
      if (rd && rd.status === "done") kids.push(h("p", {class: "hint"}, ["Отрезок " + (rd.chunk + 1) + " переделан — " + (sw.result?.delivery === "document" ? "новый MP4 в чате." : "отправка оригинала в Telegram не подтверждена; проверь историю заказа.")]));
      if (selectableChunks.length) {
        kids.push(h("p", {class: "hint", style: "margin:0 0 10px"}, ["Не понравился один момент? Переделаю только этот отрезок: остальной ролик и звук останутся как есть. При неудаче верну кредиты на замену."]));
        kids.push(h("div", {class: "chips"}, selectableChunks.map((c) => h("button", {class: "act", disabled: S.swap.busy || !sw.can.redo, onclick: () => swapRedo(sw, c)}, [mmss(c.start) + "–" + mmss(c.end) + " · " + c.cost + " кр."]))));
      }
    }
    return section("Переделать отрезок", kids);
  }
  async function swapRedo(sw, c) {
    const W = S.swap;
    if (W.busy) return;
    if (!(await confirmDialog("Переделать отрезок " + mmss(c.start) + "–" + mmss(c.end) + " за " + plural(c.cost, "кредит", "кредита", "кредитов") + "? Остальной ролик не изменится."))) return;
    W.busy = true; haptic("impact"); render();
    try {
      const r = await api("/swap/" + sw.id + "/redo", {method: "POST", body: {chunk: c.index, price: c.cost}});
      swapSet(r.swap); toast("Переделываю — новый ролик придёт в чат");
    } catch (e) {
      if (e && e.status === 402) { haptic("warning"); openCard({type: "nocredits", paidOnly: true, need: e.need !== undefined ? e.need : c.cost, have: e.have !== undefined ? e.have : paidCredits(), back: () => openCard({type: "swap", id: sw.id})}); return; }
      handleError(e);
    } finally { W.busy = false; if (swapOnScreen()) render(); }
  }
  function renderSwapHistory() {
    const W = S.swap;
    if (W.list === null) { loadSwapList(); return h("div"); }
    const past = (W.list || []).filter((x) => !(W.cur && x.id === W.cur.id));      // текущая замена уже показана выше
    if (!past.length) return h("div");
    return section("Прошлые замены", [h("div", null, past.map((x) => h("div", {class: "item static"}, [Object.keys(x.recovery || {}).length ? h("button", {class: "act", onclick: () => openCard({type: "swap", id: x.id})}, ["Выбрать другой вариант"]) : null, x.can && x.can.redo ? h("button", {class: "act", style: "order:2", onclick: () => openCard({type: "swap", id: x.id})}, ["Переделать отрезок"]) : null, h("div", {class: "grow"}, [
      h("div", {class: "t"}, [(x.subject && (x.subject.name_ru || x.subject.text)) || "замена #" + x.id]),
      h("div", {class: "m"}, [(Object.keys(x.recovery || {}).length && !(Object.keys(x.recovery || {}).length === 1 && x.recovery.photo) ? "отклонено по правилам генерации" : SWAP_STATUS[x.status] || x.status) + (x.source ? " · " + mmss(x.source.duration) : "") + (x.cost ? " · " + x.cost + " кр." : "") + " · " + ago(x.updated_at)])])])))]);
  }
  function renderStory(card) {
    const tag = h("input", {type: "text", maxlength: 24, placeholder: "Например, petclub",
      value: card.tag || "", oninput: (e) => { card.tag = e.target.value; }});
    async function useStory() {
      if (card.busy) return;
      card.busy = true; render();
      try {
        const draft = await api("/stories/cafe/draft", {method: "POST"});
        if (S.card !== card) return;
        S.swap.text = ""; S.swap.link = ""; S.swap.consent = false;
        S.swap.photoErrors = []; S.swap.previewId = null; S.swap.error = null;
        swapSet(draft);
        openCard({type: "swap", id: draft.id});
      } catch (e) { if (S.card === card) handleError(e); }
      finally { card.busy = false; if (S.card === card) render(); }
    }
    function share() {
      const campaign = tag.value.trim().toLowerCase();
      if (campaign && !/^[a-z0-9-]{1,24}$/.test(campaign)) {
        toast("Для метки подойдут латинские буквы, цифры и дефис"); return;
      }
      copyText("https://t.me/" + BOT + "?start=story_cafe" + (campaign ? "_" + campaign : ""));
    }
    return section("Бегемот в кафе", [
      h("video", {src: "./assets/stories/cafe.mp4", poster: "./assets/stories/cafe.jpg", controls: true, playsinline: true,
        preload: "metadata", style: "display:block;width:100%;max-height:48vh;background:#151515;border-radius:12px"}),
      h("p", null, ["Выбери своего героя для этой шестисекундной сцены."]),
      h("button", {class: "act primary", disabled: card.busy, onclick: useStory},
        [card.busy ? "Открываю черновик…" : "Повторить со своим героем"]),
      h("details", null, [h("summary", null, ["Поделиться сюжетом"]),
        h("label", null, ["Метка соавтора (по желанию)", tag]),
        h("button", {class: "act", onclick: share}, ["Скопировать ссылку"])])
    ]);
  }

  function renderSwapCard(card = {}) {
    const W = S.swap, root = h("div");
    const anime = () => h("button", {class: "color-entry", onclick: () => openCard({type: "anime"})}, [
      h("span", {class: "color-entry-icon", "aria-hidden": "true"}, ["✦"]),
      h("span", null, [h("strong", null, ["Аниме по описанию"]),
        h("small", null, [S.animeDraft?.prompt ? "Продолжить с моим описанием" : "Выбери стиль и придумай сцену"])]),
      h("span", {"aria-hidden": "true"}, ["›"]),
    ]);
    const studioEntry = !DEMO && !card.id && S.me?.mini_studio_enabled ? h("button", {
      class: "color-entry", onclick: () => openCard({type: "mini-studio"}),
    }, [
      h("span", {class: "color-entry-icon", "aria-hidden": "true"}, ["✦"]),
      h("span", null, [h("strong", null, ["Студия видео и фото"]),
        h("small", null, ["Выбрать доступную модель и формат"])]),
      h("span", {"aria-hidden": "true"}, ["›"]),
    ]) : null;
    const head = (sub) => h("div", null, [
      h("div", {class: "top generation-top"}, [
        h("div", null, [h("h1", null, ["Генерация"]), sub ? h("div", {class: "sub"}, [sub]) : null]),
        creditsBadge(true),
      ]),
      studioEntry,
    ]);
    if (!card.id && W.historyId) {
      W.historyId = null; W.cur = undefined; W.error = null;
    }
    if (card.id && !card.loaded) {
      card.loaded = true; W.historyId = card.id; W.cur = undefined; loadSwapById(card.id);
    }
    else if (W.cur === undefined && !W.loading && !W.error) loadSwap(false);
    if (W.error) { root.appendChild(head("ошибка")); root.appendChild(errorBox(W.error, () => { W.error = null; W.cur = undefined; card.loaded = false; render(); })); return root; }
    if (W.cur === undefined) { root.appendChild(head("загружаю…")); root.appendChild(skeleton(4)); return root; }
    if (W.info && !W.info.enabled) { root.appendChild(head("скоро")); if (!card.id) root.appendChild(anime()); root.appendChild(stateBox("🛠", "Пока выключено", "Замена героя скоро появится.", null)); return root; }
    const sw = W.cur;
    if (!sw) {
      root.appendChild(head());
      if (!card.id) root.appendChild(anime());
      root.appendChild(h("section", {class: "generation-intro"}, [
        icon("generation"),
        h("h2", null, ["Замени героя в видео"]),
        h("p", null, ["Добавь ролик и выбери нового героя по фото или описанию. Замену нескольких можно описать в чате."]),
        h("button", {class: "act primary", disabled: W.busy, onclick: swapNew}, ["Создать замену"])
      ]));
    } else if (sw.status === "draft") { root.appendChild(head("черновик")); root.appendChild(renderSwapDraft(sw)); }
    else { root.appendChild(head(SWAP_STATUS[sw.status] || sw.status)); root.appendChild(renderSwapState(sw)); }
    if (sw && !card.id) root.appendChild(anime());
    root.appendChild(renderSwapHistory());
    return root;
  }


  const DISCOVERY_REFRESH_MS = 15 * 60 * 1000;

  function discoveryState(tab, state, path, empty) {
    const age = Date.now() - (state.requestedAt || 0);
    if (!state.loading && ((!state.loaded && !state.error) || age >= DISCOVERY_REFRESH_MS)) {
      loadDiscovery(tab, state, path, false);
    } else if (!state.loading && !DEMO) {
      setPoll("discovery", () => loadDiscovery(tab, state, path), DISCOVERY_REFRESH_MS - age);
    }
    if (state.error) return errorBox(state.error, () => loadDiscovery(tab, state, path));
    if (state.loading) return skeleton(3);
    if (!state.items.length) return stateBox(icon(tab), empty,
      state.stale || state.unavailable ? "Примеры с устаревшими или недоступными метриками скрыты." : "Подборка появится после проверки данных.",
      [h("button", {class: "act", onclick: () => loadDiscovery(tab, state, path)}, ["Обновить"])]);
    return null;
  }

  const AI_LABELS = {
    instagram_label: "AI по отметке Instagram",
    author_disclosure: "AI по описанию автора",
    hashtags: "Возможно AI, по хештегам автора"
  };

  function discoveryFilter(tab, state, path) {
    return h("div", {class: "acts", "aria-label": "Тематика подборки"}, [
      ...[["ai", "AI-видео"], ["all", "Все темы"]].map(([topic, title]) => {
        const selected = (state.topic || "ai") === topic;
        return h("button", {class: "act" + (selected ? " primary" : ""), "aria-pressed": String(selected),
          disabled: state.loading, onclick: () => { if (!selected) { state.topic = topic; loadDiscovery(tab, state, path); } }}, [title]);
      })
    ]);
  }

  function discoveryRefresh(state) {
    const refresh = state.refresh;
    if (!refresh) return null;
    const updated = refresh.updated_at ? "Подборка от " + refresh.updated_at.slice(0, 10) + ". " : "";
    const delayed = ["error", "overdue"].includes(refresh.state) ? "Ежедневное обновление задерживается." : "";
    return updated || delayed ? h("p", {class: "hint"}, [updated + delayed]) : null;
  }

  async function loadDiscovery(tab, state, path, repaint = true) {
    if (state.loading) return;
    state.loading = true; state.error = null; state.items = []; state.requestedAt = Date.now();
    // При входе во вкладку экран уже строится. Повторный render добавил бы вторую форму.
    if (repaint && S.tab === tab && !S.card) render();
    try {
      const result = await api(path + "?topic=" + (state.topic || "ai"));
      state.refresh = result.refresh; state.edition = result.edition;
      state.items = result.source === "instagram" ? result.items || [] : [];
      state.stale = !!result.stale; state.unavailable = !!result.unavailable; state.loaded = true;
    } catch (e) { if (e.status === 401) showAuth(); state.error = e; }
    finally { state.loading = false; if (S.tab === tab && !S.card) render(); }
  }

  function renderAudioPanel(card) {
    const {tool}=card;
    const panel = h("div", {class: "sec mini-music"});
    if (typeof window.mountMusicPanel !== "function") return stateBox("♪", "Инструменты звука не загрузились");
    const musicApi = (path, opts={}) => api("/"+path, {
      method: opts.method, body: opts.json, file: opts.body,
    });
    const music = window.mountMusicPanel(panel, {
      api:musicApi, signedIn:()=>Boolean(S.me), onPaid:reloadMe, balance:paidCredits, onBalance:openCreditProfile,
      fetchTrack:async path=>{
        const reply=await fetch(API+"/"+path,{cache:"no-store",headers:{Authorization:"tma "+tg.initData}});
        if(!reply.ok || !reply.headers.get("content-type")?.startsWith("audio/"))throw new Error();
        return reply.blob();
      }
    });
    card.back=card.cleanup=music.cleanup;
    api("/music/catalog").then(data=>{
      if(S.card!==card)return;
      if(tool && (!data.available || (tool==="audio-song" ? !window.musicSongTool?.(data) : ![...(data.tools||[]),...(data.audio_tools||[])].some(m=>m.id===tool)))){
        panel.querySelector("#music-form").hidden=true;panel.querySelector("#music-catalog-details").hidden=true;
        panel.querySelector("#music-title").textContent="Выбранный инструмент сейчас недоступен. Заказ не создан.";return;
      }
      music.catalog(data);
      if(tool==="audio-song")return music.startSong();
      const select=panel.querySelector("#music-model");
      if(tool && Array.from(select.options).some(option=>option.value===tool)){
        select.value=tool;select.dispatchEvent(new Event("change"));
      }
    }).catch((e) => {
      panel.querySelector("#music-tools").textContent=e.message || "Инструменты звука недоступны.";
    });
    queueMicrotask(() => { void music.history(); });
    return panel;
  }

  function renderSoundsTab() {
    const Z = S.sounds;
    const root = h("div", null, [h("h1", null, ["Звуки из Instagram Reels"])]);
    if (!DEMO) root.prepend(section("Звук", [
      h("button", {class: "act primary", onclick: () => openCard({type:"audio",tool:"audio-song"})}, ["Песня из аудио"]),
      h("button", {class: "act", onclick: () => openCard({type:"audio"})}, ["Музыка, озвучка и перевод"]),
    ]));
    const status = discoveryState("sounds", Z, "/sounds", "Подтверждённых звуков пока нет");
    root.appendChild(discoveryFilter("sounds", Z, "/sounds"));
    const refresh = discoveryRefresh(Z);
    if (refresh) root.appendChild(refresh);
    if (status) { root.appendChild(status); return root; }
    root.appendChild(h("p", {class: "hint"}, ["Слушай в Instagram. Доступность зависит от аккаунта. Звук в экспорт не добавляется."]));
    for (const audio of Z.items) root.appendChild(section(null, [renderIgAudio(audio)]));
    if (Z.stale) root.appendChild(h("p", {class: "hint"}, ["Примеры с устаревшими метриками скрыты."]));
    return root;
  }

  function renderIgAudio(audio) {
    if (!audio) return h("p", {class: "hint"}, ["Аудио не подтверждено"]);
    const title = audio.kind === "original"
      ? "Original audio" + (audio.title && audio.title.toLowerCase() !== "original audio" ? " · " + audio.title : "")
      : audio.title || "Название недоступно";
    const artist = audio.artist || (audio.kind === "original" ? "@" + audio.handle : "Автор недоступен");
    return h("div", null, [
      h("p", {class: "hint"}, [title + " · " + artist]),
      h("div", {class: "acts"}, [
        h("button", {class: "act link", onclick: () => openLink(audio.url)}, ["Послушать в Instagram"]),
        h("button", {class: "act link", onclick: () => openLink(audio.reel_url)}, ["Исходный Reel"])
      ])
    ]);
  }
  async function loadCardData(key, path) {
    S.cards[key] = null;
    try { S.cards[key] = await api(path); }
    catch (e) { if (e.status === 401) { showAuth(); return; } S.cards[key] = {__error: e}; }
    if (S.card) render();
  }
  // ---------- Тренды ----------
  function renderTrendsTab() {
    const T = S.trends;
    const root = h("div", {class: "trends-edition"}, [h("h1", null, ["Тренды Instagram"])]);
    const ownReference = renderLinkForm(T, "Ссылка на свой референс", "Разобрать", submitLink);
    const status = discoveryState("trends", T, "/trends", "Свежих проверенных Reels пока нет");
    root.appendChild(discoveryFilter("trends", T, "/trends"));
    const refresh = discoveryRefresh(T);
    if (refresh) root.appendChild(refresh);
    if (T.edition?.url && API) {
      root.appendChild(h("button", {class: "lnk edition-link", onclick: () =>
        openLink(API + T.edition.url + "?topic=" + (T.topic || "ai"))}, ["Открыть выпуск на сайте"]));
    }
    if (status) { root.appendChild(status); root.appendChild(ownReference); return root; }
    for (const reel of T.items) {
      root.appendChild(h("article", {class: "sec edition-reel"}, [
        reel.thumbnail_url ? h("img", {class: "ig-trend-thumb", loading: "lazy", referrerpolicy: "no-referrer",
          src: reel.thumbnail_url, alt: "Превью Reel", onerror: (event) => {
            event.currentTarget.replaceWith(h("p", {class: "hint"}, ["Превью недоступно"]));
          }}) : h("p", {class: "hint"}, ["Превью недоступно"]),
        h("button", {class: "lnk edition-author", onclick: () => openLink(reel.profile_url)}, ["@" + reel.handle]),
        h("p", {class: "edition-views"}, [h("strong", null, [num(reel.views)]), " просмотров"]),
        h("p", {class: "hint"}, [num(reel.followers) + " подписчиков" + (reel.near_range ? " (до 3000)" : "")]),
        h("p", {class: "hint"}, ["Опубликовано " + reel.published_at.slice(0, 10)]),
        h("p", {class: "hint"}, [reel.reason.replace(" · ", ". ") + ". Проверено " + reel.checked_at.slice(0, 10)]),
        AI_LABELS[reel.ai_signal] ? h("p", {class: "hint"}, [AI_LABELS[reel.ai_signal]]) : null,
        h("div", {class: "acts"}, [
          h("button", {class: "act link", onclick: () => openLink(reel.url)}, ["Открыть Reel"]),
          h("button", {class: "act primary", disabled: T.linkBusy, onclick: () => submitLink(reel.url)}, ["Взять за референс"])
        ]),
        renderIgAudio(reel.audio)
      ]));
    }
    if (T.stale || T.unavailable) root.appendChild(h("p", {class: "hint"}, ["Примеры с устаревшими или недоступными метриками скрыты."]));
    root.appendChild(ownReference);
    return root;
  }
  function renderLinkForm(st, placeholder, label, submit, hint) {
    const input = keepInput(h("input", {type: "url", inputmode: "url", "aria-label": placeholder, placeholder: "https://…", value: st.link || "", autocomplete: "off"}));
    input.addEventListener("input", () => { st.link = input.value; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); dropFocus(); submit(); } });
    const btn = h("button", {class: "act primary", disabled: st.linkBusy, onclick: submit}, [st.linkBusy ? "…" : label]);
    return section(placeholder, [h("div", {class: "field inline"}, [input, btn]), hint ? h("p", {class: "hint"}, [hint]) : null]);
  }
  async function submitLink(referenceUrl) {
    const T = S.trends, url = (typeof referenceUrl === "string" ? referenceUrl : (T.link || "")).trim();
    if (T.linkBusy) return;
    if (!/^https?:\/\//i.test(url)) { toast("Нужна ссылка, начинающаяся с https://"); return; }
    T.linkBusy = true; haptic("impact"); render();
    try {
      const r = await api("/link", {method: "POST", body: {url}});
      T.link = "";
      if (r && r.video) { S.cards["video:" + r.video.id] = r.video; haptic("success"); openCard({type: "video", id: r.video.id}); }
      else if (r && r.author) { haptic("success"); S.radar.items = null; if (S.me) S.me.radar_count = (S.me.radar_count || 0) + 1; toast("Автор добавлен в радар — напишу, когда у него залетит", {label: "Радар", fn: () => go("radar")}); }
      else toast("Не понял ответ сервера");
    } catch (e) { handleError(e); }
    finally { T.linkBusy = false; if (S.tab === "trends" && !S.card) render(); }
  }
  function renderVideoCard(card) {
    const key = "video:" + card.id, v = S.cards[key];
    if (v === undefined) { loadCardData(key, "/videos/" + card.id); return h("div", null, [h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Ролик"])])]), skeleton(4)]); }
    if (v === null) return h("div", null, [h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Ролик"])])]), skeleton(4)]);
    if (v.__error) return errorBox(v.__error, () => { delete S.cards[key]; render(); });
    const me = S.me, prices = me.prices || {}, root = h("div");
    const who = typeof v.author === "object" && v.author ? (v.author.title || v.author.handle) : v.author;
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Ролик"]), h("div", {class: "sub"}, [[PLATFORM[v.platform] || v.platform, who].filter(Boolean).join(" · ")])]), creditsBadge()]));
    root.appendChild(section(null, [
      v.title ? h("p", {class: "lead", style: "margin-top:0"}, [h("i", null, [v.title])]) : null,
      h("div", {class: "stats"}, [v.views ? h("span", null, ["👁 " + num(v.views)]) : null, v.likes ? h("span", null, ["❤️ " + num(v.likes)]) : null,
        v.x ? h("span", null, [times(v.x) + " к норме автора"]) : null, h("span", null, [ago(v.published_at)])]),
      h("div", {class: "acts"}, [h("button", {class: "act link", onclick: () => openLink(v.url)}, ["▶️ Открыть ролик"])])
    ]));
    const busy = !!v.__busy;
    const analyzed = !!(v.analyzed || (v.analysis && (v.analysis.card || v.analysis.status === "ok")));
    root.appendChild(section("Что сделать", [
      h("div", {class: "acts"}, [
        h("button", {class: "act primary", disabled: busy, onclick: () => videoAction(v, "analyze")}, ["🧠 Разбор · " + (analyzed ? "бесплатно" : (prices.analysis !== undefined ? prices.analysis + " кр." : ""))]),
        h("button", {class: "act primary", disabled: busy, onclick: () => videoAction(v, "script")}, ["✍️ Сценарий · " + (prices.script !== undefined ? prices.script + " кр." : "")]),
        h("button", {class: "act", disabled: busy || S.montage.busy, onclick: () => montageFromVideo(v.id)}, ["🎬 Смонтировать из него"])
      ]),
      h("p", {class: "hint"}, ["Разбор — почему сработало и что повторить. Сценарий — твоя версия по этой механике. Результат пришлю в чат с ботом."])
    ]));
    const an = v.analysis && (v.analysis.card || (v.analysis.hook ? v.analysis : null));
    if (an) root.appendChild(renderAnalysis(an));
    else if (v.analysis && v.analysis.status === "error") root.appendChild(section("Разбор", h("p", {class: "hint", style: "margin:0"}, ["Разбор не получился" + (v.analysis.error ? ": " + v.analysis.error : "") + ". Попробуй ещё раз — бесплатно."])));
    (v.scripts || []).forEach((sc, i) => root.appendChild(renderScript(sc.content || sc, i + 1, (v.scripts || []).length, sc.id)));
    return root;
  }
  function renderAnalysis(card) {
    const hook = typeof card.hook === "string" ? {what: card.hook} : (card.hook || {});
    const box = section("🧠 Разбор" + (card.format ? " · " + card.format : ""), []);
    if (card.summary) box.appendChild(h("p", {class: "lead", style: "margin-top:0"}, [h("i", null, [card.summary])]));
    if (hook.what || hook.type) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["🪝 Хук (0–3 с)" + (hook.type ? " — " + hook.type : "")]), hook.what ? h("p", null, [hook.what]) : null, hook.why ? h("p", {class: "hint"}, ["Почему цепляет: " + hook.why]) : null]));
    if (card.structure && card.structure.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["🧱 Структура"]), h("ul", {class: "notes"}, card.structure.map((b) => h("li", null, [typeof b === "object" ? [h("b", null, [(b.t || "") + " с"]), " — " + (b.beat || "")] : String(b)])))]));
    const extra = [["🔤 Текст в кадре", (card.on_screen_text || []).join("; ")], ["⏱ Темп", card.tempo], ["🔊 Звук", card.sound], ["📣 CTA", card.cta]].filter((x) => x[1]);
    if (extra.length) box.appendChild(h("div", {class: "blk"}, extra.map((x) => h("p", null, [h("b", null, [x[0] + ": "]), x[1]]))));
    if (card.why_it_worked && card.why_it_worked.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["💡 Почему залетело"]), h("ul", {class: "notes"}, card.why_it_worked.map((x) => h("li", null, [String(x)])))]));
    if (card.repeat && card.repeat.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["✅ Что повторить"]), h("ul", {class: "notes"}, card.repeat.map((x) => h("li", null, [String(x)])))]));
    return box;
  }
  function renderScript(sc, i, n, id) {
    const box = section("✍️ Сценарий" + (n > 1 ? " " + i : "") + (sc.duration_s ? " · ~" + sc.duration_s + " с" : ""), []);
    if (sc.idea) box.appendChild(h("p", {class: "lead", style: "margin-top:0"}, [h("i", null, [sc.idea])]));
    if (sc.hooks && sc.hooks.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["🪝 Варианты хука"]), h("ol", {class: "notes"}, sc.hooks.map((x) => h("li", null, [String(x)])))]));
    if (sc.scenes && sc.scenes.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["🎬 Раскадровка"]), h("ul", {class: "notes"}, sc.scenes.map((s) => typeof s === "object"
      ? h("li", null, [h("b", null, [(s.t || "") + " с"]), s.shot ? " · 🎥 " + s.shot : "", s.voice ? h("div", null, ["🗣 " + s.voice]) : null, s.text ? h("div", null, ["🔤 " + s.text]) : null]) : h("li", null, [String(s)])))]));
    if (sc.shot_list && sc.shot_list.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["📋 Что снять"]), h("ul", {class: "notes"}, sc.shot_list.map((x) => h("li", null, [String(x)])))]));
    if (sc.caption) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["📝 Подпись"]), h("p", null, [sc.caption]), sc.hashtags && sc.hashtags.length ? h("p", {class: "hint"}, [sc.hashtags.map((t) => String(t).startsWith("#") ? t : "#" + t).join(" ")]) : null]));
    if (sc.tips && sc.tips.length) box.appendChild(h("div", {class: "blk"}, [h("b", null, ["💬 Советы"]), h("ul", {class: "notes"}, sc.tips.map((x) => h("li", null, [String(x)])))]));
    if (id) box.appendChild(h("div", {class: "acts"}, [h("button", {class: "act", disabled: S.montage.busy, onclick: () => montageFromScript(id)}, ["🎬 Смонтировать по сценарию"])]));
    return box;
  }
  async function videoAction(v, action) {
    if (v.__busy) return;
    v.__busy = true; haptic("impact"); render();
    try {
      const r = await api("/videos/" + v.id + "/" + action, {method: "POST"});
      if (r && r.credits !== undefined && S.me) S.me.credits = r.credits;
      haptic("success");
      toast(action === "analyze" ? "Разбираю — результат пришлю в чат с ботом" : "Пишу сценарий — пришлю в чат с ботом через минуту");
      setTimeout(() => { if (S.card && S.card.type === "video" && S.card.id === v.id) { delete S.cards["video:" + v.id]; render(); } }, 4000);
    } catch (e) {
      if (e.status === 402) { haptic("warning"); openCard({type: "nocredits", need: e.need, have: e.have, message: e.message, back: () => openCard({type: "video", id: v.id})}); }
      else handleError(e, () => videoAction(v, action));
    } finally { v.__busy = false; if (S.card && S.card.type === "video" && S.card.id === v.id) render(); }
  }
  async function montageFromVideo(id) { await montageFrom("/montage/from-video/" + id); }
  async function montageFromScript(id) { await montageFrom("/montage/from-script/" + id); }
  async function montageFrom(path) {
    const M = S.montage;
    if (M.busy) return;
    M.busy = true; render();
    try {
      const mo = await api(path, {method: "POST"});
      M.cur = mo; M.wishDraft = null; M.picker = null; M.list = null;
      haptic("success"); S.card = null; go("montage");
      toast((mo.clips || []).length ? "Монтаж готов к запуску" : "Добавь видео или пришли клипы в чат — смонтирую по этой механике");
    } catch (e) { handleError(e); }
    finally { M.busy = false; render(); }
  }

  // ---------- Радар ----------
  function renderRadarTab() {
    const R = S.radar, root = h("div");
    if (R.items === null && !R.loading && !R.error) loadRadar();
    const n = R.items ? R.items.length : (S.me.radar_count || 0);
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Радар"]), h("div", {class: "sub"}, [n + " из " + R.max + " · напишу, когда у автора залетит"])])]));
    root.appendChild(renderLinkForm(R, "Ссылка на канал YouTube или профиль TikTok", "Добавить", addRadar, null));
    if (R.items === null) { root.appendChild(R.error ? errorBox(R.error, loadRadar) : skeleton(3)); return root; }
    if (!R.items.length) root.appendChild(stateBox("🎯", "В радаре пока никого", "Добавь конкурентов или авторов, у которых учишься: пришлю алерт, когда их ролик залетит."));
    const list = h("div", {class: "list"});
    R.items.forEach((a) => list.appendChild(h("div", {class: "item static"}, [
      h("button", {class: "grow", onclick: () => openLink(a.url)}, [
        h("div", {class: "t"}, [(PLATFORM[a.platform] || a.platform) + " · " + (a.title || a.handle || "автор")]),
        h("div", {class: "m"}, [[a.handle && a.handle !== a.title ? a.handle : null, a.followers ? num(a.followers) + " подписчиков" : null, a.added_at ? "в радаре с " + fmtDate(a.added_at).split(",")[0] : null].filter(Boolean).join(" · ")])
      ]),
      h("button", {class: "x", "aria-label": "Удалить из радара", disabled: R.busy, onclick: () => removeRadar(a)}, ["×"])
    ])));
    root.appendChild(list);
    if (R.items.length >= R.max) root.appendChild(h("p", {class: "warn center"}, ["Радар полон: " + R.max + " авторов. Чтобы добавить нового — убери кого-нибудь."]));
    return root;
  }
  async function loadRadar() {
    const R = S.radar;
    R.loading = true; R.error = null;
    try { const r = await api("/radar"); R.items = r.items || []; R.max = r.max || R.max; if (S.me) S.me.radar_count = R.items.length; }
    catch (e) { if (e.status === 401) { showAuth(); return; } R.error = e; }
    finally { R.loading = false; if (S.tab === "radar" && !S.card) render(); }
  }
  async function addRadar() {
    const R = S.radar, url = (R.link || "").trim();
    if (R.linkBusy) return;
    if (!/^https?:\/\//i.test(url)) { toast("Нужна ссылка, начинающаяся с https://"); return; }
    R.linkBusy = true; haptic("impact"); render();
    try {
      const r = await api("/radar", {method: "POST", body: {url}});
      R.link = ""; haptic("success");
      if (r && r.author && R.items && !R.items.some((a) => a.id === r.author.id)) R.items.unshift(r.author);
      if (S.me) S.me.radar_count = R.items ? R.items.length : (S.me.radar_count || 0) + 1;
      toast("Добавил в радар: " + ((r.author && (r.author.title || r.author.handle)) || "автор") + ". Ролики соберу в фоне.");
    } catch (e) { handleError(e); }
    finally { R.linkBusy = false; if (S.tab === "radar" && !S.card) render(); }
  }
  async function removeRadar(a) {
    const R = S.radar;
    if (!(await confirmDialog("Убрать " + (a.title || a.handle || "автора") + " из радара?"))) return;
    R.busy = true; render();
    try { await api("/radar/" + a.id, {method: "DELETE"}); R.items = (R.items || []).filter((x) => x.id !== a.id); if (S.me) S.me.radar_count = R.items.length; haptic("impact"); }
    catch (e) { handleError(e); if (e.status === 404) R.items = (R.items || []).filter((x) => x.id !== a.id); }
    finally { R.busy = false; if (S.tab === "radar" && !S.card) render(); }
  }

  // ---------- Профиль ----------
  function trialPromoEntry() {
    const lang = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code) || navigator.language || "ru";
    const ru = /^ru/i.test(lang);
    const label = ru ? "Промокод или личная ссылка" : "Promo code or personal invite";
    const field = keepInput(h("input", {type: "text", "aria-label": label, placeholder: label,
      maxlength: 200, autocomplete: "off", spellcheck: "false"}));
    const open = (event) => {
      event.preventDefault();
      const value = field.value.trim();
      if (/^reels$/i.test(value)) { openBot("reels"); return; }
      try {
        const link = new URL(value);
        const invite = link.searchParams.get("start") || "";
        if (link.origin === "https://t.me" && link.pathname.toLowerCase() === "/" + BOT.toLowerCase()
            && /^reels_[A-Za-z0-9_-]{8,56}$/.test(invite)) { openBot(invite); return; }
      } catch (e) { /* A plain code is also valid input. */ }
      toast(ru ? "Проверь промокод или вставь личную ссылку из сообщения редакции." :
        "Check the code or paste your personal invite from our message.");
    };
    return section(ru ? "Промокод" : "Promo code", h("form", {onsubmit: open}, [
      field, h("button", {type: "submit", class: "act"}, [ru ? "Открыть в боте" : "Open in bot"])
    ]));
  }
  function renderProfileTab(){
    if(!simpleNavigation())return renderLegacyProfileTab();
    const me=S.me,P=S.profile,root=h("div",{class:"simple-home simple-profile"});
    if(!P.fresh){P.fresh=true;void reloadMe();}
    root.append(h("h1",null,[local("Профиль","Profile")]));
    if(me.first_name||me.username)root.append(h("p",{class:"hint"},[me.first_name||("@"+me.username)]));
    if(!DEMO&&me.tester_reports_enabled===true)root.append(section(local("Кабинет тестировщика","Tester workspace"),[
      bigRoute(local("Сообщить об ошибке · Мои обращения","Report a bug · My reports"),null,()=>openCard({type:"tester-reports"}))
    ]));
    const verified=walletIsFresh();
    const total=verified?String(me.credits):"—";
    const generation=verified&&Number.isSafeInteger(me.paid_credits)&&me.paid_credits>=0?String(me.paid_credits):"—";
    const url=cabinetLink(me.payment_url);
    root.append(section(local("Баланс","Balance"),[
      h("div",{class:"simple-balance"},[h("strong",null,[total+" "+local("кр.","credits")]),
        h("span",null,[local("На генерацию: ","For generation: ")+generation+" "+local("кр.","credits")]),
        verified&&Number.isSafeInteger(me.generation_passes)&&me.generation_passes>0?h("span",null,[local("Роликов по пакету: ","Video passes: ")+me.generation_passes]):null]),
      !verified?h("p",{class:"hint",role:"status"},[walletLabel()]):null,
      url?h("a",{class:"simple-route simple-primary simple-topup",href:url,target:"_blank",rel:"noopener noreferrer",
        onclick:()=>{P.topupOpened=true;P.fresh=false;}},[local("Пополнить","Top up")]):
        h("button",{class:"simple-route simple-primary",disabled:true},[local("Пополнить","Top up")]),
      h("small",{class:"hint"},[url?local("Личный кабинет откроется на сайте. Войди при необходимости.","Your account opens on the website. Sign in if needed."):
        local("Пополнение сейчас недоступно. Проверь позже.","Top-up is temporarily unavailable. Check again later.")]),
      bigRoute(local("Проверить баланс","Refresh balance"),null,()=>{P.fresh=true;void reloadMe();}),
      bigRoute(P.ledgerOpen?local("Скрыть историю баланса","Hide balance history"):local("История баланса","Balance history"),null,()=>{
        P.ledgerOpen=!P.ledgerOpen;if(P.ledgerOpen)loadLedger();render();}),
      P.ledgerOpen?renderLedger():null
    ]));
    const gifts=me.welcome_gifts;
    const giftRows=[["muse2","Muse 2 · 5s / 720p"],["suno","Suno V6.1"]];
    const giftLabels={available:local("Доступен","Available"),queued:local("В очереди","Queued"),
      running:local("Готовится","Processing"),checking:local("Проверяется","Checking"),
      delivered:local("Получен","Delivered"),history:local("Готов · в истории","Ready · in history"),
      used:local("Использован","Used"),error:local("Не завершён","Not completed"),unavailable:local("Недоступен","Unavailable")};
    if(gifts&&giftRows.some(([key])=>gifts[key]?.available===true||gifts[key]?.order_id||gifts[key]?.state==="used")){
      root.append(section(local("🎁 Подарки","🎁 Gifts"),[
        ...giftRows.map(([key,label])=>h("p",{class:"hint"},[label+" · "+(giftLabels[gifts[key]?.state]||giftLabels.unavailable)])),
        giftRows.some(([key])=>gifts[key]?.available===true)?h("p",{class:"hint"},[
          local("Чтобы использовать подарок, опиши режиссёру видео или оригинальную музыку. Подарок подтверждается за 0 кредитов.",
            "Describe your video or original music to your director. Approve an available gift for 0 credits.")]):null,
        giftRows.some(([key])=>gifts[key]?.available===true)?bigRoute(local("К режиссёру","Open director"),null,()=>go("studio-home")):null
      ]));
    }
    if(!DEMO&&me.actor_enabled===true)root.append(bigRoute(local("Мой AI-актёр","My AI actor"),
      local("Вымышленный персонаж для роликов Astra","Fictional character for Astra videos"),
      ()=>openCard({type:"actor",owner:me.id})));
    const counts=me.studio_counts;
    const entries=[["video",local("Видео","Videos")],["image",local("Фото","Images")],
      ["music",local("Музыка","Music")],["montage",local("Монтаж","Edits")]];
    if(counts&&entries.every(([key])=>Number.isSafeInteger(counts[key])&&counts[key]>=0)){
      root.append(section(local("Достижения · полученные оригиналы","Achievements · delivered originals"),[
        h("div",{class:"simple-counts"},entries.map(([key,label])=>h("div",null,[h("strong",null,[String(counts[key])]),h("span",null,[label])]))) ]));
    }
    root.append(section(local("История","History"),[
      bigRoute(local("Мои видео и фото","My videos and photos"),null,()=>openCard({type:"orders"})),
      bigRoute(local("Моя музыка","My music"),null,()=>openCard({type:"audio"})),
      bigRoute(local("Мои монтажи","My edits"),null,()=>openCard({type:"past"}))
    ]));
    root.append(h("details",{class:"simple-secondary"},[h("summary",null,[local("Настройки и помощь","Settings and help")]),
      bigRoute(local("Настройки профиля","Profile settings"),null,()=>openCard({type:"profile-settings"})),
      bigRoute(local("Промокод","Promo code"),null,()=>openCard({type:"promo"})),
      bigRoute(local("API-ключи","API keys"),null,()=>openCard({type:"keys"})),
      me.is_admin?bigRoute(local("Управление","Administration"),null,()=>openCard({type:"admin"})):null,
      bigRoute(local("Помощь","Help"),null,()=>openCard({type:"help"}))
    ]));
    return root;
  }
  function renderLegacyProfileTab() {
    const me = S.me, P = S.profile, root = h("div");
    if (!P.fresh) { P.fresh = true; reloadMe(); }
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, [me.first_name ? me.first_name : "Профиль"]), h("div", {class: "sub"}, [me.username ? "@" + me.username : "профиль"])])]));
    if(!DEMO&&me.tester_reports_enabled===true)root.append(section(local("Кабинет тестировщика","Tester workspace"),[
      bigRoute(local("Сообщить об ошибке · Мои обращения","Report a bug · My reports"),null,()=>openCard({type:"tester-reports"}))
    ]));
    if (me.is_admin && !DEMO) root.appendChild(section("Владелец", [
      h("button", {class:"act", onclick:()=>openCard({type:"admin"})}, ["Управление"]),
      me.is_admin===true && inTelegram ? startupDisclosure() : null
    ]));
    // кредиты
    const prices = me.prices || {};
    root.appendChild(section("Баланс", [
      h("div", {class: "row"}, [h("div", {class: "lbl"}, [h("span", {class: "bignum"}, [walletIsFresh()?String(me.credits):"—"]), prices.analysis!=null && prices.script!=null && prices.montage!=null && h("small", null, ["разбор " + prices.analysis + " · сценарий " + prices.script + " · монтаж " + prices.montage + " кр."]),
        h("small", null, [walletIsFresh()?"из них на генерацию и замену: " + paidCredits() + " кр.":walletLabel()])])]),
      h("p",{class:"hint"},["Пополнение в Telegram отключено. У связанного профиля общий баланс."]),
      ...(me.packages || []).map(p => h("p", {class:"hint"},
        [(p.kind === "generation" ? p.remaining + " ролик" : p.remaining + " кр.") + " · до " + new Date(p.expires_at).toLocaleString("ru-RU")])),
      h("div", {class: "acts"}, [h("button", {class: "act", onclick: () => { P.ledgerOpen = !P.ledgerOpen; haptic(); if (P.ledgerOpen && P.ledger === undefined) loadLedger(); render(); }}, [P.ledgerOpen ? "Скрыть историю" : "История баланса"])]),
      P.ledgerOpen ? renderLedger() : null
    ]));
    if (!DEMO) root.appendChild(section(null, row("API-ключи", "Подключить генерацию и монтаж",
      h("button", {class: "act", onclick: () => openCard({type: "keys"})}, "Открыть"))));
    if (!DEMO) root.appendChild(trialPromoEntry());
    // ниша
    root.appendChild(section("Ниша", row(me.niche ? me.niche.title : "не выбрана", me.niche && me.niche.custom ? "своя ниша" : "учитываю при подготовке сценариев",
      h("button", {class: "act", onclick: () => openCard({type: "niche"})}, ["Сменить"]))));
    // о себе
    const aboutDraft = P.aboutDraft === null ? (me.about || "") : P.aboutDraft;
    const ta = keepInput(h("textarea", {rows: 3, maxlength: 500, "aria-label":"О себе", placeholder: "Кто ты, о чём снимаешь, для кого — так сценарии будут точнее"}));
    ta.value = aboutDraft;
    const saveAbout = h("button", {class: "act", disabled: aboutDraft.trim() === (me.about || "").trim() || P.savingAbout, onclick: () => patchMe({about: ta.value.trim()}, () => { P.aboutDraft = null; toast("Сохранил"); })}, [P.savingAbout ? "Сохраняю…" : "Сохранить"]);
    ta.addEventListener("input", () => { P.aboutDraft = ta.value; saveAbout.disabled = ta.value.trim() === (me.about || "").trim(); });
    root.appendChild(section("О себе", [ta, h("div", {class: "acts"}, [saveAbout])]));
    // площадки
    root.appendChild(section("Площадки", renderPlatformChips(me.platforms || [], (codes) => patchMe({platforms: codes}))));
    // час подборки
    const tz = me.tz_offset !== undefined && me.tz_offset !== null ? " (UTC" + (me.tz_offset >= 0 ? "+" : "") + me.tz_offset + ")" : "";
    root.appendChild(section("Подборка трендов", [
      h("p", {class: "hint", style: "margin:0 0 10px"}, ["Если есть новые Reels, пришлю их в чат в выбранный час" + tz + "."]),
      h("div", {class: "chips"}, HOURS.concat(HOURS.includes(me.digest_hour) || me.digest_hour === undefined ? [] : [me.digest_hour]).sort((a, b) => a - b).map((hr) =>
        h("button", {class: "chip", "aria-pressed": String(me.digest_hour === hr), onclick: () => { if (me.digest_hour !== hr) patchMe({digest_hour: hr}); }}, [("0" + hr).slice(-2) + ":00"])))
    ]));
    // алерты
    root.appendChild(section(null, [
      row("Алерты радара", "Пишу, когда у автора из радара залетает ролик · в радаре " + (me.radar_count || 0), sw(!!me.alerts, "Алерты радара", () => patchMe({alerts: !me.alerts}))),
    ]));
    root.appendChild(h("p", {class: "foot"}, ["Вопросы и помощь: ", me.support ? h("button", {class: "lnk", onclick: () => openLink("https://t.me/" + String(me.support).replace(/^@/, ""))}, [me.support]) : "в чате с ботом"]));
    return root;
  }
  function ledgerLabel(x) {
    // Historical reason/ref/amount and timestamp remain the accounting
    // source. Only trusted owner-scoped API metadata can name a portrait.
    // An older API still has the canonical own-ledger anime ref, so show
    // generic generation rather than incorrectly claiming a character swap.
    const generationRef = typeof x.ref === "string" && /^anime:[1-9][0-9]{0,9}$/.test(x.ref)
      && Number(x.ref.slice(6)) <= 2147483647 && String(Number(x.ref.slice(6))) === x.ref.slice(6);
    if (x.reason === "swap" || x.reason === "refund_swap") {
      const refund = x.reason === "refund_swap";
      if (generationRef) {
        if (x.display_kind === "actor_portrait" && x.delta === (refund ? 5 : -5))
          return refund ? local("Возврат за портрет AI-актёра", "AI actor portrait refund") : local("Портрет AI-актёра", "AI actor portrait");
        return refund ? local("Возврат за генерацию", "Generation refund") : local("Генерация", "Generation");
      }
      return refund ? local("возврат за замену", "Character replacement refund") : local("замена героя", "Character replacement");
    }
    return (REASON[x.reason] || x.reason) + (x.ref && x.reason === "montage" ? " #" + x.ref : "");
  }
  function renderLedger() {
    const P = S.profile;
    if (P.ledger === undefined || P.ledger === null) return P.ledgerError ? h("p", {class: "warn"}, ["Не загрузил. ", h("button", {class: "lnk", onclick: loadLedger}, ["Повторить"])]) : skeleton(3);
    if (!P.ledger.length) return h("p", {class: "hint"}, ["Операций пока нет."]);
    return h("div", {class: "ledger"}, P.ledger.map((x) => h("div", {class: "row"}, [
      h("div", {class: "lbl"}, [ledgerLabel(x), h("small", null, [fmtDate(x.at)])]),
      h("b", {class: x.delta > 0 ? "plus" : "minus"}, [(x.delta > 0 ? "+" : "") + x.delta])
    ])));
  }
  async function loadLedger() {
    const P = S.profile;
    P.ledger = null; P.ledgerError = null;
    try { P.ledger = await api("/me/ledger?limit=50") || []; }
    catch (e) { if (e.status === 401) { showAuth(); return; } P.ledger = undefined; P.ledgerError = e; }
    if (S.tab === "profile" && !S.card) render();
  }
  async function patchMe(fields, after) {
    const P = S.profile;
    if ("about" in fields) P.savingAbout = true;
    haptic(); render();
    try { S.me = await api("/me", {method: "PATCH", body: fields}); if (after) after(); if ("niche_slug" in fields || "custom_niche" in fields) { S.trends.loaded = false; S.trends.items = []; } }
    catch (e) { handleError(e, () => patchMe(fields, after)); }
    finally { P.savingAbout = false; render(); }
  }
  let walletRead=0,failedWallet=null;
  function walletIsFresh(){return Boolean(S.me&&S.me!==failedWallet&&Number.isSafeInteger(S.me.credits)&&S.me.credits>=0);}
  function walletLabel(){return walletIsFresh()?local("Баланс · ","Balance · ")+S.me.credits+local(" кр."," credits"):local("Баланс не проверен","Balance unverified");}
  async function reloadMe() {
    const ticket=++walletRead,owner=S.me?.id;
    if(owner==null||S.fatal)return false;
    try {
      const me = await api("/me",{timeout:7000});
      if(ticket!==walletRead||S.me?.id!==owner||S.fatal)return false;
      if(!me||me.id!==owner||!Number.isSafeInteger(me.credits)||me.credits<0)throw Error("Balance unavailable");
      const wasUnverified=S.me===failedWallet;
      failedWallet=null;
      const modeChanged = me.astra_director_mode !== S.me?.astra_director_mode;
      const directorChanged = me.mini_director_enabled !== S.me?.mini_director_enabled;
      const changed = me.credits !== S.me?.credits || me.paid_credits !== S.me?.paid_credits;
      S.me = me;
      if(S.card?.type==="actor" && (me.actor_enabled!==true || S.card.owner!==me.id)){
        S.card.panel?.replaceChildren();
        closeCard();
      }
      if(directorChanged&&S.director){
        if(me.mini_director_enabled===true&&S.director.mode==="legacy")
          S.director={owner:me.id,mode:"unknown",explicit:false,defaultEntry:false};
        else if(me.mini_director_enabled!==true&&S.director.mode==="enabled"){
          S.director.module?.close(); S.director.mode="legacy";
        }
      }
      if(me.is_admin!==true)forgetStartupTrace();
      if (S.montage.cur) S.montage.cur.credits = me.credits;
      if (S.swap.cur) Object.assign(S.swap.cur, {credits: me.credits, paid_credits: paidCredits()});
      if (changed||wasUnverified) {
        S.director?.module?.balanceChanged?.(me.paid_credits);
        const wallet=document.querySelector(".quick-nav .wallet");
        if(wallet)wallet.textContent=walletLabel();
        S.profile.ledger = undefined;
        if (S.profile.ledgerOpen) loadLedger();
      }
      if (!S.card && (S.tab === "profile" || ((modeChanged || directorChanged) && S.tab === "studio-home") || (changed && ["generation", "montage"].includes(S.tab)))) render();
      return true;
    }
    catch (e) {
      if(ticket===walletRead&&S.me?.id===owner&&!S.fatal){
        if(e?.status===401){showAuth();return false;}
        failedWallet=S.me;
        S.director?.module?.balanceChanged?.(null);
        const wallet=document.querySelector(".quick-nav .wallet");
        if(wallet)wallet.textContent=walletLabel();
        if(!S.card&&S.tab==="profile"){S.profile.fresh=true;render();}
      }
      return false;
    }
  }
  function renderNicheCard() {
    const me = S.me, st = S.profile;
    if (st.nicheDraft === undefined) st.nicheDraft = {slug: me.niche && !me.niche.custom ? me.niche.slug : null, custom: me.niche && me.niche.custom ? me.niche.title : ""};
    const d = st.nicheDraft, root = h("div");
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Ниша"]), h("div", {class: "sub"}, ["сейчас: " + (me.niche ? me.niche.title : "не выбрана")])])]));
    root.appendChild(renderNichePicker({selectedSlug: d.slug, custom: d.custom, onPick: (slug) => { d.slug = slug; d.custom = ""; haptic(); render(); }, onCustom: (t) => { d.custom = t; d.slug = null; }}));
    root.appendChild(h("p", {class: "foot"}, ["После смены ниши соберу подборку заново — это пара минут."]));
    const changed = d.slug ? !(me.niche && me.niche.slug === d.slug) : d.custom.trim().length >= 2 && !(me.niche && me.niche.custom && me.niche.title === d.custom.trim());
    setButtons({text: st.nicheSaving ? "Сохраняю…" : "Сохранить нишу", active: changed && !st.nicheSaving, onClick: async () => {
      st.nicheSaving = true; mainProgress(true); render();
      try { S.me = await api("/me", {method: "PATCH", body: d.slug ? {niche_slug: d.slug} : {custom_niche: d.custom.trim()}}); S.trends.loaded = false; S.trends.items = []; haptic("success"); st.nicheDraft = undefined; closeCard(); toast("Ниша обновлена"); }
      catch (e) { handleError(e); }
      finally { st.nicheSaving = false; mainProgress(false); render(); }
    }}, null);
    return root;
  }

  // ---------- запуск ----------
  // Тема: в Telegram — по его цветовой схеме (data-theme на <html>), в браузере — по системной (CSS prefers-color-scheme);
  // ?theme=dark|light — для предпросмотра. Шапку, фон и нижнюю панель Telegram красим в цвет фона приложения.
  function themeName() {
    let t = "";
    try { t = new URLSearchParams(location.search).get("theme") || ""; } catch (e) { t = ""; }
    if (t !== "dark" && t !== "light") {
      try { t = inTelegram && tg && tg.colorScheme ? tg.colorScheme : ""; } catch (e) { t = ""; }
    }
    if (t !== "dark" && t !== "light") {
      try { t = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; } catch (e) { t = "dark"; }
    }
    return t;
  }
  function applyTheme() {
    const t = themeName(), bg = t === "light" ? "#f2f2f7" : "#101013";
    document.documentElement.setAttribute("data-theme", t);
    if (!tg) return;
    try { tg.setHeaderColor(bg); tg.setBackgroundColor(bg); if (tg.setBottomBarColor) tg.setBottomBarColor(bg); }
    catch (e) { try { tg.setHeaderColor("secondary_bg_color"); tg.setBackgroundColor("secondary_bg_color"); } catch (e2) { /* старый клиент */ } }
  }
  function initTelegram() {
    applyTheme();
    if (!tg) return;
    try {
      if (window.reelseexSignalReady) window.reelseexSignalReady(); else tg.ready();
      tg.expand();
      applyTheme();
      if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
      if (tg.onEvent) tg.onEvent("themeChanged", () => { applyTheme(); render(); });
    } catch (e) { /* старый клиент */ }
  }
  // Диагностика запуска для экрана «Не получил данные Telegram»: только имена параметров и длины, без значений.
  function launchDiag() {
    const out = [];
    const keys = (str) => String(str || "").replace(/^[#?]/, "").split("&").map((kv) => kv.split("=")[0]).filter(Boolean).join(",");
    try { out.push("путь: " + location.pathname + (location.search ? " ?" + keys(location.search) : "")); } catch (e) { out.push("путь: ?"); }
    try { out.push("#hash: " + (location.hash ? keys(location.hash) + " (" + location.hash.length + " симв.)" : "пусто")); } catch (e) { out.push("#hash: ?"); }
    try {
      const sp = JSON.parse(sessionStorage.getItem("__telegram__initParams") || "null");
      out.push("sessionStorage initParams: " + (sp ? Object.keys(sp).join(",") || "пусто" : "нет"));
    } catch (e) { out.push("sessionStorage: недоступен"); }
    out.push("SDK: " + (window.Telegram && window.Telegram.WebApp ? "есть" : "нет") + ", initData: " + (tg ? tg.initData.length : "-") + " симв.");
    try { out.push("платформа: " + (tg ? tg.platform + " v" + tg.version : "-") + ", proxy: " + (window.TelegramWebviewProxy ? "да" : "нет")); } catch (e) { /* ignore */ }
    try { out.push("UA: " + navigator.userAgent.slice(0, 90)); } catch (e) { /* ignore */ }
    try { out.push("referrer: " + (document.referrer || "нет")); } catch (e) { /* ignore */ }
    return out.join("\n");
  }
  async function waitEarlyWarm(signal,mark) {
    if(DEMO || !inTelegram)return;
    const pending=window.reelseexTakeEarlyWarm?.();
    if(!pending)return;
    if(API!==API_LIST[0]) {mark("early_warm_skipped");return;} // a cached good alternate is already preferred
    mark("early_warm_wait_begin");
    let cancel,timer;
    const ceiling=new Promise(resolve=>{
      cancel=()=>resolve("cancelled");
      signal.addEventListener("abort",cancel,{once:true});
      // The shell promise is already capped at 1500ms from config load;
      // this independent ceiling also keeps an inconsistent shell harmless.
      timer=setTimeout(()=>resolve("timeout"),1500);
    });
    let outcome="network";
    try {outcome=signal.aborted?"cancelled":await Promise.race([pending,ceiling]);}
    catch { /* warm failure cannot authorize or block login */ }
    finally {clearTimeout(timer);signal.removeEventListener("abort",cancel);}
    mark("early_warm_wait_end",0,0,signal.aborted?"cancelled":outcome);
    if(signal.aborted)throw {status:0,error:"network",message:"Подключение отменено"};
  }
  // The opt-in is timing only, never an identity or authorization override.
  // Ordinary CTAs preserve the existing immediate profile request exactly.
  const startupWarmProbe=(()=>{try{const p=new URLSearchParams(location.search).getAll("startupWarmProbe");return p.length===1&&p[0]==="1";}catch{return false;}})();
  async function startupProfile(signal, onRetry, mark) {
    if(startupWarmProbe)await waitEarlyWarm(signal,mark);
    const trace=round=>(phase,entry,outcome)=>mark(phase,round,entry,outcome);
    try { return await api("/me", {timeout:10000, signal,startupTrace:trace(1)}); }
    catch (e) { if (DEMO || signal.aborted || !e || (e.status !== 0 && !e.gateway)) throw e; }
    onRetry();
    const warm = new AbortController();
    const cancel=()=>warm.abort();
    signal.addEventListener("abort", cancel, {once:true});
    const timer=setTimeout(cancel, 1500);
    mark("warm_begin");
    let warmOutcome="network";
    try {
      const primary = API_LIST[0];
      if (!primary || signal.aborted) throw new Error("cancelled");
      const reply = await fetch(primary + "/health", {method:"GET", credentials:"omit", redirect:"error", cache:"no-store", signal:warm.signal});
      await reply.text();  // consume within the same small deadline, ignore unauthenticated response content
      warmOutcome=startupHttpOutcome(reply.status);
    } catch { /* a warm-up failure is not an authoritative profile result */ }
    finally {clearTimeout(timer);signal.removeEventListener("abort", cancel);
      mark("warm_end",0,0,signal.aborted?"cancelled":warm.signal.aborted?"timeout":warmOutcome);}
    if(signal.aborted) throw {status:0,error:"network",message:"Подключение отменено"};
    return api("/me", {timeout:8000,signal,preferConfigured:true,startupTrace:trace(2)});
  }
  function renderStartup(mark) {
    render();
    const studio=Boolean(document.querySelector("#view .studio-home h1"));
    if(S.me&&!S.fatal)mark(studio?"studio_render":"authenticated_render");
    if(studio)requestAnimationFrame(()=>requestAnimationFrame(()=>mark("next_frame")));
  }
  async function boot() {
    if(!telegramInitialized){telegramInitialized=true;initTelegram();startupSdkAt=Math.round(performance.now());}
    if ((!window.REELSEEX || !API) && (inTelegram || launchedByTelegram)) {
      // A missed config.js on a real launch must not display fictional credits/orders.
      S.fatal = () => stateBox("⚠️", "Не загрузились настройки Студии", "Обнови приложение, чтобы открыть свой профиль.", [
        h("button", {class: "act", onclick: () => location.reload()}, ["Обновить"])]);
      render(); return;
    }
    if (API && !inTelegram && launchedByTelegram) {
      // Так открывается Mini App с reply-кнопки клавиатуры чата: Telegram не передаёт tgWebAppData (iOS 9.6, 2026-11-09).
      S.fatal = () => stateBox("⚠️", "Не получил данные Telegram", "Так бывает, когда приложение открыто кнопкой клавиатуры чата: в этом режиме Telegram не передаёт данные входа, и я не знаю, кто ты. Открой приложение кнопкой «Открыть» слева от поля ввода или кнопкой под сообщением бота.",
        [h("button", {class: "act", onclick: () => openBot("app")}, ["Открыть чат с ботом"]),
         h("details", {class: "diag"}, [h("summary", null, ["Техническая информация"]), h("pre", null, [launchDiag()])])]);
      render(); return;
    }
    bootRead?.abort();
    const attempt=new AbortController(); bootRead=attempt;
    const mark=newStartupTrace();
    S.fatal=null;bootSlow=false;bootRecovering=false;render();
    const slow=setTimeout(()=>{if(bootRead===attempt && !S.me){bootSlow=true;render();}},2200);
    try {
      const me=await startupProfile(attempt.signal,()=>{if(bootRead===attempt){bootSlow=true;bootRecovering=true;render();}},mark);
      if(bootRead!==attempt)return;
      S.me=me;
      if(DEMO || !inTelegram || me.is_admin!==true)forgetStartupTrace();
      else mark("profile_accepted");
    } catch (e) {
      if(bootRead!==attempt)return;
      const networkFailure=!DEMO && inTelegram && e && e.status!==401 && e.status!==403 &&
        (e.status===0 || e.gateway===true);
      if(networkFailure)mark("startup_failed",0,0,e.status===0?"network":"server");
      // The snapshot contains fixed phases and numbers only. The existing
      // error closure is dropped on retry; no account or payload is retained.
      const failedTrace=networkFailure?formatStartupTrace():null;
      forgetStartupTrace();
      if (e.status === 401) { showAuth(); return; }
      S.fatal = () => errorBox(e, () => { S.fatal = null; boot(); }, failedTrace);
      render(); return;
    } finally {clearTimeout(slow);if(bootRead===attempt){bootRead=null;bootSlow=false;bootRecovering=false;}}
    const r = initialRoute();
    S.director?.module?.close();
    S.director={owner:S.me.id,mode:"unknown",explicit:r?.director===true,defaultEntry:!r};
    S.storyVisit = r?.card?.type === "story";
    if (!S.me.onboarded && !simpleNavigation() && !directorEligible() && !S.storyVisit && !["admin", "keys"].includes(r?.card?.type)) { S.tab = "trends"; renderStartup(mark); return; }
    if (r) {
      S.tab = r.tab;
      if (r.recover) { await swapRecover(...r.recover); renderStartup(mark); return; }
      if (r.card) S.card = r.card;
      if (r.montageId) {
        try { const c = await api("/montage/current", {timeout: 5000}); S.montage.cur = c && c.montage ? c.montage : null; } catch (e) { S.montage.cur = undefined; }
        if (!(S.montage.cur && S.montage.cur.id === r.montageId)) S.card = {type: "montage", id: r.montageId};
      }
      renderStartup(mark); return;
    }
    if(simpleNavigation()){
      S.tab="profile";S.profile.fresh=true;renderStartup(mark);return;
    }
    try { const c = await api("/montage/current", {timeout: 5000}); S.montage.cur = c && c.montage ? c.montage : null; } catch (e) { S.montage.cur = undefined; }
    S.tab = S.montage.cur ? "montage" : "studio-home";
    renderStartup(mark);
  }
  if (!DEMO) modulesReady.then(()=>window.mountReelseexDictation?.({
    identity: () => S.me?.id,
    recognize: async (blob,signal) => {
      const r=await fetch(API+"/mini-studio/dictation", {method:"POST",body:blob,signal,
        credentials:"omit",redirect:"error",cache:"no-store",
        headers:{Authorization:"tma "+tg.initData,"Content-Type":blob.type}});
      return parseReply(r.status,await r.text());
    },
  }));
  boot();
})();
