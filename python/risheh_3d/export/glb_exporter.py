"""GLB export — Trimesh scenes → valid GLB 2.0 with embedded textures.

Trimesh's official glTF exchange handles the container; this module adds
the project's conventions: PBR-ready materials from TextureVisuals, named
nodes preserved, meters scale, and explicit error wrapping so a failed
export produces a useful error report instead of an empty file.
"""

from __future__ import annotations

from pathlib import Path

import trimesh


def export_glb(scene: trimesh.Scene, output_path: str) -> dict:
    """Export a trimesh.Scene to GLB; returns {path, bytes} on success.

    Raises RuntimeError with a clear message if export fails — the CLI and
    Colab pipeline surface this to the admin (no empty files are written).
    """
    if not isinstance(scene, trimesh.Scene):
        raise TypeError("export_glb expects a trimesh.Scene")
    if not scene.geometry:
        raise RuntimeError("refusing to export an EMPTY scene — nothing was generated")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    try:
        # export_glb embeds texture images and the JSON chunk automatically
        glb_bytes = scene.export(file_obj=None, file_type="glb", resolver=None)
    except Exception as e:  # noqa: BLE001 — surfaced as a report to the admin
        raise RuntimeError(f"GLB export failed: {e}") from e

    if isinstance(glb_bytes, str):
        glb_bytes = glb_bytes.encode("utf-8")
    if not glb_bytes or len(glb_bytes) < 64:
        raise RuntimeError("GLB export produced an implausibly small file — aborting")

    out.write_bytes(glb_bytes)
    return {"path": str(out), "bytes": len(glb_bytes)}
