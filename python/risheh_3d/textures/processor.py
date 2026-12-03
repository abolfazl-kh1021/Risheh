"""Image texture processing pipeline (Pillow-based, offline).

Responsibilities:
  * read & validate the product photograph (PNG/JPG/JPEG/WEBP)
  * preserve aspect ratio — NEVER stretch the artwork
  * compose canvas textures (panel surfaces, medallion crops)
  * support adjustable resolution (default 1024 px on the long edge)
  * leave the source image unmodified (copies only)

No AI enhancement, no upscaling tricks: the original pixels are placed
on a neutral canvas at their true aspect ratio.
"""

from __future__ import annotations

import io
from pathlib import Path

from PIL import Image, UnidentifiedImageError

ALLOWED_FORMATS = {"PNG", "JPEG", "JPG", "WEBP"}
DEFAULT_TEXTURE_RES = 1024  # px on the long edge


class TextureError(ValueError):
    """Raised for unreadable/unsupported images (message shown to the admin)."""


def load_texture(image_path, max_res=DEFAULT_TEXTURE_RES):
    """Load and validate the product photo; returns a PIL RGB image."""
    if image_path is None:
        return None
    p = Path(image_path)
    if not p.exists():
        raise TextureError(f"image not found: {image_path}")
    try:
        img = Image.open(io.BytesIO(p.read_bytes()))
    except UnidentifiedImageError as e:
        raise TextureError(f"unsupported or corrupted image: {image_path}") from e

    if (img.format or "").upper() not in ALLOWED_FORMATS:
        raise TextureError(
            f"format {img.format} not supported — use PNG, JPG/JPEG or WEBP"
        )
    img = img.convert("RGB")

    w, h = img.size
    if w < 16 or h < 16:
        raise TextureError(f"image too small ({w}x{h}) — need at least 16x16 px")
    if max_res and max(w, h) > max_res:
        # aspect-preserving downscale only; never upscale
        scale = max_res / max(w, h)
        img = img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    return img


def compose_panel_texture(image, canvas_w, canvas_h, background=(243, 240, 233), margin_px=0):
    """Place the artwork centered on a canvas WITHOUT distortion.

    Returns a canvas of exactly (canvas_w × canvas_h) with the artwork
    letter-boxed inside (minus margin). This is what goes onto the recessed
    artwork panel: proportions of the original photo are preserved 1:1.
    """
    canvas = Image.new("RGB", (int(canvas_w), int(canvas_h)), background)
    if image is None:
        return canvas

    iw, ih = image.size
    avail_w = max(1, canvas_w - 2 * margin_px)
    avail_h = max(1, canvas_h - 2 * margin_px)
    scale = min(avail_w / iw, avail_h / ih)  # fit inside, keep aspect
    nw, nh = max(1, round(iw * scale)), max(1, round(ih * scale))
    placed = image.resize((nw, nh), Image.LANCZOS)
    canvas.paste(
        placed,
        ((canvas_w - nw) // 2, (canvas_h - nh) // 2),
    )
    return canvas


def crop_center(image, size=512, zoom=1.0):
    """Central square crop (for medallions / plate surfaces)."""
    if image is None:
        return None
    w, h = image.size
    side = min(w, h) / zoom
    left, top = (w - side) / 2, (h - side) / 2
    crop = image.crop((int(left), int(top), int(left + side), int(top + side)))
    return crop.resize((size, size), Image.LANCZOS)


def solid_texture(rgb, size=4):
    """1-color texture for plain surfaces (frames, backs, sides)."""
    return Image.new("RGB", (size, size), rgb)
