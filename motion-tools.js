const motionText = value => globalThis.ReelseexLocale?.t(value) ?? value;
/* Shared own-media checkout for the browser Studio and Telegram Mini App. */
window.openMotionTools = ({catalog, initialTool, request, download, canOrder, onPaid, checkoutEnabled = true}) => {
  function node(tag, label, cls) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (cls) element.className = cls;
    return element;
  }
  function button(label, action, cls = "act outline") {
    const element = node("button", label, cls);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }
  const panel = node("section", null, "card own-media-panel");
  panel.append(node("h2", motionText("Инструменты для своих файлов")));
  if (!catalog.length) {
    panel.append(node("p", motionText("Инструменты пока недоступны.")));
  }
  const form = node("fieldset");
  const toolSelect = node("select");
  for (const tool of catalog) {
    const option = node("option", motionText(tool.name));
    option.value = tool.id;
    option.selected = tool.id === initialTool;
    toolSelect.append(option);
  }
  const toolLabel = node("label", motionText("Инструмент "));
  toolLabel.append(toolSelect);
  const fields = node("div");
  const requirements = node("p");
  const rights = node("input");
  rights.type = "checkbox";
  const rightsLabel = node("label");
  rightsLabel.append(rights, document.createTextNode(
    motionText(" У меня есть права на файлы и разрешение изображённых людей на обработку. Согласен передать файлы поставщику для расчёта.")
  ));
  const status = node("p");
  status.setAttribute("role", "status");
  const quoteButton = button(motionText("Рассчитать цену"), calculate);
  const start = button(motionText("Подтвердить запуск"), confirm, "act primary button");
  start.hidden = true;
  form.append(toolLabel, requirements, fields, rightsLabel, node("p"), quoteButton, start);
  const historyList = node("div");
  if (catalog.length) panel.append(form);
  panel.append(status, node("h3", motionText("Мои заказы")), button(motionText("Обновить"), history), historyList);

  const formats = {
    image: [motionText("Фото · JPEG, PNG или WebP, до 12 МБ"), "image/jpeg,image/png,image/webp", 12],
    video: [motionText("Видео · MP4 H.264, до 40 МБ"), "video/mp4,.mp4", 40],
    audio: [motionText("Аудио · MP3, M4A, WAV, FLAC или OGG, до 25 МБ"),
      "audio/mpeg,audio/mp4,audio/wav,audio/flac,audio/ogg,.mp3,.m4a,.wav,.flac,.ogg", 25],
  };
  const mimeBySuffix = {mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", flac: "audio/flac",
    ogg: "audio/ogg", mp4: "video/mp4", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp"};
  let pickers = [], pending = null, uncertain = false;

  function clearQuote() {
    pending = null;
    start.hidden = true;
    status.textContent = "";
  }
  function selectTool() {
    clearQuote();
    const tool = catalog.find(item => item.id === toolSelect.value);
    const lang=globalThis.ReelseexLocale?.lang || (/^en(?:$|[-_])/i.test(window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || navigator.language)?"en":"ru");
    requirements.textContent = (tool.entry_guide?.[lang] ? tool.entry_guide[lang]+" " : "") + motionText(tool.note) + motionText(" Длина материала от ") + tool.min_seconds + motionText(" до ") + tool.max_seconds + motionText(" с.");
    pickers = tool.sources.map(kind => {
      const [label, accept, limit] = formats[kind];
      const input = node("input");
      input.type = "file";
      input.accept = accept;
      input.addEventListener("change", clearQuote);
      const row = node("label", label);
      row.append(input);
      return {row, input, limit};
    });
    fields.replaceChildren(...pickers.map(({row: label}) => {
      const row = node("p");
      row.append(label);
      return row;
    }));
  }
  toolSelect.addEventListener("change", selectTool);
  rights.addEventListener("change", clearQuote);

  async function calculate() {
    if (!canOrder()) return;
    if (!rights.checked) { status.textContent = motionText("Подтверди права и передачу файлов."); return; }
    const files = pickers.map(({input}) => input.files[0]);
    if (files.some((file, i) => !file || file.size > pickers[i].limit * 1024 ** 2)) {
      status.textContent = motionText("Выбери все указанные файлы и проверь их размер.");
      return;
    }
    clearQuote();
    form.disabled = true;
    status.textContent = motionText("Загружаем файлы и проверяем цену…");
    try {
      const reference_ids = [];
      const model = toolSelect.value;
      for (const file of files) {
        const mime = mimeBySuffix[file.name.split(".").pop().toLowerCase()] || file.type;
        const result = await request("/references/" + encodeURIComponent(model), {
          method: "POST", body: file, headers: {"Content-Type": mime, "X-Media-Rights": "yes"},
        });
        reference_ids.push(result.id);
      }
      const spec = {model, reference_ids, rights: true, client_id: crypto.randomUUID()};
      const quote = await request("/quote", {method: "POST", json: spec});
      pending = {...spec, quote_id: quote.quote_id, price: quote.price, duration: quote.duration};
      status.textContent = motionText("Цена ") + quote.price + motionText(" кр. Расчёт действует 10 минут.");
      start.textContent = motionText("Запустить за ") + quote.price + motionText(" кр.");
      start.hidden = !checkoutEnabled;
      if (!checkoutEnabled) status.textContent += motionText(" Запуск с сайта пока закрыт.");
    } catch (error) {
      status.textContent = motionText(error.message) || motionText("Не удалось рассчитать цену.");
    } finally { form.disabled = false; }
  }

  async function confirm() {
    if (!pending || !canOrder()) return;
    form.disabled = true;
    try {
      const order = await request("/orders", {method: "POST", json: pending});
      clearQuote();
      uncertain = false;
      status.textContent = motionText(order.error) || motionText("Заказ №") + order.id + motionText(" принят.");
      onPaid?.();
      await history();
    } catch (error) {
      // A retry uses the same UUID. A fresh quote after an ambiguous response could order twice.
      uncertain = !error.status || error.status === 408 || error.status >= 500;
      if (!uncertain && error.status !== 402) clearQuote();
      status.textContent = uncertain ? motionText("Ответ потерян. Повтори подтверждение того же заказа или проверь историю.")
        : (motionText(error.message) || motionText("Не удалось запустить заказ."));
    } finally {
      form.disabled = false;
      for (const control of [quoteButton, toolSelect, rights, ...pickers.map(item => item.input)]) {
        control.disabled = uncertain;
      }
    }
  }

  async function history() {
    if (!canOrder(false)) return;
    try {
      const labels = {queued: motionText("в очереди"), running: motionText("в обработке"), done: motionText("готово"), error: motionText("ошибка")};
      const {items} = await request("/history");
      historyList.replaceChildren(...items.map(item => {
        const name = motionText(catalog.find(tool => tool.id === item.model)?.name) || item.model;
        const row = node("div", null, "card");
        row.append(node("p", "№" + item.id + " · " + name + " · " + (labels[item.status] || item.status)));
        if (item.status === "done") row.append(node("small", motionText(item.delivery === "document" ? "Исходный файл отправлен в Telegram" :
          item.delivery === "sending" ? "Передаём оригинал в Telegram" : "Отправка оригинала в Telegram не подтверждена")));
        if (item.error) row.append(node("p", motionText(item.error)));
        if (item.ready) row.append(button(motionText("Скачать MP4"), async event => {
          const control = event.currentTarget;
          control.disabled = true;
          try { await download(item.id); }
          catch (error) { status.textContent = motionText(error.message) || motionText("Не удалось скачать видео."); }
          finally { control.disabled = false; }
        }));
        return row;
      }));
      if (!items.length) historyList.append(node("p", motionText("Заказов пока нет.")));
    } catch (error) {
      historyList.textContent = motionText(error.message) || motionText("Не удалось загрузить заказы.");
    }
  }
  if (catalog.length) selectTool();
  void history();
  return panel;
};
