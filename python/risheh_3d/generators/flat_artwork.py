"""Generator 2 — Flat Artwork & Panels (canvas paintings, wall panels, metal art).

A genuine slab: textured front face, real thickness, plain back + sides.
Parameters (cm): width, height, depth (default 2.5), texture_res, back_color.
"""

from __future__ import annotations

import numpy as np

from ..geometry.primitives import box_with_face_texture
from ..textures import processor as tex
from .base import BaseGenerator
from .framed_artwork import FramedArtworkGenerator  # reuse the face-texturing helper


class FlatArtworkGenerator(BaseGenerator):
    def build(self, image_path):
        m = self.SCALE
        width = self.p("width", 40.0, minimum=5, maximum=400) * m
        height = self.p("height", 50.0, minimum=5, maximum=400) * m
        depth = self.p("depth", 2.5, minimum=0.2, maximum=20) * m
        img = self.load_image(image_path)

        slab = np.array([width, height, depth])
        mesh = box_with_face_texture(extents=slab, image=None, face="+z")
        mesh.apply_translation([0, 0, depth / 2])

        if img is not None:
            res = 1024
            if width >= height:
                cw, ch = res, max(1, round(res * height / width))
            else:
                ch, cw = res, max(1, round(res * width / height))
            mesh.visual = __import__("trimesh").visual.texture.TextureVisuals(
                uv=mesh.visual.uv,
                image=tex.compose_panel_texture(img, cw, ch),
            )
        else:
            mesh.visual = __import__("trimesh").visual.texture.TextureVisuals(
                image=tex.solid_texture((243, 240, 233))
            )

        scene = __import__("trimesh").Scene()
        scene.add_geometry(mesh, node_name="Flat Artwork Panel", geom_name="Flat Artwork Panel")

        report = {
            "generator": "risheh_3d.flat_artwork",
            "meshes": 1,
            "vertices": len(mesh.vertices),
            "faces": len(mesh.faces),
            "bounds_cm": [round(width / m, 1), round(height / m, 1), round(depth / m, 1)],
            "texture": "embedded artwork photo (front face)" if img is not None else "none",
            "backside": "plain board tone — documented approximation",
        }
        return scene, report
