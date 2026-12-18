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
  panel.append(node("h2", "Инструменты для своих файлов"));
  if (!catalog.length) {
    panel.append(node("p", "Инструменты пока недоступны."));
  }
  const form = node("fieldset");
  const toolSelect = node("select");
  for (const tool of catalog) {
    const option = node("option", tool.name);
    option.value = tool.id;
    option.selected = tool.id === initialTool;
    toolSelect.append(option);
  }
  const toolLabel = node("label", "Инструмент ");
  toolLabel.append(toolSelect);
  const fields = node("div");
  const requirements = node("p");
  const rights = node("input");
  rights.type = "checkbox";
  const rightsLabel = node("label");
  rightsLabel.append(rights, document.createTextNode(
    " У меня есть права на файлы и разрешение изображённых людей на обработку. Согласен передать файлы поставщику для расчёта."
  ));
  const status = node("p");
  status.setAttribute("role", "status");
  const quoteButton = button("Рассчитать цену", calculate);
  const start = button("Подтвердить запуск", confirm, "act primary button");
  start.hidden = true;
  form.append(toolLabel, requirements, fields, rightsLabel, node("p"), quoteButton, start);
  const historyList = node("div");
  if (catalog.length) panel.append(form);
  panel.append(status, node("h3", "Мои заказы"), button("Обновить", history), historyList);

  const formats = {
    image: ["Фото · JPEG, PNG или WebP, до 12 МБ", "image/jpeg,image/png,image/webp", 12],
    video: ["Видео · MP4 H.264, до 40 МБ", "video/mp4,.mp4", 40],
    audio: ["Аудио · MP3, M4A, WAV, FLAC или OGG, до 25 МБ",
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
    requirements.textContent = tool.note + " Длина материала от " + tool.min_seconds + " до " + tool.max_seconds + " с.";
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
    if (!rights.checked) { status.textContent = "Подтверди права и передачу файлов."; return; }
    const files = pickers.map(({input}) => input.files[0]);
    if (files.some((file, i) => !file || file.size > pickers[i].limit * 1024 ** 2)) {
      status.textContent = "Выбери все указанные файлы и проверь их размер.";
      return;
    }
    clearQuote();
    form.disabled = true;
    status.textContent = "Загружаем файлы и проверяем цену…";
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
      status.textContent = "Цена " + quote.price + " кр. Расчёт действует 10 минут.";
      start.textContent = "Запустить за " + quote.price + " кр.";
      start.hidden = !checkoutEnabled;
      if (!checkoutEnabled) status.textContent += " Запуск с сайта пока закрыт.";
    } catch (error) {
      status.textContent = error.message || "Не удалось рассчитать цену.";
    } finally { form.disabled = false; }
  }

  async function confirm() {
    if (!pending || !canOrder()) return;
    form.disabled = true;
    try {
      const order = await request("/orders", {method: "POST", json: pending});
      clearQuote();
      uncertain = false;
      status.textContent = order.error || "Заказ №" + order.id + " принят.";
      onPaid?.();
      await history();
    } catch (error) {
      // A retry uses the same UUID. A fresh quote after an ambiguous response could order twice.
      uncertain = !error.status || error.status >= 500;
      if (!uncertain && error.status !== 402) clearQuote();
      status.textContent = uncertain ? "Ответ потерян. Повтори подтверждение того же заказа или проверь историю."
        : (error.message || "Не удалось запустить заказ.");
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
      const labels = {queued: "в очереди", running: "в обработке", done: "готово", error: "ошибка"};
      const {items} = await request("/history");
      historyList.replaceChildren(...items.map(item => {
        const name = catalog.find(tool => tool.id === item.model)?.name || item.model;
        const row = node("div", null, "card");
        row.append(node("p", "№" + item.id + " · " + name + " · " + (labels[item.status] || item.status)));
        if (item.error) row.append(node("p", item.error));
        if (item.ready) row.append(button("Скачать MP4", async event => {
          const control = event.currentTarget;
          control.disabled = true;
          try { await download(item.id); }
          catch (error) { status.textContent = error.message || "Не удалось скачать видео."; }
          finally { control.disabled = false; }
        }));
        return row;
      }));
      if (!items.length) historyList.append(node("p", "Заказов пока нет."));
    } catch (error) {
      historyList.textContent = error.message || "Не удалось загрузить заказы.";
    }
  }
  if (catalog.length) selectTool();
  void history();
  return panel;
};
