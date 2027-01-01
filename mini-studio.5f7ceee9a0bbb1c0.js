"use strict";

window.openMiniStudio = function ({h, api, upload, confirm, onClose, draft, initialKind, initialModel, onPaid, identity, demo, openOrders}) {
  // Keep the embedded studio's language when the Telegram host omits a locale.
  const pageLanguage=globalThis.document?.documentElement?.lang ?? navigator.language;
  const lang=/^en(?:$|[-_])/i.test(window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || pageLanguage || "ru")?"en":"ru";
  const panel = h("div", {class: "anime-panel mini-studio"});
  const labels = {
    "text-to-video": ["По тексту", "type"], "image-to-video": ["Оживить фото", "image"],
    "reference-to-video": ["Референсы", "images"], "text-to-image": ["По тексту", "type"],
    "image-edit": ["Изменить фото", "image"],
  };
  const phases = lang==="en" ? {queued:"Queued",running:"Working",done:"Original sent to Telegram",error:"Error"} :
    {queued:"В очереди",running:"В работе",done:"Результат отправлен в бот",error:"Ошибка"};
  let staleOrder=false;
  const icon = name => h("span", {class: "ms-icon ms-" + name, "aria-hidden": "true"});
  const model = h("select", {id: "mini-studio-model", "aria-describedby": "mini-studio-model-hint"});
  const modelHint = h("small", {id: "mini-studio-model-hint"});
  const help = h("details", {class: "ms-help"}, [h("summary", null, ["О модели", icon("down")]), modelHint]);
  // One backing value for the native select and the touch-friendly mode buttons.
  const mode = h("select", {id: "mini-studio-mode", tabindex: "-1", "aria-hidden": "true"});
  const modes = h("div", {class: "ms-modes", role: "group", "aria-label": "Режим"});
  const modeChoice = h("div", {class:"ms-mode-choice", hidden:true});
  const resolution = h("select", {id: "mini-studio-resolution"});
  const ratio = h("select", {id: "mini-studio-ratio"});
  const duration = h("select", {id: "mini-studio-duration"});
  const audio = h("input", {type: "checkbox", id: "mini-studio-audio"});
  const prompt = h("textarea", {id: "mini-studio-prompt", rows: 3, "aria-describedby": "mini-prompt-limit"});
  const promptHint = h("small", {id: "mini-prompt-limit"});
  const photoTypes = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
  const files = h("input", {type: "file", multiple: true, accept: photoTypes,
    id: "mini-studio-files", "aria-describedby": "mini-file-hint"});
  const fileHint = h("small", {id: "mini-file-hint"});
  const fileTitle = h("strong");
  const fileList = h("div", {class: "ms-files"});
  const button = h("button", {type: "button", class: "act primary ms-calculate", onclick: submit});
  const info = h("p", {class: "ms-status", role: "status"});
  const controls = [model, mode, resolution, ratio, duration, audio, prompt, files];
  const picker = (name, control) => h("div", {class: "ms-picker"}, [
    h("label", {for: control.id}, [name]), control, icon("down")
  ]);
  const durationField = picker("Длина", duration);
  const audioLabel = h("span");
  const audioField = h("label", {class: "ms-sound", for: audio.id}, [audioLabel, audio]);
  const filesField = h("div", {class: "ms-upload"}, [
    h("label", {for: files.id}, [icon("plus"), fileTitle, files]), fileList, fileHint
  ]);
  const modelNote = h("span", {class: "ms-summary"});
  const modelField = h("div", {class: "ms-model"}, [
    h("div", {class: "ms-model-row"}, [icon("layers"), picker("Модель", model)]),
    h("div", {class: "ms-about"}, [modelNote, help])
  ]);
  const editor = h("div", {class: "ms-editor"}, [
    h("div", {class: "ms-caption"}, [h("label", {for: prompt.id}, ["Описание"]), promptHint]),
    h("div", {class: "ms-input"}, [prompt])
  ]);
  const form = h("div", {class: "mini-studio-form"}, [
    modelField, h("div", {class: "ms-mode-field"}, [mode, modes, modeChoice]),
    h("div", {class: "ms-settings"}, [picker("Качество", resolution), picker("Формат", ratio), durationField]),
    audioField, filesField, editor, info, button
  ]);
  const loading = h("p", {role: "status"}, ["Загружаем модели…"]);
  form.hidden = true;
  const checkStatus = h("button", {type:"button", class:"act", onclick:refreshOrder},
    [lang === "en" ? "Check status" : "Проверить статус"]);
  checkStatus.hidden = true;
  panel.append(h("h1", null, [lang === "en" ? "Video and photo studio" : "Студия видео и фото"]), form, loading, checkStatus);
  let models = [], limits = {}, closed = false, busy = false, timer, deliveryChecks = 0;
  let attachments = [], quotedPrice;
  // No prompts, references or auth material in storage. Serialize purchase
  // attempts across tabs for the verified /me identity, including after reload.
  const owner = identity?.();
  const museKey = "ree101.muse2.v1." + owner;
  const museID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const museRead = () => {
    try {
      if (Number.isSafeInteger(owner) && owner > 0 && identity?.() === owner)
        return localStorage.getItem(museKey) ?? "";
    } catch { /* Unavailable storage cannot protect a purchase. */ }
    return null;
  };
  const museClear = value => value === "" || (value?.startsWith("ok:") && museID.test(value.slice(3)));
  const museLong = () => model.value === "muse2" && duration.value === "30";
  const museBlocked = () => {
    if (demo || model.value !== "muse2") return false;
    const marker = museRead();
    // Existing 5/10s and already-confirmed generic drafts keep their prior workflow.
    // A real unresolved long-order marker may never be ignored by another Muse attempt.
    return (marker !== null && !museClear(marker)) || (museLong() && !draft.pending &&
      (!museClear(marker) || typeof navigator.locks?.request !== "function"));
  };
  const validOrder = order => Number.isSafeInteger(order?.id) && order.id > 0 && Object.hasOwn(phases, order.status);
  const notice = h("p", {class:"ms-status", role:"status"});
  const lookup = h("button", {type:"button", class:"act ms-lookup", onclick:checkMuse},
    [lang === "en" ? "Check previous order" : "Проверить прошлый заказ"]);
  const history = h("button", {type:"button", class:"act ms-orders", onclick:() => {
    if (!closed && !busy && identity?.() === owner) openOrders();
  }}, [lang === "en" ? "Open order history" : "Открыть историю заказов"]);
  const another = h("button", {type:"button", class:"act ms-new-order", onclick:event => {
    if (event.isTrusted && event.detail === 1 && !another.hidden && !another.disabled && offer)
      void submit(event, null, offer);
  }});
  const requote = h("button", {type:"button", class:"act ms-requote", onclick:event => {
    if (event.isTrusted && event.detail > 0 && !requote.hidden && !requote.disabled)
      void submit(event, retryReady);
  }}, [lang === "en" ? "Recalculate with the original order ID" : "Пересчитать с прежним номером заказа"]);
  notice.hidden = lookup.hidden = history.hidden = another.hidden = requote.hidden = true;
  panel.append(notice, lookup, history, requote, another);
  let originalBody, retryReady = false, offer, conflict = false;
  const unresolved = lang === "en" ? "Cannot verify the order. Check your order history before paying." :
    "Не удалось сверить заказ. Проверь историю перед оплатой.";
  function checkoutFor(quote) {
    const c = quote.checkout;
    if (typeof c?.client_id !== "string" || !museID.test(c.client_id) || quote.price !== 126 ||
        !Number.isSafeInteger(quote.paid_credits) || quote.paid_credits < 0 ||
        typeof quote.quote_id !== "string" || !/^[0-9a-f]{64}$/.test(quote.quote_id) ||
        !(c.order === null || validOrder(c.order) && typeof c.order.checking_start === "boolean") ||
        !(c.next_client_id === null || typeof c.next_client_id === "string" && museID.test(c.next_client_id) && c.client_id !== c.next_client_id &&
          ["done","error"].includes(c.order?.status) && !c.order.checking_start)) throw Error(unresolved);
    return c;
  }
  const waiting = lang === "en" ? "Submission unconfirmed. Check history. Do not pay again." :
    "Отправка не подтверждена. Проверь историю. Не оплачивай повторно.";
  const noStorage = lang === "en" ? "Cannot protect this payment. Check history before continuing." :
    "Не удалось защитить платёж. Проверь историю перед продолжением.";
  async function acceptMuse(id, order) {
    if (closed || museRead() !== id || !validOrder(order)) return;
    originalBody = undefined;
    retryReady = false;
    conflict = false;
    draft.order = order;
    delete draft.pending;
    delete draft.attachments;
    localStorage.setItem(museKey, "ok:" + id);
    deliveryChecks = 0;
    clearTimeout(timer);
    void onPaid?.();
    await refreshOrder();
  }
  async function checkMuse() {
    const id = museRead();
    if (closed || busy || !museID.test(id) || model.value !== "muse2") return;
    retryReady = false;
    busy = true;
    paint();
    try {
      const data = await api("/mini-studio/generations/by-client/" + id, {timeout: 10000});
      if (closed || data?.client_id !== id || museRead() !== id) return;
      if (typeof data.order?.checking_start === "boolean") await acceptMuse(id, data.order);
      // Null can race a commit. Only the original ID may be reused, after explicit consent.
      else if (data.order === null) retryReady = id;
    } catch { /* Keep the marker on unsupported API, rate limit or offline. */ }
    finally {
      busy = false;
      if (!closed) paint();
    }
  }
  async function sendMuse(body, before) {
    if (typeof navigator.locks?.request !== "function") throw Error(noStorage);
    await navigator.locks.request(museKey, {ifAvailable:true}, async lock => {
      if (!lock || closed || museRead() !== before || !museLong() || body.duration !== 30 ||
          body.mode !== "text-to-video" || body.aspect_ratio !== "9:16" || body.resolution !== "720p" ||
          body.price !== 126 || body.reference_ids?.length !== 0 || Object.hasOwn(body,"audio")) return;
      if (!museClear(before)) {
        if (before !== body.client_id || body !== originalBody) return;
        const data = await api("/mini-studio/generations/by-client/" + before, {timeout:10000});
        if (closed || museRead() !== before || data?.client_id !== before || body !== originalBody) return;
        if (data.order !== null) {
          if (typeof data.order?.checking_start === "boolean") await acceptMuse(before, data.order);
          return;
        }
      }
      originalBody = body;
      localStorage.setItem(museKey, body.client_id);
      if (museRead() !== body.client_id) return;
      const order = await api("/mini-studio/generations", {method:"POST", body, timeout:90000});
      await acceptMuse(body.client_id, order);
    });
  }
  function updateMuse(event) {
    if (!closed && rule() && (!event.key || event.key === museKey)) paint();
  }
  window.addEventListener("storage", updateMuse);
  window.addEventListener("pageshow", updateMuse);
  button.addEventListener("keydown", event => {
    if (museLong() && event.key === "Enter") event.preventDefault();
  });
  const selected = () => models.find(item => item.id === model.value);
  const rule = () => selected()?.modes.find(item => item.id === mode.value);
  function referenceType(file) {
    if (file.type && file.type !== "application/octet-stream") return file.type;
    const ext = /\.(heic|heif)$/i.exec(file.name)?.[1];
    return ext ? "image/" + ext.toLowerCase() : file.type;
  }
  function durationsFor(current) {
    // The flat legacy list is capped at 5/10 below. Only an explicit portrait
    // catalog grant and its matching price may extend it for text-only Muse2.
    const portrait = current.durations_by_ratio?.["9:16"];
    const price = current.prices?.["720p"]?.["30"];
    if (model.value === "muse2" && selected().effective_model === "muse2" &&
        current.id === "text-to-video" &&
        resolution.value === "720p" && ratio.value === "9:16" && current.references?.max_files === 0 &&
        !current.audio?.length && Array.isArray(portrait) && portrait.length === 3 &&
        portrait[0] === 5 && portrait[1] === 10 && portrait[2] === 30 && price === 126)
      return [...current.durations, 30];
    return current.durations;
  }
  const needsDuration = current => current?.durations.length && !durationsFor(current).includes(Number(duration.value));
  function options(control, choices, preferred, name = String) {
    control.replaceChildren(...choices.map(value => h("option", {value}, [name(value)])));
    if (choices.includes(preferred)) control.value = String(preferred);
    if (control !== mode) control.parentElement.classList.toggle("ms-fixed", choices.length === 1);
  }
  let editVersion = 0;
  const dictating = () => prompt.hasAttribute("data-dictation-pending");
  prompt.addEventListener("dictationchange", () => {
    if (closed || pendingEdit()) return;
    editVersion++;
    if (rule()) paint();
  });
  const pendingNotice = () => lang === "en" ?
    "The previous request is not yet confirmed. Check history or explicitly retry the same request; its parameters and ID are preserved." :
    "Предыдущий заказ ещё не подтверждён. Проверь историю или повтори именно тот же запрос: его параметры и номер сохранены.";
  function pendingEdit() {
    if (!draft.pending) return false;
    const saved = draft.pending;
    editVersion++;
    model.value = saved.model;
    prompt.value = saved.prompt;
    if (selected()?.modes.some(item => item.id === saved.mode)) syncModel(saved);
    else paint();
    info.textContent = pendingNotice();
    return true;
  }
  editor.addEventListener("click", event => {
    if (draft.pending && event.target.closest(".dictation-tools button")) {
      event.preventDefault(); event.stopImmediatePropagation(); pendingEdit();
    }
  }, true);
  function change() {
    if (pendingEdit()) return;
    offer = undefined;
    originalBody = undefined;
    editVersion++;
    if (!draft.order) info.textContent = "";
    quotedPrice = undefined;
    // Keep File handles only in the session draft. Never persist or upload on selection.
    if (attachments.length && attachments.length <= rule().references.max_files &&
        attachments.every(file => file.size <= (limits[referenceType(file)] || 0) * 1048576)) {
      draft.attachments = attachments;
    } else delete draft.attachments;
    draft.prompt = prompt.value;
    draft.options = {model:model.value,mode:mode.value,resolution:resolution.value,aspect_ratio:ratio.value,
      duration:duration.value,audio:audio.checked};
    paint();
  }
  function showFiles() {
    const refs = rule().references;
    const video = Boolean(refs.videos?.[1]);
    const single = refs.max_files === 1;
    fileTitle.textContent = single && attachments.length ? "Заменить фото" :
      video ? "Добавить фото или видео" : "Добавить фото";
    fileList.replaceChildren(...attachments.map((file, i) => h("div", {class: "ms-file"}, [
      h("span", null, [file.name]), h("button", {type:"button", "aria-label":"Убрать " + file.name, onclick: () => {
        if (busy || pendingEdit()) return;
        attachments.splice(i, 1);
        showFiles();
        change();
      }}, [icon("x")])
    ])));
  }
  // Keep the editor and its dictation key unchanged until the user decides.
  // A requested transition cannot submit, upload or discard anything by itself.
  let shownMode, requestedMode;
  function canKeepFiles(target) {
    const refs = target.references;
    const images = attachments.filter(file => referenceType(file).startsWith("image/")).length;
    const videos = attachments.filter(file => referenceType(file) === "video/mp4").length;
    return images + videos === attachments.length && attachments.length <= refs.max_files &&
      images <= refs.images[1] && videos <= (refs.videos?.[1] || 0);
  }
  function chooseMode(value, confirmed = false) {
    mode.value = shownMode;
    if (busy || closed || pendingEdit()) return;
    const target = selected()?.modes.find(item => item.id === value);
    if (!target || value === shownMode) {
      requestedMode = null;
      paint();
      return;
    }
    const keep = canKeepFiles(target);
    if (dictating() || (!keep && !confirmed)) {
      requestedMode = target;
      paint();
      modeChoice.scrollIntoView({block:"nearest"});
      return;
    }
    mode.value = value;
    syncMode(undefined, keep ? attachments : []);
  }
  function paintModeChoice() {
    const target = requestedMode;
    modeChoice.hidden = !target;
    if (!target) { modeChoice.replaceChildren(); return; }
    const keep = canKeepFiles(target), en = lang === "en";
    const name = (en ? ({"text-to-video":"Text to video", "image-to-video":"Animate photo",
      "reference-to-video":"References", "text-to-image":"Text to image", "image-edit":"Edit photo"})[target.id] :
      labels[target.id]?.[0]) || target.id;
    const text = dictating() ? (en ?
      "To switch to “" + name + "”, finish dictation and insert or discard the transcript. Your draft is unchanged." :
      "Чтобы перейти в режим «" + name + "», заверши диктовку и добавь текст или выбери «Не использовать». Пока всё осталось на месте.") :
      keep ? (en ? "Switch to “" + name + "” with the current description and files?" :
        "Перейти в режим «" + name + "» с этим описанием и файлами?") :
      (en ? "“" + name + "” can’t use all the selected files. Switching removes all files from this draft and keeps the description." :
        "Для режима «" + name + "» не подходят некоторые файлы. При переходе уберём все файлы из черновика. Описание останется.");
    const cancel = h("button", {type:"button", class:"act outline", onclick:() => chooseMode(shownMode)},
      [en ? "Stay in this mode" : "Остаться в этом режиме"]);
    const actions = h("div", {style:"display:flex;flex-wrap:wrap;gap:8px"}, [cancel]);
    modeChoice.replaceChildren(h("p", {role:"status", style:"margin:10px 0"}, [text]), actions);
    if (!dictating()) {
      const version = editVersion;
      actions.append(h("button", {type:"button", class:"act outline", onclick:() => {
        if (modeChoice.contains(actions) && requestedMode === target && version === editVersion) chooseMode(target.id, true);
      }}, [keep ? (en ? "Switch mode" : "Сменить режим") :
        (en ? "Remove files and switch" : "Убрать файлы и перейти")]));
    }
  }
  const range = a => a[0] === a[1] ? a[0] : a.join("–");
  function syncDuration(current, saved) {
    const seconds = durationsFor(current);
    const span = model.value === "muse2" ? seconds.join(lang === "en" ? " or " : " или ") + (lang === "en" ? " s" : " с") :
      seconds.length ? range([seconds[0], seconds[seconds.length - 1]]) + " с" : "Изображение";
    modelNote.textContent = [span, model.value === "muse2" ? (lang === "en" ? "Audio is not guaranteed" : "Звук не гарантирован") :
      current.match_first_image ? "Формат как у фото" : ""].filter(Boolean).join(" · ");
    // Keep an invalid legacy selection unresolved across edits and mode changes.
    const prior = saved || draft.pending || draft.options;
    const keepMuse = model.value === "muse2" && prior?.model === model.value && prior.duration != null;
    const wanted = keepMuse ? Number(prior.duration) : Number(saved?.duration);
    options(duration, seconds, seconds.includes(wanted) ? wanted : current.default_duration, n => n + (model.value === "muse2" && lang === "en" ? " s" : " с"));
    if (keepMuse && !seconds.includes(wanted)) {
      duration.prepend(h("option", {value:"",disabled:true}, [lang === "en" ? "Choose" : "Выбери"]));
      duration.value = "";
      durationField.classList.remove("ms-fixed");
    }
    durationField.hidden = !seconds.length;
  }
  function syncMode(saved, keptFiles = []) {
    const current = rule();
    if (!current) return;
    shownMode = mode.value;
    requestedMode = null;
    prompt.dataset.dictateKey = "mini-studio-" + model.value + "-" + mode.value;
    modelHint.textContent = current.entry_guide?.[lang] || selected().entry_guide?.[lang] || selected().description || "";
    help.hidden = !modelHint.textContent;
    help.open = false;
    prompt.placeholder = lang === "en" ? "Describe what you want to make or change…" :
      ({"image-to-video": "Что оживить на фото? Как движется камера?",
        "reference-to-video": "Как использовать образцы в этой сцене?",
        "text-to-image": "Опиши сюжет, свет и стиль изображения…",
        "image-edit": "Что изменить на фото, а что оставить?"})[mode.value] || "Опиши сцену, движение и свет…";
    options(resolution, current.resolutions, saved?.resolution || current.default_resolution);
    options(ratio, current.aspect_ratios, current.aspect_ratios.includes(saved?.aspect_ratio) ? saved.aspect_ratio : "9:16");
    syncDuration(current, saved);
    audioField.hidden = !current.audio?.length;
    audioLabel.textContent = model.value === "kling-4.5-preview" ?
      (lang==="en"?"Native model sound · mute after download":"Звук модели включён · можно убрать после получения") :
      (lang==="en"?"With sound":"Со звуком");
    audio.checked = current.audio?.includes(saved?.audio) ? saved.audio : Boolean(current.audio?.includes(true));
    files.value = "";
    attachments = saved && !draft.pending ? draft.attachments || [] : keptFiles;
    if (!saved) delete draft.attachments;
    const refs = current.references;
    filesField.hidden = !refs.max_files;
    files.multiple = refs.max_files > 1;
    const video = Boolean(refs.videos?.[1]);
    files.accept = photoTypes + (video ? ",video/mp4" : "");
    const count = refs.images[0] ? range(refs.images) : "до " + refs.images[1];
    const hint = current.input_hint || (video ? "Добавь хотя бы один файл." : "");
    fileHint.textContent = [hint, count + " фото · JPEG, PNG, WebP, HEIC/HEIF до " + (limits["image/jpeg"] || 12) + " МБ.",
      video && "MP4 · " + range(refs.video_seconds) + " с, до " + (limits["video/mp4"] || 40) + " МБ.",
      current.match_first_image && "Пропорции фото и видео должны совпадать."].filter(Boolean).join(" ");
    showFiles();
    for (const b of modes.children) b.setAttribute("aria-pressed", String(b.value === mode.value));
    if (!saved) change();
    else paint();
  }
  function syncModel(saved) {
    const current = selected();
    const ids = current.modes.map(item => item.id);
    options(mode, ids, saved?.mode, value => labels[value]?.[0] || value);
    modes.replaceChildren(...ids.map(value => {
      const [text, glyph] = labels[value] || [value, "layers"];
      return h("button", {type: "button", value, onclick: () => {
        chooseMode(value);
      }}, [icon(glyph), h("span", null, [text])]);
    }));
    syncMode(saved);
  }
  function paint() {
    const current = rule();
    const editLocked = busy || Boolean(draft.pending);
    for (const control of controls) control.disabled = editLocked || (control.tagName === "SELECT" && control.options.length < 2);
    for (const b of form.querySelectorAll(".ms-modes button, .ms-file button")) b.disabled = editLocked;
    audio.disabled = editLocked || current?.audio?.length !== 2;
    const active = ["queued", "running"].includes(draft.order?.status);
    // During reconciliation this panel is a receipt, with a single read-only action.
    const checking = draft.order?.checking_start === true;
    form.hidden = checking || !current;
    checkStatus.hidden = !checking && !staleOrder;
    // Pages keeps the normal status above the price. A receipt must stay visible while its form is hidden.
    if (checking && info.parentNode === form) panel.insertBefore(info, checkStatus);
    else if (!checking && info.parentNode === panel) form.insertBefore(info, button);
    const blocked = museBlocked();
    notice.hidden = !blocked;
    lookup.hidden = !blocked || !museID.test(museRead());
    lookup.disabled = busy;
    history.hidden = !blocked && !draft.order && !conflict;
    history.disabled = busy;
    requote.hidden = lookup.hidden || retryReady !== museRead();
    requote.disabled = busy || active || !museLong() || Boolean(needsDuration(current)) || Boolean(draft.pending) || dictating();
    another.hidden = blocked || !offer || checking || active || staleOrder ||
      draft.order?.id !== offer.id || model.value !== "muse2" || duration.value !== "30" || museRead() !== offer.marker;
    another.disabled = busy;
    if (blocked) notice.textContent = lookup.hidden ? noStorage : !requote.hidden ?
      (lang === "en" ? "Order not found yet. Check history or review a fresh quote for this request." :
        "Заказ пока не найден. Проверь историю или запроси новую смету по этой заявке.") :
      conflict ? (lang === "en" ? "Order conflict. Check status and history. Do not pay again." :
        "Возможно, ролик уже готовится. Проверь статус и историю. Не оплачивай повторно.") : waiting;
    const chooseDuration = needsDuration(current) && !draft.pending;
    const waitingForVoice = dictating();
    paintModeChoice();
    button.disabled = busy || blocked || !current || active || waitingForVoice || Boolean(requestedMode || chooseDuration);
    const limit = Math.min(current?.provider_prompt_max ?? 50000, current?.prompt_max ?? 50000);
    const count = Array.from(prompt.value.trim()).length;
    promptHint.textContent = count.toLocaleString("ru-RU") + " / " + limit.toLocaleString("ru-RU");
    promptHint.classList.toggle("ms-over", count > limit);
    const cost = chooseDuration ? null : quotedPrice ?? current?.prices?.[resolution.value]?.[duration.value || 1];
    const title = blocked ? (lang === "en" ? "Payment paused" : "Оплата приостановлена") : busy ? "Подождите…" : active ? "Заказ в работе" :
      waitingForVoice ? (lang === "en" ? "Finish dictation first" : "Сначала заверши диктовку") :
      requestedMode ? (lang === "en" ? "Confirm mode first" : "Сначала выбери режим") :
      draft.pending ? (lang === "en" ? "Retry the same request" : "Повторить тот же запрос") : chooseDuration ?
        (lang === "en" ? "Choose duration" : "Выбери длительность") : "Рассчитать стоимость";
    const price = !blocked && !busy && !active && !waitingForVoice && !requestedMode && !draft.pending && cost ? "≈" + cost + " кр." : "";
    button.setAttribute("aria-label", title + (price ? " · " + price : ""));
    button.setAttribute("aria-live", "polite");
    button.replaceChildren(h("span", null, [title]));
    if (price) button.append(h("strong", null, [price]));
  }
  async function refreshOrder() {
    if (closed || !draft.order || checkStatus.disabled) return;
    clearTimeout(timer);
    checkStatus.disabled = true;
    try {
      const previous=draft.order;
      const order=await api("/mini-studio/generations/" + draft.order.id);
      if (closed) return;
      if(order?.id!==previous.id||!Object.hasOwn(phases,order.status))throw Error();
      const retry=staleOrder;
      staleOrder=false;
      draft.order=order;
      const prefix=(lang==="en"?"Order #":"Заказ №")+order.id+" · ";
      if(["done","error"].includes(order.status)&&(retry||previous.status!==order.status||
          previous.refunded!==order.refunded||previous.checking_start===true)){
        if(await onPaid?.()===false)staleOrder=true;
        if(closed)return;
      }
      if (order.recovered_original === true) {
        info.textContent = prefix +
          (lang==="en" ? "Error · Recovered at no charge. Credits refunded." : "Ошибка · Восстановлен бесплатно. Кредиты возвращены.");
        try {
          const history = new URL(order.history_url);
          if (history.protocol==="https:" && !history.username && !history.password && !history.port && !history.search &&
              history.pathname==="/web-studio/" && history.hash==="#profile")
            info.append(" · ",h("a",{href:history.href,target:"_blank",rel:"noopener noreferrer"},
              [lang==="en"?"Download original (sign in if needed)":"Скачать оригинал (войти при необходимости)"]));
        } catch { /* No unsafe or missing recovery link. */ }
        paint();
        return;
      }
      if (order.checking_start === true) {
        info.textContent = lang === "en" ?
          "Order #" + order.id + " · Checking submission. No confirmation yet. Refresh in 15–20 minutes. Don’t start another order." :
          "Заказ №" + order.id + " · Проверяем запуск. Подтверждения запуска пока нет. Обнови статус через 15–20 минут. Не запускай заказ повторно.";
      } else {
        const refund=["error","done"].includes(order.status)&&order.refunded===true&&order.credits===0&&
          Number.isSafeInteger(order.returned_credits)&&order.returned_credits>0;
        const label=order.status==="done"&&order.delivery!=="document" ?
          order.delivery==="sending"?(lang==="en"?"Sending the original to Telegram":"Передаём оригинал в Telegram"):
            (lang==="en"?"Result ready. Telegram delivery unconfirmed.":"Результат готов, отправка оригинала в Telegram не подтверждена."):
          phases[order.status];
        info.textContent=prefix+label+(refund?(lang==="en"?" · Credits refunded · ":" · Кредиты возвращены · ")+
          order.returned_credits+(lang==="en"?" credits":" кр."):"");
        if(staleOrder)info.append(lang==="en"?" Balance may be out of date. Check again.":" Баланс мог устареть. Проверь ещё раз.");
        if (order.history_url) info.append(" · ", h("a", {href: order.history_url, target: "_blank", rel: "noopener noreferrer"},
          [lang==="en"?"Open studio history":"Открыть историю студии"]));
      }
      paint();
      if (["queued", "running"].includes(order.status) || (order.delivery === "sending" && deliveryChecks++ < 24))
        timer = setTimeout(refreshOrder, 5000);
    } catch (error) {
      if (!closed) {
        staleOrder=true;
        checkStatus.hidden=false;
        info.textContent=lang==="en"?"Status may be out of date. Check again.":"Статус мог устареть. Проверь ещё раз.";
        if (!error.status || error.status >= 500) timer = setTimeout(refreshOrder, 10000);
      }
    } finally {
      checkStatus.disabled = false;
    }
  }
  async function submit(event, reuseId, purchase) {
    const recovery = museID.test(reuseId) && reuseId === retryReady && reuseId === museRead() &&
      !requote.hidden && !requote.disabled && museLong();
    if (reuseId && !recovery) return;
    if (purchase && (purchase !== offer || another.hidden || another.disabled)) return;
    if (museLong() && (!event?.isTrusted || event.detail !== 1)) return;
    if (busy || closed || (button.disabled && !recovery) || dictating() || requestedMode) return;
    // A late upload, quote or Telegram confirmation belongs only to this edit.
    const version = editVersion, original = prompt.value;
    const retrying = Boolean(draft.pending);
    const currentEdit = () => !closed && !dictating() && version === editVersion && original === prompt.value;
    const muse = !demo && museLong() && !draft.pending;
    const before = muse && museRead();
    offer = undefined;
    if (muse && ((!recovery && !museClear(before)) || draft.pending)) { paint(); return; }
    busy = true;
    paint();
    try {
      if (!draft.pending) {
        const current = rule(), text = prompt.value.trim();
        if (needsDuration(current))
          throw new Error((lang === "en" ? "Choose duration in seconds. " : "Выбери длительность в секундах. ") + durationsFor(current).join(", "));
        const refs = attachments.map(file => {
          const type = referenceType(file);
          return type === file.type ? file : file.slice(0, file.size, type);
        });
        const length = Array.from(text).length;
        const max = current.prompt_max ?? 50000;
        const providerMax = current.provider_prompt_max ?? max;
        if (length < 8) throw new Error("Добавь описание от 8 символов.");
        if (length > max) throw new Error("Лимит Studio — " + max.toLocaleString("ru-RU") + " символов. Текст сохранён в поле.");
        if (length > providerMax) throw new Error(selected().name + " принимает до " +
          providerMax.toLocaleString("ru-RU") + " символов. Текст сохранён в поле.");
        const r = {...current.references, videos:current.references.videos || [0,0]};
        const imageCount = refs.filter(f => f.type.startsWith("image/")).length;
        const videoCount = refs.filter(f => f.type === "video/mp4").length;
        if (refs.length < r.min_files || refs.length > r.max_files ||
            imageCount < r.images[0] || imageCount > r.images[1] ||
            videoCount < r.videos[0] || videoCount > r.videos[1]) {
          if (!refs.length) throw new Error(r.videos[1] ? "Добавь фото или видео." : "Добавь фото.");
          throw new Error("Проверь количество файлов. " + fileHint.textContent);
        }
        for (const file of refs) {
          if (!limits[file.type] || !(file.type.startsWith("image/") || (r.videos[1] && file.type === "video/mp4")) ||
              file.size > limits[file.type] * 1048576) {
            throw new Error("Проверь формат и размер файла. " + fileHint.textContent);
          }
        }
        if (videoCount && r.video_resolutions && !r.video_resolutions.includes(resolution.value))
          throw new Error("Для видео выбери " + r.video_resolutions.join(" или ") + ".");
        const spec = {model: model.value, mode: mode.value, resolution: resolution.value,
          aspect_ratio: ratio.value, prompt: text, reference_ids: []};
        if (current.durations.length) spec.duration = Number(duration.value);
        if (current.audio?.length) spec.audio = audio.checked;
        for (const file of refs) {
          spec.reference_ids.push((await upload(file)).id);
          if (!currentEdit()) return;
        }
        if (!currentEdit()) return;
        const quote = await api("/mini-studio/quote", {method: "POST", body: spec, timeout: 90000});
        if (!currentEdit()) return;
        if (quote.effective_model !== spec.model || quote.resolution !== spec.resolution ||
            quote.mode !== spec.mode || quote.aspect_ratio !== spec.aspect_ratio) {
          throw new Error("Параметры расчёта изменились. Обнови страницу.");
        }
        // The wallet can change after the form opens. Refresh only this preview
        // from the server's authoritative quote, even if confirmation is canceled.
        quotedPrice = quote.price;
        let serverID;
        if (muse && spec.duration === 30) {
          const c = checkoutFor(quote);
          if (museRead() !== before) return;
          if (purchase && (c.client_id !== purchase.current || c.order?.id !== purchase.id ||
              c.next_client_id !== purchase.next || JSON.stringify(spec) !== purchase.spec ||
              before !== purchase.marker)) throw Error(unresolved);
          if (c.order && !purchase) {
            // A second device may already have paid. Show that receipt even if the wallet is now low.
            // An explicitly requested additional purchase can fail before commit.
            // Redisplay its predecessor only when the server recognizes this pending
            // successor. It still takes a new quote and separate paid approval.
            if (recovery && c.client_id !== before && c.next_client_id !== before) throw Error(unresolved);
            localStorage.setItem(museKey, c.client_id);
            await acceptMuse(c.client_id, c.order);
            if (!closed && c.next_client_id && museRead() === "ok:" + c.client_id) {
              offer = {current:c.client_id, next:c.next_client_id, id:c.order.id, marker:museRead(), spec:JSON.stringify(spec)};
              another.textContent = lang === "en" ? "Quote a NEW video · " + quote.price + " credits extra" :
                "Рассчитать НОВЫЙ ролик · ещё " + quote.price + " кр.";
            }
            return;
          }
          serverID = purchase ? c.next_client_id : c.client_id;
          if (recovery && serverID !== reuseId) throw Error(unresolved);
        } else if (purchase) throw Error(unresolved);
        if (quote.paid_credits < quote.price) {
          throw new Error("Не хватает " + (quote.price - quote.paid_credits) + " оплаченных кредитов.");
        }
        const summary = [selected().name, spec.resolution, spec.aspect_ratio,
          spec.duration && spec.duration + (spec.model === "muse2" && lang === "en" ? " s" : " с"), current.audio?.length && (spec.audio ? "со звуком" : "без звука")];
        const extra = purchase ? (lang === "en" ?
          "NEW paid order in addition to #" + purchase.id + ". " :
          "НОВЫЙ платный заказ дополнительно к №" + purchase.id + ". ") : "";
        if (!(await confirm(extra + summary.filter(Boolean).join(" · ") +
          (spec.model === "muse2" && lang === "en" ? ". Spend " + quote.price + " paid credits?" :
           ". Списать " + quote.price + " оплаченных кредитов?"))) || !currentEdit()) return;
        const body = {...spec, quote_id: quote.quote_id, price: quote.price, client_id: serverID || (recovery ? reuseId : crypto.randomUUID())};
        if (recovery) {
          if (museRead() !== reuseId || retryReady !== reuseId) return;
          retryReady = false;
          originalBody = body;
        }
        if (muse) return await sendMuse(body, before);
        draft.pending = body;
      }
      deliveryChecks = 0;
      const accepted = await api("/mini-studio/generations", {method: "POST", body: draft.pending, timeout: 90000});
      if (!validOrder(accepted)) throw new Error(pendingNotice());
      draft.order = accepted;
      delete draft.pending;
      delete draft.attachments;
      void onPaid?.();
      clearTimeout(timer);
      await refreshOrder();
    } catch (error) {
      // A server-side 5xx/408 can arrive after the transaction committed. Reuse
      // the exact already-confirmed request; a new UUID could debit a second time.
      if (muse && (error.status === 409 || error.message === unresolved)) conflict = true;
      if (muse && museBlocked() && !recovery) {
        if (!closed) info.textContent = "";
        return;
      }
      if (!retrying && error.status > 0 && error.status < 500 && ![408,409,429].includes(error.status))
        delete draft.pending;
      if (!closed) info.textContent = (error.message || "Не удалось выполнить запрос.") +
        (draft.pending ? " " + pendingNotice() : "");
    } finally {
      busy = false;
      if (!closed) {
        paint();
        if (info.textContent) info.scrollIntoView({block: "nearest"});
      }
    }
  }
  model.addEventListener("change", () => { if (!pendingEdit()) syncModel(); });
  mode.addEventListener("change", () => chooseMode(mode.value));
  for (const control of [resolution, ratio]) {
    const update = () => {
      if (pendingEdit()) return;
      if (model.value === "muse2") syncDuration(rule(), {model: model.value, duration: duration.value});
      change();
    };
    control.addEventListener("input", update);
    control.addEventListener("change", () => {
      // Some embedded pickers only dispatch change. Do not discard an active draft twice.
      if (model.value === "muse2" && (draft.options?.aspect_ratio !== ratio.value ||
          draft.options?.resolution !== resolution.value)) update();
    });
  }
  for (const control of [duration, audio, prompt]) control.addEventListener("input", change);
  files.addEventListener("change", () => {
    if (pendingEdit()) { files.value = ""; return; }
    if (!files.files.length) return;
    const next = files.multiple ? [...attachments, ...files.files] : [...files.files];
    if (next.length > rule().references.max_files) {
      files.value = "";
      info.textContent = "Слишком много файлов. Максимум — " + rule().references.max_files + ".";
      info.scrollIntoView({block:"nearest"});
      return;
    }
    attachments = next;
    files.value = "";
    showFiles();
    change();
  });
  onClose(() => {
    closed = true;
    clearTimeout(timer);
    window.removeEventListener("storage", updateMuse);
    window.removeEventListener("pageshow", updateMuse);
  });
  api("/mini-studio/models").then(data => {
    if (closed) return;
    // Older catalogs included unsupported lengths. Never add a length absent from the server.
    models = data.models.filter(m => m.available !== false && m.modes?.length)
      .map(m => m.id !== "muse2" ? m : {...m, modes: m.modes.map(r => ({
        ...r, durations: [5, 10].filter(n => r.durations.includes(n))
      })).filter(r => r.durations.length)})
      .filter(m => m.modes.length);
    limits = data.upload_limits || {};
    const byId = id => models.find(m => m.id === id);
    const exact = initialModel && byId(initialModel);
    if (initialModel && !exact) {
      loading.textContent = lang==="en" ? "Selected model is unavailable. No order created." :
        "Выбранная модель сейчас недоступна. Заказ не создан.";
      return;
    }
    if (exact) models = [exact];
    const accepts = m => !initialKind || m.modes.some(r => r.id.endsWith("-to-" + initialKind) || r.id === initialKind + "-edit");
    const first = exact || [byId("muse2"), byId("kling-4.5-preview"), ...models].find(m => m && accepts(m));
    if (!first) { loading.textContent = "Студия временно недоступна."; return; }
    // Video and photo shortcuts share a session. Keep both drafts, including any
    // confirmed request whose response was lost. Named entries have their own draft.
    if (!initialModel && initialKind) {
      const existing = draft.pending || draft.options;
      const currentKind = existing?.mode?.endsWith("video") ? "video" : existing ? "image" : null;
      if (currentKind && currentKind !== initialKind) {
        const bucket = draft.byKind ||= Object.create(null);
        draft = bucket[initialKind] ||= {};
      }
    }
    const saved = draft.pending || draft.options;
    if (saved && !byId(saved.model)?.modes.some(r => r.id === saved.mode)) {
      loading.textContent = "Модель или режим черновика сейчас недоступны. Черновик сохранён. Другую модель можно открыть во «Всех разделах».";
      return;
    }
    prompt.value = draft.prompt ?? saved?.prompt ?? "";
    options(model, models.map(item => item.id), saved?.model || first.id, id => byId(id).name);
    syncModel(saved);
    if (draft.pending?.audio === false && model.value === "kling-4.5-preview" && audio.checked && audio.disabled)
      info.textContent = lang==="en" ? "Previous silent request: retry checks that exact request only. New clips include native sound."
        : "Старый запрос без звука: повтор проверяет именно его. Новые ролики создаются со звуком модели.";
    loading.hidden = true;
    if (draft.pending && !info.textContent) info.textContent = pendingNotice();
    paint();
    void refreshOrder();
  }).catch(error => { if (!closed) loading.textContent = error.message || "Не удалось открыть студию."; });
  return panel;
};
