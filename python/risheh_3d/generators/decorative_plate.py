"""Generator 3 — Decorative Plates & Circular Objects (enamel/minakari, ceramic).

A revolved profile: slightly domed face with a raised rim, textured on top
(the product photo crops to the circle), real rim walls and a closed back.
Parameters (cm): diameter (default 30), depth/rim height (default 2.2),
rim thickness, texture_res.
"""

from __future__ import annotations

import trimesh

from ..geometry.primitives import pbr_visual, cap_disc, revolve_profile
from ..textures import processor as tex
from .base import BaseGenerator


class DecorativePlateGenerator(BaseGenerator):
    def build(self, image_path):
        m = self.SCALE
        diameter = self.p("diameter", 30.0, minimum=5, maximum=200) * m
        radius = diameter / 2.0
        rim_h = self.p("rim_height", 2.2, minimum=0.3, maximum=15) * m
        rim_t = self.p("rim_thickness", 0.5, minimum=0.1, maximum=5) * m
        dome = self.p("dome_height", 0.35, minimum=0.0, maximum=5) * m
        img = self.load_image(image_path)

        scene = trimesh.Scene()
        stats = {"meshes": 0, "vertices": 0, "faces": 0}

        def add(mesh, name):
            scene.add_geometry(mesh, node_name=name, geom_name=name)
            stats["meshes"] += 1
            stats["vertices"] += len(mesh.vertices)
            stats["faces"] += len(mesh.faces)

        # face profile: center dome → flat field → raised rim → rim top
        face = revolve_profile(
            [
                (0.0, dome),
                (radius * 0.35, dome * 0.55),
                (radius * 0.8, 0.0),
                (radius - rim_t, 0.0),
                (radius - rim_t, rim_h),
                (radius, rim_h * 0.85),
            ],
            sections=72,
            uv_cylindrical=False,
        )
        # UVs: map the photo crop across the disc (radial symmetric ring UVs)
        uv = face.visual.uv.copy()
        uv[:, 0] = 0.5 + 0.48 * uv[:, 0] - 0.24
        face.visual.uv = uv
        if img is not None:
            face.visual = pbr_visual(uv=face.visual.uv, image=tex.crop_center(img, size=1024)
            )
        else:
            face.visual = pbr_visual(uv=face.visual.uv, image=tex.solid_texture((18, 84, 96))
            )
        add(face, "Plate Face")

        # closed back (documented approximation: flat back, real thickness)
        back = cap_disc(radius, 0.0, sections=72, flip=True, uv_radius=0.001)
        back.visual = pbr_visual(image=tex.solid_texture((238, 234, 226))
        )
        add(back, "Plate Back")

        report = {
            "generator": "risheh_3d.decorative_plate",
            "meshes": stats["meshes"],
            "vertices": stats["vertices"],
            "faces": stats["faces"],
            "diameter_cm": round(diameter / m, 1),
            "rim_height_cm": round(rim_h / m, 1),
            "texture": "embedded artwork photo (face)" if img is not None else "none",
            "backside": "flat closed back — documented approximation",
        }
        return scene, report
