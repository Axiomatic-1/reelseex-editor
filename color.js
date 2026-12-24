(() => {
  const looks = [
    ["night", "Ночной экшен", "Бирюзовые тени · в духе John Wick"],
    ["desert", "Песок и солнце", "Охра и приглушённый цвет · в духе «Дюны»"],
    ["neon", "Неоновый нуар", "Пурпур и синий · в духе Blade Runner"],
    ["retro", "Тёплая ретродрама", "Янтарный свет · в духе «Отеля „Гранд Будапешт“»"],
  ];

  function canvasFor(media, width, height, limit) {
    const scale = Math.min(1, limit / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d").drawImage(media, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function imagePalette(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = canvasFor(image, image.naturalWidth, image.naturalHeight, 100);
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = [];
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 128) continue;
        const [r, g, b] = pixels.subarray(i, i + 3);
        colors.push([r, g, b, .2126 * r + .7152 * g + .0722 * b]);
      }
      if (!colors.length) throw new Error("На фото нет видимых пикселей.");
      colors.sort((a, b) => a[3] - b[3]);
      return [[.12, .43], [.58, .92]].flatMap(([lo, hi]) => {
        const batch = colors.slice(Math.floor(lo * colors.length),
          Math.max(1, Math.ceil(hi * colors.length)));
        return [0, 1, 2].map(c => Math.round(batch.reduce((sum, pixel) => sum + pixel[c], 0) / batch.length));
      }).join(",");
    } finally { URL.revokeObjectURL(url); }
  }

  window.openColorPanel = ({h, send, demo, onClose, price=0, onPaid}) => {
    let look = looks[0][0], palette, frame, video, videoURL, beforeURL, afterURL, resultURL, controller;
    let busy = false, disposed = false, exportId=null;
    const status = h("p", {class: "muted", role: "status"});
    const before = h("img", {alt: "До обработки"});
    const after = h("img", {class: "color-after", alt: "После обработки"});
    const comparison = h("div", {class: "color-comparison", hidden: true}, [before, after,
      h("span", {class: "color-before-tag"}, ["До"]), h("span", {class: "color-after-tag"}, ["После"])]);
    const split = h("input", {type: "range", min: 0, max: 100, value: 50, hidden: true,
      "aria-label": "Граница сравнения", oninput: e => comparison.style.setProperty("--split", e.target.value + "%")});
    const result = h("div", {class: "color-result"});
    const videoInput = h("input", {type: "file", accept: ".mp4,.mov,.m4v,video/mp4,video/quicktime", onchange: loadVideo});
    const refInput = h("input", {type: "file", accept: "image/jpeg,image/png,image/webp", onchange: loadReference});
    const strength = h("input", {type: "range", min: 0, max: 100, value: 80, oninput: () => {
      strengthText.textContent = strength.value + "%";
      invalidate();
    }});
    const strengthText = h("span", null, ["80%"]);
    const preview = h("button", {class: "btn secondary", onclick: () => process("preview")}, ["Показать до / после"]);
    const exportButton = h("button", {class: "btn primary", onclick: () => process("export")}, [price ? "MP4 в чат · " + price + " кр." : "Отправить MP4 в чат"]);
    const cards = looks.map(([id, name, subtitle]) => h("button", {
      type: "button", class: "color-look", "aria-pressed": String(id === look),
      onclick: () => { look = id; invalidate(); sync(); },
    }, [h("img", {src: "./assets/color/" + id + ".jpg", alt: ""}),
      h("strong", null, [name]), h("small", null, [subtitle])]));

    function sync() {
      cards.forEach((card, i) => {
        card.disabled = busy;
        card.setAttribute("aria-pressed", String(looks[i][0] === look));
      });
      const ready = frame && (look !== "reference" || palette);
      preview.disabled = exportButton.disabled = !ready || busy || demo;
      videoInput.disabled = refInput.disabled = strength.disabled = busy || demo;
    }
    function invalidate() {
      exportId=null;
      if (afterURL) URL.revokeObjectURL(afterURL);
      if (resultURL) URL.revokeObjectURL(resultURL);
      afterURL = resultURL = null;
      after.removeAttribute("src");
      after.hidden = split.hidden = true;
      comparison.classList.add("single");
      result.replaceChildren();
      status.textContent = "";
    }
    function loadVideo() {
      invalidate();
      frame = video = null;
      if (videoURL) URL.revokeObjectURL(videoURL);
      if (beforeURL) URL.revokeObjectURL(beforeURL);
      comparison.hidden = true;
      const file = videoInput.files[0];
      if (!file) return sync();
      if (file.size > 40 * 1024 ** 2) {
        status.textContent = "Видео должно весить до 40 МБ.";
        return sync();
      }
      videoURL = URL.createObjectURL(file);
      const input = document.createElement("video");
      input.preload = "auto";
      input.muted = true;
      input.playsInline = true;
      input.addEventListener("error", () => {
        if (videoInput.files[0] === file) status.textContent = "Не удалось открыть видео. Попробуй MP4.";
      }, {once: true});
      input.addEventListener("loadeddata", () => {
        if (disposed || videoInput.files[0] !== file) return;
        if (!Number.isFinite(input.duration) || input.duration > 45) {
          status.textContent = "Обрежь видео до 45 секунд.";
          return;
        }
        const snap = () => canvasFor(input, input.videoWidth, input.videoHeight, 720).toBlob(blob => {
          if (disposed || videoInput.files[0] !== file || !blob) return;
          video = file;
          frame = blob;
          beforeURL = URL.createObjectURL(blob);
          before.src = beforeURL;
          comparison.hidden = false;
          status.textContent = "Выбери цвет и сделай предпросмотр.";
          sync();
        }, "image/jpeg", .91);
        if (input.duration > 2) {
          input.addEventListener("seeked", snap, {once: true});
          input.currentTime = Math.min(2, input.duration / 3);
        } else snap();
      }, {once: true});
      status.textContent = "Открываю видео…";
      input.src = videoURL;
      input.load();
      sync();
    }
    async function loadReference() {
      const file = refInput.files[0];
      if (!file) return;
      invalidate();
      palette = null; look = "reference"; sync();
      if (file.size > 10 * 1024 ** 2) {
        status.textContent = "Фото должно весить до 10 МБ.";
        return;
      }
      busy = true;
      sync();
      try {
        palette = await imagePalette(file);
        if (disposed) return;
        look = "reference";
        invalidate();
        status.textContent = frame ? "Выбран свой референс." : "Референс выбран. Добавь видео для обработки.";
      } catch {
        status.textContent = "Не удалось открыть референс. Попробуй JPEG или PNG.";
      } finally { busy = false; sync(); }
    }
    async function process(mode) {
      if (busy || !frame || demo) return;
      busy = true;
      sync();
      status.textContent = mode === "preview" ? "Считаю цвет…" : "Обрабатываю видео. Оставь экран открытым.";
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 125000);
      try {
        const query = new URLSearchParams({look, strength: strength.value});
        if (look === "reference") query.set("palette", palette);
        if (mode === "export") {
          exportId ||= crypto.randomUUID();
          query.set("client_id", exportId);
          query.set("to_chat","true");
          if (price) query.set("price", price);
        }
        const response = await send((mode === "preview" ? "/color/preview" : "/color/export") + "?" + query, mode === "preview" ? frame : video, controller.signal);
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.message || "Обработка не завершилась. Попробуй ещё раз.");
        }
        const blob = await response.blob();
        if (mode === "export" && price) onPaid?.();
        if (disposed) return;
        if (mode === "preview") {
          if (afterURL) URL.revokeObjectURL(afterURL);
          afterURL = URL.createObjectURL(blob);
          after.src = afterURL;
          after.hidden = split.hidden = false;
          comparison.classList.remove("single");
          status.textContent = "Проведи ползунок, чтобы сравнить кадры.";
        } else {
          if (resultURL) URL.revokeObjectURL(resultURL);
          resultURL = URL.createObjectURL(blob);
          const shareFile = new File([blob], "reelseex-color.mp4", {type: "video/mp4"});
          const share = navigator.canShare?.({files: [shareFile]}) ? h("button",
            {class: "btn secondary", onclick: () => navigator.share({files: [shareFile]}).catch(() => {})}, ["Поделиться"]) : null;
          result.replaceChildren(h("video", {src: resultURL, controls: true, playsinline: true, preload: "metadata"}),
            h("a", {class: "btn primary", href: resultURL, download: "reelseex-color.mp4"}, ["Скачать MP4"]));
          if (share) result.appendChild(share);
          const delivery = response.headers.get("X-Reelseex-Chat-Delivery");
          status.textContent = delivery === "sent" ? "Исходный MP4 отправлен в твой чат с ботом." :
            delivery === "rejected" ? "Telegram не принял файл. Скачай оригинал здесь или повтори отправку." :
            "Отправка в чат не подтверждена. Скачай оригинал здесь.";
        }
      } catch (error) {
        if (!disposed) status.textContent = error.name === "AbortError" ? "Обработка прервалась." : error.message;
      } finally { clearTimeout(timeout); busy = false; sync(); }
    }

    comparison.classList.add("single");
    onClose(() => {
      disposed = true;
      controller?.abort();
      for (const url of [videoURL, beforeURL, afterURL, resultURL]) if (url) URL.revokeObjectURL(url);
    });
    sync();
    return h("section", {class: "color-panel"}, [
      h("h1", null, ["Цвет по референсу"]),
      demo ? h("p", {class:"hint"}, ["Здесь можно посмотреть стили. Загрузка видео и сохранение MP4 доступны в Telegram."]) : null,
      h("label", {class: "color-upload"}, ["Выбрать видео", videoInput, h("small", null, ["MP4 или MOV · до 45 с и 40 МБ"])]),
      h("div", {class: "color-grid", "aria-label": "Кинонаборы"}, cards),
      h("label", {class: "color-upload"}, ["Свой кадр", refInput]),
      comparison, split,
      h("label", {class: "color-strength"}, ["Сила эффекта", strengthText, strength]),
      h("div", {class: "color-actions"}, [preview, exportButton]),
      status, result,
    ]);
  };
})();
