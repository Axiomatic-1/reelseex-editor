"use strict";

window.openAnimePanel = function ({h, api, demo, confirm, onClose, draft = {}, topUp}) {
  const panel = h("div", {class: "anime-panel"});
  const catalogPath = "/anime/catalog", ordersPath = "/anime/orders";
  const labels = {queued: "В очереди", running: "Генерируется", done: "Ролик отправлен в бот", error: "Не удалось"};
  let catalog, paid, orders = [], style = draft.style || "retro", seconds = draft.seconds || 6;
  let timer, closed = false, busy = false, pending = draft.pending, status, deliveryChecks = 0;

  const prompt = h("textarea", {id: "anime-prompt", rows: 4, placeholder: "Кто в кадре, что происходит и что говорят герои"});
  prompt.value = draft.prompt || "";
  const replenish = h("button", {class:"act primary", hidden:true, onclick: () => {
    Object.assign(draft, {prompt:prompt.value, style, seconds});
    topUp();
  }}, ["Проверить баланс"]);
  const prices = h("div", {class: "anime-prices", role: "group", "aria-label": "Длительность и цена"});
  const styles = h("div", {class: "color-grid", role: "group", "aria-label": "Стиль"});
  const balance = h("p", {class: "anime-note"});
  const launch = h("button", {class: "act primary", onclick: submit}, ["Создать ролик"]);
  const info = h("p", {role: "status", class: "anime-note"});
  const history = h("div");
  const previewTitle = h("h2", {id: "anime-preview-title"});
  const previewImage = h("img");
  const previewDescription = h("p", {class: "anime-note"});
  const preview = h("dialog", {class: "anime-preview", "aria-labelledby": previewTitle.id}, [
    previewTitle, previewImage, previewDescription,
    h("button", {type: "button", class: "act primary", autofocus: true, onclick: () => preview.close()}, ["Продолжить"]),
  ]);
  preview.addEventListener("close", () => {
    if (!closed) document.getElementById("anime-style-" + style)?.focus({preventScroll: true});
  });

  function showStyle(item, imageUrl) {
    style = item.id;
    previewTitle.textContent = item.title;
    previewImage.src = imageUrl;
    previewImage.alt = "Пример стиля «" + item.title + "»";
    previewDescription.textContent = item.description;
    paint();
    preview.showModal();
  }

  function paint(controls = true) {
    if (closed) return;
    if (catalog && controls) {
      styles.replaceChildren(...catalog.styles.map((item) => {
        const imageUrl = "./assets/anime/" + item.id + ".jpg?v=2";
        return h("button", {
          id: "anime-style-" + item.id, class: "color-look", "aria-pressed": String(style === item.id),
          "aria-haspopup": "dialog", disabled: busy, onclick: () => showStyle(item, imageUrl),
        }, [h("img", {src: imageUrl, alt: ""}), h("strong", null, [item.title]),
          h("small", null, [item.description])]);
      }));
      prices.replaceChildren(...catalog.prices.map((tier) => h("button", {
        "aria-pressed": String(seconds === tier.seconds), disabled: busy,
        onclick: () => {
          seconds = tier.seconds; paint();
          prices.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
        },
      }, [tier.seconds + " с · " + tier.credits + " кр."])));
    }
    const cost = catalog?.prices.find((tier) => tier.seconds === seconds)?.credits;
    const active = orders.some((order) => order.status === "queued" || order.status === "running");
    const canRetry = !!pending && prompt.value.trim() === pending.prompt && style === pending.style && seconds === pending.duration;
    launch.textContent = busy ? "Отправляю…" : canRetry ? "Повторить отправку · " + pending.price + " кр." :
      cost ? "Создать за " + cost + " кр." : "Создать ролик";
    const low = catalog?.available && !active && paid < cost && !canRetry;
    launch.hidden = Boolean(low);
    replenish.hidden = !low || !topUp;
    replenish.disabled = busy;
    const count = Array.from(prompt.value.trim()).length;
    const max = catalog?.prompt_max ?? 50000;
    const providerMax = catalog?.styles.find(item => item.id === style)?.provider_prompt_max ?? max;
    const tooLong = count > max || count > providerMax;
    launch.disabled = busy || !catalog?.available || active || low || count < 8 || tooLong;
    prompt.disabled = busy;
    balance.textContent = paid === undefined ? "" : "Оплаченных кредитов: " + paid;
    info.textContent = status || (catalog && !catalog.available ? "Генерация временно недоступна." :
      active ? "Заказ принят. Статус обновится здесь." :
      tooLong ? (count > max ? "Лимит Studio — " + max.toLocaleString("ru-RU") :
        "Happy Wan с выбранным стилем принимает до " + providerMax.toLocaleString("ru-RU")) +
        " символов. Текст сохранён в поле." :
      low ? "Не хватает " + (cost - paid) + " кр. После пополнения вернись в «Генерацию». Описание сохранится в приложении." :
      catalog && prompt.value.trim().length < 8 ? "Добавь описание от 8 символов." : "");
    history.replaceChildren();
    if (orders.length) {
      history.append(h("h2", null, ["Мои ролики"]), ...orders.map((order) => h("p", {class: "anime-note"},
        ["#" + order.id + " · " + order.seconds + " с · " + (order.error ||
          (order.status === "done" && order.delivery !== "document" ?
            order.delivery === "sending" ? "Оригинал готов; передаём его в Telegram" :
              "Файл в истории Студии; отправка оригинала в Telegram не подтверждена" : labels[order.status] || order.status)),
          order.history_url ? h("a", {href:order.history_url, target:"_blank", rel:"noopener noreferrer"}, [" Скачать"]) : ""])));
    }
  }

  async function refresh() {
    clearTimeout(timer);
    try {
      const tasks = [api(ordersPath)];
      if (!catalog) tasks.push(api(catalogPath));
      const [data, options] = await Promise.all(tasks);
      if (closed) return;
      if (options) catalog = options;
      orders = data.orders;
      paid = data.paid_credits;
    } catch (error) {
      if (!catalog) status = "Не удалось загрузить аниме. Повторяем подключение.";
      if (!closed) timer = setTimeout(refresh, 8000);
      paint();
      return;
    }
    if (status === "Не удалось загрузить аниме. Повторяем подключение.") status = "";
    paint();
    if (orders.some((order) => order.status === "queued" || order.status === "running") ||
        (orders.some((order) => order.delivery === "sending") && deliveryChecks++ < 20))
      timer = setTimeout(refresh, 6000);
  }

  async function submit() {
    if (busy || launch.disabled) return;
    const scene = prompt.value.trim();
    const cost = catalog.prices.find((tier) => tier.seconds === seconds).credits;
    const title = catalog.styles.find((item) => item.id === style).title;
    busy = true;
    paint();
    try {
      const sameRequest = pending && pending.prompt === scene && pending.style === style && pending.duration === seconds;
      if (!sameRequest) {
        const warning = pending ? "Проверь историю предыдущего заказа: его ответ потерян. Новый заказ может потребовать отдельного списания. " : "";
        if (!(await confirm(warning + title + " · " + seconds + " с. Списать " + cost + " оплаченных кредитов?")) || closed) return;
        pending = {prompt: scene, style, duration: seconds, price: cost, client_id: crypto.randomUUID()};
      }
      // Preserve the approved identifier when the card is closed and reopened.
      Object.assign(draft, {prompt:scene, style, seconds, pending});
      deliveryChecks = 0;
      const order = await api(ordersPath, {method: "POST", body: pending, timeout: 16000});
      pending = null;
      delete draft.pending;
      delete draft.prompt; delete draft.style; delete draft.seconds;
      orders = [order, ...orders.filter((item) => item.id !== order.id)];
      status = order.error || "";
      await refresh();
    } catch (error) {
      if (error.status > 0 && error.status < 500 && error.status !== 408) {
        pending = null;
        delete draft.pending;
      }
      status = (error.message || "Не удалось запустить генерацию.") +
        (pending ? " Проверь историю или повтори отправку того же заказа." : "");
    } finally {
      busy = false;
      paint();
    }
  }

  panel.append(h("h1", null, ["Аниме по описанию"]),
    h("p", {class: "anime-note"}, [demo ? "Генерация доступна в Telegram." : "Вертикальный ролик 9:16 со звуком. Готовое видео придёт в бот."]));
  if (demo) return panel;
  panel.append(styles, preview, h("label", {for: "anime-prompt"}, ["Сцена и реплики · 8–50 000 символов в Studio"]), prompt, prices, balance, info, launch, replenish, history);
  prompt.addEventListener("input", () => { status = ""; paint(false); });
  onClose(() => {
    closed = true;
    if (preview.open) preview.close();
    clearTimeout(timer);
  });
  paint();
  void refresh();
  return panel;
};
