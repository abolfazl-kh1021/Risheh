from __future__ import annotations

from io import BytesIO

from PIL import Image, ImageEnhance, ImageFilter, ImageOps
from rembg import new_session, remove

MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_IMAGE_SIDE = 6000
CANVAS_SIZE = 1200
SUBJECT_BOX = 850

# Load the segmentation model once per worker process.
_SESSION = None


def _get_session():
    global _SESSION
    if _SESSION is None:
        _SESSION = new_session("u2net")
    return _SESSION


def _open_and_validate(raw: bytes) -> Image.Image:
    try:
        probe = Image.open(BytesIO(raw))
        probe.verify()
        image = ImageOps.exif_transpose(Image.open(BytesIO(raw)))
    except Exception as exc:
        raise ValueError("The uploaded file is not a valid image.") from exc

    if image.width > MAX_IMAGE_SIDE or image.height > MAX_IMAGE_SIDE:
        raise ValueError("Image dimensions must not exceed 6000 × 6000 pixels.")
    return image.convert("RGBA")


def _studio_background(size: int) -> Image.Image:
    # Warm ivory studio sweep: subtle gradient, no generated content.
    top = (250, 248, 243)
    bottom = (231, 226, 216)
    background = Image.new("RGB", (size, size))
    pixels = background.load()

    for y in range(size):
        t = y / max(1, size - 1)
        t = t * t * (3 - 2 * t)
        color = tuple(round(top[i] * (1 - t) + bottom[i] * t) for i in range(3))
        for x in range(size):
            pixels[x, y] = color
    return background


def process_product_image(raw: bytes) -> bytes:
    _open_and_validate(raw)

    # The original upload remains private in the Next.js application.
    cutout_bytes = remove(raw, session=_get_session())
    subject = Image.open(BytesIO(cutout_bytes)).convert("RGBA")
    bbox = subject.getchannel("A").getbbox()
    if not bbox:
        raise ValueError("No clear product subject could be detected.")

    subject = subject.crop(bbox)
    alpha = subject.getchannel("A")

    # Restrained finishing only; no generative fill or product redesign.
    rgb = ImageEnhance.Contrast(subject.convert("RGB")).enhance(1.035)
    rgb = ImageEnhance.Color(rgb).enhance(1.015)
    rgb = ImageEnhance.Sharpness(rgb).enhance(1.08)
    rgb.putalpha(alpha)
    subject = rgb
    subject.thumbnail((SUBJECT_BOX, SUBJECT_BOX), Image.Resampling.LANCZOS)

    canvas = _studio_background(CANVAS_SIZE).convert("RGBA")
    x = (CANVAS_SIZE - subject.width) // 2
    y = (CANVAS_SIZE - subject.height) // 2 + 35

    # A low-opacity, blurred silhouette grounds the product naturally.
    shadow_alpha = subject.getchannel("A").point(lambda value: int(value * 0.18))
    shadow_alpha = shadow_alpha.filter(ImageFilter.GaussianBlur(radius=24))
    shadow = Image.new("RGBA", subject.size, (54, 46, 37, 0))
    shadow.putalpha(shadow_alpha)
    shadow_y = min(CANVAS_SIZE - subject.height, y + 22)
    canvas.alpha_composite(shadow, (x, shadow_y))

    # Composite the actual seller-submitted object over the studio background.
    canvas.alpha_composite(subject, (x, y))

    output = BytesIO()
    canvas.convert("RGB").save(output, format="WEBP", quality=91, method=6)
    return output.getvalue()
