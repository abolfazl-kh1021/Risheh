"""Generator 4 — Textile & Rugs (Persian carpets, handwoven pieces).

A thin but genuine 3D slab: real thickness, textured top face (the rug
photo), plain underside and side walls. HONESTY: a flat photograph cannot
reproduce physical fiber/pile geometry — this generator makes an honest
flat object with true dimensions, it does NOT fake knots.
Parameters (cm): width, height (defaults 200 × 300 for a standard rug),
thickness (default 1.2), texture_res.
"""

from __future__ import annotations

import trimesh

from ..geometry.primitives import pbr_visual, box_with_face_texture
from ..textures import processor as tex
from .base import BaseGenerator


class TextileGenerator(BaseGenerator):
    def build(self, image_path):
        m = self.SCALE
        width = self.p("width", 200.0, minimum=10, maximum=600) * m   # shorter side
        height = self.p("height", 300.0, minimum=10, maximum=600) * m  # longer side
        thickness = self.p("thickness", 1.2, minimum=0.2, maximum=8) * m
        img = self.load_image(image_path, max_res=2048)  # rugs need detail

        mesh = box_with_face_texture(extents=[width, height, thickness], image=None, face="+z")
        mesh.apply_translation([0, 0, thickness / 2])

        if img is not None:
            res = 2048
            cw, ch = res, max(1, round(res * height / width))
            mesh.visual = pbr_visual(uv=mesh.visual.uv, image=tex.compose_panel_texture(img, cw, ch)
            )
        else:
            mesh.visual = pbr_visual(image=tex.solid_texture((140, 44, 38))
            )

        scene = trimesh.Scene()
        scene.add_geometry(mesh, node_name="Textile Surface", geom_name="Textile Surface")

        report = {
            "generator": "risheh_3d.textile",
            "meshes": 1,
            "vertices": len(mesh.vertices),
            "faces": len(mesh.faces),
            "bounds_cm": [round(width / m, 1), round(height / m, 1), round(thickness / m, 1)],
            "texture": "embedded rug photo (top face)" if img is not None else "none",
            "backside": "plain weave tone — documented approximation",
            "honesty": "fiber/pile geometry is NOT reconstructed from a photo; the slab carries true dimensions + photo texture",
        }
        return scene, report
