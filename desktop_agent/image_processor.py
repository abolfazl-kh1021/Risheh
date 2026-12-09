from __future__ import annotations

import os
from io import BytesIO
from typing import Callable

from PIL import Image, ImageFilter, ImageOps

MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_IMAGE_SIDE = 6000
CANVAS_SIZE = 4096
SUBJECT_BOX = 3200

_SESSION = None
_SESSION_NAME: str | None = None


def _get_session(model_name: str, log: Callable[[str], None] | None = None):
    global _SESSION, _SESSION_NAME
    if model_name not in {"u2net", "u2netp"}:
        raise ValueError("مدل انتخاب‌شده معتبر نیست.")
    if _SESSION is None or _SESSION_NAME != model_name:
        if log:
            log(f"در حال آماده‌سازی مدل {model_name.upper()} برای CPU؛ بار اول ممکن است مدل دانلود شود.")
        from rembg import new_session
        _SESSION = new_session(model_name, providers=["CPUExecutionProvider"])
        _SESSION_NAME = model_name
        if log:
            log(f"مدل {model_name.upper()} آماده است.")
    return _SESSION


def warm_up_model(model_name: str, log: Callable[[str], None] | None = None) -> None:
    _get_session(model_name, log)


def _studio_background(size: int) -> Image.Image:
    top = (250, 248, 243)
    bottom = (231, 226, 216)
    gradient = Image.new("RGB", (1, size))
    gradient.putdata([
        tuple(round(top[channel] * (1 - t) + bottom[channel] * t) for channel in range(3))
        for t in (index / max(1, size - 1) for index in range(size))
    ])
    return gradient.resize((size, size), Image.Resampling.BILINEAR)


def process_product_image(
    raw: bytes,
    model_name: str = "u2net",
    log: Callable[[str], None] | None = None,
) -> bytes:
    if not raw or len(raw) > MAX_UPLOAD_BYTES:
        raise ValueError("حجم تصویر اصلی نامعتبر است یا بیشتر از ۱۵ مگابایت است.")

    try:
        source_probe = Image.open(BytesIO(raw))
        source_probe.verify()
        source = ImageOps.exif_transpose(Image.open(BytesIO(raw))).convert("RGBA")
    except Exception as exc:
        raise ValueError("فایل بارگذاری‌شده تصویر معتبر نیست.") from exc

    if source.width > MAX_IMAGE_SIDE or source.height > MAX_IMAGE_SIDE:
        raise ValueError("ابعاد تصویر نباید از ۶۰۰۰ در ۶۰۰۰ پیکسل بیشتر باشد.")

    if log:
        log("در حال جداسازی سوژه از پس‌زمینه با مدل محلی…")
    from rembg import remove
    cutout_bytes = remove(raw, session=_get_session(model_name, log))
    subject = Image.open(BytesIO(cutout_bytes)).convert("RGBA")
    bbox = subject.getchannel("A").getbbox()
    if not bbox:
        raise ValueError("سوژه‌ی واضحی در تصویر شناسایی نشد.")

    subject = subject.crop(bbox)
    # Product RGB pixels are intentionally not color-graded or sharpened.
    # Only the segmentation alpha mask and proportional resize are applied.
    subject.thumbnail((SUBJECT_BOX, SUBJECT_BOX), Image.Resampling.LANCZOS)

    canvas = _studio_background(CANVAS_SIZE).convert("RGBA")
    x = (CANVAS_SIZE - subject.width) // 2
    y = (CANVAS_SIZE - subject.height) // 2 + 35

    shadow_alpha = subject.getchannel("A").point(lambda value: int(value * 0.18))
    shadow_alpha = shadow_alpha.filter(ImageFilter.GaussianBlur(radius=24))
    shadow = Image.new("RGBA", subject.size, (54, 46, 37, 0))
    shadow.putalpha(shadow_alpha)
    shadow_y = min(CANVAS_SIZE - subject.height, y + 22)
    canvas.alpha_composite(shadow, (x, shadow_y))
    canvas.alpha_composite(subject, (x, y))

    output = BytesIO()
    canvas.convert("RGB").save(output, format="WEBP", lossless=True, quality=100, method=6)
    if log:
        log("خروجی استودیویی آماده شد.")
    return output.getvalue()


def prepare_3d_input_image(
    raw: bytes,
    model_name: str = "u2net",
    log: Callable[[str], None] | None = None,
    canvas_size: int = 1024,
) -> bytes:
    """Return a centered transparent PNG suitable for single-image 3D reconstruction."""
    if not raw or len(raw) > MAX_UPLOAD_BYTES:
        raise ValueError("حجم تصویر ورودی نامعتبر است یا از ۱۵ مگابایت بیشتر است.")
    try:
        probe = Image.open(BytesIO(raw))
        probe.verify()
        source = ImageOps.exif_transpose(Image.open(BytesIO(raw))).convert("RGBA")
    except Exception as exc:
        raise ValueError("فایل انتخاب‌شده تصویر معتبر نیست.") from exc

    if source.width > MAX_IMAGE_SIDE or source.height > MAX_IMAGE_SIDE:
        raise ValueError("ابعاد تصویر نباید از ۶۰۰۰ در ۶۰۰۰ پیکسل بیشتر باشد.")

    alpha = source.getchannel("A")
    alpha_min, alpha_max = alpha.getextrema()
    if alpha_min == 0 and alpha_max > 0:
        if log:
            log("تصویر از قبل پس‌زمینهٔ شفاف دارد؛ حذف پس‌زمینه رد می‌شود.")
        subject = source
    else:
        if log:
            log("در حال حذف پس‌زمینه با U2Net روی CPU…")
        from rembg import remove
        cutout = remove(raw, session=_get_session(model_name, log))
        subject = Image.open(BytesIO(cutout)).convert("RGBA")

    alpha = subject.getchannel("A")
    mask = alpha.point(lambda value: 255 if value > 8 else 0)
    bbox = mask.getbbox()
    if not bbox:
        raise ValueError("سوژهٔ قابل تشخیصی در تصویر پیدا نشد؛ تصویر دیگری انتخاب کنید.")
    subject = subject.crop(bbox)

    # Keep the original colors; only crop transparent margins and scale to fit.
    margin = max(24, int(canvas_size * 0.06))
    subject.thumbnail((canvas_size - margin * 2, canvas_size - margin * 2), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    x = (canvas_size - subject.width) // 2
    y = (canvas_size - subject.height) // 2
    canvas.alpha_composite(subject, (x, y))

    output = BytesIO()
    canvas.save(output, format="PNG", optimize=True, compress_level=9)
    result = output.getvalue()
    if not result or len(result) > MAX_UPLOAD_BYTES:
        raise ValueError("حجم تصویر آماده‌شده برای هوش مصنوعی معتبر نیست.")
    if log:
        log(f"تصویر شفاف برای بازسازی سه‌بعدی آماده شد ({len(result) // 1024} KB).")
    return result
