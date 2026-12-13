/* A secret is held only by its one-time read-only field, never storage, a toast or a URL. */
window.openStudioKeys = function ({api, base, h, section, row, confirm, toast, cleanup}) {
  const root = h("div", {class: "studio-keys"});
  const endpoint = "/developer/keys";
  const hint = text => h("p", {class: "hint"}, text);
  const button = (text, click, primary = false) => h("button", {
    class: primary ? "act primary" : "act", type: "button", onclick: click
  }, text);
  const actions = (...buttons) => h("div", {class: "acts"}, buttons);
  let live = true, busy = false, data, secretField;
  function forget() {
    if (secretField) secretField.value = "";
    secretField = null;
  }
  function dispose() {
    live = false;
    forget();
    root.replaceChildren();
    window.removeEventListener("pagehide", dispose);
  }
  cleanup(dispose);
  window.addEventListener("pagehide", dispose);

  async function copy(field) {
    try {
      await navigator.clipboard.writeText(field.value);
      toast("Скопировано");
    } catch {
      field.focus();
      field.select();
      field.setSelectionRange(0, field.value.length);
      toast("Выделено. Нажми «Копировать»");
    }
  }
  function field(text, label, rows) {
    const area = h("textarea", {readonly: true, rows, "aria-label": label, spellcheck: "false",
      autocomplete: "off", autocapitalize: "none", style: "font:14px/1.5 monospace;overflow-wrap:anywhere;resize:none;user-select:text;-webkit-user-select:text"});
    area.value = text;
    return area;
  }
  function header() {
    return h("div", {class: "top"}, h("h1", null, "API-ключи"));
  }
  function showOnce(result) {
    secretField = field(result.key, "Новый API-ключ", 3);
    root.replaceChildren(header(), section("Ключ создан", [
      hint("Сохрани его сейчас. После закрытия увидеть ключ целиком больше нельзя."),
      secretField, actions(button("Скопировать ключ", () => copy(secretField), true)),
      hint("Ключ позволяет тратить твой баланс и получать твои результаты. Не отправляй его в чат."),
      actions(button("Я сохранил ключ", () => { forget(); load(); }))
    ]));
    window.scrollTo(0, 0);
  }
  function draw() {
    const name = h("input", {type:"text", maxlength:60, placeholder:"Например, Продюсер", "aria-label":"Название ключа"});
    const create = button("Создать ключ", () => {
      if (!name.value.trim()) { name.focus(); return; }
      request(endpoint, {method:"POST", body:{name:name.value.trim()}});
    }, true);
    create.disabled = true;
    name.addEventListener("input", () => { create.disabled = !name.value.trim(); });
    const blocks = [header(), section("ReelseeX API", [
      row("Общий баланс", "Из них на генерацию " + data.generation_credits + " кр.", data.credits + " кр."),
      hint("Видео, аниме, замена героя, монтаж и цветокоррекция. Стоимость и баланс такие же, как в приложении."),
      hint("Все ключи работают с твоими проектами и результатами. Оплата и управление аккаунтом закрыты.")
    ])];
    if (data.keys.length < data.limit) {
      blocks.push(section("Новый ключ", [name, actions(create)]));
    } else blocks.push(section(null, hint("Достигнут лимит. Отзови один из ключей, чтобы создать новый.")));
    blocks.push(section("Активные · " + data.keys.length + " из " + data.limit,
      data.keys.length ? data.keys.map(k => {
        const path = endpoint + "/" + k.id;
        const rotate = button("Перевыпустить", async () => {
          if (await confirm("Заменить ключ «" + k.name + "»? Старый перестанет работать сразу.")) request(path + "/rotate", {method:"POST"});
        });
        const revoke = button("Отозвать", async () => {
          if (await confirm("Отозвать «" + k.name + "»? Новые запросы по этому ключу станут недоступны.")) request(path, {method:"DELETE"});
        });
        return h("div", {style:"overflow-wrap:anywhere;padding:8px 0"}, [
          h("strong", null, k.name), h("div", null, h("code", null, k.prefix + "…")),
          hint(k.last_used_at ? "Последний запрос · " + new Date(k.last_used_at).toLocaleString("ru-RU") : "Ещё не использован"),
          actions(rotate, revoke)
        ]);
      }) : hint("Пока нет ключей.")));
    const address = field(base(), "Адрес API", 2);
    const example = field('curl "' + base() + '/v1/balance" -H "Authorization: Bearer $REELSEEX_API_KEY"', "Проверка ключа", 4);
    blocks.push(section("Подключение", [address, actions(button("Скопировать адрес", () => copy(address))),
      hint("Сохрани ключ в переменной REELSEEX_API_KEY. Эта команда проверит баланс без списания."),
      example, actions(button("Скопировать пример", () => copy(example))),
      h("a", {href:"./studio-api.html", target:"_blank", rel:"noopener noreferrer", class:"lnk"}, "Инструкция и примеры запросов")
    ]));
    root.replaceChildren(...blocks);
  }
  async function request(path, options) {
    if (!live || busy) return;
    busy = true;
    root.replaceChildren(header(), section(null, hint(options ? "Сохраняю…" : "Загружаю…")));
    try {
      const result = await api(path, {...options, timeout:16000});
      if (!live) return;
      if (result.key) { showOnce(result); return; }
      data = options ? await api(endpoint) : result;
      if (live) draw();
    } catch (e) {
      if (live) root.replaceChildren(header(), section("Проверь список ключей", [
        hint(e.message || "Не удалось получить ответ."),
        options && hint("Если ключ создался, но ты его не увидел, перевыпусти его."),
        actions(button("Обновить список", load))
      ]));
    } finally { busy = false; }
  }
  function load() { request(endpoint); }
  load();
  return root;
};
