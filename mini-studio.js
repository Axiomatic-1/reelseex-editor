"use strict";

window.openMiniStudio = function ({h, api, upload, confirm, onClose, draft, initialKind, initialModel, onPaid}) {
  const lang=/^en(?:$|[-_])/i.test(window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || navigator.language || "ru")?"en":"ru";
  const panel = h("div", {class: "anime-panel"});
  const labels = {
    "text-to-video": "Видео по описанию", "image-to-video": "Оживить фото",
    "reference-to-video": "Видео с референсами", "text-to-image": "Фото по описанию",
    "image-edit": "Изменить фото",
  };
  const phases = {queued: "В очереди", running: "Генерируется", done: "Результат отправлен в бот", error: "Ошибка"};
  const model = h("select", {id: "mini-studio-model", "aria-describedby": "mini-studio-model-hint"});
  const modelHint = h("small", {id: "mini-studio-model-hint"});
  const mode = h("select", {id: "mini-studio-mode"});
  const resolution = h("select", {id: "mini-studio-resolution"});
  const ratio = h("select", {id: "mini-studio-ratio"});
  const duration = h("select", {id: "mini-studio-duration"});
  const audio = h("input", {type: "checkbox", id: "mini-studio-audio"});
  const prompt = h("textarea", {id: "mini-studio-prompt", rows: 4, "aria-describedby": "mini-prompt-limit"});
  const promptHint = h("small", {id: "mini-prompt-limit"});
  const files = h("input", {type: "file", multiple: true, accept: "image/jpeg,image/png,image/webp",
    id: "mini-studio-files"});
  const fileHint = h("small");
  const button = h("button", {type: "button", class: "act primary", onclick: submit}, ["Рассчитать стоимость"]);
  const info = h("p", {role: "status"});
  const controls = [model, mode, resolution, ratio, duration, audio, prompt, files];
  const field = (title, control) => h("div", null, [h("label", {for: control.id}, [title]), control]);
  const durationField = field("Длительность, с", duration);
  const audioField = field("Со звуком", audio);
  const filesField = field("Фото", files);
  filesField.append(fileHint);
  const modelField = field("Модель", model);
  modelField.append(modelHint);
  const form = h("div", {class: "mini-studio-form"}, [modelField, field("Режим", mode),
    field("Качество", resolution), field("Пропорции", ratio), durationField, audioField,
    field("Описание", prompt), promptHint, filesField, button]);
  form.hidden = true;
  panel.append(h("h1", null, ["Студия видео и фото"]), form, info);
  let models = [], limits = {}, closed = false, busy = false, timer, deliveryChecks = 0;
  prompt.value = draft.prompt || "";
  const selected = () => models.find(item => item.id === model.value);
  const rule = () => selected()?.modes.find(item => item.id === mode.value);
  function options(control, choices, preferred, name = String) {
    control.replaceChildren(...choices.map(value => h("option", {value}, [name(value)])));
    if (choices.includes(preferred)) control.value = String(preferred);
  }
  function change() {
    if (draft.pending) info.textContent = "Параметры изменены. Проверь предыдущий заказ в чате.";
    delete draft.pending;
    draft.prompt = prompt.value;
    draft.options = {model:model.value,mode:mode.value,resolution:resolution.value,aspect_ratio:ratio.value,
      duration:duration.value,audio:audio.checked};
    paint();
  }
  function syncMode() {
    const current = rule();
    if (!current) return;
    modelHint.textContent = current.entry_guide?.[lang] || selected().entry_guide?.[lang] || selected().description || "";
    modelHint.hidden = !modelHint.textContent;
    if(modelHint.textContent)prompt.placeholder=lang==="en"?"Describe what you want to make or change…":"Что должно появиться или измениться в кадре?";
    const limit = current.provider_prompt_max ?? current.prompt_max ?? 50000;
    promptHint.textContent = "Studio · до 50 000 символов. Для этой модели · до " +
      limit.toLocaleString("ru-RU") + " символов.";
    options(resolution, current.resolutions, current.default_resolution);
    options(ratio, current.aspect_ratios, "9:16");
    options(duration, current.durations, current.default_duration);
    durationField.hidden = !current.durations.length;
    audioField.hidden = !current.audio?.length;
    audioField.querySelector("label").textContent = selected().id==="kling-4.5-preview"
      ? (lang==="en"?"Native model sound · mute after download":"Звук модели включён · можно убрать после получения")
      : (lang==="en"?"With sound":"Со звуком");
    audio.checked = Boolean(current.audio?.includes(true));
    files.value = "";
    filesField.hidden = !current.references.max_files;
    const allowsVideo = Boolean(current.references.videos?.[1]);
    files.accept = "image/jpeg,image/png,image/webp" + (allowsVideo ? ",video/mp4" : "");
    filesField.querySelector("label").textContent = allowsVideo ? (lang === "en" ? "Photos or video" : "Фото или видео") : "Фото";
    fileHint.textContent = (current.input_hint || "Фото: " + current.references.images.join("–") + ".") +
      " JPEG, PNG, WebP." + (allowsVideo ? " MP4: " + current.references.videos.join("–") + " (" + current.references.video_seconds.join("–") + (lang === "en" ? " s), up to 40 MB." : " с), до 40 МБ.") : "");
    change();
  }
  function syncModel(preferred) {
    const current = selected();

    options(mode, current.modes.map(item => item.id), preferred, value => labels[value]);
    syncMode();
  }
  function paint() {
    const current = rule();
    for (const control of controls) control.disabled = busy;
    audio.disabled = busy || current?.audio?.length !== 2;
    const active = ["queued", "running"].includes(draft.order?.status);
    button.disabled = busy || !current || active;
    const cost = current?.prices?.[resolution.value]?.[duration.value || 1];
    button.textContent = busy ? "Подождите…" : draft.pending ? "Повторить отправку" :
      cost ? "Рассчитать стоимость · ≈" + cost + " кр." : "Рассчитать стоимость";
  }
  async function refreshOrder() {
    if (closed || !draft.order) return;
    try {
      draft.order = await api("/mini-studio/generations/" + draft.order.id);
      if (closed) return;
      const order = draft.order;
      if (order.recovered_original === true) {
        info.textContent = "Заказ №" + order.id + " · " +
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
      info.textContent = "Заказ №" + order.id + " · " + (order.error ||
        (order.status === "done" && order.delivery !== "document" ?
          order.delivery === "sending" ? "Оригинал готов; передаём его в Telegram" :
            "Файл в истории Студии; отправка оригинала в Telegram не подтверждена" : phases[order.status]));
      if (order.history_url) info.append(" · ", h("a", {href: order.history_url, target: "_blank", rel: "noopener noreferrer"}, ["Скачать"]));
      paint();
      if (["queued", "running"].includes(order.status) || (order.delivery === "sending" && deliveryChecks++ < 24))
        timer = setTimeout(refreshOrder, 5000);
    } catch (error) {
      if (!closed) {
        info.textContent = error.message || "Статус заказа можно проверить в чате.";
        if (!error.status || error.status >= 500) timer = setTimeout(refreshOrder, 10000);
      }
    }
  }
  async function submit() {
    if (busy || closed) return;
    busy = true;
    paint();
    try {
      if (!draft.pending) {
        const current = rule(), text = prompt.value.trim();
        const refs = [...files.files];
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
          throw new Error("Допустимо фото: " + r.images.join("–") + (r.videos[1] ? "; MP4: " + r.videos.join("–") : "") + ".");
        }
        for (const file of refs) {
          if (!limits[file.type] || !(file.type.startsWith("image/") || (r.videos[1] && file.type === "video/mp4")) ||
              file.size > limits[file.type] * 1048576) {
            throw new Error(r.videos[1] ? "Допустимо JPEG, PNG или WebP до 12 МБ, MP4 до 40 МБ." : "Проверь формат и размер фото. Допустимо JPEG, PNG или WebP до 12 МБ.");
          }
        }
        const spec = {model: model.value, mode: mode.value, resolution: resolution.value,
          aspect_ratio: ratio.value, prompt: text, reference_ids: []};
        if (current.durations.length) spec.duration = Number(duration.value);
        if (current.audio?.length) spec.audio = audio.checked;
        for (const file of refs) spec.reference_ids.push((await upload(file)).id);
        if (closed) return;
        const quote = await api("/mini-studio/quote", {method: "POST", body: spec, timeout: 90000});
        if (closed) return;
        if (quote.effective_model !== spec.model || quote.resolution !== spec.resolution ||
            quote.mode !== spec.mode || quote.aspect_ratio !== spec.aspect_ratio) {
          throw new Error("Параметры расчёта изменились. Обнови страницу.");
        }
        // The wallet can change after the form opens. Refresh only this preview
        // from the server's authoritative quote, even if confirmation is canceled.
        const prices = current.prices?.[spec.resolution];
        if (prices) prices[spec.duration || 1] = quote.price;
        if (quote.paid_credits < quote.price) {
          throw new Error("Не хватает " + (quote.price - quote.paid_credits) + " оплаченных кредитов.");
        }
        const summary = [selected().name, spec.resolution, spec.aspect_ratio,
          spec.duration && spec.duration + " с", current.audio?.length && (spec.audio ? "со звуком" : "без звука")];
        if (!(await confirm(summary.filter(Boolean).join(" · ") +
          ". Списать " + quote.price + " оплаченных кредитов?")) || closed) return;
        draft.pending = {...spec, quote_id: quote.quote_id, price: quote.price, client_id: crypto.randomUUID()};
      }
      deliveryChecks = 0;
      draft.order = await api("/mini-studio/generations", {method: "POST", body: draft.pending, timeout: 90000});
      delete draft.pending;
      void onPaid?.();
      clearTimeout(timer);
      await refreshOrder();
    } catch (error) {
      // A server-side 5xx/408 can arrive after the transaction committed. Reuse
      // the exact already-confirmed request; a new UUID could debit a second time.
      if (error.status > 0 && error.status < 500 && error.status !== 408) delete draft.pending;
      if (!closed) info.textContent = (error.message || "Не удалось выполнить запрос.") +
        (draft.pending ? " Проверь историю или повтори отправку того же заказа." : "");
    } finally {
      busy = false;
      if (!closed) paint();
    }
  }
  model.addEventListener("change", () => syncModel());
  mode.addEventListener("change", syncMode);
  for (const control of [resolution, ratio, duration, audio, prompt, files]) control.addEventListener("input", change);
  onClose(() => { closed = true; clearTimeout(timer); });
  api("/mini-studio/models").then(data => {
    if (closed) return;
    models = data.models;
    limits = data.upload_limits;
    if (!models.length) { info.textContent = "Студия временно недоступна."; return; }
    const pending = draft.pending;
    const exact=initialModel && models.find(m=>m.id===initialModel);
    if(initialModel && !exact){info.textContent=lang==="en"?"Selected model is unavailable. No order created.":"Выбранная модель сейчас недоступна. Заказ не создан.";return;}
    if(exact)models=[exact]; // Keep this named form and its pending quote bound to the same model.
    const first = exact || initialKind && models.find(item=>item.modes.some(m=>m.id.endsWith(initialKind)||m.id===initialKind+"-edit"));
    // A named entry has an exact model but no initialKind. Validate its draft against
    // that model directly; the broad category filter applies only to category entries.
    const compatible = exact ? draft.options?.model === exact.id :
      !first || models.some(m => m.id === draft.options?.model &&
        m.modes.some(mode => mode.id.endsWith(initialKind) || mode.id === initialKind + "-edit"));
    const saved = pending || (compatible ? draft.options : null);
    options(model, models.map(item => item.id), exact?.id || saved?.model || first?.id, id => models.find(item => item.id === id).name);
    draft.pending = null;
    syncModel(saved?.mode);
    if(!pending && saved && saved.model===model.value && saved.mode===mode.value){
      const current=rule();
      if(current.resolutions.includes(saved.resolution))resolution.value=saved.resolution;
      if(current.aspect_ratios.includes(saved.aspect_ratio))ratio.value=saved.aspect_ratio;
      if(current.durations.includes(Number(saved.duration)))duration.value=saved.duration;
      if(current.audio?.includes(saved.audio))audio.checked=saved.audio;
      change();
    }
    if (pending && pending.model === model.value && pending.mode === mode.value) {
      draft.pending = pending;
      resolution.value = pending.resolution;
      ratio.value = pending.aspect_ratio;
      if (pending.duration) duration.value = String(pending.duration);
      const fixedSound = model.value==="kling-4.5-preview" && rule()?.audio?.length===1 && rule().audio[0]===true;
      audio.checked = fixedSound ? true : pending.audio ?? false;
      if(fixedSound && pending.audio===false)
        info.textContent = lang==="en" ? "Previous silent request: retry checks that exact request only. New clips include native sound."
          : "Старый запрос без звука: повтор проверяет именно его. Новые ролики создаются со звуком модели.";
      paint();
    }
    form.hidden = false;
    void refreshOrder();
  }).catch(error => { if (!closed) info.textContent = error.message || "Не удалось открыть студию."; });
  return panel;
};
