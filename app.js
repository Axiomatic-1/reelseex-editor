/* Mini App Reelseex — одностраничное приложение без сборки (docs/api-contract.md §4).
   Вкладки: Монтаж · Звуки · Тренды · Радар · Профиль; замена героя в ролике — карточка на вкладке «Монтаж» (§3.7). Данные — API (§3) с заголовком Authorization: tma <initData>;
   без адреса API в config.js или вне Telegram — демо-режим на моках (demo.js). */
(function () {
  "use strict";

  // ---------- окружение ----------
  const CFG = window.REELSEEX || {};
  const tg = (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData !== undefined) ? window.Telegram.WebApp : null;
  const inTelegram = !!(tg && tg.initData);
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
  const DEMO_API = window.REELSEEX_DEMO || null;
  const TABS = [["montage", "montage", "Монтаж"], ["generation", "generation", "Генерация"], ["sounds", "sounds", "Звуки"], ["trends", "trends", "Тренды"], ["radar", "radar", "Радар"], ["profile", "profile", "Профиль"]];
  // иконки таббара — свои SVG (обводка цветом текста), а не эмодзи: одинаковы на всех телефонах и красятся под тему
  const ICONS = {
    generation: '<path d="M12 2.5l2.5 6.8 7 2.7-7 2.7-2.5 6.8-2.5-6.8-7-2.7 7-2.7L12 2.5zM19 2v4m-2-2h4"/>',
    montage: '<rect x="3" y="5" width="18" height="14" rx="4"/><path d="M10.4 9.3v5.4l4.7-2.7z" fill="currentColor"/>',
    sounds: '<path d="M9 18V6.2l10-2.2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    trends: '<path d="M12 3c1 3.5 5 5.2 5 10a5 5 0 0 1-10 0c0-2 .8-3.2 1.8-4.2.3 1.6 1 2.4 1.9 2.8C10.5 9 10.8 5.5 12 3z"/>',
    radar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/>',
    profile: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1-3.6 4-5.5 7.5-5.5s6.5 1.9 7.5 5.5"/>'
  };
  const TAB_NAMES = TABS.map((t) => t[0]);
  const STYLE_ORDER = ["auto", "talking", "vlog", "sport", "aesthetic", "trend", "ad"];
  const MUSIC = [["trend", "Тренд"], ["library", "Бесплатная"], ["none", "Без музыки"]];
  const TREND = {up: "⬆️ растёт", new: "🆕 новый", down: "⬇️ падает"};
  const PLATFORM = {yt: "▶️ Shorts", tt: "🎵 TikTok", ig: "📸 Reels", vk: "🟦 VK", file: "📎 Файл"};
  const HOURS = [7, 8, 9, 10, 12, 15, 18, 20, 22];
  const STATUS = {collecting: "собираю клипы", queued: "в очереди", running: "монтирую", done: "готов", error: "ошибка", cancelled: "отменён"};
  const REASON = {swap: "замена героя", refund_swap: "возврат за замену", montage: "монтаж", refund_montage: "возврат за монтаж", analysis: "разбор", an: "разбор", refund_an: "возврат за разбор",
    script: "сценарий", sc: "сценарий", refund_sc: "возврат за сценарий", welcome: "подарок на старт", bonus: "подарок", stars: "пополнение ⭐", usdt: "пополнение USDT", stars_refund: "возврат ⭐", refund: "возврат",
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
    profile: {ledger: undefined, ledgerOpen: false, packsOpen: false, aboutDraft: null, savingAbout: false, usdt: null, usdtBusy: false},
    // замена героя (§3.7): cur — черновик или идущая замена; info — {enabled, price_per_s, limits}; up — {name, pct} идущей загрузки
    swap: {cur: undefined, info: null, loading: false, error: null, list: null, text: "", link: "", busy: false, up: null, consent: false},
    cards: {}, timers: {}, renderPending: false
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

  // Прослушивание трендового трека прямо в приложении — 30-секундное лицензионное превью из публичного каталога.
  // Адрес отрывка ищет наш сервер (GET /sounds/{id}/preview): на iPhone система перехватывает обращения страницы к
  // itunes.apple.com, а Deezer не пускает запросы из браузера — со страницы там не находился ни один трек. Сам трек
  // мы не храним и пользователю не отдаём (docs/stage2-contracts.md): отрывок играет с CDN каталога.
  const SP = {audio: null, key: null, loading: null, url: {}, btns: {}, unlocked: false};
  // тишина 0,05 с: iOS разрешает звук только из касания, а адрес отрывка приходит позже — «открываем» плеер сразу
  const SP_SILENCE = "data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACA" + "gICA".repeat(266) + "gA==";
  function spText(k) { return SP.key === k ? "⏸" : SP.loading === k ? "…" : "▶"; }
  function spPaint() {
    Object.keys(SP.btns).forEach((k) => {
      const b = SP.btns[k];
      if (!b || !b.isConnected) { delete SP.btns[k]; return; }
      b.textContent = spText(k);
      b.setAttribute("aria-label", SP.key === k ? "Пауза" : "Слушать превью");
    });
  }
  function spStop() {
    const a = SP.audio; SP.key = null; SP.loading = null;
    try { if (a) { a.onended = null; a.pause(); } } catch (e) { /* ignore */ }
    spPaint();
  }
  function spUnlock() {
    let a = SP.audio;
    if (!a) { a = SP.audio = new Audio(); a.preload = "auto"; }
    if (SP.unlocked) return a;
    SP.unlocked = true;
    try { a.onended = null; a.src = SP_SILENCE; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
    return a;
  }
  // → {url} | {url: null} (в каталогах нет) | {error: текст} (не достучались до сервера)
  async function spLookup(key, q) {
    const m = /^sound:(\d+)$/.exec(key);
    if (m && !DEMO) {
      try { const d = await api("/sounds/" + m[1] + "/preview"); return {url: (d && d.url) || null}; }
      catch (e) { return {error: (e && e.status === 0) ? "Нет связи — превью не загрузилось" : "Не удалось получить превью, попробуй ещё раз"}; }
    }
    try {   // демо-режим в браузере: каталог напрямую
      const r = await fetch("https://itunes.apple.com/search?country=RU&media=music&entity=song&limit=1&term=" + encodeURIComponent(q), {cache: "force-cache"});
      const d = await r.json();
      return {url: (d.results && d.results[0] && d.results[0].previewUrl) || null};
    } catch (e) { return {url: null}; }
  }
  async function spToggle(key, title, artist, btn) {
    if (btn) SP.btns[key] = btn;
    haptic();
    if (SP.key === key) { spStop(); return; }      // этот трек играет — стоп
    spStop();                                       // играл другой — остановить
    const a = spUnlock();                           // строго до первого await: пока действует касание
    SP.loading = key; spPaint();
    let url = SP.url[key];
    if (!url) {
      const res = await spLookup(key, ((artist || "") + " " + (title || "")).trim());
      if (SP.loading !== key) return;               // пока искали, нажали другой трек
      if (!res.url) { SP.loading = null; spPaint(); toast(res.error || "Превью этого трека не нашлось"); return; }
      url = res.url;
    }
    SP.loading = null;
    a.onended = () => { if (SP.key === key) { SP.key = null; spPaint(); } };
    a.onerror = () => { if (SP.key === key) { delete SP.url[key]; SP.key = null; spPaint(); toast("Не удалось проиграть превью"); } };
    try { a.pause(); } catch (e) { /* ignore */ }
    a.src = url; SP.url[key] = url; SP.key = key; spPaint();
    try { await a.play(); } catch (e) {
      if (SP.key === key && !(e && e.name === "AbortError")) { delete SP.url[key]; SP.key = null; spPaint(); toast("Не удалось проиграть превью"); }
    }
  }
  function spButton(key, title, artist, big) {
    const b = h("button", {class: "play" + (big ? " lg" : ""), "aria-label": "Слушать превью",
      onclick: (e) => { e.stopPropagation(); spToggle(key, title, artist, b); }}, [spText(key)]);
    SP.btns[key] = b;
    return b;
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
  function errorBox(e, retry) {
    const net = !e || e.status === 0;
    const actions = retry ? [h("button", {class: "act", onclick: retry}, ["Повторить"])] : [];
    if (net && !DEMO) {
      // «Нет связи» на телефоне при живом сервере: показываем, где именно рвётся (сеть до API / CORS / авторизация)
      const pre = h("pre", null, [""]);
      const det = h("details", {class: "diag", ontoggle: () => { if (det.open && !pre.textContent) netDiag(pre); }}, [h("summary", null, ["Проверить связь"]), pre]);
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
  function sw(checked, label, onchange) { return h("button", {class: "sw", role: "switch", "aria-checked": String(!!checked), "aria-label": label, onclick: onchange}); }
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
    if ([502, 503, 504].includes(status) || (status >= 500 && data === null)) e.gateway = true;
    if (d.need !== undefined) e.need = d.need;
    if (d.have !== undefined) e.have = d.have;
    throw e;
  }
  async function readApi(path, init, timeout) {
    const bases = [API].concat(API_LIST.filter((base) => base !== API));
    const deadline = performance.now() + timeout;
    const netError = {status: 0, error: "network", message: "Сервер не ответил. Проверь соединение и повтори."};
    for (const [index, base] of bases.entries()) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const controller = new AbortController();
      // Оставляем время запасным входам, даже если первый завис на CORS, TLS или чтении тела.
      const timer = setTimeout(() => controller.abort(), remaining / (bases.length - index));
      try {
        const reply = await fetch(base + path, {...init, cache: "no-store", signal: controller.signal});
        const data = parseReply(reply.status, await reply.text());
        if (path === "/me" && (!data || typeof data.onboarded !== "boolean")) continue;
        if (base !== API) setApi(base);
        return data;
      } catch (e) {
        if (e && e.status !== undefined && !e.gateway) throw e;
      } finally {
        clearTimeout(timer);
      }
    }
    throw netError;
  }
  async function api(path, opts) {
    opts = opts || {};
    const method = opts.method || "GET";
    if (DEMO) {
      if (!DEMO_API) return Promise.reject({status: 0, error: "network", message: "Демо-режим недоступен: не загрузился demo.js"});
      return DEMO_API.request(method, path, opts.body);
    }
    const headers = {Authorization: "tma " + tg.initData};
    const init = {method, headers};
    if (opts.body !== undefined) { headers["Content-Type"] = "application/json"; init.body = JSON.stringify(opts.body); }
    if (method === "GET") return readApi(path, init, opts.timeout || 16000);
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
    stopPolls();
    S.fatal = () => stateBox("🔒", "Открой приложение из Telegram", "Нажми «Открыть» слева от поля ввода в чате с ботом — так я узнаю, кто ты.",
      [h("button", {class: "act", onclick: () => openBot()}, ["Открыть чат с ботом"])]);
    render();
  }

  // ---------- кнопки Telegram (Main/Secondary/Back) ----------
  const BTN = {main: null, secondary: null, wired: false, back: null};
  function setButtons(main, secondary) { BTN.main = main || null; BTN.secondary = secondary || null; }
  function applyButtons(view) {
    const fallback = [];
    if (inTelegram) {
      try {
        if (!BTN.wired) {
          BTN.wired = true;
          // кнопки Telegram живут вне страницы и фокус с поля не снимают, а render() при фокусе в поле откладывается:
          // без dropFocus() «Дальше» после ввода текста меняла шаг, но экран не перерисовывался — кнопка «не нажималась»
          tg.MainButton.onClick(() => { if (BTN.main && BTN.main.active !== false) { dropFocus(); BTN.main.onClick(); } });
          if (hasSecondary) tg.SecondaryButton.onClick(() => { if (BTN.secondary && BTN.secondary.active !== false) { dropFocus(); BTN.secondary.onClick(); } });
        }
        if (BTN.main) tg.MainButton.setParams(Object.assign({text: BTN.main.text.slice(0, 64), is_visible: true, is_active: BTN.main.active !== false}, mainColors(BTN.main.active !== false)));
        else tg.MainButton.setParams({is_visible: false});
        if (hasSecondary) {
          if (BTN.secondary) tg.SecondaryButton.setParams({text: BTN.secondary.text.slice(0, 64), is_visible: true, is_active: BTN.secondary.active !== false, position: "left"});
          else tg.SecondaryButton.setParams({is_visible: false});
        } else if (BTN.secondary) fallback.push(BTN.secondary);
      } catch (e) { /* старый клиент */ }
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
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { spStop(); stopPolls(); } else render(); });

  // ---------- навигация ----------
  function go(tab, card) {
    if (S.tab === tab && !card && !S.card) { window.scrollTo(0, 0); return; }
    S.scroll[S.tab + (S.card ? ":card" : "")] = window.scrollY;
    if (S.card?.cleanup) S.card.cleanup();
    S.tab = tab; S.card = card || null; S.montage.picker = null; spStop();
    if (tab === "profile") S.profile.fresh = false;
    stopPolls();
    render();
    window.scrollTo(0, 0);
  }
  function openCard(card) {
    if (card.type === "niche") S.profile.nicheDraft = undefined;   // иначе невыбранный вариант с прошлого раза висит «к сохранению»
    spStop(); S.scroll[S.tab] = window.scrollY; S.card = card; stopPolls(); render(); window.scrollTo(0, 0);
  }
  function closeCard() {
    const back = S.card && S.card.back;
    spStop(); S.card = null; stopPolls(); render();
    if (typeof back === "function") back();
    window.scrollTo(0, S.scroll[S.tab] || 0);
  }
  function initialRoute() {
    let p = "";
    try { p = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || ""; } catch (e) { p = ""; }
    const q = new URLSearchParams(location.search);
    p = String(p || q.get("screen") || q.get("tgWebAppStartParam") || "").trim();
    if (!p) return null;
    if (p === "admin" && S.me && S.me.is_admin && !DEMO) return {tab:"profile",card:{type:"admin"}};
    let m;
    if ((m = /^recover_(\d+)_(cat|pug|shepherd|source)$/.exec(p))) return {tab: "generation", recover: [Number(m[1]), m[2]]};
    if ((m = /^m(\d+)$/.exec(p))) return {tab: "montage", montageId: Number(m[1])};
    if ((m = /^v(\d+)$/.exec(p))) return {tab: "trends", card: {type: "video", id: Number(m[1])}};
    if ((m = /^x(\d+)$/.exec(p))) return {tab: "generation", card: {type: "swap", id: Number(m[1])}};
    if (p === "story_cafe") return {tab: "generation", card: {type: "story"}};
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
    view.textContent = "";
    setButtons(null, null);
    let back = null;
    if (S.fatal) {
      bar.hidden = true; document.body.classList.remove("tabs-on");
      view.appendChild(S.fatal());
    } else if (!S.me) {
      bar.hidden = true; document.body.classList.remove("tabs-on");
      view.appendChild(h("div", {class: "top"}, [h("div", null, [brandMark(), h("div", {class: "sub"}, ["загружаю…"])])]));
      view.appendChild(skeleton(5));
    } else if (!S.me.onboarded && !(S.storyVisit && ["generation", "profile"].includes(S.tab)) && !(S.me.is_admin && S.card?.type === "admin" && !DEMO)) {
      bar.hidden = true; document.body.classList.remove("tabs-on");
      view.appendChild(renderOnboarding());
      if (S.onb.step > 0) back = () => { S.onb.step -= 1; haptic(); render(); };
    } else {
      bar.hidden = false; document.body.classList.add("tabs-on");
      renderTabbar(bar);
      if (DEMO) view.appendChild(h("div", {class: "demo-note"}, [inTelegram ? "Демо-режим: адрес API не задан в config.js" : "Демо-режим: данные ненастоящие, запросов в сеть нет"]));
      if (S.card) { view.appendChild(renderCard(S.card)); back = closeCard; }
      else view.appendChild(renderTab(S.tab));
    }
    // вне Telegram нет нативной BackButton — рисуем свою
    if (back && !(inTelegram && tg.BackButton)) view.insertBefore(h("button", {class: "back", onclick: back}, ["← Назад"]), view.firstChild);
    applyButtons(view);
    applyBack(back);
  }
  function renderTabbar(bar) {
    bar.textContent = "";
    TABS.forEach(([id, ic, label]) => bar.appendChild(h("button", {class: "tab", "aria-current": S.tab === id ? "page" : null, onclick: () => { haptic(); go(id); }},
      [icon(ic), h("span", {class: "lab"}, [label])])));
  }
  function renderTab(tab) {
    switch (tab) {
      case "montage": return renderMontageTab();
      case "generation": return renderSwapCard();
      case "sounds": return renderSoundsTab();
      case "trends": return renderTrendsTab();
      case "radar": return renderRadarTab();
      case "profile": return renderProfileTab();
      default: return renderTrendsTab();
    }
  }
  function renderCard(card) {
    switch (card.type) {
      case "anime": return (card.panel ||= window.openAnimePanel({
        h, api, demo: DEMO, confirm: confirmDialog,
        onClose: (cleanup) => { card.back = cleanup; card.cleanup = cleanup; },
      }));
      case "color": return (card.panel ||= window.openColorPanel({
        h, demo: DEMO,
        send: (path, body, signal) => fetch(API + path, {
          method: "POST", body, signal,
          headers: {Authorization: "tma " + tg.initData, "Content-Type": "application/octet-stream"},
        }),
        onClose: (cleanup) => { card.back = cleanup; card.cleanup = cleanup; },
      }));
      case "sound": return renderSoundCard(card);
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
    if (O.step === 0) root.appendChild(h("div", {class: "hero"}, [h("img", {src: "./assets/logo.svg", alt: "", width: 92, height: 92}),
      h("h1", null, ["Привет! Я Reelsee", h("b", null, ["X"])]), h("p", null, ["Собираю рилсы из твоих клипов под трендовый звук"])]));
    else root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, [steps[O.step]]),
      h("div", {class: "sub"}, ["шаг " + (O.step + 1) + " из 3 · " + steps[O.step]])])]));
    root.appendChild(h("div", {class: "dots", "aria-hidden": "true"}, steps.map((_, i) => h("span", {class: i <= O.step ? "on" : ""}))));
    if (O.step === 0) {
      root.appendChild(section(null, [
        h("p", {class: "lead"}, ["🎬 Автомонтаж под трендовый звук, 🔥 тренды твоей ниши, 🧠 разборы и сценарии, 🎯 радар конкурентов."]),
        h("p", {class: "lead"}, ["Дарю ", h("b", null, [plural(me.credits, "кредит", "кредита", "кредитов")]), " на старт. Для трендов нужна твоя ниша — выбери:"])
      ]));
      root.appendChild(renderNichePicker({
        selectedSlug: O.slug, custom: O.custom,
        onPick: (slug) => { O.slug = slug; O.custom = ""; haptic(); render(); },
        onCustom: (text) => { O.custom = text; O.slug = null; }
      }));
      const ready = !!(O.slug || O.custom.trim().length >= 2);
      setButtons({text: "Дальше", active: ready && !O.saving, onClick: saveNiche}, null);
    } else if (O.step === 1) {
      const ta = keepInput(h("textarea", {rows: 4, maxlength: 500, placeholder: "Например: тренер, веду блог о домашних тренировках без инвентаря. Аудитория — девушки 25–35"}));
      ta.value = O.about;
      ta.addEventListener("input", () => { O.about = ta.value; });
      root.appendChild(section("О себе", [h("p", {class: "hint", style: "margin:0 0 8px"}, ["Пара фраз: кто ты, о чём снимаешь, для кого. Так подборки и сценарии будут точнее. Можно пропустить."]), ta]));
      setButtons({text: "Дальше", active: !O.saving, onClick: () => { O.step = 2; haptic(); render(); }},
        {text: "Пропустить", onClick: () => { O.about = ""; O.step = 2; haptic(); render(); }});
    } else {
      root.appendChild(section("Где публикуешь", [
        h("p", {class: "hint", style: "margin:0 0 10px"}, ["Можно несколько — по ним собираю тренды и примеры."]),
        renderPlatformChips(O.platforms, (codes) => { O.platforms = codes; render(); })
      ]));
      setButtons({text: O.saving ? "Сохраняю…" : "Готово", active: !O.saving, onClick: finishOnboarding}, null);
    }
    return root;
  }
  function renderNichePicker(p) {
    const presets = (S.me && S.me.presets) || [];
    const input = keepInput(h("input", {type: "text", maxlength: 60, placeholder: "Своя ниша — напиши пару слов", value: p.custom || ""}));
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
      S.tab = "trends"; S.card = null;
      toast("Готово! Собираю тренды по твоей нише");
    } catch (e) { handleError(e, finishOnboarding); }
    finally { O.saving = false; mainProgress(false); render(); }
  }

  // ---------- Монтаж ----------
  function renderMontageTab() {
    const M = S.montage, root = h("div");
    root.appendChild(h("button", {class: "color-entry", onclick: () => openCard({type: "color"})}, [
      h("span", {class: "color-entry-icon", "aria-hidden": "true"}, ["◐"]),
      h("span", null, [h("strong", null, ["Цвет по референсу"]), h("small", null, ["Кинонаборы и свой кадр"])]),
      h("span", {"aria-hidden": "true"}, ["›"]),
    ]));
    if (M.cur === undefined) {
      if (!M.loading) loadCurrent(false);
      root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Монтаж"]), h("div", {class: "sub"}, ["загружаю…"])])]));
      root.appendChild(M.error ? errorBox(M.error, () => { M.error = null; loadCurrent(false); }) : skeleton(4));
      return root;
    }
    const mo = M.cur;
    if (!mo) root.appendChild(renderNoMontage());
    else if (mo.status === "collecting") root.appendChild(renderEditor(mo));
    else root.appendChild(renderMontageState(mo, false));
    root.appendChild(renderHistory());
    // опросы: клипы приходят из чата — current раз в 4 с; рендер — раз в 3 с
    if (!mo || mo.status === "collecting") setPoll("current", () => loadCurrent(true), 4000);
    else if (mo.status === "queued" || mo.status === "running") setPoll("progress", () => pollMontage(mo.id), 3000);
    else setPoll("current", () => loadCurrent(true), 6000);
    return root;
  }
  async function loadCurrent(quiet) {
    const M = S.montage;
    if (!quiet) { M.loading = true; M.error = null; }
    try {
      const r = await api("/montage/current");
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
    box.appendChild(stateBox("📥", "Добавь видео — смонтирую", "Добавь видео кнопкой или пришли в чат с ботом (до " + LIMITS.clips + "). Подберу трендовый звук и смонтирую под его ритм.",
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
    if (!files.length || M.uploading) return;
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
  function paidCredits() { const me = S.me || {}; return Math.max(0, Math.min(Number(me.paid_credits) || 0, Number(me.credits) || 0)); }
  function creditsBadge() {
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
    const addBtn = h("button", {class: "act" + (clips.length ? "" : " primary"), disabled: M.uploading || full, onclick: pickFiles}, [M.uploading ? "Загружаю…" : "➕ Добавить видео"]);
    const hint = "Добавь видео кнопкой или пришли в чат с ботом (до " + lim.clips + ").";
    if (clips.length) {
      root.appendChild(h("div", {class: "strip", role: "img", "aria-label": "Клипы по порядку"}, clips.map((c) =>
        h("div", {class: "seg", style: "flex-grow:" + Math.max(Number(c.duration) || 2, 2)}, [c.duration ? Math.round(c.duration) + " с" : "?"]))));
      root.appendChild(section("Клипы", [
        h("div", {class: "clips"}, clips.map((c) => h("div", {class: "clipc"}, [h("span", {class: "n"}, [String(c.n)]),
          c.src === "app" && c.name ? h("span", {class: "nm", title: c.name}, [shortName(c.name)]) : null,
          h("span", {class: "d"}, [c.duration ? Math.round(c.duration) + " с" : "?"]),
          h("button", {class: "x", "aria-label": "Убрать клип " + c.n, disabled: M.busy, onclick: () => removeClip(mo.id, c.n)}, ["×"])]))),
        M.uploads.length ? renderUploadRows() : null,
        h("div", {class: "acts"}, [addBtn]),
        h("p", {class: "hint"}, [full ? "Это максимум — " + lim.clips + " клипов." : hint])
      ]));
    } else {
      root.appendChild(h("div", {class: "strip empty"}, [hint.replace(/\.$/, "")]));
      root.appendChild(section(null, [M.uploads.length ? renderUploadRows() : null, h("div", {class: "acts" + (M.uploads.length ? "" : " flush")}, [addBtn])]));
    }
    // пожелание
    const draft = M.wishDraft === null ? (mo.wish || "") : M.wishDraft;
    const ta = keepInput(h("textarea", {rows: 2, maxlength: 1000, placeholder: mo.summary ? "Что поменять? Например: «побыстрее, без текста»" : "Например: «душевно, чередуй зал и закаты»"}));
    ta.value = draft;
    const saveBtn = h("button", {class: "act", disabled: draft.trim() === (mo.wish || "").trim() || M.savingWish, onclick: () => saveWish(mo.id, ta.value)}, [M.savingWish ? "Сохраняю…" : "Сохранить"]);
    ta.addEventListener("input", () => { M.wishDraft = ta.value; saveBtn.disabled = ta.value.trim() === (mo.wish || "").trim(); });
    root.appendChild(section("Пожелание", [
      mo.summary ? h("p", {class: "understood"}, [h("b", null, ["Понял так: "]), mo.summary]) : null,
      ta, h("div", {class: "acts"}, [saveBtn])
    ]));
    // музыка
    const music = section("Музыка", []);
    if (mo.music === "own" && mo.own) {
      music.appendChild(row("🎵 Свой трек: " + mo.own, "Права на трек — на тебе. Заменить — пришли другой файл в чат.",
        h("button", {class: "act", disabled: M.busy, onclick: () => removeOwn(mo.id)}, ["Убрать"])));
      music.appendChild(h("p", {class: "hint"}, ["Трек вшивается в файл, тренд-звук при этом не используется. Выбрать другой режим:"]));
    }
    music.appendChild(h("div", {class: "segc", role: "group", "aria-label": "Музыка"}, MUSIC.map(([k, label]) =>
      h("button", {"aria-pressed": String(mo.music === k), disabled: M.busy, onclick: () => { if (mo.music !== k) patchMontage(mo.id, {music: k}); }}, [label]))));
    if (mo.music === "trend") music.appendChild(renderSoundBlock(mo));
    else if (mo.music === "library") music.appendChild(h("p", {class: "hint"}, ["Бесплатный трек по настроению, вшит в файл" + (mo.sound ? " · в темпе звука «" + mo.sound.name + "»" : "") + "."]));
    else if (mo.music === "none") music.appendChild(h("p", {class: "hint"}, ["Живой звук клипов, без музыки."]));
    root.appendChild(music);
    // стиль
    const styles = mo.styles || {};
    const keys = STYLE_ORDER.filter((k) => k in styles).concat(Object.keys(styles).filter((k) => !STYLE_ORDER.includes(k)));
    root.appendChild(section("Стиль", h("div", {class: "chips", role: "group", "aria-label": "Стиль"}, keys.map((k) =>
      h("button", {class: "chip", "aria-pressed": String(mo.style === k), disabled: M.busy, onclick: () => { if (mo.style !== k) patchMontage(mo.id, {style: k}); }}, [styles[k]])))));
    // текст на экране
    root.appendChild(section(null, row("Текст на экране", "Пословные субтитры и надпись", sw(mo.captions !== false, "Текст на экране", () => patchMontage(mo.id, {captions: mo.captions === false})))));
    if (low && clips.length) root.appendChild(h("p", {class: "warn", style: "text-align:center"}, ["Не хватает кредитов: " + mo.credits + " из " + mo.cost + ". ",
      h("button", {class: "lnk", onclick: () => { S.profile.packsOpen = true; go("profile"); }}, ["Пополнить"])]));
    root.appendChild(h("p", {class: "foot"}, [clips.length ? "Склейки лягут на ритм выбранного звука. Ролик — 9:16, до минуты." : "Настройки сохранятся — клипы можно добавить потом."]));
    setButtons({text: M.uploading ? "⏳ Загружаю клипы…" : "🎬 Смонтировать · " + mo.cost + " кр.", active: clips.length > 0 && can.go !== false && !M.busy && !M.uploading, onClick: goMontage},
      can.cancel === false ? null : {text: "Отмена", active: !M.busy && !M.uploading, onClick: cancelMontage});
    return root;
  }
  function renderSoundBlock(mo) {
    const M = S.montage, snd = mo.sound, box = h("div", {class: "sound"});
    if (!snd) {
      box.appendChild(h("p", {class: "hint", style: "margin:0"}, ["Трендовых звуков с готовым разбором пока нет — смонтирую без привязки к ритму."]));
      box.appendChild(h("div", {class: "acts"}, [h("button", {class: "act", onclick: () => togglePicker(mo)}, [M.picker ? "Скрыть" : "Выбрать звук"])]));
      if (M.picker) box.appendChild(renderPicker(mo));
      return box;
    }
    const meta = [];
    if (snd.bpm) meta.push(snd.bpm + " BPM");
    if (TREND[snd.trend]) meta.push(TREND[snd.trend]);
    if (snd.shorts) meta.push(snd.shorts);
    box.appendChild(h("div", {class: "name"}, ["🎶 " + snd.name]));
    if (meta.length) box.appendChild(h("div", {class: "meta"}, [meta.join(" · ")]));
    const vars = snd.variants || [], curVar = mo.variant || snd.variant || null;
    const v = vars.filter((x) => x.id === curVar)[0] || null;
    if (vars.length >= 2) {
      box.appendChild(h("div", {class: "vars"}, [
        h("div", {class: "lab"}, ["Под этот звук монтируют по-разному — выбери пример"]),
        h("div", {class: "chips scroll", role: "group", "aria-label": "Пример монтажа"}, [
          h("button", {class: "chip", "aria-pressed": String(!curVar), disabled: M.busy, onclick: () => { if (curVar) patchMontage(mo.id, {variant: null}); }}, ["🎲 Как у большинства"])
        ].concat(vars.map((x) => h("button", {class: "chip", "aria-pressed": String(curVar === x.id), disabled: M.busy, onclick: () => { if (curVar !== x.id) patchMontage(mo.id, {variant: x.id}); }},
          [(x.icon ? x.icon + " " : "") + (x.title || "пример " + x.id)]))))
      ]));
      if (v && v.summary) box.appendChild(h("p", {class: "vsum"}, [h("b", null, ["Пример " + v.id + " из " + vars.length + ": "]), v.summary]));
      else if (snd.how) box.appendChild(h("p", {class: "how"}, [h("b", null, ["Как монтируют: "]), snd.how]));
    } else if (snd.how) box.appendChild(h("p", {class: "how"}, [h("b", null, ["Как монтируют: "]), snd.how]));
    const acts = h("div", {class: "acts"});
    acts.appendChild(h("button", {class: "act", disabled: M.busy, onclick: () => togglePicker(mo)}, [M.picker ? "Скрыть список" : "🔁 Другой звук"]));
    const ex = v && v.examples && v.examples[0];
    if (ex) acts.appendChild(h("button", {class: "act link", onclick: () => openLink(ex)}, ["▶️ Пример ролика"]));
    else if (snd.link_shorts) acts.appendChild(h("button", {class: "act link", onclick: () => openLink(snd.link_shorts)}, ["▶️ Ролики под звуком"]));
    acts.appendChild(h("button", {class: "act link", onclick: () => openCard({type: "sound", id: snd.id})}, ["Карточка звука"]));
    box.appendChild(acts);
    if (M.picker) box.appendChild(renderPicker(mo));
    if (mo.embed !== null && mo.embed !== undefined) {
      box.appendChild(h("div", {class: "row", style: "margin-top:12px;padding-top:12px;border-top:1px solid var(--sep)"}, [
        h("div", {class: "lbl"}, ["Вшить звук в файл", h("small", null, [mo.embed ? "Звук будет в самом ролике (настройка админа)" : "Звук ставишь в Instagram — подскажу как"])]),
        sw(!!mo.embed, "Вшить звук в файл", () => patchMontage(mo.id, {embed: !mo.embed}))
      ]));
    } else box.appendChild(h("p", {class: "hint"}, ["Звук ставится в Instagram — после монтажа подскажу как. В файле будет живой звук клипов."]));
    return box;
  }
  function togglePicker(mo) {
    const M = S.montage;
    haptic("impact");
    if (M.picker) { M.picker = null; render(); return; }
    M.picker = {items: [], total: 0, offset: 0, loading: true, error: null};
    render();
    loadPicker(mo.id);
  }
  async function loadPicker(mid) {
    const P = S.montage.picker;
    if (!P) return;
    P.loading = true; P.error = null;
    try {
      const r = await api("/sounds/ranked?mid=" + mid + "&offset=" + P.offset + "&limit=12");
      if (S.montage.picker !== P) return;
      P.items = P.items.concat(r.items || []); P.total = r.total || P.items.length; P.offset = P.items.length;
    } catch (e) { if (e.status === 401) { showAuth(); return; } P.error = e; }
    finally { P.loading = false; if (S.tab === "montage" && !S.card) render(); }
  }
  function renderPicker(mo) {
    const M = S.montage, P = M.picker, cur = mo.sound ? mo.sound.id : null;
    const box = h("div", {class: "picker"}, [h("div", {class: "lab"}, ["Годные звуки под твоё пожелание" + (P.total ? " · " + P.total : "")])]);
    if (!P.items.length && P.loading) box.appendChild(skeleton(3));
    P.items.forEach((s) => box.appendChild(h("button", {class: "item" + (s.id === cur ? " on" : ""), disabled: M.busy, onclick: () => { haptic("impact"); patchMontage(mo.id, {sound_id: s.id, variant: null}, () => { M.picker = null; }); }}, [
      h("div", {class: "t"}, [(TREND[s.trend] ? TREND[s.trend].slice(0, 2) + " " : "") + s.name]),
      h("div", {class: "m"}, [[s.bpm ? s.bpm + " BPM" : null, s.shorts].filter(Boolean).join(" · ")])
    ])));
    if (!P.loading && !P.items.length && !P.error) box.appendChild(h("p", {class: "hint"}, ["Других звуков с готовым разбором пока нет."]));
    if (P.error) box.appendChild(h("p", {class: "warn"}, [P.error.message || "Не получилось загрузить", " ", h("button", {class: "lnk", onclick: () => loadPicker(mo.id)}, ["Повторить"])]));
    const acts = h("div", {class: "acts"});
    if (P.items.length < P.total) acts.appendChild(h("button", {class: "act", disabled: P.loading, onclick: () => loadPicker(mo.id)}, [P.loading ? "Загружаю…" : "Ещё"]));
    acts.appendChild(h("button", {class: "act link", onclick: () => go("sounds")}, ["📜 Все тренд-звуки"]));
    box.appendChild(acts);
    return box;
  }
  async function patchMontage(id, fields, after) {
    const M = S.montage;
    if (M.busy) return;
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
  async function saveWish(id, text) {
    const M = S.montage;
    if (M.savingWish) return;
    M.savingWish = true; render();
    try {
      const mo = await api("/montage/" + id, {method: "PATCH", body: {wish: text.trim().slice(0, 1000)}});
      if (M.cur && M.cur.id === id) M.cur = mo;
      M.wishDraft = null; haptic("success");
      toast(mo.summary ? "Понял так: " + mo.summary : "Сохранил");
    } catch (e) { handleError(e, () => saveWish(id, text)); }
    finally { M.savingWish = false; if (S.tab === "montage" && !S.card) render(); }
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
    if (!mo || M.busy) return;
    M.busy = true; mainProgress(true); render();
    try {
      await api("/montage/" + mo.id + "/go", {method: "POST"});
      haptic("success");
      if (M.cur && M.cur.id === mo.id) { M.cur.status = "queued"; M.cur.can = {go: false, cancel: false, again: false, sound: false, track: false}; }
      M.picker = null; M.list = null;
    } catch (e) {
      if (e.status === 402) { haptic("warning"); openCard({type: "nocredits", need: e.need !== undefined ? e.need : mo.cost, have: e.have !== undefined ? e.have : mo.credits, message: e.message}); }
      else { handleError(e, goMontage); if (e.status === 409) loadCurrent(true); }
    } finally { M.busy = false; mainProgress(false); if (S.tab === "montage" && !S.card) render(); }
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
        h("p", {class: "hint center"}, ["Скачиваю клипы → расшифровываю речь → собираю монтажный лист → монтирую → проверяю. Прогресс и готовый ролик пришлю в чат, здесь обновлю статус."])
      ]));
      if (mo.sound && mo.music === "trend") box.appendChild(section("Звук", [h("div", {class: "name"}, ["🎶 " + mo.sound.name]), mo.sound.bpm ? h("div", {class: "meta"}, [mo.sound.bpm + " BPM"]) : null]));
      setPoll("progress", () => inCard ? pollCardMontage(mo.id) : pollMontage(mo.id), 3000);
    } else if (mo.status === "done" && res) {
      const head = ["✅ Готово · " + Math.round(res.duration || 0) + " с"];
      const styles = mo.styles || {};
      if (res.style && res.style !== "auto") head.push(styles[res.style] ? styles[res.style].toLowerCase() : res.style);
      box.appendChild(section(null, [
        h("p", {class: "title", style: "margin:0 0 6px"}, [head.join(" · ")]),
        h("p", {class: "lead"}, ["🎥 Ролик — в чате с ботом. ", h("button", {class: "lnk", onclick: () => openBot()}, ["Открыть чат"])]),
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
    if (M.list === null && !M.listLoading) loadHistory();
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
    finally { M.listLoading = false; if (S.tab === "montage" && !S.card) render(); }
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
  function renderNoCredits(card) {
    const me = S.me, need = card.need, have = card.have !== undefined ? card.have : me.credits;
    const text = card.paidOnly
      ? "Для замены героя нужно " + need + ", доступно " + have + "."
      : need !== undefined ? "Нужно " + plural(need, "кредит", "кредита", "кредитов") + ", у тебя " + have + "." : (card.message || "Не хватает кредитов.");
    const box = stateBox("💳", card.paidOnly ? "Не хватает кредитов для замены" : "Не хватает кредитов", text + " Пополнить можно звёздами Telegram или USDT — пакеты в профиле.", [
      h("button", {class: "act primary", onclick: () => { S.profile.packsOpen = true; S.card = null; go("profile"); }}, ["Пополнить"]),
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
      if (!(await confirmDialog("Запустить " + ({magi:"MAGI-2", pro:"Kling", lite:"H3"}[sw.quality]) + " за " + sw.cost + " кр.?"))) return;
      let r;
      try { r = await api("/swap/" + sw.id + "/go", {method: "POST", body: {consent: !!W.consent, expected: sw.updated_at, price: sw.cost}}); }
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
      const el = keepInput(h("textarea", {rows:2, placeholder, maxlength, disabled:W.busy}));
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
    const who = keepInput(h("input", {type: "text", "aria-label":"На кого заменить", placeholder: "Например, серая крыса", value: W.text || "", maxlength: "80", autocomplete: "off"}));
    who.addEventListener("input", () => { W.text = who.value; });
    who.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); swapSubject(); } });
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
      const description = keepInput(h("textarea", {"aria-label":"Описание героя на фото", maxlength:500,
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
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); swapLink(); } });
      srcKids.push(h("div", {class: "field inline"}, [input, h("button", {class: "act", disabled: W.busy, onclick: swapLink}, [W.busy && !W.up ? "…" : "Скачать"])]));
    }
    box.appendChild(section("1. Ролик", srcKids));
    const subKids = [];
    if (cast) subKids.push(renderCastFields(sw),
      h("button", {class:"act cast-options", disabled:W.busy, onclick:() => setSwapMode(sw, "single")}, "К простой замене"));
    else subKids.push(renderSingleSwapFields(sw));
    if (src && !DEMO) subKids.push(h("button", {class:"act cast-options", disabled:W.busy,
      onclick:() => openBot("swapbrief_" + sw.id)}, "Описать замену нескольких в чате"));
    if (!cast) subKids.push(h("button", {class:"act cast-options", disabled:W.busy,
      onclick:() => setSwapMode(sw, "cast")}, "Настроить героя и фон"));
    if (sw.needs_consent) subKids.push(row("Это я или у меня есть разрешение", "на фото человек — без согласия не запускаю",
      swapToggle(W.consent, "Согласие на использование внешности", () => { W.consent = !W.consent; haptic(); render(); })));
    box.appendChild(section(cast ? "2. Герои и фон" : "2. Новый герой", subKids));
    if (W.up) box.appendChild(section("Загрузка", [h("div", {class: "up swap"}, [h("div", null, [shortName(W.up.name)]), h("div", {class: "bar"}, [h("i", {style: "width:" + Math.round((W.up.pct || 0) * 100) + "%"})])])]));
    // качество: точное (покадрово) или быстрое (дешевле, движение по смыслу)
    if (sw.prices) {
      const q = sw.quality || "pro", qualities = sw.qualities || ["pro", "lite"];
      const titles = {pro:"Точное · Kling", lite:"Быстрое · H3", magi:"MAGI-2"};
      const pick = (v) => async () => {
        if (W.busy || q === v) return;
        W.busy = true; haptic(); render();
        try { swapSet(await api("/swap/" + sw.id + "/quality", {method: "POST", body: {quality: v}})); } catch (e) { handleError(e); }
        finally { W.busy = false; if (swapOnScreen()) render(); }
      };
      box.appendChild(section("3. Качество", [
        h("div", {class: "chips"}, qualities.map(v => h("button", {class: "chip", "aria-pressed": String(q === v), disabled: W.busy, onclick: pick(v)},
          [titles[v] + " · " + sw.prices[v] + " кр./с"]))),
        h("p", {class:"hint"}, q === "magi"
          ? "Если MAGI-2 недоступен, кредиты вернутся. Для запуска на Kling выбери его и подтверди цену. MAGI не поддерживает реальные лица, публичных личностей и персонажей, защищённых авторским правом."
          : q === "lite"
            ? "Быстрое: герой, место и звук те же, губы идут под оригинальную речь, но движения повторяются по смыслу, а не кадр в кадр. Готово за 5–10 минут."
            : cast
              ? "Kling сохраняет исходные склейки и звук. Перед генерацией видео проверяются образы героев и их соответствие ролям."
              : "Точное: тот же ролик кадр в кадр — движения, мимика и губы как в оригинале. Готово за 10–20 минут.")]));
    }
    // цена
    if (sw.cost !== null && sw.cost !== undefined) box.appendChild(section("Цена", [h("p", null, [plural(sw.cost, "кредит", "кредита", "кредитов") +
      " = " + Math.ceil(src.duration - 1e-6) + " с × " + sw.price_per_s + " кр. за секунду. Если не получится — кредиты вернутся."]),
      h("p", {class: "hint"}, ["Занимает " + (sw.quality === "lite" ? "5–10" : "10–20") + " минут. Готовый ролик придёт в чат с ботом."]),
      h("p", {class: paid < sw.cost ? "warn" : "hint"}, ["Доступно для замены: " + paid + " кр."]),
      paid < sw.cost ? h("div", {class: "acts"}, [h("button", {class: "act primary", onclick: () => { S.profile.packsOpen = true; S.card = null; go("profile"); }}, ["⭐ Купить кредиты"])]) : null]));
    setButtons({text: "Заменить" + (sw.cost ? " · " + sw.cost + " кр." : ""), active: !!sw.can.go && !W.busy && !(cast && castDraft(sw).edits.size), onClick: swapGo},
      {text: "Отмена", active: !W.busy, onClick: swapCancel});
    return box;
  }
  function renderSwapState(sw) {
    const box = h("div");
    if (sw.status === "queued" || sw.status === "running") {
      const p = sw.progress || {}, pct = p.total ? Math.round(100 * (p.done || 0) / p.total) : 0;
      box.appendChild(stateBox("⏳", sw.status === "queued" ? "В очереди" : (p.title || "Меняю героя"),
        (p.total ? "Шаг: " + (p.done || 0) + " из " + p.total + ". " : "") + "Это занимает 10–20 минут — можно закрыть приложение, ролик придёт в чат.", null));
      if (p.total) box.appendChild(section(null, [h("div", {class: "up"}, [h("div", {class: "bar"}, [h("i", {style: "width:" + pct + "%"})])])]));
      setPoll("swap", () => pollSwap(sw.id), 4000);
    } else if (sw.status === "done") {
      const r = sw.result || {};
      box.appendChild(stateBox("✅", "Готово", "Ролик" + (r.who ? " с героем «" + r.who + "»" : "") + (r.duration ? " (" + mmss(r.duration) + ")" : "") + " отправил в чат с ботом.",
        [h("button", {class: "act primary", onclick: () => openBot()}, ["Открыть чат"]), h("button", {class: "act", disabled: S.swap.busy, onclick: swapNew}, ["Новая замена"])]));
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
    if (!active && !chunks.length && !(rd && rd.status === "error")) return null;
    if (active) {
      const p = rd.progress || {};
      kids.push(h("p", null, [h("span", {class: "spin sm", "aria-hidden": "true"}), " Переделываю отрезок " + (rd.chunk + 1) + (p.title ? " · " + p.title.toLowerCase() : "") + ". Это 5–10 минут, новый ролик придёт в чат."]));
      setPoll("swap", () => pollSwap(sw.id), 4000);
    } else {
      if (rd && rd.status === "error") kids.push(h("p", {class: "warn"}, [rd.error || "Не получилось переделать отрезок. Кредиты вернул."]));
      if (rd && rd.status === "done") kids.push(h("p", {class: "hint"}, ["Отрезок " + (rd.chunk + 1) + " переделан — новый ролик в чате."]));
      if (chunks.length) {
        kids.push(h("p", {class: "hint", style: "margin:0 0 10px"}, ["Не понравился один момент? Переделаю только этот отрезок: остальной ролик и звук останутся как есть. При неудаче верну кредиты на замену."]));
        kids.push(h("div", {class: "chips"}, chunks.map((c) => h("button", {class: "act", disabled: S.swap.busy || !sw.can.redo, onclick: () => swapRedo(sw, c)}, [mmss(c.start) + "–" + mmss(c.end) + " · " + c.cost + " кр."]))));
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
      const r = await api("/swap/" + sw.id + "/redo", {method: "POST", body: {chunk: c.index}});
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
      h("div", {class: "m"}, [(Object.keys(x.recovery || {}).length ? "отклонено по правилам генерации" : SWAP_STATUS[x.status] || x.status) + (x.source ? " · " + mmss(x.source.duration) : "") + (x.cost ? " · " + x.cost + " кр." : "") + " · " + ago(x.updated_at)])])])))]);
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
    if (!card.id) root.appendChild(h("button", {class: "color-entry", onclick: () => openCard({type: "anime"})}, [
      h("span", {class: "color-entry-icon", "aria-hidden": "true"}, ["✦"]),
      h("span", null, [h("strong", null, ["Аниме по описанию"]), h("small", null, ["Выбери стиль и придумай сцену"])]),
      h("span", {"aria-hidden": "true"}, ["›"]),
    ]));
    const head = (sub) => h("div", {class: "top generation-top"}, [h("div", null, [h("h1", null, ["Генерация"]), sub ? h("div", {class: "sub"}, [sub]) : null]), creditsBadge()]);
    if (!card.id && W.historyId) {
      W.historyId = null; W.cur = undefined; W.error = null;
    }
    if (card.id && !card.loaded) {
      card.loaded = true; W.historyId = card.id; W.cur = undefined; loadSwapById(card.id);
    }
    else if (W.cur === undefined && !W.loading && !W.error) loadSwap(false);
    if (W.error) { root.appendChild(head("ошибка")); root.appendChild(errorBox(W.error, () => { W.error = null; W.cur = undefined; card.loaded = false; render(); })); return root; }
    if (W.cur === undefined) { root.appendChild(head("загружаю…")); root.appendChild(skeleton(4)); return root; }
    if (W.info && !W.info.enabled) { root.appendChild(head("скоро")); root.appendChild(stateBox("🛠", "Пока выключено", "Замена героя скоро появится.", null)); return root; }
    const sw = W.cur;
    if (!sw) {
      root.appendChild(head());
      root.appendChild(h("section", {class: "generation-intro"}, [
        icon("generation"),
        h("h2", null, ["Замени героя в видео"]),
        h("p", null, ["Добавь ролик и выбери нового героя по фото или описанию. Замену нескольких можно описать в чате."]),
        h("button", {class: "act primary", disabled: W.busy, onclick: swapNew}, ["Создать замену"])
      ]));
    } else if (sw.status === "draft") { root.appendChild(head("черновик")); root.appendChild(renderSwapDraft(sw)); }
    else { root.appendChild(head(SWAP_STATUS[sw.status] || sw.status)); root.appendChild(renderSwapState(sw)); }
    root.appendChild(section("Готовый сюжет", [h("button", {class: "act", onclick: () => openCard({type: "story"})}, ["Бегемот в кафе · 6 с"])]));
    root.appendChild(renderSwapHistory());
    return root;
  }


  function renderSoundsTab() {
    const Z = S.sounds, root = h("div");
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Тренд-звуки"]), h("div", {class: "sub"}, ["под них сейчас снимают · ✅ знаю, как монтируют"])])]));
    if (!Z.items.length && !Z.loading && !Z.error && Z.hasMore) loadSounds();
    if (Z.error && !Z.items.length) { root.appendChild(errorBox(Z.error, () => { Z.error = null; loadSounds(); })); return root; }
    const list = h("div", {class: "list"});
    Z.items.forEach((s, i) => list.appendChild(h("div", {class: "item static"}, [
      h("div", {class: "grow", role: "button", tabindex: "0", onclick: () => { haptic(); openCard({type: "sound", id: s.id}); },
        onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); haptic(); openCard({type: "sound", id: s.id}); } }}, [
        h("div", {class: "t"}, [(i + 1) + ". " + (TREND[s.trend] ? TREND[s.trend].slice(0, 2) + " " : "") + s.name + (s.ready ? " ✅" : "")]),
        h("div", {class: "m"}, [[s.bpm ? s.bpm + " BPM" : null, s.charts && s.charts.length ? plural(s.charts.length, "чарт", "чарта", "чартов") : null, s.shorts].filter(Boolean).join(" · ")])
      ]),
      spButton("sound:" + s.id, s.title || s.name, s.artist)
    ])));
    root.appendChild(list);
    if (Z.loading) root.appendChild(skeleton(3));
    else if (Z.error) root.appendChild(h("p", {class: "warn center"}, [Z.error.message || "Не получилось", " ", h("button", {class: "lnk", onclick: () => { Z.error = null; loadSounds(); }}, ["Повторить"])]));
    if (Z.hasMore && !Z.loading && Z.items.length) {
      const more = h("button", {class: "act more", onclick: loadSounds}, ["Ещё"]);
      root.appendChild(more);
      if (window.IntersectionObserver) {
        const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); loadSounds(); } }, {rootMargin: "200px"});
        io.observe(more);
      }
    }
    if (!Z.hasMore && !Z.items.length && !Z.loading) root.appendChild(stateBox("🎶", "Звуков пока нет", "Чарты обновляются раз в день — загляни позже."));
    root.appendChild(h("p", {class: "foot"}, ["🆕 новый · ⬆️ растёт · ⬇️ падает · ✅ уже знаю, как под него монтируют"]));
    return root;
  }
  async function loadSounds() {
    const Z = S.sounds;
    if (Z.loading || !Z.hasMore) return;
    Z.loading = true; Z.error = null;
    if (S.tab === "sounds" && !S.card) render();
    try {
      const r = await api("/sounds?page=" + Z.page);
      Z.items = Z.items.concat(r.items || []); Z.hasMore = !!r.has_more; Z.page += 1;
    } catch (e) { if (e.status === 401) { showAuth(); return; } Z.error = e; }
    finally { Z.loading = false; if (S.tab === "sounds" && !S.card) render(); }
  }
  function renderSoundCard(card) {
    const key = "sound:" + card.id, s = S.cards[key];
    if (s === undefined) { loadCardData(key, "/sounds/" + card.id); return h("div", null, [h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Звук"])])]), skeleton(4)]); }
    if (s === null) return h("div", null, [h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Звук"])])]), skeleton(4)]);
    if (s.__error) return errorBox(s.__error, () => { delete S.cards[key]; render(); });
    const root = h("div");
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["🎶 " + (s.title || s.name)]), h("div", {class: "sub"}, [s.artist || "30-секундное превью"])]),
      spButton("sound:" + s.id, s.title || s.name, s.artist, true)]));
    const facts = [];
    if (TREND[s.trend]) facts.push(h("div", {class: "fact"}, [TREND[s.trend] + (s.trend === "up" && s.rise ? " · +" + plural(s.rise, "место", "места", "мест") : "")]));
    if (s.bpm) facts.push(h("div", {class: "fact"}, ["🥁 " + s.bpm + " BPM"]));
    if (s.shorts) facts.push(h("div", {class: "fact"}, ["🎬 " + s.shorts + " в YouTube Shorts"]));
    if (s.charts && s.charts.length) facts.push(h("div", {class: "fact"}, ["📊 В чартах:", h("ul", {class: "notes"}, s.charts.map((c) => h("li", null, [c.name + (c.rank ? " — №" + c.rank : "")])))]));
    root.appendChild(section(null, facts.length ? facts : h("p", {class: "hint"}, ["Подробностей о звуке пока нет."])));
    if (s.how) root.appendChild(section("Как монтируют", h("p", {class: "lead", style: "margin:0"}, [s.how])));
    else root.appendChild(section("Как монтируют", h("p", {class: "hint", style: "margin:0"}, ["Разбора пока нет — смонтирую без привязки к ритму."])));
    const vars = s.variants || [];
    if (vars.length) root.appendChild(section("Варианты монтажа", vars.map((v, i) => h("div", {class: "row"}, [
      h("div", {class: "lbl"}, [(v.icon ? v.icon + " " : "") + (v.title || "пример " + (i + 1)), v.summary ? h("small", null, [v.summary]) : null]),
      v.examples && v.examples[0] ? h("button", {class: "act link", onclick: () => openLink(v.examples[0])}, ["▶️"]) : null
    ]))));
    const ex = s.examples || [];
    if (ex.length) root.appendChild(section("Примеры роликов", ex.map((e, i) => h("button", {class: "item", onclick: () => openLink(e.url)}, [
      h("div", {class: "t"}, ["▶️ Пример " + (i + 1)]), h("div", {class: "m"}, [e.views ? num(e.views) + " просм." : e.url])]))));
    const links = h("div", {class: "acts"});
    if (s.link_shorts) links.appendChild(h("button", {class: "act link", onclick: () => openLink(s.link_shorts)}, ["▶️ Ролики под звуком"]));
    if (s.link_yandex) links.appendChild(h("button", {class: "act link", onclick: () => openLink(s.link_yandex)}, ["🎧 Яндекс Музыка"]));
    if (links.childNodes.length) root.appendChild(section("Ссылки", links));
    if (s.ready === false) root.appendChild(h("p", {class: "foot"}, ["Под этот звук пока не умею монтировать — выбери звук с ✅."]));
    setButtons({text: "🎬 Смонтировать под этот звук", active: s.ready !== false && !S.montage.busy, onClick: () => montageWithSound(s.id)}, null);
    return root;
  }
  async function loadCardData(key, path) {
    S.cards[key] = null;
    try { S.cards[key] = await api(path); }
    catch (e) { if (e.status === 401) { showAuth(); return; } S.cards[key] = {__error: e}; }
    if (S.card) render();
  }
  async function montageWithSound(soundId) {
    const M = S.montage;
    if (M.busy) return;
    M.busy = true; mainProgress(true); render();
    try {
      let mo = (await api("/montage/current") || {}).montage;
      if (!mo) mo = await api("/montage", {method: "POST", body: {}});
      mo = await api("/montage/" + mo.id, {method: "PATCH", body: {music: "trend", sound_id: soundId}});
      M.cur = mo; M.wishDraft = null; M.picker = null; M.list = null;
      haptic("success");
      S.card = null; go("montage");
      toast((mo.clips || []).length ? "Звук выбран — монтирую под него" : "Звук выбран — добавь видео или пришли клипы в чат");
    } catch (e) { handleError(e); }
    finally { M.busy = false; mainProgress(false); render(); }
  }

  // ---------- Тренды ----------
  function renderTrendsTab() {
    const T = S.trends, root = h("div");
    // ниша в шапке — тапабельная: лента «только спорт» чаще всего значит «выбрана не та ниша», менять её можно отсюда
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, ["Тренды"]), h("div", {class: "sub"}, [
      S.me.niche ? S.me.niche.title : "ниша не выбрана", " · ",
      h("button", {class: "lnk", onclick: () => { haptic(); openCard({type: "niche"}); }}, [S.me.niche ? "сменить" : "выбрать"])
    ])]), creditsBadge()]));
    root.appendChild(renderLinkForm(T, "Ссылка на ролик или канал", "Разобрать", submitLink, "Ролик — покажу карточку с разбором и сценарием. Канал YouTube или профиль TikTok — добавлю в радар."));
    if (!T.loaded && !T.loading) loadTrends(true);
    if (T.collecting) root.appendChild(stateBox("🔎", "Собираю подборку по твоей нише", "Обычно пара минут. Загляни чуть позже — или пришли ссылку на ролик, разберу сразу.",
      [h("button", {class: "act", onclick: () => loadTrends(true)}, ["Проверить"])]));
    else if (T.error && !T.items.length) root.appendChild(errorBox(T.error, () => loadTrends(true)));
    else {
      const list = h("div", {class: "list"});
      T.items.forEach((v, i) => list.appendChild(renderVideoItem(v, i + 1)));
      root.appendChild(list);
      if (T.loading) root.appendChild(skeleton(3));
      else if (T.error) root.appendChild(h("p", {class: "warn center"}, [T.error.message || "Не получилось", " ", h("button", {class: "lnk", onclick: () => loadTrends(false)}, ["Повторить"])]));
      else if (!T.items.length && T.loaded) root.appendChild(stateBox("🔥", "Залётов пока нет", "Подборка обновляется каждый день. Пришли ссылку на ролик — разберу."));
      if (T.hasMore && T.items.length && !T.loading) root.appendChild(h("button", {class: "act more", onclick: () => loadTrends(false)}, ["Ещё"]));
    }
    root.appendChild(h("p", {class: "foot"}, ["«×12» — ролик набирает в 12 раз больше, чем обычно у этого автора."]));
    if (T.collecting) setPoll("trends", () => loadTrends(true), 15000);
    return root;
  }
  function renderVideoItem(v, idx) {
    const who = typeof v.author === "object" && v.author ? (v.author.title || v.author.handle) : v.author;
    return h("button", {class: "item", onclick: () => { haptic(); S.cards["video:" + v.id] = S.cards["video:" + v.id] || undefined; openCard({type: "video", id: v.id}); }}, [
      h("div", {class: "t"}, [(idx ? idx + ". " : "") + (v.x && v.x >= 5 ? "🔥 " : v.x && v.x >= 2 ? "📈 " : "") + (v.title || "без названия")]),
      h("div", {class: "m"}, [[v.x ? times(v.x) + " к норме" : null, v.views ? num(v.views) + " просм." : null, ago(v.published_at)].filter(Boolean).join(" · ")]),
      h("div", {class: "m"}, [[PLATFORM[v.platform] || v.platform, who, v.analyzed ? "🧠 разобран" : null].filter(Boolean).join(" · ")])
    ]);
  }
  async function loadTrends(reset) {
    const T = S.trends;
    if (T.loading) return;
    if (reset) { T.offset = 0; T.items = []; T.hasMore = true; }
    T.loading = true; T.error = null;
    if (S.tab === "trends" && !S.card) render();
    try {
      const r = await api("/trends?offset=" + T.offset + "&limit=" + T.limit);
      T.collecting = !!r.collecting;
      const items = r.items || [];
      T.items = T.items.concat(items); T.offset = T.items.length; T.hasMore = r.has_more !== undefined ? !!r.has_more : items.length >= T.limit; T.loaded = true;
    } catch (e) { if (e.status === 401) { showAuth(); return; } T.error = e; }
    finally { T.loading = false; if (S.tab === "trends" && !S.card) render(); }
  }
  function renderLinkForm(st, placeholder, label, submit, hint) {
    const input = keepInput(h("input", {type: "url", inputmode: "url", placeholder, value: st.link || "", autocomplete: "off"}));
    input.addEventListener("input", () => { st.link = input.value; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    const btn = h("button", {class: "act primary", disabled: st.linkBusy, onclick: submit}, [st.linkBusy ? "…" : label]);
    return section(null, [h("div", {class: "field inline"}, [input, btn]), hint ? h("p", {class: "hint"}, [hint]) : null]);
  }
  async function submitLink() {
    const T = S.trends, url = (T.link || "").trim();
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
    if (R.items === null && !R.loading) loadRadar();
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
  function renderProfileTab() {
    const me = S.me, P = S.profile, root = h("div");
    if (!P.fresh) { P.fresh = true; reloadMe(); }
    root.appendChild(h("div", {class: "top"}, [h("div", null, [h("h1", null, [me.first_name ? me.first_name : "Профиль"]), h("div", {class: "sub"}, [me.username ? "@" + me.username : "профиль"])])]));
    if (me.is_admin && !DEMO) root.appendChild(section("Владелец", h("button", {class:"act", onclick:()=>openCard({type:"admin"})}, ["Управление"])));
    // кредиты
    const prices = me.prices || {};
    root.appendChild(section("Кредиты", [
      h("div", {class: "row"}, [h("div", {class: "lbl"}, [h("span", {class: "bignum"}, [String(me.credits)]), h("small", null, ["разбор " + prices.analysis + " · сценарий " + prices.script + " · монтаж " + prices.montage + " кр."]),
        h("small", null, ["из них доступно для замены героя: " + paidCredits() + " кр."])]),
        h("button", {class: "act primary", onclick: () => { P.packsOpen = !P.packsOpen; haptic(); render(); }}, [P.packsOpen ? "Скрыть" : "Пополнить"])]),
      P.packsOpen ? renderPacks() : null,
      h("div", {class: "acts"}, [h("button", {class: "act", onclick: () => { P.ledgerOpen = !P.ledgerOpen; haptic(); if (P.ledgerOpen && P.ledger === undefined) loadLedger(); render(); }}, [P.ledgerOpen ? "Скрыть историю" : "История списаний"])]),
      P.ledgerOpen ? renderLedger() : null
    ]));
    if (!DEMO) root.appendChild(trialPromoEntry());
    // ниша
    root.appendChild(section("Ниша", row(me.niche ? me.niche.title : "не выбрана", me.niche && me.niche.custom ? "своя ниша" : "по ней собираю тренды и подборки",
      h("button", {class: "act", onclick: () => openCard({type: "niche"})}, ["Сменить"]))));
    // о себе
    const aboutDraft = P.aboutDraft === null ? (me.about || "") : P.aboutDraft;
    const ta = keepInput(h("textarea", {rows: 3, maxlength: 500, placeholder: "Кто ты, о чём снимаешь, для кого — так подборки и сценарии точнее"}));
    ta.value = aboutDraft;
    const saveAbout = h("button", {class: "act", disabled: aboutDraft.trim() === (me.about || "").trim() || P.savingAbout, onclick: () => patchMe({about: ta.value.trim()}, () => { P.aboutDraft = null; toast("Сохранил"); })}, [P.savingAbout ? "Сохраняю…" : "Сохранить"]);
    ta.addEventListener("input", () => { P.aboutDraft = ta.value; saveAbout.disabled = ta.value.trim() === (me.about || "").trim(); });
    root.appendChild(section("О себе", [ta, h("div", {class: "acts"}, [saveAbout])]));
    // площадки
    root.appendChild(section("Площадки", renderPlatformChips(me.platforms || [], (codes) => patchMe({platforms: codes}))));
    // час подборки
    const tz = me.tz_offset !== undefined && me.tz_offset !== null ? " (UTC" + (me.tz_offset >= 0 ? "+" : "") + me.tz_offset + ")" : "";
    root.appendChild(section("Подборка трендов", [
      h("p", {class: "hint", style: "margin:0 0 10px"}, ["Каждый день в выбранный час присылаю подборку в чат" + tz + "."]),
      h("div", {class: "chips"}, HOURS.concat(HOURS.includes(me.digest_hour) || me.digest_hour === undefined ? [] : [me.digest_hour]).sort((a, b) => a - b).map((hr) =>
        h("button", {class: "chip", "aria-pressed": String(me.digest_hour === hr), onclick: () => { if (me.digest_hour !== hr) patchMe({digest_hour: hr}); }}, [("0" + hr).slice(-2) + ":00"])))
    ]));
    // алерты
    root.appendChild(section(null, [
      row("Алерты радара", "Пишу, когда у автора из радара залетает ролик · в радаре " + (me.radar_count || 0), sw(!!me.alerts, "Алерты радара", () => patchMe({alerts: !me.alerts}))),
      me.is_admin ? row("Вшивать тренд-звук", "Админ: звук в самом файле вместо подсказки для Instagram", sw(!!me.embed_trend, "Вшивать тренд-звук", () => patchMe({embed_trend: !me.embed_trend}))) : null
    ]));
    root.appendChild(h("p", {class: "foot"}, ["Вопросы и помощь: ", me.support ? h("button", {class: "lnk", onclick: () => openLink("https://t.me/" + String(me.support).replace(/^@/, ""))}, [me.support]) : "в чате с ботом"]));
    return root;
  }
  function renderPacks() {
    const packs = S.me.stars_packs || [], upacks = S.me.usdt_packs || [], P = S.profile;
    if (P.usdt) return renderUsdtInvoice();
    if (!packs.length && !upacks.length) return h("p", {class: "hint"}, ["Пакетов пока нет — напиши в поддержку."]);
    const out = [];
    if (packs.length) out.push(h("div", {class: "packs"}, packs.map((p) => h("button", {class: "pack", disabled: P.paying, onclick: () => buyPack(p)}, [
      h("b", null, [plural(p.credits, "кредит", "кредита", "кредитов")]), h("span", null, ["⭐ " + p.stars]),
      h("small", null, [Math.round((p.stars / p.credits) * 10) / 10 + " ⭐ за кредит"])
    ])).concat([h("p", {class: "hint", style: "flex-basis:100%"}, ["Оплата звёздами Telegram. Кредиты начислю сразу после оплаты — сообщение придёт в чат."])])));
    if (upacks.length) out.push(h("div", {class: "packs"}, upacks.map((p) => h("button", {class: "pack", disabled: P.usdtBusy, onclick: () => buyUsdt(p)}, [
      h("b", null, [plural(p.credits, "кредит", "кредита", "кредитов")]), h("span", null, [p.usdt + " USDT"]),
      h("small", null, [Math.round((Number(p.usdt) / p.credits) * 1000) / 1000 + " USDT за кредит"])
    ])).concat([h("p", {class: "hint", style: "flex-basis:100%"}, ["Оплата USDT в сети TON — из Telegram Wallet, Tonkeeper или любого кошелька TON. Выгоднее звёзд."])])));
    return h("div", null, out);
  }
  // Оплата USDT (TON): счёт с суммой и кодом, перевод делает сам пользователь в своём кошельке, сервер ловит его в блокчейне
  function usdtStop() { const P = S.profile; if (P.usdtTimer) { clearInterval(P.usdtTimer); P.usdtTimer = null; } }
  function usdtClose() { usdtStop(); S.profile.usdt = null; render(); }
  function usdtRow(label, value, copyLabel) {
    return h("div", {class: "row"}, [h("div", {class: "lbl"}, [h("small", null, [label]), h("b", {class: "mono"}, [value])]),
      h("button", {class: "act", onclick: () => copyText(value)}, [copyLabel || "Скопировать"])]);
  }
  function renderUsdtInvoice() {
    const inv = S.profile.usdt;
    if (inv.status === "paid") return h("div", {class: "usdt"}, [h("p", {class: "ok"}, ["Оплата получена ✅ Начислил " + plural(inv.credits, "кредит", "кредита", "кредитов") + "."]),
      h("div", {class: "acts"}, [h("button", {class: "act primary", onclick: usdtClose}, ["Готово"])])]);
    if (inv.status === "expired") return h("div", {class: "usdt"}, [h("p", {class: "warn"}, ["Счёт истёк. Если ты уже перевёл деньги с кодом " + inv.code + " — они дойдут, кредиты начислю; иначе создай новый счёт."]),
      h("div", {class: "acts"}, [h("button", {class: "act", onclick: usdtClose}, ["К пакетам"])])]);
    const left = Math.max(0, Math.round((new Date(inv.expires_at).getTime() - Date.now()) / 60000));
    return h("div", {class: "usdt"}, [
      h("p", {class: "hint", style: "margin:0 0 6px"}, [plural(inv.credits, "кредит", "кредита", "кредитов") + " · переведи USDT в сети TON. Сумму и комментарий укажи точно как здесь — по ним я узнаю твой перевод."]),
      usdtRow("Сумма, USDT", inv.amount),
      usdtRow("Адрес (сеть TON)", inv.address),
      usdtRow("Комментарий к переводу", inv.code),
      h("div", {class: "acts"}, [
        h("button", {class: "act primary", onclick: () => openLink(inv.links.tonkeeper)}, ["Открыть в Tonkeeper"]),
        h("button", {class: "act", onclick: usdtClose}, ["Отмена"])]),
      h("p", {class: "hint"}, [h("span", {class: "spin sm", "aria-hidden": "true"}), " Жду перевод · счёт действует ещё " + left + " мин. Обычно зачисление занимает до минуты после отправки. Если кошелёк не даёт добавить комментарий — хватит точной суммы."]),
      h("p", {class: "hint"}, ["Только USDT и только сеть TON. Перевод в другой сети или другой монетой не дойдёт."])
    ]);
  }
  async function usdtCheck() {
    const P = S.profile, inv = P.usdt;
    if (!inv || inv.status !== "pending") { usdtStop(); return; }
    try {
      const r = await api("/pay/usdt/invoice/" + inv.id);
      if (!P.usdt || P.usdt.id !== r.id) return;
      const was = P.usdt.status; P.usdt = r;
      if (r.status !== "pending") usdtStop();
      if (r.status === "paid" && was !== "paid") { haptic("success"); toast("Оплата получена — кредиты начислены"); reloadMe(); }
      if (S.tab === "profile" && !S.card) render();
    } catch (e) { /* сеть моргнула — спросим ещё раз */ }
  }
  async function buyUsdt(p) {
    const P = S.profile;
    if (P.usdtBusy) return;
    P.usdtBusy = true; haptic("impact"); render();
    try {
      const r = await api("/pay/usdt/invoice", {method: "POST", body: {credits: p.credits}});
      P.usdt = r; usdtStop();
      if (!DEMO) P.usdtTimer = setInterval(usdtCheck, 7000);
    } catch (e) { handleError(e); }
    finally { P.usdtBusy = false; render(); }
  }
  async function buyPack(p) {
    const P = S.profile;
    if (P.paying) return;
    P.paying = true; haptic("impact"); render();
    try {
      const r = await api("/pay/invoice", {method: "POST", body: {credits: p.credits}});
      if (!r || !r.url) throw {status: 0, message: "Сервер не вернул ссылку на счёт"};
      if (tg && tg.openInvoice) {
        tg.openInvoice(r.url, (status) => {
          if (status === "paid") { haptic("success"); toast("Оплата прошла — начисляю кредиты"); setTimeout(reloadMe, 800); setTimeout(reloadMe, 4000); }
          else if (status === "failed") { haptic("error"); toast("Оплата не прошла"); }
          else if (status === "cancelled") toast("Оплату отменил");
          P.paying = false; render();
        });
        return;
      }
      if (DEMO) { toast("Демо: платёж засчитан, кредиты начислю через секунду"); setTimeout(reloadMe, 1600); }
      else openLink(r.url);
    } catch (e) { handleError(e); }
    finally { if (!(tg && tg.openInvoice) || DEMO) { P.paying = false; render(); } }
  }
  function renderLedger() {
    const P = S.profile;
    if (P.ledger === undefined || P.ledger === null) return P.ledgerError ? h("p", {class: "warn"}, ["Не загрузил. ", h("button", {class: "lnk", onclick: loadLedger}, ["Повторить"])]) : skeleton(3);
    if (!P.ledger.length) return h("p", {class: "hint"}, ["Списаний пока не было."]);
    return h("div", {class: "ledger"}, P.ledger.map((x) => h("div", {class: "row"}, [
      h("div", {class: "lbl"}, [(REASON[x.reason] || x.reason) + (x.ref && x.reason === "montage" ? " #" + x.ref : ""), h("small", null, [fmtDate(x.at)])]),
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
  async function reloadMe() {
    try { const me = await api("/me"); if (me) S.me = me; if (S.tab === "profile" && !S.card) render(); }
    catch (e) { if (e.status === 401) showAuth(); }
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
      try { S.me = await api("/me", {method: "PATCH", body: d.slug ? {niche_slug: d.slug} : {custom_niche: d.custom.trim()}}); S.trends.loaded = false; S.trends.items = []; haptic("success"); st.nicheDraft = undefined; closeCard(); toast("Ниша обновлена — собираю тренды"); }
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
    const t = themeName(), bg = t === "light" ? "#f2f0e9" : "#0a0913";
    document.documentElement.setAttribute("data-theme", t);
    if (!tg) return;
    try { tg.setHeaderColor(bg); tg.setBackgroundColor(bg); if (tg.setBottomBarColor) tg.setBottomBarColor(bg); }
    catch (e) { try { tg.setHeaderColor("secondary_bg_color"); tg.setBackgroundColor("secondary_bg_color"); } catch (e2) { /* старый клиент */ } }
  }
  function initTelegram() {
    applyTheme();
    if (!tg) return;
    try {
      tg.ready(); tg.expand();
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
  async function boot() {
    initTelegram();
    if (API && !inTelegram && launchedByTelegram) {
      // Так открывается Mini App с reply-кнопки клавиатуры чата: Telegram не передаёт tgWebAppData (iOS 9.6, 2026-11-09).
      S.fatal = () => stateBox("⚠️", "Не получил данные Telegram", "Так бывает, когда приложение открыто кнопкой клавиатуры чата: в этом режиме Telegram не передаёт данные входа, и я не знаю, кто ты. Открой приложение кнопкой «Открыть» слева от поля ввода или кнопкой под сообщением бота.",
        [h("button", {class: "act", onclick: () => openBot("app")}, ["Открыть чат с ботом"]),
         h("details", {class: "diag"}, [h("summary", null, ["Техническая информация"]), h("pre", null, [launchDiag()])])]);
      render(); return;
    }
    render();
    try { S.me = await api("/me", {timeout: 10000}); }
    catch (e) {
      if (e.status === 401) { showAuth(); return; }
      S.fatal = () => errorBox(e, () => { S.fatal = null; boot(); });
      render(); return;
    }
    const r = initialRoute();
    S.storyVisit = r?.card?.type === "story";
    if (!S.me.onboarded && !S.storyVisit && r?.card?.type !== "admin") { S.tab = "trends"; render(); return; }
    if (r) {
      S.tab = r.tab;
      if (r.recover) { await swapRecover(...r.recover); render(); return; }
      if (r.card) S.card = r.card;
      if (r.montageId) {
        try { const c = await api("/montage/current", {timeout: 5000}); S.montage.cur = c && c.montage ? c.montage : null; } catch (e) { S.montage.cur = undefined; }
        if (!(S.montage.cur && S.montage.cur.id === r.montageId)) S.card = {type: "montage", id: r.montageId};
      }
      render(); return;
    }
    try { const c = await api("/montage/current", {timeout: 5000}); S.montage.cur = c && c.montage ? c.montage : null; } catch (e) { S.montage.cur = undefined; }
    S.tab = S.montage.cur ? "montage" : "trends";
    render();
  }
  boot();
})();
