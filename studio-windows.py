"""ReelseeX Studio · Windows, Python 3.10+ with Tk. No external dependencies.

Run with py -3 studio-windows.py. The app reads REELSEEX_URL and REELSEEX_API_KEY
locally. Nothing is submitted for generation without a separate price confirmation.
"""

import json
import os
import queue
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Studio:
    def __init__(self):
        self.base = os.environ.get("REELSEEX_URL", "").strip().rstrip("/")
        self.token = os.environ.get("REELSEEX_API_KEY", "").strip()
        url = urllib.parse.urlsplit(self.base)
        if (
            url.scheme != "https"
            or not url.hostname
            or url.username
            or url.query
            or url.fragment
            or not self.token
        ):
            raise ValueError("Настрой REELSEEX_URL и REELSEEX_API_KEY по инструкции.")
        self.client = urllib.request.build_opener(NoRedirect)

    def call(self, path, body=None, mime=None):
        data = body if mime or body is None else json.dumps(body).encode()
        headers = {"Authorization": "Bearer " + self.token}
        if data is not None:
            headers["Content-Type"] = mime or "application/json"
        request = urllib.request.Request(self.base + path, data=data, headers=headers)
        try:
            with self.client.open(request, timeout=100) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            try:
                message = json.load(error)["message"]
            except (ValueError, TypeError, KeyError):
                message = "Сервер не принял запрос."
            raise RuntimeError(f"{error.code} · {message}") from None
        except (OSError, ValueError):
            raise RuntimeError("Ответ не получен. Проверь подключение.") from None

    def estimate(self, settings, files):
        payload = dict(settings, reference_ids=[])
        for name in files:
            path = Path(name)
            mime = {
                ".png": "image/png",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".webp": "image/webp",
                ".mp4": "video/mp4",
            }.get(path.suffix.lower())
            if not mime or path.stat().st_size > (40 if mime == "video/mp4" else 12) * 1024**2:
                raise ValueError("Поддерживаются JPG, PNG, WebP до 12 МБ и MP4 до 40 МБ.")
            uploaded = self.call("/v1/references", path.read_bytes(), mime)
            payload["reference_ids"].append(uploaded["id"])
        quote = self.call("/v1/generations/quote", payload)
        return dict(
            payload, price=quote["price"], quote_id=quote["quote_id"], client_id=str(uuid.uuid4())
        ), quote

    def check(self, client_id):
        return self.call("/v1/generations/by-client/" + str(uuid.UUID(client_id)))


def route_label(row):
    actual = row.get("effective_model") or row.get("model")
    requested = row.get("requested_model") or actual
    if not actual:
        return ""
    return actual if requested == actual else f"{requested} → {actual}"


def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    root = tk.Tk()
    root.title("ReelseeX · Studio 1.2")
    root.minsize(580, 565)
    try:
        api = Studio()
    except ValueError as e:
        messagebox.showerror("ReelseeX", str(e))
        root.destroy()
        return
    frame = ttk.Frame(root, padding=18)
    frame.pack(fill="both", expand=True)
    frame.columnconfigure(1, weight=1)
    frame.rowconfigure(8, weight=1)
    status = tk.StringVar()
    files = []
    options = {}
    limits = {}
    models = {}
    routes = {}
    results = queue.Queue()
    pending = False

    def run(action, finish, busy):
        nonlocal pending
        if pending:
            return
        pending = True
        status.set(busy)

        def work():
            try:
                results.put((finish, action()))
            except Exception as e:
                results.put(
                    (
                        None,
                        str(e)
                        if isinstance(e, (RuntimeError, ValueError))
                        else "Не удалось выполнить операцию.",
                    )
                )

        threading.Thread(target=work, daemon=True).start()

    def poll():
        nonlocal pending
        try:
            finish, value = results.get_nowait()
        except queue.Empty:
            pass
        else:
            pending = False
            if finish:
                finish(value)
            else:
                status.set(value)
        root.after(100, poll)

    def select(field, values):
        box = options[field]
        box.configure(values=values, state="readonly" if values else "disabled")
        box.set(values[0] if values else "")

    def selected_mode():
        return next(m for m in models[options["model"].get()] if m["id"] == options["mode"].get())

    def mode_changed(*_):
        if not models:
            return
        mode = selected_mode()
        for field in ("resolution", "aspect_ratio", "duration", "style"):
            select(field, mode[field + "s"])
        refs = mode["references"]
        limits.clear()
        limits.update(refs)
        files.clear()
        source.set("Файлы не выбраны")
        info.set(
            routes[options["model"].get()] + "\n"
            + f"Фото {refs['images'][0]}–{refs['images'][1]}   ·   Видео {refs['videos'][0]}–{refs['videos'][1]}"
            + ("   ·   Формат по первому кадру" if mode["match_first_image"] else "")
            + f"\nОписание для модели · до {mode.get('provider_prompt_max', mode.get('prompt_max', 50000))} символов"
        )
        add.configure(state="normal" if refs["images"][1] or refs["videos"][1] else "disabled")

    def model_changed(*_):
        select("mode", [m["id"] for m in models[options["model"].get()]])
        mode_changed()

    def loaded(pair):
        cat, wallet = pair
        models.clear()
        routes.clear()
        routes.update({m["id"]: route_label(m) or m["id"] for m in cat.get("models", [])})
        models.update({m["id"]: m["modes"] for m in cat.get("models", [])})
        if not models:
            for field in options:
                select(field, [])
            status.set("Каталог пока недоступен.")
            return
        select("model", list(models))
        model_changed()
        status.set(f"API {cat['version']} · на генерацию {wallet['generation_credits']} кр.")

    def refresh():
        run(lambda: (api.call("/v1/models"), api.call("/v1/balance")), loaded, "Получаю каталог…")

    def add_files():
        paths = filedialog.askopenfilenames(filetypes=[("Референсы", "*.jpg *.jpeg *.png *.webp *.mp4")])
        if paths:
            files.extend(paths)
            names = ", ".join(Path(f).name for f in files)
            source.set(names if len(names) <= 68 else f"Файлов выбрано · {len(files)}\n{names[:56]}…")

    def show(row):
        status.set(
            f"Заказ {row['id']} · {row['status']} · {route_label(row)} · {row['credits']} кр.\n"
            + (row.get("error") or "Готовый файл придёт в Telegram.")
        )

    def confirm(pair):
        job, quote = pair
        model_label = route_label(quote)
        status.set(f"{model_label} · {job['price']} кр. · доступно {quote['generation_credits']} кр.")
        if (
            any(str(job.get(k, "")) != box.get() for k, box in options.items())
            or job["prompt"] != prompt.get("1.0", "end").strip()
        ):
            status.set("Параметры изменились. Повтори расчёт.")
            return
        if job["price"] > quote["generation_credits"]:
            missing = job["price"] - quote["generation_credits"]
            status.set(f"Не хватает {missing} кр. Пополни баланс в боте и повтори расчёт. Заказ не запущен.")
            return
        label = f"{model_label} · {job['mode']} · {job['aspect_ratio']} · {job['resolution']}"
        if job.get("duration"):
            label += f" · {job['duration']} с"
        if messagebox.askyesno(
            "Подтверждение", f"{label}\n{job['prompt'][:140]}\n\nСписать {job['price']} кр.?", default="no"
        ):
            ticket.set(job["client_id"])
            run(
                lambda: api.call("/v1/generations", job),
                show,
                "Отправляю один раз. При потере ответа нажми «Статус».",
            )

    def estimate():
        if pending or not models:
            return
        params = {k: box.get() for k, box in options.items() if box.get()}
        if "duration" in params:
            params["duration"] = int(params["duration"])
        params["prompt"] = prompt.get("1.0", "end").strip()
        mode = selected_mode()
        limit = mode.get("prompt_max", 50000)
        provider_limit = mode.get("provider_prompt_max_by_style", {}).get(
            params.get("style"), mode.get("provider_prompt_max", limit),
        )
        if not 8 <= len(params["prompt"]) <= limit:
            status.set(f"Добавь от 8 до {limit} символов. Текст сохранён в поле.")
            return
        if len(params["prompt"]) > provider_limit:
            status.set(f"Модель принимает до {provider_limit} символов. Текст сохранён в поле.")
            return
        paths = tuple(files)
        videos = sum(Path(f).suffix.lower() == ".mp4" for f in paths)
        if (
            len(paths) < limits["min_files"]
            or len(paths) > limits["max_files"]
            or not limits["images"][0] <= len(paths) - videos <= limits["images"][1]
            or not limits["videos"][0] <= videos <= limits["videos"][1]
        ):
            status.set("Проверь число и тип файлов для выбранного режима.")
            return

        def checked(pair):
            if tuple(files) != paths:
                status.set("Изменился список файлов. Повтори расчёт.")
                return
            confirm(pair)

        run(lambda: api.estimate(params, paths), checked, "Загрузка и расчёт без списания…")

    def check():
        ident = ticket.get().strip()
        if ident:
            run(lambda: api.check(ident), show, "Проверяю статус…")
        else:
            status.set("Вставь ID запроса. Для нового заказа он появится после подтверждения.")

    ttk.Label(frame, text="ReelseeX Studio", font=("Segoe UI", 15, "bold")).grid(
        row=0, column=0, columnspan=2, sticky="w"
    )
    ttk.Button(frame, text="Обновить каталог", command=refresh).grid(row=0, column=2)
    for i, (name, label) in enumerate(
        (
            ("model", "Модель"),
            ("mode", "Режим"),
            ("aspect_ratio", "Кадр"),
            ("resolution", "Разрешение"),
            ("duration", "Секунды"),
            ("style", "Стиль"),
        ),
        1,
    ):
        ttk.Label(frame, text=label).grid(row=i, column=0, sticky="w", padx=(0, 12))
        box = ttk.Combobox(frame, state="readonly")
        box.grid(row=i, column=1, columnspan=2, sticky="ew", pady=3)
        options[name] = box
    options["model"].bind("<<ComboboxSelected>>", model_changed)
    options["mode"].bind("<<ComboboxSelected>>", mode_changed)
    info = tk.StringVar()
    source = tk.StringVar()
    ticket = tk.StringVar()
    ttk.Label(frame, textvariable=info, wraplength=520).grid(row=7, column=0, columnspan=3, sticky="w", pady=7)
    ttk.Label(frame, text="Описание сцены · до 50 000 символов в Studio").grid(
        row=8, column=0, columnspan=3, sticky="nw"
    )
    prompt = tk.Text(frame, height=6, width=46, wrap="word", undo=True)
    prompt.grid(row=8, column=0, columnspan=3, sticky="nsew", pady=(25, 0))
    add = ttk.Button(frame, text="Добавить файлы", command=add_files, state="disabled")
    add.grid(row=9, column=0, sticky="w", pady=8)
    ttk.Label(frame, textvariable=source, wraplength=275).grid(row=9, column=1)
    ttk.Button(frame, text="Очистить файлы", command=lambda: (files.clear(), source.set("Файлы не выбраны"))).grid(
        row=9, column=2
    )
    ttk.Button(frame, text="Рассчитать цену без списания", command=estimate).grid(
        row=10, column=0, columnspan=3, sticky="ew"
    )
    ttk.Label(frame, text="ID запроса").grid(row=11, column=0, sticky="w")
    ttk.Entry(frame, textvariable=ticket, width=38).grid(row=11, column=1, sticky="ew")
    ttk.Button(frame, text="Статус", command=check).grid(row=11, column=2, pady=8)
    ttk.Label(frame, textvariable=status, wraplength=525).grid(row=12, column=0, columnspan=3, sticky="w")
    refresh()
    poll()
    root.mainloop()


if __name__ == "__main__":
    main()
