"""Generator 5 — Vases & Pottery (lathe/re-profile vessels).

Builds a hollow-ish vessel by revolving an outer profile and (optionally)
returning down the inside at the opening, giving the rim real wall
thickness. The product photo wraps the body cylindrically (u = angle,
v = height) — a documented approximation: a single photo cannot reveal
the true 3D form, so the admin supplies approximate dimensions and,
where available, several photos (multi-view support arrives with the
IMPORTED path).

Parameters (cm): height (26), base_diameter (12), max_diameter (16),
neck_diameter (8), opening_diameter (9), rim_thickness (0.5).
Set rim_thickness ≤ 0 for a solid (closed-top) body.
"""

from __future__ import annotations

import math

import numpy as np
import trimesh

from ..geometry.primitives import pbr_visual, cap_disc, revolve_profile
from ..textures import processor as tex
from .base import BaseGenerator


class PotteryGenerator(BaseGenerator):
    def build(self, image_path):
        m = self.SCALE
        height = self.p("height", 26.0, minimum=5, maximum=120) * m
        base_r = self.p("base_diameter", 12.0, minimum=2, maximum=100) / 2.0 * m
        max_r = self.p("max_diameter", 16.0, minimum=2, maximum=100) / 2.0 * m
        neck_r = self.p("neck_diameter", 8.0, minimum=1, maximum=100) / 2.0 * m
        open_r = self.p("opening_diameter", 9.0, minimum=1, maximum=100) / 2.0 * m
        rim_t = self.p("rim_thickness", 0.5, minimum=0.0, maximum=8) * m
        img = self.load_image(image_path)

        # smooth outer profile with a cosine bulge between base and neck
        steps = 28
        outer = []
        for i in range(steps + 1):
            t = i / steps
            z = t * height
            # radius curve: base → belly (max at 45%) → neck → opening flare
            if t < 0.45:
                u = t / 0.45
                r = base_r + (max_r - base_r) * math.sin(u * math.pi / 2)
            else:
                u = (t - 0.45) / 0.55
                r = max_r + (open_r - max_r) * (u ** 0.8)
            outer.append((max(0.01, r), z))

        pts = list(outer)
        inner_note = "solid body"
        if rim_t > 0:
            # turn down inside the opening for real wall thickness
            pts.append((open_r, height))
            pts.append((open_r - rim_t, height))
            down = min(height * 0.35, max_r * 1.2)
            for i in range(1, 7):
                t = i / 6
                z = height - down * t
                # inner wall follows the outer shape offset inward
                r_inner = max(0.01, self._outer_at(outer, z) - rim_t)
                pts.append((r_inner, z))
            inner_note = f"open rim, wall ≈ {rim_t / m:.1f} cm"

        body = revolve_profile(pts, sections=72, uv_cylindrical=True)
        if img is not None:
            body.visual = pbr_visual(uv=body.visual.uv, image=img)
        else:
            body.visual = pbr_visual(uv=body.visual.uv, image=tex.solid_texture((24, 122, 128))
            )

        scene = trimesh.Scene()
        scene.add_geometry(body, node_name="Vessel Body", geom_name="Vessel Body")

        # base cap (closed bottom)
        base = cap_disc(max(0.02, base_r - 0.05), 0.0, sections=72, flip=True, uv_radius=0.001)
        base.visual = pbr_visual(image=tex.solid_texture((226, 220, 210))
        )
        scene.add_geometry(base, node_name="Vessel Base", geom_name="Vessel Base")

        vertices = len(body.vertices) + len(base.vertices)
        faces = len(body.faces) + len(base.faces)

        report = {
            "generator": "risheh_3d.pottery",
            "meshes": 2,
            "vertices": vertices,
            "faces": faces,
            "height_cm": round(height / m, 1),
            "max_diameter_cm": round(max_r * 2 / m, 1),
            "profile": "cosine belly + flared opening (admin-supplied dimensions)",
            "wall": inner_note,
            "texture": "cylindrical wrap of the product photo" if img is not None else "none",
            "honesty": "single-photo reconstruction is approximate; multi-view or IMPORTED path recommended for exact forms",
        }
        return scene, report

    @staticmethod
    def _outer_at(profile, z):
        """Linear interpolation of the outer radius at height z."""
        for (r0, z0), (r1, z1) in zip(profile, profile[1:]):
            if z0 <= z <= z1:
                if z1 == z0:
                    return r1
                u = (z - z0) / (z1 - z0)
                return r0 + (r1 - r0) * u
        return profile[-1][0]
