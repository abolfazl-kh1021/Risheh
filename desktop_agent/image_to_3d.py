from __future__ import annotations

import json
import time
import uuid
from io import BytesIO
from typing import Callable, Any
from urllib.parse import quote, urljoin

import requests

SPACE_ID = "stabilityai/stable-fast-3d"
SPACE_URL = "https://stabilityai-stable-fast-3d.hf.space"
MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_GLB_BYTES = 25 * 1024 * 1024
DEFAULT_FOREGROUND_RATIO = 0.85
DEFAULT_TEXTURE_SIZE = 1024
DEFAULT_MAX_WAIT_SECONDS = 12 * 60


class StableFast3DError(RuntimeError):
    pass


def _safe_progress(callback: Callable[[int, str], None] | None, value: int, stage: str) -> None:
    if callback:
        try:
            callback(max(0, min(100, int(value))), stage)
        except Exception:
            pass


class StableFast3DClient:
    """Small Gradio queue client for the public Stable Fast 3D Space.

    Uses the Space's documented Gradio queue protocol and resolves endpoint
    indices from /config at runtime so UI dependency ordering is not hardcoded.
    A Hugging Face token is optional; when supplied it is sent only to HF.
    """

    def __init__(
        self,
        hf_token: str | None = None,
        max_wait_seconds: int = DEFAULT_MAX_WAIT_SECONDS,
        progress: Callable[[int, str], None] | None = None,
    ) -> None:
        self.session = requests.Session()
        self.session.headers.update({"Accept": "application/json"})
        if hf_token and hf_token.strip():
            self.session.headers["Authorization"] = "Bearer " + hf_token.strip()
        self.max_wait_seconds = max_wait_seconds
        self.progress = progress
        self.config: dict[str, Any] = {}
        self.api_prefix = ""

    def _url(self, path: str) -> str:
        return SPACE_URL.rstrip("/") + self.api_prefix + "/" + path.lstrip("/")

    def _load_config(self) -> dict[str, int]:
        _safe_progress(self.progress, 4, "در حال اتصال به Stable Fast 3D…")
        try:
            response = self.session.get(SPACE_URL + "/config", timeout=(15, 45))
            response.raise_for_status()
            self.config = response.json()
        except requests.RequestException as exc:
            raise StableFast3DError(
                "فضای رایگان Stable Fast 3D فعلاً در دسترس نیست یا در حال راه‌اندازی است. "
                "چند دقیقه بعد دوباره تلاش کنید. جزئیات: " + str(exc)[:240]
            ) from exc
        except ValueError as exc:
            raise StableFast3DError("پاسخ تنظیمات Stable Fast 3D معتبر نیست.") from exc

        self.api_prefix = str(self.config.get("api_prefix") or "")
        dependencies = self.config.get("dependencies") or []
        endpoints: dict[str, int] = {}
        for dependency in dependencies:
            api_name = dependency.get("api_name")
            if api_name:
                endpoints[str(api_name)] = int(dependency.get("id"))
        required = {"requires_bg_remove", "run_button"}
        if not required.issubset(endpoints):
            raise StableFast3DError(
                "ساختار API فضای Stable Fast 3D تغییر کرده است؛ اتصال خودکار متوقف شد تا مدل اشتباه تولید نشود."
            )
        return endpoints

    def _upload(self, image_bytes: bytes, filename: str) -> str:
        if not image_bytes or len(image_bytes) > MAX_IMAGE_BYTES:
            raise StableFast3DError("تصویر آماده‌شده نامعتبر است یا از ۱۵ مگابایت بیشتر است.")
        _safe_progress(self.progress, 10, "در حال ارسال تصویر آماده‌شده به سرویس هوش مصنوعی…")
        try:
            response = self.session.post(
                self._url("upload"),
                files={"files": (filename, BytesIO(image_bytes), "image/png")},
                timeout=(15, 120),
            )
            response.raise_for_status()
            uploaded = response.json()
        except requests.RequestException as exc:
            raise StableFast3DError("ارسال تصویر به Stable Fast 3D ناموفق بود: " + str(exc)[:240]) from exc
        except ValueError as exc:
            raise StableFast3DError("پاسخ آپلود Stable Fast 3D معتبر نیست.") from exc
        if not isinstance(uploaded, list) or not uploaded or not isinstance(uploaded[0], str):
            raise StableFast3DError("سرویس هوش مصنوعی مسیر فایل آپلودشده را برنگرداند.")
        return uploaded[0]

    def _queue_call(
        self,
        fn_index: int,
        data: list[Any],
        session_hash: str,
        stage: str,
        progress_start: int,
        progress_end: int,
    ) -> list[Any]:
        try:
            joined = self.session.post(
                self._url("queue/join"),
                json={"data": data, "fn_index": fn_index, "session_hash": session_hash},
                timeout=(15, 45),
            )
            joined.raise_for_status()
            event_id = str(joined.json().get("event_id") or "")
        except (requests.RequestException, ValueError) as exc:
            raise StableFast3DError("ثبت درخواست در صف GPU ناموفق بود: " + str(exc)[:240]) from exc
        if not event_id:
            raise StableFast3DError("سرویس هوش مصنوعی شناسهٔ کار در صف را برنگرداند.")

        _safe_progress(self.progress, progress_start, stage + "؛ در انتظار نوبت GPU…")
        started = time.monotonic()
        stream_url = self._url("queue/data")
        try:
            with self.session.get(
                stream_url,
                params={"session_hash": session_hash},
                headers={"Accept": "text/event-stream", "Cache-Control": "no-cache"},
                stream=True,
                timeout=(15, self.max_wait_seconds + 90),
            ) as stream:
                stream.raise_for_status()
                for line in stream.iter_lines(decode_unicode=True):
                    if time.monotonic() - started > self.max_wait_seconds:
                        raise StableFast3DError("زمان انتظار در صف GPU رایگان به پایان رسید؛ کار را دوباره از پنل مدیر اجرا کنید.")
                    if not line:
                        continue
                    if isinstance(line, bytes):
                        line = line.decode("utf-8", "replace")
                    if not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    try:
                        event = json.loads(payload)
                    except ValueError:
                        continue
                    event_type = event.get("msg")
                    if event_type in {"queue_full", "unexpected_error"}:
                        raise StableFast3DError("صف سرویس GPU رایگان در دسترس نیست یا ظرفیت آن تکمیل شده است؛ بعداً دوباره تلاش کنید.")
                    if str(event.get("event_id") or "") != event_id:
                        continue
                    if event_type == "estimation":
                        eta = event.get("rank_eta")
                        if isinstance(eta, (int, float)):
                            _safe_progress(self.progress, progress_start, f"{stage}؛ زمان تخمینی صف {max(0, int(eta))} ثانیه")
                    elif event_type == "process_starts":
                        _safe_progress(self.progress, min(progress_end - 2, progress_start + 3), stage + "؛ پردازش GPU آغاز شد…")
                    elif event_type == "log":
                        message = str(event.get("log") or "").lower()
                        if "acquired a gpu" in message:
                            _safe_progress(self.progress, min(progress_end - 1, progress_start + 8), stage + "؛ GPU آماده شد…")
                    elif event_type == "progress":
                        progress_data = event.get("progress_data") or []
                        if progress_data:
                            item = progress_data[0] if isinstance(progress_data, list) else {}
                            ratio = item.get("progress") if isinstance(item, dict) else None
                            if isinstance(ratio, (int, float)):
                                scaled = progress_start + int((progress_end - progress_start - 2) * max(0, min(1, ratio)))
                                _safe_progress(self.progress, scaled, stage + "؛ در حال تولید مش و بافت…")
                    elif event_type == "process_errored":
                        detail = event.get("error") or event.get("output") or "خطای نامشخص GPU"
                        raise StableFast3DError("تولید سه‌بعدی ناموفق بود: " + str(detail)[:500])
                    elif event_type == "process_completed":
                        if event.get("success") is False:
                            detail = event.get("output") or "خطای نامشخص مدل"
                            raise StableFast3DError("مدل هوش مصنوعی کار را کامل نکرد: " + str(detail)[:500])
                        output = (event.get("output") or {}).get("data")
                        if not isinstance(output, list):
                            raise StableFast3DError("خروجی پردازش Stable Fast 3D معتبر نیست.")
                        return output
        except StableFast3DError:
            raise
        except requests.RequestException as exc:
            raise StableFast3DError("اتصال به صف GPU قطع شد: " + str(exc)[:240]) from exc

        raise StableFast3DError("ارتباط صف Stable Fast 3D پیش از تحویل نتیجه بسته شد.")

    @staticmethod
    def _update_value(output: list[Any], index: int) -> Any:
        if index >= len(output) or not isinstance(output[index], dict):
            return None
        return output[index].get("value")

    def generate_glb(self, transparent_png: bytes, filename: str = "risheh-product.png") -> tuple[bytes, dict[str, Any]]:
        started = time.monotonic()
        endpoints = self._load_config()
        session_hash = uuid.uuid4().hex
        uploaded_path = self._upload(transparent_png, filename)

        # First endpoint detects transparent alpha and prepares the model input state.
        prepared = self._queue_call(
            endpoints["requires_bg_remove"],
            [uploaded_path, DEFAULT_FOREGROUND_RATIO],
            session_hash,
            "بررسی و آماده‌سازی سوژه",
            16,
            28,
        )
        action = self._update_value(prepared, 0)
        background_state = prepared[2] if len(prepared) > 2 else None
        background_removed = False

        # Opaque photos need an explicit background-removal action in the Space.
        if action == "Remove Background":
            removed = self._queue_call(
                endpoints["run_button"],
                ["Remove Background", uploaded_path, background_state, DEFAULT_FOREGROUND_RATIO, "None", -1, DEFAULT_TEXTURE_SIZE],
                session_hash,
                "حذف پس‌زمینه در سرویس هوش مصنوعی",
                28,
                44,
            )
            background_state = removed[2] if len(removed) > 2 else None
            background_removed = True

        # Gradio State outputs are intentionally redacted as null in the API
        # response. The actual resized foreground remains in the server-side
        # session state and is restored by using the same session_hash below.
        generated = self._queue_call(
            endpoints["run_button"],
            ["Run", uploaded_path, background_state, DEFAULT_FOREGROUND_RATIO, "None", -1, DEFAULT_TEXTURE_SIZE],
            session_hash,
            "تولید هندسه و بافت سه‌بعدی",
            46 if background_removed else 30,
            88,
        )
        model_file = self._update_value(generated, 4)
        if not isinstance(model_file, dict):
            raise StableFast3DError("فایل GLB در خروجی هوش مصنوعی پیدا نشد.")
        model_url = model_file.get("url")
        model_path = model_file.get("path")
        if not model_url and model_path:
            encoded = "/".join(quote(part, safe="") for part in str(model_path).split("/"))
            model_url = self._url("file=" + encoded)
        if not isinstance(model_url, str) or not model_url.startswith(SPACE_URL + "/"):
            raise StableFast3DError("نشانی فایل GLB برگشتی از مدل نامعتبر است.")

        _safe_progress(self.progress, 92, "در حال دریافت فایل GLB تولیدشده…")
        try:
            response = self.session.get(model_url, timeout=(15, 120), stream=True)
            response.raise_for_status()
            chunks: list[bytes] = []
            total = 0
            for chunk in response.iter_content(chunk_size=256 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_GLB_BYTES:
                    raise StableFast3DError("حجم مدل سه‌بعدی بیشتر از ۲۵ مگابایت است.")
                chunks.append(chunk)
            glb = b"".join(chunks)
        except StableFast3DError:
            raise
        except requests.RequestException as exc:
            raise StableFast3DError("دریافت فایل GLB از Hugging Face ناموفق بود: " + str(exc)[:240]) from exc

        if len(glb) < 20 or glb[:4] != b"glTF":
            raise StableFast3DError("خروجی هوش مصنوعی یک فایل GLB معتبر نیست.")
        version = int.from_bytes(glb[4:8], "little")
        declared_length = int.from_bytes(glb[8:12], "little")
        if version != 2 or declared_length != len(glb):
            raise StableFast3DError("ساختار GLB برگشتی ناقص یا ناسازگار است.")

        elapsed = round(time.monotonic() - started, 2)
        _safe_progress(self.progress, 98, "فایل سه‌بعدی تولید و اعتبارسنجی شد؛ در حال ذخیره در ImageKit…")
        return glb, {
            "provider": SPACE_ID,
            "providerUrl": "https://huggingface.co/spaces/" + SPACE_ID,
            "modelFormat": "glb",
            "modelVersion": "Stable Fast 3D",
            "inputBytes": len(transparent_png),
            "outputBytes": len(glb),
            "backgroundRemovedByProvider": background_removed,
            "textureSize": DEFAULT_TEXTURE_SIZE,
            "foregroundRatio": DEFAULT_FOREGROUND_RATIO,
            "generationSeconds": elapsed,
        }
