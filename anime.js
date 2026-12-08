"use strict";

window.openAnimePanel = function ({h, api, demo, confirm, onClose}) {
  const panel = h("div", {class: "anime-panel"});
  const catalogPath = "/anime/catalog", ordersPath = "/anime/orders";
  const labels = {queued: "В очереди", running: "Генерируется", done: "Ролик отправлен в бот", error: "Не удалось"};
  let catalog, paid, orders = [], style = "retro", seconds = 6;
  let timer, closed = false, busy = false, pending, status;

  const prompt = h("textarea", {id: "anime-prompt", rows: 4, maxlength: 2000, placeholder: "Кто в кадре, что происходит и что говорят герои"});
  const prices = h("div", {class: "anime-prices", role: "group", "aria-label": "Длительность и цена"});
  const styles = h("div", {class: "color-grid", role: "group", "aria-label": "Стиль"});
  const balance = h("p", {class: "anime-note"});
  const launch = h("button", {class: "act primary", onclick: submit}, ["Создать ролик"]);
  const info = h("p", {role: "status", class: "anime-note"});
  const history = h("div");

  function paint() {
    if (closed) return;
    if (catalog) {
      styles.replaceChildren(...catalog.styles.map((item) => h("button", {
        class: "color-look", "aria-pressed": String(style === item.id), disabled: busy,
        onclick: () => { style = item.id; paint(); },
      }, [h("img", {src: "./assets/anime/" + item.id + ".jpg", alt: ""}),
        h("strong", null, [item.title]), h("small", null, [item.description])])));
      prices.replaceChildren(...catalog.prices.map((tier) => h("button", {
        "aria-pressed": String(seconds === tier.seconds), disabled: busy,
        onclick: () => { seconds = tier.seconds; paint(); },
      }, [tier.seconds + " с · " + tier.credits + " кр."])));
    }
    const cost = catalog?.prices.find((tier) => tier.seconds === seconds)?.credits;
    const active = orders.some((order) => order.status === "queued" || order.status === "running");
    launch.textContent = busy ? "Отправляю…" : cost ? "Создать за " + cost + " кр." : "Создать ролик";
    const canRetry = !!pending && prompt.value.trim() === pending.prompt && style === pending.style && seconds === pending.duration;
    launch.disabled = busy || !catalog?.available || active || (paid < cost && !canRetry) || prompt.value.trim().length < 8;
    prompt.disabled = busy;
    balance.textContent = paid === undefined ? "" : "Оплаченных кредитов: " + paid;
    info.textContent = status || (catalog && !catalog.available ? "Генерация временно недоступна." :
      paid < cost && !canRetry ? "Для этой длительности нужно больше оплаченных кредитов." : "");
    history.replaceChildren();
    if (orders.length) {
      history.append(h("h2", null, ["Мои ролики"]), ...orders.map((order) => h("p", {class: "anime-note"},
        ["#" + order.id + " · " + order.seconds + " с · " + (order.error || labels[order.status] || order.status)])));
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
    if (orders.some((order) => order.status === "queued" || order.status === "running")) timer = setTimeout(refresh, 6000);
  }

  async function submit() {
    if (busy || launch.disabled) return;
    const scene = prompt.value.trim();
    const cost = catalog.prices.find((tier) => tier.seconds === seconds).credits;
    const title = catalog.styles.find((item) => item.id === style).title;
    busy = true;
    paint();
    try {
      if (!(await confirm(title + " · " + seconds + " с. Списать " + cost + " оплаченных кредитов?")) || closed) return;
      if (!pending || pending.prompt !== scene || pending.style !== style || pending.duration !== seconds || pending.price !== cost) {
        pending = {prompt: scene, style, duration: seconds, price: cost, client_id: crypto.randomUUID()};
      }
      const order = await api(ordersPath, {method: "POST", body: pending, timeout: 16000});
      pending = null;
      orders = [order, ...orders.filter((item) => item.id !== order.id)];
      status = order.error || "";
      await refresh();
    } catch (error) {
      status = error.message || "Не удалось запустить генерацию.";
      if (error.status) pending = null;
    } finally {
      busy = false;
      paint();
    }
  }

  panel.append(h("h1", null, ["Аниме по описанию"]),
    h("p", {class: "anime-note"}, [demo ? "Генерация доступна в Telegram." : "Вертикальный ролик 9:16 со звуком. Готовое видео придёт в бот."]));
  if (demo) return panel;
  panel.append(styles, h("label", {for: "anime-prompt"}, ["Сцена и реплики"]), prompt, prices, balance, launch, info, history);
  prompt.addEventListener("input", paint);
  onClose(() => { closed = true; clearTimeout(timer); });
  paint();
  void refresh();
  return panel;
};
