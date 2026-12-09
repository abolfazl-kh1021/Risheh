from __future__ import annotations

import os
import queue
import threading
import time
import tkinter as tk
from tkinter import messagebox, scrolledtext, ttk
from urllib.parse import urlparse

from desktop_agent import config_store
from desktop_agent.api_client import AgentApiClient
from desktop_agent.image_processor import process_product_image, prepare_3d_input_image
from desktop_agent.image_to_3d import StableFast3DClient

APP_TITLE = "استودیوی تصاویر ریشه"
POLL_SECONDS = 5
HEARTBEAT_SECONDS = 60


class RishehImageStudioApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title(APP_TITLE)
        self.root.geometry("900x690")
        self.root.minsize(760, 580)

        self.events: queue.Queue[tuple[str, str]] = queue.Queue()
        self.stop_event = threading.Event()
        self.pause_event = threading.Event()
        self.worker_thread: threading.Thread | None = None
        self.agent_id = ""
        self.selected_model = "u2net"
        self.closing = False

        stored = config_store.load_config()
        self.agent_id = str(stored.get("agent_id") or "")
        self.api_url_var = tk.StringVar(value=str(stored.get("api_base_url") or ""))
        self.token_var = tk.StringVar(value=config_store.load_agent_token())
        self.hf_token_var = tk.StringVar(value=config_store.load_hf_token())
        self.vercel_bypass_var = tk.StringVar(value=config_store.load_vercel_bypass_token())
        self.model_var = tk.StringVar(value="u2net")
        self.status_var = tk.StringVar(value="برنامه آماده اتصال است.")
        self.queue_var = tk.StringVar(value="صف: —")
        self.pause_button_var = tk.StringVar(value="مکث")
        self._build_ui()
        self._drain_events()
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

    def _build_ui(self) -> None:
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure("Title.TLabel", font=("Segoe UI", 17, "bold"))
        style.configure("Section.TLabelframe.Label", font=("Segoe UI", 10, "bold"))
        style.configure("Primary.TButton", font=("Segoe UI", 10, "bold"), padding=8)

        outer = ttk.Frame(self.root, padding=18)
        outer.pack(fill="both", expand=True)

        header = ttk.Frame(outer)
        header.pack(fill="x", pady=(0, 12))
        ttk.Label(header, text=APP_TITLE, style="Title.TLabel").pack(anchor="e")
        ttk.Label(
            header,
            text="حذف پس‌زمینه روی CPU و تولید مدل سه‌بعدی با Stable Fast 3D؛ بدون GPU محلی یا اشتراک پولی",
        ).pack(anchor="e", pady=(5, 0))

        settings = ttk.LabelFrame(outer, text="اتصال امن به سایت ریشه", style="Section.TLabelframe", padding=12)
        settings.pack(fill="x", pady=(0, 12))
        settings.columnconfigure(1, weight=1)

        ttk.Label(settings, text="آدرس سایت Vercel").grid(row=0, column=0, sticky="e", padx=6, pady=5)
        ttk.Entry(settings, textvariable=self.api_url_var, justify="left").grid(row=0, column=1, sticky="ew", padx=6, pady=5)
        ttk.Label(settings, text="توکن برنامه محلی").grid(row=1, column=0, sticky="e", padx=6, pady=5)
        ttk.Entry(settings, textvariable=self.token_var, show="•", justify="left").grid(row=1, column=1, sticky="ew", padx=6, pady=5)

        ttk.Label(settings, text="توکن دسترسی Preview در Vercel (اختیاری)").grid(row=2, column=0, sticky="e", padx=6, pady=5)
        ttk.Entry(settings, textvariable=self.vercel_bypass_var, show="•", justify="left").grid(row=2, column=1, sticky="ew", padx=6, pady=5)
        ttk.Label(settings, text="توکن رایگان Hugging Face (اختیاری)").grid(row=3, column=0, sticky="e", padx=6, pady=5)
        ttk.Entry(settings, textvariable=self.hf_token_var, show="•", justify="left").grid(row=3, column=1, sticky="ew", padx=6, pady=5)
        ttk.Label(settings, text="مدل حذف پس‌زمینه").grid(row=4, column=0, sticky="e", padx=6, pady=5)
        model_box = ttk.Combobox(
            settings,
            textvariable=self.model_var,
            values=("u2net", "u2netp"),
            state="readonly",
            width=18,
        )
        model_box.grid(row=4, column=1, sticky="w", padx=6, pady=5)

        settings_actions = ttk.Frame(settings)
        settings_actions.grid(row=5, column=0, columnspan=2, sticky="e", pady=(8, 0))
        ttk.Button(settings_actions, text="ذخیره تنظیمات", command=self.save_settings).pack(side="right", padx=4)
        ttk.Button(settings_actions, text="آزمایش اتصال", command=self.test_connection).pack(side="right", padx=4)

        controls = ttk.LabelFrame(outer, text="کنترل پردازش", style="Section.TLabelframe", padding=12)
        controls.pack(fill="x", pady=(0, 12))
        ttk.Label(controls, textvariable=self.status_var, font=("Segoe UI", 10, "bold")).pack(anchor="e", pady=(0, 8))
        buttons = ttk.Frame(controls)
        buttons.pack(fill="x")
        ttk.Button(buttons, text="شروع پردازش", style="Primary.TButton", command=self.start_worker).pack(side="right", padx=4)
        ttk.Button(buttons, textvariable=self.pause_button_var, command=self.toggle_pause).pack(side="right", padx=4)
        ttk.Button(buttons, text="توقف پس از تصویر جاری", command=self.stop_worker).pack(side="right", padx=4)
        ttk.Label(buttons, textvariable=self.queue_var).pack(side="left", padx=8)

        log_frame = ttk.LabelFrame(outer, text="گزارش عملیات", style="Section.TLabelframe", padding=8)
        log_frame.pack(fill="both", expand=True)
        self.log_box = scrolledtext.ScrolledText(
            log_frame,
            height=15,
            wrap="word",
            state="disabled",
            font=("Consolas", 9),
            background="#101820",
            foreground="#dce6ee",
            insertbackground="#ffffff",
        )
        self.log_box.pack(fill="both", expand=True)
        ttk.Label(
            outer,
            text="نکته: اگر Vercel Preview با Authentication محافظت شده، توکن Automation Bypass آن را در فیلد Preview وارد کنید؛ احراز هویت توکن عامل همچنان جداگانه بررسی می‌شود. توکن Hugging Face اختیاری است. همهٔ توکن‌ها در Windows Credential Manager ذخیره می‌شوند.",
            wraplength=850,
        ).pack(anchor="e", pady=(10, 0))

    def emit(self, kind: str, message: str) -> None:
        self.events.put((kind, message))

    def log(self, message: str) -> None:
        self.emit("log", message)

    def _drain_events(self) -> None:
        try:
            while True:
                kind, message = self.events.get_nowait()
                if kind == "log":
                    self.log_box.configure(state="normal")
                    stamp = time.strftime("%H:%M:%S")
                    self.log_box.insert("end", f"[{stamp}] {message}\n")
                    self.log_box.see("end")
                    self.log_box.configure(state="disabled")
                elif kind == "status":
                    self.status_var.set(message)
                elif kind == "queue":
                    self.queue_var.set(message)
                elif kind == "pause-button":
                    self.pause_button_var.set(message)
                elif kind == "error":
                    messagebox.showerror("استودیوی تصاویر ریشه", message)
        except queue.Empty:
            pass
        self.root.after(200, self._drain_events)

    def _get_api(self) -> AgentApiClient:
        url = self.api_url_var.get().strip().rstrip("/")
        token = self.token_var.get().strip()
        if not url or not token:
            raise ValueError("آدرس سایت و توکن برنامه محلی را وارد کنید.")
        parsed = urlparse(url)
        if parsed.scheme != "https" and parsed.hostname not in {"localhost", "127.0.0.1"}:
            raise ValueError("آدرس سایت باید با https:// شروع شود.")
        if not self.agent_id:
            import uuid
            self.agent_id = uuid.uuid4().hex
        return AgentApiClient(url, token, self.agent_id, self.vercel_bypass_var.get().strip())

    def save_settings(self) -> bool:
        try:
            api = self._get_api()
            config_store.save_config(self.api_url_var.get().strip().rstrip("/"), self.agent_id)
            config_store.save_agent_token(self.token_var.get().strip())
            config_store.save_hf_token(self.hf_token_var.get().strip())
            config_store.save_vercel_bypass_token(self.vercel_bypass_var.get().strip())
            self.log("تنظیمات ذخیره شد؛ توکن‌های عامل، Vercel و Hugging Face در Windows Credential Manager نگهداری می‌شوند.")
            return True
        except Exception as exc:
            messagebox.showerror("تنظیمات", str(exc))
            return False

    def test_connection(self) -> None:
        try:
            api = self._get_api()
        except Exception as exc:
            messagebox.showerror("اتصال", str(exc))
            return

        def run() -> None:
            try:
                result = api.health()
                self.emit("status", "اتصال به ریشه برقرار است.")
                self.emit("queue", f"صف تصاویر: {result.get('queuedCount', 0)} • صف سه‌بعدی: {result.get('queued3DCount', 0)}")
                self.log("اتصال امن به API ریشه موفق بود.")
            except Exception as exc:
                self.emit("status", "اتصال برقرار نشد.")
                self.emit("error", str(exc))
        threading.Thread(target=run, daemon=True).start()

    def start_worker(self) -> None:
        if self.worker_thread and self.worker_thread.is_alive():
            self.log("برنامه در حال اجراست.")
            return
        if not self.save_settings():
            return

        self.selected_model = self.model_var.get()
        self.stop_event.clear()
        self.pause_event.clear()
        self.emit("pause-button", "مکث")
        self.emit("status", "در حال اتصال و آماده‌سازی مدل…")
        self.worker_thread = threading.Thread(target=self._worker_loop, daemon=True)
        self.worker_thread.start()

    def toggle_pause(self) -> None:
        if not self.worker_thread or not self.worker_thread.is_alive():
            return
        if self.pause_event.is_set():
            self.pause_event.clear()
            self.emit("pause-button", "مکث")
            self.emit("status", "پردازش ادامه پیدا می‌کند.")
            self.log("ادامه پردازش فعال شد.")
        else:
            self.pause_event.set()
            self.emit("pause-button", "ادامه")
            self.emit("status", "پس از پایان کار جاری، دریافت تصویر جدید متوقف می‌شود.")
            self.log("مکث پس از اتمام تصویر جاری فعال شد.")

    def stop_worker(self) -> None:
        if self.worker_thread and self.worker_thread.is_alive():
            self.stop_event.set()
            self.pause_event.clear()
            self.emit("status", "در حال توقف؛ تصویر در حال پردازش ابتدا تعیین تکلیف می‌شود.")
            self.log("درخواست توقف دریافت شد.")

    def _worker_loop(self) -> None:
        try:
            api = self._get_api()
            health = api.health()
            self.emit("queue", f"صف: {health.get('queuedCount', 0)} تصویر")
            self.log("اتصال به سایت موفق بود.")
            os.environ["U2NET_HOME"] = str(config_store.app_data_dir() / "models")
            os.environ.setdefault("OMP_NUM_THREADS", str(max(1, min(4, (os.cpu_count() or 2) // 2))))
        except Exception as exc:
            self.emit("status", "اتصال یا تنظیمات ناموفق بود.")
            self.emit("error", str(exc))
            return

        while not self.stop_event.is_set():
            if self.pause_event.is_set():
                self.stop_event.wait(1)
                continue
            try:
                job_3d = api.claim_next_3d()
                if job_3d:
                    self._process_3d_job(api, job_3d)
                    continue
                job = api.claim_next()
                if not job:
                    self.emit("status", "متصل؛ منتظر کار تصویر یا مدل سه‌بعدی در صف PostgreSQL…")
                    self.stop_event.wait(POLL_SECONDS)
                    continue
                self._process_job(api, job)
            except Exception as exc:
                self.log("خطای ارتباط با سایت: " + str(exc))
                self.emit("status", "اتصال موقتاً ناموفق؛ تلاش مجدد…")
                self.stop_event.wait(10)

        self.emit("status", "پردازش متوقف شد.")
        self.log("برنامه دیگر تصویر جدیدی دریافت نمی‌کند.")

    def _process_job(self, api: AgentApiClient, job: dict) -> None:
        asset_id = str(job.get("assetId") or "")
        if not asset_id:
            self.log("یک job بدون شناسه دریافت شد و نادیده گرفته شد.")
            return

        self.emit("status", f"در حال پردازش تصویر {asset_id[:8]}…")
        self.log(f"تصویر {asset_id} دریافت شد؛ تلاش {job.get('attempt', 1)}.")

        heartbeat_stop = threading.Event()

        def heartbeat_loop() -> None:
            while not heartbeat_stop.wait(HEARTBEAT_SECONDS):
                try:
                    api.heartbeat(asset_id)
                except Exception as exc:
                    self.log("تمدید مهلت پردازش ناموفق بود: " + str(exc))

        heartbeat_thread = threading.Thread(target=heartbeat_loop, daemon=True)
        heartbeat_thread.start()

        try:
            raw = api.download_source(str(job["sourceUrl"]))
            self.log(f"تصویر اصلی دریافت شد ({len(raw) // 1024} KB).")
            output = process_product_image(raw, self.selected_model, self.log)
            auth = api.get_output_upload_auth(asset_id)
            self.log("در حال آپلود خروجی خصوصی به ImageKit…")
            file_id = api.upload_output(auth, output)
            api.complete(asset_id, file_id)
            self.log(f"تصویر {asset_id} آماده بررسی مدیر شد.")
            self.emit("status", "خروجی آماده بررسی در پنل مدیریت ریشه است.")
        except Exception as exc:
            self.log(f"پردازش تصویر {asset_id} ناموفق بود: {exc}")
            try:
                api.fail(asset_id, str(exc))
                self.log("وضعیت خطا در سایت ثبت شد؛ مدیر می‌تواند تصویر اصلی را بررسی کند.")
            except Exception as report_error:
                self.log("ثبت خطا در سایت هم ناموفق بود: " + str(report_error))
        finally:
            heartbeat_stop.set()
            heartbeat_thread.join(timeout=2)


    def _process_3d_job(self, api: AgentApiClient, job: dict) -> None:
        model_id = str(job.get("modelId") or "")
        if not model_id:
            self.log("یک کار سه‌بعدی بدون شناسه دریافت شد و نادیده گرفته شد.")
            return

        self.emit("status", f"در حال ساخت مدل سه‌بعدی {model_id[:8]}…")
        self.log(f"کار سه‌بعدی {model_id} دریافت شد؛ تلاش {job.get('attempt', 1)}.")
        heartbeat_stop = threading.Event()

        def heartbeat_loop() -> None:
            while not heartbeat_stop.wait(HEARTBEAT_SECONDS):
                try:
                    api.heartbeat_3d(model_id)
                except Exception as exc:
                    self.log("تمدید مهلت کار سه‌بعدی ناموفق بود: " + str(exc))

        heartbeat_thread = threading.Thread(target=heartbeat_loop, daemon=True)
        heartbeat_thread.start()

        def progress(value: int, stage: str) -> None:
            self.emit("status", stage)
            try:
                api.update_3d_progress(model_id, value, stage)
            except Exception as exc:
                self.log("ثبت پیشرفت سه‌بعدی ناموفق بود: " + str(exc))

        try:
            source_url = str(job.get("sourceUrl") or "")
            if not source_url:
                raise RuntimeError("نشانی امن تصویر ورودی از سایت دریافت نشد.")
            raw = api.download_source(source_url, maximum_bytes=15 * 1024 * 1024)
            self.log(f"تصویر اصلی دریافت شد ({len(raw) // 1024} KB).")
            progress(8, "در حال آماده‌سازی و حذف پس‌زمینه روی CPU…")
            transparent = prepare_3d_input_image(raw, self.selected_model, self.log)
            progress(15, "تصویر آماده شد؛ در حال اتصال به Stable Fast 3D…")
            client = StableFast3DClient(
                hf_token=self.hf_token_var.get().strip(),
                progress=progress,
            )
            glb, generation_meta = client.generate_glb(transparent, filename=f"risheh-{model_id[:12]}.png")
            progress(94, "مدل سه‌بعدی تولید شد؛ در حال ذخیرهٔ فایل خصوصی در ImageKit…")
            auth = api.get_3d_upload_auth(model_id)
            file_id = api.upload_glb(auth, glb)
            api.complete_3d(model_id, file_id, generation_meta)
            self.log(
                f"مدل {model_id} ذخیره شد؛ GLB برابر {len(glb) // 1024} KB، "
                f"زمان تولید {generation_meta.get('generationSeconds', '—')} ثانیه."
            )
            self.emit("status", "مدل سه‌بعدی آمادهٔ بازبینی مدیر است.")
        except Exception as exc:
            message = str(exc)
            self.log(f"تولید مدل سه‌بعدی {model_id} ناموفق بود: {message}")
            try:
                api.fail_3d(model_id, message)
                self.log("خطا در سایت ثبت شد؛ مدیر می‌تواند پس از رفع مشکل تلاش مجدد کند.")
            except Exception as report_error:
                self.log("ثبت خطای مدل در سایت هم ناموفق بود: " + str(report_error))
        finally:
            heartbeat_stop.set()
            heartbeat_thread.join(timeout=2)

    def _on_close(self) -> None:
        if self.closing:
            return
        if self.worker_thread and self.worker_thread.is_alive():
            self.closing = True
            self.stop_event.set()
            self.pause_event.clear()
            self.emit("status", "پس از پایان تصویر جاری، برنامه بسته می‌شود…")
            self.log("بستن برنامه درخواست شد؛ منتظر تعیین تکلیف تصویر جاری می‌مانیم.")
            self.root.after(500, self._finish_close)
            return
        self.root.destroy()

    def _finish_close(self) -> None:
        if self.worker_thread and self.worker_thread.is_alive():
            self.root.after(500, self._finish_close)
        else:
            self.root.destroy()


def main() -> None:
    root = tk.Tk()
    RishehImageStudioApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()